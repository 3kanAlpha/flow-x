import { z } from "zod";
import { handle, type LinkCard, type Post } from "../shared";
import { mediaURL, notification, safeHttpURL, stripReplyPrefix } from "./posts";

const MONTHS: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

// ISO日時、およびXの画面上に表示される相対日時・月日表記からタイムスタンプを補完する。
export function parseDisplayTime(raw: string, now = Date.now()) {
  const text = raw.normalize("NFKC").trim();
  if (!text) return 0;
  const iso = Date.parse(text);
  if (Number.isFinite(iso) && /^\d{4}-\d{2}-\d{2}/.test(text)) return iso;
  const rel = text.match(/^(\d+)\s*(秒前?|s|分前?|m|時間前?|h|日前?|d)$/i);
  if (rel) {
    const amount = Number(rel[1]);
    const unit = rel[2].toLowerCase();
    const ms = unit.startsWith("秒") || unit === "s"
      ? 1000
      : unit.startsWith("分") || unit === "m"
        ? 60000
        : unit.startsWith("時間") || unit === "h"
          ? 3600000
          : 86400000;
    return Math.max(0, now - amount * ms);
  }
  const jpFull = text.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日$/);
  if (jpFull) return new Date(Number(jpFull[1]), Number(jpFull[2]) - 1, Number(jpFull[3])).getTime();
  const jpShort = text.match(/^(\d{1,2})月(\d{1,2})日$/);
  if (jpShort) {
    const base = new Date(now);
    let candidate = new Date(base.getFullYear(), Number(jpShort[1]) - 1, Number(jpShort[2])).getTime();
    if (candidate > now + 86400000)
      candidate = new Date(base.getFullYear() - 1, Number(jpShort[1]) - 1, Number(jpShort[2])).getTime();
    return candidate;
  }
  const en = text.match(/^([A-Za-z]{3})\s+(\d{1,2})(?:,\s*(\d{4}))?$/);
  if (en && en[1].toLowerCase() in MONTHS) {
    const month = MONTHS[en[1].toLowerCase()];
    const day = Number(en[2]);
    if (en[3]) return new Date(Number(en[3]), month, day).getTime();
    const base = new Date(now);
    let candidate = new Date(base.getFullYear(), month, day).getTime();
    if (candidate > now + 86400000) candidate = new Date(base.getFullYear() - 1, month, day).getTime();
    return candidate;
  }
  return Number.isFinite(iso) ? iso : 0;
}

const statsHelper = String.raw`
  const labels=[/返信|リプライ|repl(?:y|ies)/i,/リポスト|リツイート|reposts?|retweets?/i,/いいね|likes?/i,/表示件数|表示回数|件の表示|views?/i]
  const number=/[0-9]+(?:[.,][0-9]+)*[KMB万億]?/i
  function readStats(card){
   const group=card.querySelector('[role="group"][aria-label]')?.getAttribute('aria-label')||''
   const actions=Array.from(card.querySelectorAll('button[aria-label],[role="button"][aria-label],a[aria-label]'))
   return ['[data-testid="reply"]','[data-testid="retweet"],[data-testid="unretweet"]','[data-testid="like"],[data-testid="unlike"]','a[href$="/analytics"]'].map((selector,i)=>{
    const action=card.querySelector(selector)||actions.find(a=>labels[i].test(a.getAttribute('aria-label')||''))
    const summary=group.normalize('NFKC').split(/、|,\s+|,(?!\d{3}\b)/).find(part=>labels[i].test(part))
    for(const value of [action?.getAttribute('aria-label'),action?.innerText,summary]){
     const n=value?.normalize('NFKC').match(number)
     if(n)return n[0]
    }
    return '–'
   })
  }
`;

const avatarHelper = String.raw`
  const profileImgRe=/https:\/\/pbs\.twimg\.com\/profile_images\/[^\s"')]+/g
  function readAvatars(card,limit){
   const urls=new Set()
   for(const img of card.querySelectorAll('img[src^="https://pbs.twimg.com/profile_images/"]')){
    if(img.src)urls.add(img.src)
    if(urls.size>=limit)return Array.from(urls)
   }
   for(const el of card.querySelectorAll('[style*="profile_images"]')){
    const style=el.getAttribute('style')||''
    for(const m of style.matchAll(profileImgRe)){
     urls.add(m[0])
     if(urls.size>=limit)return Array.from(urls)
    }
   }
   return Array.from(urls)
  }
`;

const cardHelper = String.raw`
  const cardImgRe=/https:\/\/pbs\.twimg\.com\/(?:card_img|news_img)\/[^\s"')]+/
  const attrDomainRe=/^(?:([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+)から|From\s+([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+))$/i
  const bareDomainRe=/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i
  function inEl(el,container){return !!(container&&(el===container||container.contains(el)))}
  function inAny(el,list){return list.some(c=>inEl(el,c))}
  function containsAny(el,list){return list.some(c=>inEl(c,el))}
  function extractAttrDomain(text){
   const m=(text||'').trim().match(attrDomainRe)
   return m?(m[1]||m[2]||''):''
  }
  function isExternalAnchor(a){
   if(!a||a.tagName!=='A'||!a.href)return false
   if(!/^https?:$/i.test(a.protocol))return false
   const h=a.hostname.toLowerCase()
   return h!=='x.com'&&h!=='www.x.com'&&h!=='twitter.com'&&h!=='www.twitter.com'&&h!=='mobile.twitter.com'
  }
  function readCardImage(el){
   for(const img of el.querySelectorAll('img[src]')){
    const src=img.src||''
    if(/^https:\/\/pbs\.twimg\.com\/(?:card_img|news_img)\//i.test(src))return src
   }
   for(const node of el.querySelectorAll('[style*="card_img"],[style*="news_img"]')){
    const m=(node.getAttribute('style')||'').match(cardImgRe)
    if(m)return m[0]
   }
   for(const img of el.querySelectorAll('img[src^="https://pbs.twimg.com/"]')){
    const src=img.src||''
    if(!src.includes('/profile_images/')&&!src.includes('/media/'))return src
   }
   return ''
  }
  function hasInlineTextSibling(el){
   const parent=el.parentElement
   if(!parent)return false
   for(const node of parent.childNodes){
    if(node===el)continue
    if(node.nodeType===3&&(node.textContent||'').trim())return true
   }
   return false
  }
  function collectCardNodes(box,invalid){
   const nodes=[box]
   const primaryLinks=new Set(
    (box.tagName==='A'?[box]:Array.from(box.querySelectorAll('a[href]')))
     .filter(isExternalAnchor)
     .map(a=>a.href)
   )
   const hasCardImg=!!readCardImage(box)
   const hasSameLink=el=>{
    if(!el||!primaryLinks.size)return false
    if(el.tagName==='A'&&primaryLinks.has(el.href))return true
    return Array.from(el.querySelectorAll('a[href]')).some(a=>primaryLinks.has(a.href))
   }
   const isAttrNode=el=>{
    if(!el||invalid(el))return false
    const t=(el.innerText||'').trim()
    if(!t)return false
    if(extractAttrDomain(t))return true
    if(hasSameLink(el)&&bareDomainRe.test(t))return true
    return false
   }
   let cur=box
   for(let depth=0;depth<4&&cur;depth++){
    let next=cur.nextElementSibling
    let matched=false
    for(let step=0;step<2&&next&&!invalid(next);step++){
     if(isAttrNode(next)){
      nodes.push(next)
      matched=true
      break
     }
     if(hasSameLink(next)){
      nodes.push(next)
      matched=true
      next=next.nextElementSibling
      continue
     }
     if(hasCardImg&&!next.querySelector('article,[role="article"],[role="group"]')&&isAttrNode(next.nextElementSibling)){
      nodes.push(next,next.nextElementSibling)
      matched=true
      break
     }
     break
    }
    if(matched)break
    const parent=cur.parentElement
    if(!parent||invalid(parent))break
    if(parent.children.length===1&&(parent.innerText||'').trim()===(cur.innerText||'').trim()){
     cur=parent
     continue
    }
    break
   }
   return nodes
  }
  function findLinkCard(container,outerLink,quoteEl){
   const outerAvatar=container.querySelector('img[src^="https://pbs.twimg.com/profile_images/"],[style*="profile_images"]')
   const outerAuthor=container.querySelector('[data-testid="User-Name"],[data-testid="UserName"]')
   const outerTime=container.querySelector('time')
   const groups=Array.from(container.querySelectorAll('[role="group"]'))
   const outerGroup=groups[groups.length-1]||null
   const invalid=box=>!box||box===container||inEl(box,quoteEl)||inEl(quoteEl,box)||inEl(outerLink,box)||inEl(outerAvatar,box)||inEl(outerAuthor,box)||inEl(outerTime,box)||inEl(outerGroup,box)||!!box.querySelector('[data-testid="tweetText"]')

   let box=Array.from(container.querySelectorAll('[data-testid="card.wrapper"]')).find(el=>!invalid(el))||null

   if(!box){
    const imgNode=Array.from(container.querySelectorAll('img[src^="https://pbs.twimg.com/card_img/"],img[src^="https://pbs.twimg.com/news_img/"],[style*="pbs.twimg.com/card_img/"],[style*="pbs.twimg.com/news_img/"]'))
     .find(el=>!inEl(el,quoteEl)&&!inEl(el,outerAvatar))
    if(imgNode){
     const anchor=imgNode.closest('a[href]')
     if(anchor&&!invalid(anchor))box=anchor
     else{
      let node=imgNode.parentElement
      while(node&&node!==container){
       if(invalid(node))break
       box=node
       if(node.matches('[role="link"],a'))break
       if(node.parentElement&&!invalid(node.parentElement)&&node.parentElement.children.length>1&&(node.innerText||'').trim())break
       node=node.parentElement
      }
     }
    }
   }

   if(!box){
    const anchors=Array.from(container.querySelectorAll('a[href]')).filter(a=>
     isExternalAnchor(a)&&!invalid(a)&&!a.closest('[data-testid="tweetText"],button,[role="button"],[role="group"],[data-testid="User-Name"],[data-testid="UserName"]')
    )
    for(const a of anchors){
     const hasImg=!!readCardImage(a)
     const hasAttr=collectCardNodes(a,invalid).length>1
     const lines=(a.innerText||'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean)
     const looksSummary=!hasInlineTextSibling(a)&&lines.length>=2&&(
      bareDomainRe.test(lines[0])||
      bareDomainRe.test(lines[lines.length-1])||
      !!extractAttrDomain(lines[lines.length-1])||
      !!a.querySelector('svg')
     )
     if(hasImg||hasAttr||looksSummary){
      box=a
      break
     }
    }
   }

   if(!box)return {nodes:[],card:undefined}
   const nodes=collectCardNodes(box,invalid)
   const anchors=[]
   for(const n of nodes){
    if(n.tagName==='A'&&n.href)anchors.push(n)
    for(const a of n.querySelectorAll('a[href]'))anchors.push(a)
   }
   const validAnchors=anchors.filter(a=>a!==outerLink&&/^https?:$/i.test(a.protocol))
   const extAnchors=validAnchors.filter(isExternalAnchor)
   const pickUrl=list=>{
    for(const a of list){
     const titleAttr=(a.getAttribute('title')||'').trim()
     if(/^https?:\/\/(?!t\.co\/)/i.test(titleAttr))return titleAttr
    }
    const nonTco=list.find(a=>a.hostname.toLowerCase()!=='t.co')
    return (nonTco||list[0])?.href||''
   }
   const url=pickUrl(extAnchors)||pickUrl(validAnchors)
   let image=''
   for(const n of nodes){
    image=readCardImage(n)
    if(image)break
   }
   const rawLines=[]
   for(const n of nodes){
    for(const line of (n.innerText||'').split(/\r?\n/)){
     const t=line.trim()
     if(t&&t!=='·'&&t!=='・')rawLines.push(t)
    }
   }
   let domain=''
   const kept=[]
   for(const line of rawLines){
    const attr=extractAttrDomain(line)
    if(attr){
     domain=domain||attr
     continue
    }
    if(kept[kept.length-1]!==line)kept.push(line)
   }
   if(!domain&&kept.length>=2&&bareDomainRe.test(kept[0]))domain=kept.shift()
   else if(!domain&&kept.length>=2&&bareDomainRe.test(kept[kept.length-1]))domain=kept.pop()
   let title=kept[0]||''
   const description=kept.slice(1).join(' ').trim()
   if(!title){
    for(const n of nodes){
     const alt=(n.querySelector('img[alt]')?.getAttribute('alt')||'').trim()
     if(alt&&!/^(?:Image|画像|Embedded image)$/i.test(alt)){title=alt;break}
    }
   }
   if(!domain&&url){
    try{
     const host=new URL(url).hostname.replace(/^www\./i,'')
     if(host.toLowerCase()!=='t.co')domain=host
    }catch{}
   }
   if(!url&&!title&&!image)return {nodes,card:undefined}
   return {
    nodes,
    card:{
     url:url||undefined,
     title:title?title.slice(0,300):undefined,
     description:description&&description!==title?description.slice(0,400):undefined,
     domain:domain?domain.slice(0,120):undefined,
     image:image||undefined,
    }
   }
  }
  function stripSkippedLines(allLines,skips){
   let lines=allLines
   const topSkips=skips.filter((el,i)=>el&&!skips.some((o,j)=>i!==j&&o&&o.contains(el)))
   for(const skipEl of topSkips){
    const skipLines=(skipEl.innerText||'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean)
    if(!skipLines.length||skipLines.length>lines.length)continue
    let removeStart=-1
    for(let i=lines.length-skipLines.length;i>=0;i--){
     let ok=true
     for(let j=0;j<skipLines.length;j++){
      if(lines[i+j]!==skipLines[j]){ok=false;break}
     }
     if(ok){removeStart=i;break}
    }
    if(removeStart>=0)lines=[...lines.slice(0,removeStart),...lines.slice(removeStart+skipLines.length)]
   }
   return lines
  }
`;

const SHOW_ORIGINAL_PATTERN =
  "^[·・\\s]*(?:原文を(?:表示|見る)|元の(?:ポスト|ツイート)を表示|(?:Show|View|See) original(?: (?:post|tweet))?)[·・\\s]*$";
const TRANSLATION_TOGGLE_PART =
  "(?:原文を(?:表示|見る)|元の(?:ポスト|ツイート)を表示|翻訳を(?:表示|見る|非表示)|翻訳する|(?:この)?(?:ポスト|ツイート)を翻訳|Grokで(?:(?:ポスト|ツイート)を)?翻訳|(?:Show|View|See) original(?: (?:post|tweet))?|(?:Show|View|See|Hide) translation|Translate(?: this)? (?:post|tweet)|Translate with Grok)";
const TRANSLATION_SOURCE_PART =
  "(?:(?:(?:Grok|Google)(?:による|により|によって|が)\\s*)?[^\\s。、！？·・（(]{1,20}(?:\\s*[（(][^）)]{1,16}[）)])?から(?:の)?(?:(?:Grok|Google)(?:による|により|によって|が))?(?:自動)?翻訳(?:済み)?(?:\\s*[（(](?:Grok|Google)[）)])?|(?:Grok|Google)(?:による|により|によって|が)翻訳(?:済み)?(?:\\s*[（(][^）)]{1,24}[）)])?|自動翻訳|(?:Auto(?:matically)?[-\\s]*)?Translated(?:\\s+from\\s+\\p{L}+(?:[-\\s]+\\p{L}+){0,2}(?:\\s*\\([\\p{L}\\s-]{1,20}\\))?(?:\\s+by\\s+(?:Grok|Google))?|\\s+by\\s+(?:Grok|Google)))";
const TRANSLATION_PART = `(?:${TRANSLATION_SOURCE_PART}|${TRANSLATION_TOGGLE_PART})`;
const TRANSLATION_LINE_PATTERN = `^[·・\\s]*${TRANSLATION_PART}(?:\\s*[·・]?\\s*${TRANSLATION_PART}){0,2}[·・\\s]*$`;
const ACCOUNT_LABEL_PATTERN =
  "^[·・\\s]*(?:(?:パロディ(?:[・、,\\s]*(?:または)?(?:解説|コメンタリー|ファン))*|解説|コメンタリー|ファン|自動化(?:された)?|自動|ボット|政府(?:機関|関連|関係者)?|政府[・、]公的機関|公的機関|公式|ビジネス|所属)の?\\s*アカウント|認証済み組織|(?:国営|政府系|公的資金による)メディア|@?[A-Za-z0-9_]{1,15}\\s*(?:による自動化|によって自動化されています)|(?:Parody(?:,\\s*commentary(?:,?\\s*(?:and|or)\\s*fan)?)?|Commentary|Fan|Automated|Government(?:-affiliated)?|Official|Business|Affiliate)\\s+account|Automated\\s+by\\s+@?[A-Za-z0-9_]{1,15}|(?:State-affiliated|Government-funded|Publicly funded)\\s+media)[·・\\s]*$";
const SHORT_ACCOUNT_LABEL_PATTERN =
  "^[·・\\s]*(?:パロディ(?:[・、,\\s]*(?:解説|コメンタリー|ファン))*|解説|コメンタリー|ファン|自動化|自動|政府機関|公式|Parody|Commentary|Fan|Automated|Government|Official)[·・\\s]*$";

const META_ZERO_WIDTH_RE = /[\u200B-\u200D\uFEFF\u00AD]/g;
const TRANSLATION_LINE_RE = new RegExp(TRANSLATION_LINE_PATTERN, "iu");
const ACCOUNT_LABEL_RE = new RegExp(ACCOUNT_LABEL_PATTERN, "iu");

function cleanMetaLine(raw: string) {
  return raw.replace(META_ZERO_WIDTH_RE, "").replace(/\s+/g, " ").trim();
}

export function isTranslationMetaLine(raw: string) {
  const text = cleanMetaLine(raw);
  return !!text && text.length <= 100 && TRANSLATION_LINE_RE.test(text);
}

export function isAccountLabelLine(raw: string) {
  const text = cleanMetaLine(raw);
  return !!text && text.length <= 60 && ACCOUNT_LABEL_RE.test(text);
}

// 画面から抽出した本文の先頭・末尾に混入したアカウントラベルや翻訳UI文字列を取り除く。
export function stripVisibleMetaLines(raw: string, stripLeadingAccountLabel = true) {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  while (lines.length) {
    const head = lines[0];
    if (
      head === "·" ||
      head === "・" ||
      isTranslationMetaLine(head) ||
      (stripLeadingAccountLabel && isAccountLabelLine(head))
    )
      lines.shift();
    else break;
  }
  while (lines.length) {
    const tail = lines[lines.length - 1];
    if (tail === "·" || tail === "・" || isTranslationMetaLine(tail)) lines.pop();
    else break;
  }
  return lines.join("\n");
}

// 自動翻訳された投稿に「原文を表示 / Show original」ボタンがある場合、表示切替だけを行って原文表示に戻す。
export const showOriginalScript = String.raw`(()=>{
 const root=document.querySelector('main,[role="main"]')
 if(!root)return {clicked:0}
 const zeroWidthRe=/[\u200B-\u200D\uFEFF\u00AD]/g
 const showOriginalRe=new RegExp(${JSON.stringify(SHOW_ORIGINAL_PATTERN)},'iu')
 const cards=Array.from(root.querySelectorAll('article,[role="article"],[data-testid="tweet"],[data-testid="cellInnerDiv"]'))
  .filter(c=>!c.closest('aside,[data-testid="sidebarColumn"]'))
 const scopes=cards.length?cards:[root]
 const seen=new Set()
 let clicked=0
 for(const scope of scopes){
  if(clicked>=60)break
  for(const el of scope.querySelectorAll('button,[role="button"]')){
   if(clicked>=60)break
   if(seen.has(el))continue
   seen.add(el)
   if(scope===root&&el.closest('aside,[data-testid="sidebarColumn"],nav,header,[role="tablist"]'))continue
   if(el.disabled||el.getAttribute('aria-disabled')==='true')continue
   if(el.hasAttribute('aria-haspopup')||el.hasAttribute('aria-expanded'))continue
   if(el.closest('a[href]'))continue
   if(el.querySelector('button,[role="button"]'))continue
   if(!el.getClientRects().length)continue
   const text=(el.innerText||el.textContent||'').replace(zeroWidthRe,'').replace(/\s+/g,' ').trim()
   if(!text||text.length>40)continue
   if(!showOriginalRe.test(text))continue
   el.click()
   clicked++
  }
 }
 return {clicked}
})()`;

const metaTextHelper = String.raw`
  const metaZeroWidthRe=/[\u200B-\u200D\uFEFF\u00AD]/g
  const translationLineRe=new RegExp(${JSON.stringify(TRANSLATION_LINE_PATTERN)},'iu')
  const accountLabelRe=new RegExp(${JSON.stringify(ACCOUNT_LABEL_PATTERN)},'iu')
  const shortAccountLabelRe=new RegExp(${JSON.stringify(SHORT_ACCOUNT_LABEL_PATTERN)},'iu')
  function cleanMetaLine(s){
   return (s||'').replace(metaZeroWidthRe,'').replace(/\s+/g,' ').trim()
  }
  function isTranslationMetaLine(s){
   const t=cleanMetaLine(s)
   return !!t&&t.length<=100&&translationLineRe.test(t)
  }
  function isAccountLabelLine(s){
   const t=cleanMetaLine(s)
   return !!t&&t.length<=60&&accountLabelRe.test(t)
  }
  function isShortAccountLabelLine(s){
   const t=cleanMetaLine(s)
   return !!t&&t.length<=30&&shortAccountLabelRe.test(t)
  }
  function findMetaSkips(container,skips){
   const list=[]
   for(const el of container.querySelectorAll('div,span,p,a,button,[role="button"]')){
    if(el===container||inAny(el,skips)||containsAny(el,skips))continue
    if(el.closest('[data-testid="tweetText"]'))continue
    if(el.querySelector('article,[role="article"],[data-testid="tweet"],[role="group"],time,img[src*="profile_images"],a[href*="/status/"]'))continue
    if(el.childElementCount>6)continue
    const text=cleanMetaLine(el.innerText||el.textContent)
    if(!text||text.length>100)continue
    const testId=el.getAttribute('data-testid')||''
    const isLabelAttr=/label|parody|automated|translat/i.test(testId)
    const isHelpLink=el.tagName==='A'&&/^https:\/\/help\.(?:x|twitter)\.com\//i.test(el.href||'')
    const hasIcon=!!el.querySelector('svg')
    if(isTranslationMetaLine(text)||isAccountLabelLine(text)){
     list.push(el)
     continue
    }
    if((isLabelAttr||isHelpLink||hasIcon)&&isShortAccountLabelLine(text)){
     list.push(el)
    }
   }
   return list.filter((el,i)=>!list.some((o,j)=>i!==j&&o.contains(el)))
  }
  function stripMetaLines(text,stripLeadingAccountLabel){
   const lines=(text||'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean)
   while(lines.length){
    const head=lines[0]
    if(head==='·'||head==='・'||isTranslationMetaLine(head)||(stripLeadingAccountLabel&&isAccountLabelLine(head)))lines.shift()
    else break
   }
   while(lines.length){
    const tail=lines[lines.length-1]
    if(tail==='·'||tail==='・'||isTranslationMetaLine(tail))lines.pop()
    else break
   }
   return lines.join('\n')
  }
`;

// ユーザーが開いたホーム・プロフィール内の表示済み投稿に限定し、クリックやスクロールは行わない。
export const visibleScript = String.raw`(()=>{
 ${statsHelper}
 ${avatarHelper}
 ${cardHelper}
 ${metaTextHelper}
 const dateToken='(?:(?:\\d{4}年)?\\d{1,2}月\\d{1,2}日|\\d+\\s*(?:秒前?|分前?|時間前?|日前?|[smhd])|[A-Za-z]{3}\\s+\\d{1,2}(?:,\\s*\\d{4})?)'
 const dateLine=new RegExp('^'+dateToken+'$','i')
 const dateStartRe=new RegExp('^'+dateToken+'(?=$|[\\s·・])','i')
 const dateAfterDotRe=new RegExp('[·・]\\s*('+dateToken+')\\s*$','i')
 const pinnedRe=/^(?:固定|固定済み|固定されたポスト|固定されたツイート|Pinned|Pinned post|Pinned Tweet)$/i
 const excludeSel='button,[role="button"],[role="group"],[data-testid="User-Name"],[data-testid="UserName"],[data-testid="socialContext"],time'
 function isAtHeaderLine(line,user){
  const lower=line.toLowerCase()
  const at='@'+user.toLowerCase()
  const idx=lower.indexOf(at)
  if(idx<0)return false
  const after=line.slice(idx+at.length)
  if(after&&!/^[\s·・]/.test(after))return false
  const rest=after.replace(/^[·・\s]+/,'').replace(dateStartRe,'').replace(/^[·・\s]+/,'').trim()
  return rest===''||isAccountLabelLine(rest)
 }
 function isHeaderLine(line,name,user){
  let rest=line.trim()
  if(!rest)return true
  if(isAtHeaderLine(rest,user))return true
  if(name&&rest.startsWith(name))rest=rest.slice(name.length).trim()
  const at='@'+user
  if(rest.toLowerCase().startsWith(at.toLowerCase())){
   const after=rest.slice(at.length)
   if(!after||/^[\s·・]/.test(after))rest=after.trim()
  }
  rest=rest.replace(/^[·・\s]+/,'').replace(dateStartRe,'').replace(/^[·・\s]+/,'').trim()
  return rest===''||isAccountLabelLine(rest)
 }
 function hasOtherStatusLink(el,outerId){
  return Array.from(el.querySelectorAll('a[href*="/status/"]')).some(a=>{
   if(a.origin!=='https://x.com')return false
   const m=a.pathname.match(/^\/([A-Za-z0-9_]{1,15})\/status\/(\d+)(?:\/|$)/)
   return !!(m&&m[2]!==outerId)
  })
 }
 function hasQuoteIdentity(el,outerId,outerAvatar,outerAuthor,outerTime){
  const hasSecondAvatar=Array.from(el.querySelectorAll('img[src^="https://pbs.twimg.com/profile_images/"],[style*="profile_images"]')).some(node=>node!==outerAvatar&&!inEl(outerAvatar,node))
  const hasSecondAuthor=Array.from(el.querySelectorAll('[data-testid="User-Name"],[data-testid="UserName"]')).some(u=>u!==outerAuthor)
  const textLines=(el.innerText||'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean)
  const hasHeaderHandle=textLines.slice(0,4).some(l=>/@[A-Za-z0-9_]{1,15}(?:$|\s|[·・])/.test(l))
  if(hasOtherStatusLink(el,outerId)&&(hasSecondAvatar||hasSecondAuthor||hasHeaderHandle))return true
  const hasSecondTime=Array.from(el.querySelectorAll('time')).some(t=>t!==outerTime)||textLines.slice(0,4).some(l=>dateLine.test(l)||new RegExp('[·・]\\s*'+dateToken,'i').test(l))
  return (hasSecondAvatar||hasSecondAuthor)&&hasSecondTime
 }
 function findQuoteEl(card,outerLink,outerId){
  const outerAvatar=card.querySelector('img[src^="https://pbs.twimg.com/profile_images/"],[style*="profile_images"]')
  const outerAuthor=card.querySelector('[data-testid="User-Name"],[data-testid="UserName"]')
  const outerTime=card.querySelector('time')
  const groups=Array.from(card.querySelectorAll('[role="group"]'))
  const outerGroup=groups[groups.length-1]||null
  const invalid=box=>!box||box===card||inEl(outerLink,box)||inEl(outerAvatar,box)||inEl(outerAuthor,box)||inEl(outerTime,box)||inEl(outerGroup,box)

  for(const nested of card.querySelectorAll('article,[role="article"],[data-testid="tweet"]')){
   if(!invalid(nested)&&hasQuoteIdentity(nested,outerId,outerAvatar,outerAuthor,outerTime))return nested
  }
  for(const box of card.querySelectorAll('[role="link"]')){
   if(!invalid(box)&&hasQuoteIdentity(box,outerId,outerAvatar,outerAuthor,outerTime))return box
  }
  // 同一ユーザーの自己引用を含め、外側とは別のステータスIDリンクから引用枠を特定する。
  const otherLink=Array.from(card.querySelectorAll('a[href*="/status/"]')).find(a=>{
   if(a===outerLink||a.origin!=='https://x.com')return false
   const m=a.pathname.match(/^\/([A-Za-z0-9_]{1,15})\/status\/(\d+)(?:\/|$)/)
   return !!(m&&m[2]!==outerId)
  })
  if(otherLink){
   let node=otherLink.parentElement
   let candidate=null
   while(node&&node!==card){
    if(invalid(node))break
    candidate=node
    if(node.matches('[role="link"],[role="article"],article'))break
    node=node.parentElement
   }
   if(candidate&&hasQuoteIdentity(candidate,outerId,outerAvatar,outerAuthor,outerTime))return candidate
  }
  return null
 }
 function readName(container,user,skips){
  const author=Array.from(container.querySelectorAll('[data-testid="User-Name"],[data-testid="UserName"]')).find(el=>!inAny(el,skips))
  if(author){
   const first=(author.innerText||'').split('\n').map(s=>s.trim()).find(s=>s&&!s.startsWith('@')&&!isAccountLabelLine(s))
   if(first)return first
  }
  const link=Array.from(container.querySelectorAll('a')).find(a=>!inAny(a,skips)&&a.pathname.toLowerCase()==='/'+user.toLowerCase()&&a.innerText.trim()&&!a.innerText.trim().startsWith('@'))
  if(link){
   const first=(link.innerText||'').split('\n').map(s=>s.trim()).find(s=>s&&!s.startsWith('@')&&!isAccountLabelLine(s))
   if(first)return first
  }
  // a[href="/user"] が無い引用カード等では、先頭付近の @ID 行やその直前テキストから表示名を補完する。
  const rawLines=(container.innerText||'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean).slice(0,6)
  const at='@'+user.toLowerCase()
  const atIdx=rawLines.findIndex(l=>isAtHeaderLine(l,user))
  if(atIdx>=0){
   const beforeAt=rawLines[atIdx].slice(0,rawLines[atIdx].toLowerCase().indexOf(at)).trim()
   if(beforeAt&&!isAccountLabelLine(beforeAt))return beforeAt
   for(let i=atIdx-1;i>=0;i--){
    const prev=rawLines[i]
    if(prev&&!prev.startsWith('@')&&!pinnedRe.test(prev)&&!isAccountLabelLine(prev)&&!/(?:リポスト|リツイート|reposted|retweeted)/i.test(prev))return prev
   }
  }
  return user
 }
 function readBody(container,name,user,skips,cardDomain){
  const tweetText=Array.from(container.querySelectorAll('[data-testid="tweetText"]')).find(el=>!inAny(el,skips))
  if(tweetText)return (tweetText.innerText||'').trim()
  const metaSkips=findMetaSkips(container,skips)
  const allSkips=[...skips,...metaSkips]
  const valid=el=>!inAny(el,allSkips)&&!containsAny(el,skips)&&!el.closest(excludeSel)&&!el.querySelector('time,[role="group"],img[src*="profile_images"],a[href*="/status/"]')
  const langEls=Array.from(container.querySelectorAll('[lang]')).filter(valid)
  const langTexts=langEls
   .filter(el=>!langEls.some(other=>other!==el&&other.contains(el)))
   .map(el=>stripMetaLines((el.innerText||'').trim(),true))
   .filter(Boolean)
  if(langTexts.length){
   const filtered=langTexts.filter(t=>!isHeaderLine(t,name,user))
   if(filtered.length)return filtered.join('\n')
  }
  const pEls=Array.from(container.querySelectorAll('p')).filter(valid)
  const pTexts=pEls
   .filter(el=>!pEls.some(other=>other!==el&&other.contains(el)))
   .map(el=>stripMetaLines((el.innerText||'').trim(),true))
   .filter(Boolean)
  if(pTexts.length){
   const filtered=pTexts.filter(t=>!isHeaderLine(t,name,user))
   if(filtered.length)return filtered.join('\n')
  }
  // 明示的な本文要素がない場合は、引用枠・埋め込みカード・アカウントラベル・翻訳UI・投稿者・日時・反応数・ボタンを除いた本文行のみを抽出する。
  const ignored=new Set()
  for(const el of [...Array.from(container.querySelectorAll(excludeSel)),...metaSkips]){
   if(inAny(el,skips))continue
   for(const line of (el.innerText||'').split(/\r?\n/)){
    const t=line.trim()
    if(t)ignored.add(t)
   }
  }
  const allLines=(container.innerText||'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean)
  const translationSkips=metaSkips.filter(el=>isTranslationMetaLine(el.innerText||el.textContent))
  // 自己引用でも外側の投稿者行を誤って削らないよう、除外要素の連続行ブロックを末尾側から探して除外する。
  const lines=stripSkippedLines(allLines,[...skips,...translationSkips])
  // 先頭付近に @user のヘッダ行がある場合は、その行以前（表示名・バッジ等）をまとめてヘッダとして飛ばす。
  let startIdx=0
  const headerAtIdx=lines.slice(0,6).findIndex(l=>isAtHeaderLine(l,user))
  if(headerAtIdx>=0)startIdx=headerAtIdx+1
  const cleaned=[]
  let started=false
  for(let i=startIdx;i<lines.length;i++){
   const line=lines[i]
   if(!started){
    if(
     line==='·'||
     line==='・'||
     isHeaderLine(line,name,user)||
     pinnedRe.test(line)||
     isAccountLabelLine(line)||
     isTranslationMetaLine(line)||
     /^(返信先[:：]|Replying to|固定|Pinned|広告|プロモーション|Ad|Promoted|Sponsored)/i.test(line)||
     /(?:リポスト|リツイート|reposted|retweeted)/i.test(line)||
     ignored.has(line)
    )continue
    started=true
   }
   cleaned.push(line)
  }
  while(cleaned.length){
   const tail=cleaned[cleaned.length-1]
   if(
    tail==='·'||
    tail==='・'||
    /^[0-9]+(?:[.,][0-9]+)*[KMB万億]?$/i.test(tail)||
    /^[0-9]+(?:[.,][0-9]+)*[KMB万億]?\s*(?:件の)?(?:表示|返信|リポスト|いいね|views?|replies|reposts?|likes?)$/i.test(tail)||
    isTranslationMetaLine(tail)||
    /^(さらに表示|Show more|広告|プロモーション|Ad|Promoted|Sponsored)$/i.test(tail)||
    (cardDomain&&extractAttrDomain(tail).toLowerCase()===cardDomain.toLowerCase())||
    ignored.has(tail)
   )cleaned.pop()
   else break
  }
  return cleaned.join('\n').replace(/\s*(?:さらに表示|Show more)\s*$/i,'').trim()
 }
 function readTime(container,statusLink,skips){
  const t=Array.from(container.querySelectorAll('time')).find(el=>!inAny(el,skips))
  const timeAttr=t?.getAttribute('datetime')||''
  if(timeAttr)return timeAttr
  const linkDate=(statusLink?.innerText||'').trim()
  if(dateLine.test(linkDate))return linkDate
  const lines=(container.innerText||'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean).slice(0,6)
  for(const l of lines){
   if(dateLine.test(l))return l
   const m=l.match(dateAfterDotRe)
   if(m)return m[1]
  }
  return ''
 }
 function readQuote(quoteEl,outerId){
  if(!quoteEl)return undefined
  const qLink=Array.from(quoteEl.querySelectorAll('a[href*="/status/"]')).find(a=>a.origin==='https://x.com'&&/^\/([A-Za-z0-9_]{1,15})\/status\/(\d+)(?:\/|$)/.test(a.pathname))
  const qMatch=qLink?.pathname.match(/^\/([A-Za-z0-9_]{1,15})\/status\/(\d+)(?:\/|$)/)
  const qLines=(quoteEl.innerText||'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean)
  const handleMatch=qLines.slice(0,6).map(l=>l.match(/@([A-Za-z0-9_]{1,15})(?:$|\s|[·・])/)?.[1]).find(Boolean)
  const qUser=qMatch?.[1]||handleMatch||''
  if(!qUser)return undefined
  const qCardInfo=findLinkCard(quoteEl,qLink,null)
  const qSkips=qCardInfo.nodes
  const qName=readName(quoteEl,qUser,qSkips)
  const qPhotos=Array.from(quoteEl.querySelectorAll('img[src^="https://pbs.twimg.com/media/"]')).filter(img=>!inAny(img,qSkips)).slice(0,4).map(img=>img.src)
  const qBody=readBody(quoteEl,qName,qUser,qSkips,qCardInfo.card?.domain||'')
  if(!qBody&&!qPhotos.length&&!qCardInfo.card)return undefined
  return {
   id:qMatch?.[2]||outerId,
   user:qUser,
   name:qName||qUser,
   text:qBody.slice(0,10000),
   time:readTime(quoteEl,qLink,qSkips),
   avatar:readAvatars(quoteEl,1)[0],
   photos:qPhotos,
   card:qCardInfo.card,
  }
 }
 const root=document.querySelector('main,[role="main"]')||document.body
 const selected=root.querySelector('[role="tab"][aria-selected="true"],[role="tab"][data-state="active"],[role="tablist"] [aria-current="page"]')
 const zeroWidthRe=/[\u200B-\u200D\uFEFF\u00AD]/g
 const adLabelRe=/^(?:[·・]\s*)?(?:広告|プロモーション|スポンサー|Ad|Promoted|Sponsored)(?:\s*[·・])?$/i
 const adFromDomainRe=/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+からの広告|Ads?\s+from\s+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+)$/i
 const adPromotedByRe=/^(?:.+によるプロモーション|プロモーション[:：]\s*.+|[^。、！？\s]{1,40}からの広告|(?:Promoted|Sponsored|Ad)\s+by\s+.+|Ads?\s+from\s+\S+)$/i
 const adAriaRe=/^(?:広告|広告について|この広告について|この広告が表示される理由|プロモーション|Ad|Ads?|About this ad|Why this ad\??|Promoted(?: Post| Tweet)?|Sponsored)$/i
 const adInfoHrefRe=/^https:\/\/(?:(?:www\.)?(?:x|twitter)\.com\/i\/ads(?:\/|$|\?)|help\.(?:x|twitter)\.com\/(?:[^/]+\/)?using-(?:x|twitter)\/promoted-ads(?:\/|$|\?)|(?:ads|business)\.(?:x|twitter)\.com(?:\/|$|\?))/i
 function cleanAdText(s){
  return (s||'').replace(zeroWidthRe,'').replace(/\s+/g,' ').trim()
 }
 function hasAdAttributionLine(raw){
  if(!raw)return false
  for(const part of String(raw).split(/\r?\n/)){
   const line=cleanAdText(part)
   if(!line||line.length>80)continue
   if(adFromDomainRe.test(line)||adPromotedByRe.test(line))return true
  }
  return false
 }
 function isAtAdHeader(text,user){
  const lower=text.toLowerCase()
  const at='@'+user.toLowerCase()
  const idx=lower.indexOf(at)
  if(idx<0)return false
  const after=text.slice(idx+at.length)
  if(!after||!/^[\s·・]/.test(after))return false
  const rest=after.replace(/^[\s·・]+/,'').trim()
  return adLabelRe.test(rest)
 }
 function findSingleCardScope(card){
  let scope=card
  let parent=card.parentElement
  for(let depth=0;depth<2&&parent&&parent!==root;depth++,parent=parent.parentElement){
   const otherArticle=Array.from(parent.querySelectorAll('article,[role="article"],[data-testid="tweet"]'))
    .some(el=>!inEl(el,card)&&!inEl(card,el))
   if(otherArticle)break
   const otherStatus=Array.from(parent.querySelectorAll('a[href*="/status/"]'))
    .some(a=>!inEl(a,card))
   if(otherStatus)break
   scope=parent
  }
  return scope
 }
 function isAdCard(card,user,quoteEl,cardInfo){
  const quoteSkips=quoteEl?[quoteEl]:[]
  const linkCardNodes=cardInfo?.nodes||[]
  const skips=[...quoteSkips,...linkCardNodes]
  if(card.closest('[data-testid="placementTracking"],[data-testid="promotedIndicator"]'))return true
  const scope=findSingleCardScope(card)
  if(scope!==card&&scope.matches('[data-testid="placementTracking"],[data-testid="promotedIndicator"]'))return true
  for(const marker of scope.querySelectorAll('[data-testid="placementTracking"],[data-testid="promotedIndicator"],[data-testid*="promoted" i]')){
   if(!inAny(marker,quoteSkips))return true
  }
  // 自身のリンクカード内にある「example.comからの広告 / Ad from example.com」等の広告帰属表記を検査する。
  if(cardInfo?.card){
   if(hasAdAttributionLine(cardInfo.card.description)||hasAdAttributionLine(cardInfo.card.title)||hasAdAttributionLine(cardInfo.card.domain))return true
  }
  for(const node of linkCardNodes){
   if(inAny(node,quoteSkips))continue
   if(hasAdAttributionLine(typeof node.innerText==='string'?node.innerText:node.textContent))return true
   const cardEls=[node,...Array.from(node.querySelectorAll('span,div,p,a,button,[role="button"],svg,img'))]
   for(const el of cardEls){
    if(inAny(el,quoteSkips))continue
    if(el.tagName==='A'&&el.href&&adInfoHrefRe.test(el.href))return true
    const aria=cleanAdText(el.getAttribute('aria-label')||el.getAttribute('title')||el.getAttribute('alt')||'')
    if(aria&&adAriaRe.test(aria))return true
   }
  }
  // カード内の本文要素だけを特定する（html[lang] 等の祖先要素に誤一致させない）。
  const bodyEls=[]
  for(const el of card.querySelectorAll('[data-testid="tweetText"]')){
   if(!inAny(el,skips))bodyEls.push(el)
  }
  const isPureBody=el=>el!==card&&!inAny(el,skips)&&!containsAny(el,skips)&&!el.closest(excludeSel)&&!el.querySelector('time,[role="group"],img[src*="profile_images"],a[href*="/status/"]')
  if(!bodyEls.length){
   for(const el of card.querySelectorAll('[lang]')){
    if(isPureBody(el))bodyEls.push(el)
   }
  }
  if(!bodyEls.length){
   const pCandidates=Array.from(card.querySelectorAll('p')).filter(isPureBody)
   const nonAdP=pCandidates.filter(el=>{
    const t=cleanAdText(typeof el.innerText==='string'?el.innerText:el.textContent)
    return t&&!adLabelRe.test(t)&&!adFromDomainRe.test(t)&&!adPromotedByRe.test(t)
   })
   if(nonAdP.length)bodyEls.push(...nonAdP)
   else if(pCandidates.length===1&&card.querySelector('time'))bodyEls.push(pCandidates[0])
  }
  // 表示名が「広告」「Ad」の一般ユーザーによる誤検知を防ぐため、投稿者名・プロフィールリンク領域を除外する。
  const userLower='/'+user.toLowerCase()
  const authorEls=[]
  for(const el of card.querySelectorAll('[data-testid="User-Name"],[data-testid="UserName"]')){
   if(!inAny(el,skips))authorEls.push(el)
  }
  for(const a of card.querySelectorAll('a[href]')){
   if(inAny(a,skips))continue
   if(a.origin==='https://x.com'&&a.pathname.toLowerCase()===userLower)authorEls.push(a)
  }
  const ignoredContainers=[...skips,...bodyEls,...authorEls]
  const groupEls=Array.from(card.querySelectorAll('[role="group"]')).filter(el=>!inAny(el,skips))
  for(const el of scope.querySelectorAll('span,div,p,a,button,[role="button"],svg,img')){
   if(el===scope||el===card)continue
   if(inAny(el,ignoredContainers)||containsAny(el,skips)||containsAny(el,bodyEls)||containsAny(el,groupEls))continue
   if(containsAny(el,authorEls)){
    const text=cleanAdText(typeof el.innerText==='string'?el.innerText:el.textContent)
    if(text&&text.length<=80&&isAtAdHeader(text,user))return true
    continue
   }
   if(el.tagName==='A'&&el.href&&adInfoHrefRe.test(el.href))return true
   const aria=cleanAdText(el.getAttribute('aria-label')||el.getAttribute('title')||el.getAttribute('alt')||'')
   if(aria&&adAriaRe.test(aria))return true
   if(el.tagName==='IMG')continue
   if(el.tagName==='SVG'||el.tagName==='svg'){
    const svgTitle=cleanAdText(el.querySelector('title')?.textContent||'')
    if(svgTitle&&adAriaRe.test(svgTitle))return true
    continue
   }
   if(el.querySelector('article,[role="article"],[data-testid="tweet"],[role="group"],img[src*="profile_images"]'))continue
   if(el.childElementCount>12)continue
   const rawText=typeof el.innerText==='string'?el.innerText:el.textContent
   if(hasAdAttributionLine(rawText))return true
   const text=cleanAdText(rawText)
   if(!text||text.length>60)continue
   if(adLabelRe.test(text)||isAtAdHeader(text,user))return true
  }
  // ヘッダ行が投稿者領域と同一要素にまとまっている場合の @user · 広告 表記も検査する。
  for(const el of authorEls){
   const text=cleanAdText(typeof el.innerText==='string'?el.innerText:el.textContent)
   if(text&&text.length<=80&&isAtAdHeader(text,user))return true
  }
  return false
 }
 const links=Array.from(root.querySelectorAll('a[href*="/status/"]'))
 const cards=new Set()
 const rows=[]
 const cardNodes=[]
 for(const link of links){
  const match=link.pathname.match(/^\/([A-Za-z0-9_]{1,15})\/status\/(\d+)\/?$/)
  if(!match||link.origin!=='https://x.com'||!link.getClientRects().length)continue
  if(link.closest('aside,[data-testid="sidebarColumn"]'))continue
  let card=link.closest('article,[role="article"],[data-testid="tweet"],[data-testid="cellInnerDiv"]')
  while(card?.parentElement){
   const outer=card.parentElement.closest('article,[role="article"],[data-testid="tweet"]')
   if(!outer||outer===root)break
   card=outer
  }
  if(!card){
   let parent=link.parentElement
   for(let level=0;parent&&parent!==root&&level<10;level++,parent=parent.parentElement){
    if(parent.querySelectorAll('time').length>1)break
    if(parent.querySelector('[data-testid="tweetText"],[lang],p')&&parent.innerText.includes('@'+match[1])){card=parent;break}
   }
  }
  if(!card||cards.has(card))continue
  cards.add(card)
  const quoteEl=findQuoteEl(card,link,match[2])
  const cardInfo=findLinkCard(card,link,quoteEl)
  const skips=[quoteEl,...cardInfo.nodes].filter(Boolean)
  const photos=Array.from(card.querySelectorAll('img[src^="https://pbs.twimg.com/media/"]')).filter(img=>!inAny(img,skips)).slice(0,4).map(img=>img.src)
  const name=readName(card,match[1],skips)
  const body=readBody(card,name,match[1],skips,cardInfo.card?.domain||'')
  const quote=readQuote(quoteEl,match[2])
  if(!body&&!photos.length&&!quote&&!cardInfo.card)continue
  const stats=readStats(card)
  const time=readTime(card,link,skips)
  const cardLines=stripSkippedLines((card.innerText||'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean),skips)
  const replyLine=cardLines.slice(0,8).find(l=>/^(返信先[:：]|Replying to)/i.test(l))||''
  const reply=replyLine.match(/@([A-Za-z0-9_]{1,15})/)?.[1]||''
  const pinned=!!Array.from(card.querySelectorAll('[data-testid="socialContext"],span,div')).find(el=>!inAny(el,skips)&&!el.closest('[data-testid="tweetText"]')&&el.childElementCount===0&&pinnedRe.test((el.innerText||'').trim()))
  const ad=isAdCard(card,match[1],quoteEl,cardInfo)
  const avatar=readAvatars(card,1)[0]
  cardNodes.push(card)
  rows.push({ad,pinned,stats,id:match[2],user:match[1],name:name||match[1],text:body.slice(0,30000),time,...(reply?{reply}:{}),avatar,photos,quote,card:cardInfo.card})
  if(rows.length>=60)break
 }
 // ポスト詳細ページでは「もっと見つける」「さらに見つける」「関連するポスト」等の区切り以降を関連投稿として識別する。
 const focalMatch=location.pathname.match(/\/status\/(\d+)(?:\/|$)/)
 if(focalMatch){
  const focalId=focalMatch[1]
  const isAfter=(a,b)=>{
   if(!a||!b||a===b)return false
   const ra=a.getBoundingClientRect()
   const rb=b.getBoundingClientRect()
   if((ra.width||ra.height)&&(rb.width||rb.height)&&Math.abs(rb.top-ra.top)>1)return rb.top>ra.top
   return !!(a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING)
  }
  const topOf=el=>{
   const r=el.getBoundingClientRect()
   return (r.width||r.height)?r.top:Number.NaN
  }
  // 仮想リストでDOM順と表示順が前後する場合に備え、画面上の縦位置順に揃える。
  const ordered=rows.map((row,idx)=>({row,card:cardNodes[idx],top:topOf(cardNodes[idx]),idx}))
  ordered.sort((a,b)=>(Number.isFinite(a.top)&&Number.isFinite(b.top)&&Math.abs(a.top-b.top)>1)?a.top-b.top:a.idx-b.idx)
  const focalEntry=ordered.find(x=>x.row.id===focalId)||null
  const focalCard=focalEntry?.card||null
  const relatedExactRe=/^(?:さらに見つける|もっと見つける|もっと探す|関連するポスト|関連ポスト|関連するツイート|関連ツイート|その他のポスト|おすすめのポスト|X全体から|Discover more|Related posts?|More posts?|Related tweets?|More to explore|More from X|Sourced from across X)$/i
  const relatedHeadingRe=/(?:さらに見つける|もっと見つける|関連|おすすめ|Discover|Related|More posts?|More to explore)/i
  const inTweetCard=el=>cardNodes.some(c=>c===el||c.contains(el))
  const boundaries=[]
  const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT)
  let node=walker.nextNode()
  while(node){
   const text=(node.nodeValue||'').trim()
   if(text&&text.length<=60){
    const el=node.parentElement
    if(el&&!inTweetCard(el)&&el.getClientRects().length){
     const isHeading=!!el.closest('h1,h2,h3,h4,[role="heading"]')
     if(relatedExactRe.test(text)||(isHeading&&relatedHeadingRe.test(text))){
      if(!focalCard||isAfter(focalCard,el))boundaries.push(el)
     }
    }
   }
   node=walker.nextNode()
  }
  for(const el of root.querySelectorAll('h1,h2,h3,h4,[role="heading"],p,span,div')){
   if(inTweetCard(el)||el.querySelector('article,[role="article"],[data-testid="tweet"]')||!el.getClientRects().length)continue
   const isHeading=el.matches('h1,h2,h3,h4,[role="heading"]')
   if(!isHeading&&el.childElementCount>3)continue
   const text=(el.innerText||'').trim().replace(/\s+/g,' ')
   if(!text||text.length>60)continue
   if(relatedExactRe.test(text)||(isHeading&&relatedHeadingRe.test(text))){
    if(!focalCard||isAfter(focalCard,el))boundaries.push(el)
   }
  }
  let relatedBoundary=null
  for(const el of boundaries){
   if(!relatedBoundary||isAfter(el,relatedBoundary))relatedBoundary=el
  }
  rows.length=0
  for(const item of ordered){
   if(relatedBoundary&&item.row.id!==focalId&&isAfter(relatedBoundary,item.card)){
    item.row.related=true
   }
   rows.push(item.row)
  }
 }
 return {selected:selected?.innerText.trim()||'',rows,links:links.length,articles:root.querySelectorAll('article,[role="article"]').length}
})()`;

const DATE_LINE =
  /^(?:(?:\d{4}年)?\d{1,2}月\d{1,2}日|\d+\s*(?:秒前?|分前?|時間前?|日前?|[smhd])|[A-Za-z]{3}\s+\d{1,2}(?:,\s*\d{4})?)$/i;
const TRAILING_DATE =
  /\s*[·・]\s*(?:(?:\d{4}年)?\d{1,2}月\d{1,2}日|\d+\s*(?:秒前?|分前?|時間前?|日前?|[smhd])|[A-Za-z]{3}\s+\d{1,2}(?:,\s*\d{4})?)?\s*$/i;
const CONTINUATION_JA = /^(?:さん(?:と他\d+人)?(?:に|が|の)|と他\d+人(?:に|が)|にフォローされました|があなたをフォロー|があなたの|がリポスト|がリツイート|がいいね)/;
const CONTINUATION_EN = /^(?:and \d+ others?\b|followed you\b|liked your\b|reposted your\b|retweeted your\b)/i;

// 要素分割により改行された通知見出しを1文に繋ぎ、見出し末尾の重複した日時表記を取り除く。
export function normalizeNoticeText(raw: string) {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (!lines.length) return "";
  let heading = lines.shift() ?? "";
  while (lines.length) {
    const next = lines[0];
    if (CONTINUATION_JA.test(next)) heading += lines.shift();
    else if (CONTINUATION_EN.test(next)) heading += ` ${lines.shift()}`;
    else break;
  }
  heading = heading.replace(TRAILING_DATE, "").trim();
  while (lines.length && (lines[0] === "·" || lines[0] === "・" || DATE_LINE.test(lines[0]))) {
    lines.shift();
  }
  return [heading, ...lines].filter(Boolean).join("\n");
}

// ユーザーが開いた通知画面から、返信・メンション投稿とアクション通知を区別して読み取る。
export const notificationScript = String.raw`(()=>{
 ${statsHelper}
 ${avatarHelper}
 ${cardHelper}
 ${metaTextHelper}
 const main=document.querySelector('main,[role="main"]')
 if(!main)return {empty:false,items:[]}
 const empty=!!main.querySelector('[data-testid="emptyState"]')
 const rawCards=Array.from(main.querySelectorAll('article,[role="article"],[data-testid="notification"]'))
  .filter(n=>!n.parentElement?.closest('article,[role="article"],[data-testid="notification"]'))
 const actionHeading=/(いいねしました|リポストしました|リツイートしました|フォローされました|フォローしました|があなたをフォロー|liked your|reposted your|retweeted your|followed you|新しいログイン|new login)/i
 const dateLine=/^(\d{4}年)?\d{1,2}月\d{1,2}日$|^\d+\s*(秒前?|分前?|時間前?|日前?|[smhd])$|^[A-Za-z]{3}\s+\d{1,2}(?:,\s*\d{4})?$/i
 const items=[]
 for(const card of rawCards.slice(0,50)){
  const fullText=(card.innerText||'').trim()
  if(!fullText)continue
  const lines=fullText.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)
  const isActionCard=card.matches('[data-testid="notification"]')||actionHeading.test(lines.slice(0,2).join(''))
  const statusLinks=Array.from(card.querySelectorAll('a[href*="/status/"]'))
  const statusEntry=statusLinks.map(a=>({a,m:a.pathname.match(/^\/([A-Za-z0-9_]{1,15})\/status\/(\d+)\/?$/)})).find(x=>x.m&&x.a.origin==='https://x.com')
  const avatars=readAvatars(card,8)
  const avatar=avatars[0]
  const photos=Array.from(card.querySelectorAll('img[src^="https://pbs.twimg.com/media/"]')).slice(0,4).map(img=>img.src)
  const hasTweetSignals=card.matches('[data-testid="tweet"]')||
   !!card.querySelector('[data-testid="tweetText"],[data-testid="User-Name"],[data-testid="UserName"],[role="group"]')||
   (statusEntry && fullText.includes('@'+statusEntry.m[1]) && (!!card.querySelector('[lang]') || card.querySelectorAll('button[aria-label]').length>=2))
  if(!isActionCard && statusEntry && hasTweetSignals){
   const user=statusEntry.m[1]
   const id=statusEntry.m[2]
   const authorEl=card.querySelector('[data-testid="User-Name"],[data-testid="UserName"]')
   const nameFromLink=Array.from(card.querySelectorAll('a[href]'))
    .find(a=>a.pathname.toLowerCase()==='/'+user.toLowerCase()&&a.innerText.trim()&&!a.innerText.trim().startsWith('@'))
    ?.innerText.split('\n')[0]?.trim()
   const name=(authorEl?.innerText.split('\n')[0]||nameFromLink||lines[0]||user).trim()
   const replyLine=lines.find(l=>/^(返信先[:：]|Replying to)/i.test(l))||''
   const reply=replyLine.match(/@([A-Za-z0-9_]{1,15})/)?.[1]||''
   const timeAttr=card.querySelector('time')?.getAttribute('datetime')||''
   const linkDate=statusLinks.map(a=>(a.innerText||'').trim()).find(t=>dateLine.test(t))||''
   const lineDate=lines.slice(0,5).find(l=>dateLine.test(l))||''
   const time=timeAttr||linkDate||lineDate
   const cardInfo=findLinkCard(card,statusEntry.a,null)
   const cardSkips=cardInfo.nodes
   const metaSkips=findMetaSkips(card,cardSkips)
   const allSkips=[...cardSkips,...metaSkips]
   const tweetTextEl=card.querySelector('[data-testid="tweetText"]')
   const validLang=el=>!inAny(el,allSkips)&&!containsAny(el,cardSkips)&&!el.closest('button,[role="button"],[data-testid="User-Name"],[data-testid="UserName"]')
   const langEls=Array.from(card.querySelectorAll('[lang]')).filter(validLang)
   const langTexts=langEls
    .filter(el=>!langEls.some(other=>other!==el&&other.contains(el)))
    .map(el=>stripMetaLines((el.innerText||'').trim(),true))
    .filter(Boolean)
   let body=''
   if(tweetTextEl){
    body=tweetTextEl.innerText.trim()
   }else if(langTexts.length){
    body=langTexts.join('\n')
   }else{
    const ignored=new Set()
    for(const el of [...Array.from(card.querySelectorAll('button,[role="button"],[role="group"],[data-testid="User-Name"],[data-testid="UserName"],[data-testid="socialContext"],time')),...metaSkips]){
     if(inAny(el,cardSkips))continue
     for(const line of (el.innerText||'').split(/\r?\n/)){
      const t=line.trim()
      if(t)ignored.add(t)
     }
    }
    const translationSkips=metaSkips.filter(el=>isTranslationMetaLine(el.innerText||el.textContent))
    const cleaned=stripSkippedLines([...lines],[...cardSkips,...translationSkips])
    while(cleaned.length){
     const head=cleaned[0]
     if(head===name||head.toLowerCase()==='@'+user.toLowerCase()||head==='·'||head==='・'||dateLine.test(head)||isAccountLabelLine(head)||isTranslationMetaLine(head)||/^(返信先[:：]|Replying to)/i.test(head)||ignored.has(head))cleaned.shift()
     else break
    }
    while(cleaned.length){
     const tail=cleaned[cleaned.length-1]
     if(tail==='·'||tail==='・'||/^[0-9]+(?:[.,][0-9]+)*[KMB万億]?$/i.test(tail)||isTranslationMetaLine(tail)||/^(さらに表示|Show more)$/i.test(tail)||ignored.has(tail))cleaned.pop()
     else break
    }
    body=cleaned.join('\n')
   }
   body=body.replace(/\s*(?:さらに表示|Show more)\s*$/i,'').trim()
   if(body||photos.length||cardInfo.card){
    items.push({kind:'post',id,user,name:name||user,text:body.slice(0,30000),time,reply,avatar,photos,stats:readStats(card),card:cardInfo.card})
    continue
   }
  }
  const time=card.querySelector('time')?.getAttribute('datetime')||lines.slice(0,5).find(l=>dateLine.test(l))||''
  items.push({
   kind:'notice',
   text:fullText.slice(0,2000),
   time,
   avatar,
   avatars,
   link:statusEntry?'https://x.com/'+statusEntry.m[1]+'/status/'+statusEntry.m[2]:undefined
  })
 }
 return {empty,items}
})()`;

const cardRowSchema = z.object({
  url: z.string().optional(),
  title: z.string().optional(),
  description: z.string().optional(),
  domain: z.string().optional(),
  image: z.string().optional(),
});

const quoteRowSchema = z.object({
  id: z.string().regex(/^\d+$/),
  user: handle,
  name: z.string(),
  text: z.string(),
  time: z.string(),
  avatar: z.string().optional(),
  photos: z.array(z.string()).max(4),
  card: cardRowSchema.optional(),
});

const rowSchema = quoteRowSchema.extend({
  reply: z.string().optional(),
  related: z.boolean().optional(),
  ad: z.boolean().optional(),
  pinned: z.boolean().optional(),
  stats: z.array(z.string().max(32)).length(4).optional(),
  quote: quoteRowSchema.optional(),
});

const data = z.object({
  selected: z.string(),
  links: z.number(),
  articles: z.number(),
  rows: z.array(rowSchema).max(60),
});

const notificationData = z.object({
  empty: z.boolean(),
  items: z
    .array(
      z.discriminatedUnion("kind", [
        rowSchema.extend({ kind: z.literal("post") }),
        z.object({
          kind: z.literal("notice"),
          text: z.string(),
          time: z.string(),
          avatar: z.string().optional(),
          avatars: z.array(z.string()).max(8).optional(),
          link: z.string().optional(),
        }),
      ]),
    )
    .max(50),
});

function toCard(raw: z.infer<typeof cardRowSchema> | undefined): LinkCard | undefined {
  if (!raw) return;
  const url = raw.url ? safeHttpURL(raw.url) : undefined;
  if (raw.url && !url) return;
  const image = raw.image ? mediaURL(raw.image) : undefined;
  const title = raw.title?.trim() || undefined;
  const description = raw.description?.trim() || undefined;
  const domain = raw.domain?.trim() || undefined;
  if (!url && !title && !image) return;
  if (!title && !description && !image && !domain) return;
  return {
    url,
    title: title?.slice(0, 300),
    description: description && description !== title ? description.slice(0, 400) : undefined,
    domain: domain?.slice(0, 120),
    image,
  };
}

export function visiblePosts(raw: unknown) {
  const page = data.parse(raw);
  const kind = /^(おすすめ|For you)$/i.test(page.selected)
    ? "おすすめ"
    : /^(フォロー中|Following)$/i.test(page.selected)
      ? "フォロー中"
      : /^(投稿|ポスト|Posts|Tweets)$/i.test(page.selected)
        ? "投稿"
        : undefined;
  const toQuote = (q: z.infer<typeof quoteRowSchema>): Post => ({
    visibleOnly: true,
    id: q.id,
    user: q.user,
    name: q.name,
    text: q.text,
    time: parseDisplayTime(q.time),
    avatar: mediaURL(q.avatar),
    media: q.photos.flatMap((v) => {
      const url = mediaURL(v);
      return url ? [{ url }] : [];
    }),
    card: toCard(q.card),
  });
  const relatedIds = new Set<string>();
  const posts: Post[] = page.rows.map((r) => {
    if (r.related) relatedIds.add(r.id);
    const reply = r.reply ? handle.safeParse(r.reply).data : undefined;
    const media = r.photos.flatMap((v) => {
      const url = mediaURL(v);
      return url ? [{ url }] : [];
    });
    const quote = r.quote ? toQuote(r.quote) : undefined;
    const card = toCard(r.card);
    return {
      visibleOnly: true,
      ad: r.ad,
      pinned: r.pinned || undefined,
      stats: r.stats,
      id: r.id,
      user: r.user,
      name: r.name,
      text: stripReplyPrefix(r.text, reply ?? "", !!(media.length || quote || card)),
      time: parseDisplayTime(r.time),
      reply,
      avatar: mediaURL(r.avatar),
      media,
      quote,
      card,
    };
  });
  return { kind, posts, relatedIds, links: page.links, articles: page.articles };
}

// ポスト詳細の画面表示は「親ポスト → 対象ポスト → 返信 → 関連する投稿」の順に並ぶため、
// 対象ポスト以降から返信間に差し込まれる広告と関連投稿を除いて取り出す。
export function slicePostDetailVisible(
  posts: Post[],
  focalId: string,
  relatedIds?: ReadonlySet<string>,
): { posts: Post[]; hasFocal: boolean } {
  const idx = posts.findIndex((p) => p.id === focalId);
  if (idx < 0) return { posts: [], hasFocal: false };
  const result: Post[] = [];
  for (const p of posts.slice(idx)) {
    if (p.id !== focalId && relatedIds?.has(p.id)) break;
    if (p.id !== focalId && p.ad) continue;
    result.push(p);
  }
  return { posts: result, hasFocal: true };
}

export function visibleNotifications(raw: unknown, now = Date.now()) {
  const page = notificationData.parse(raw);
  const posts: Post[] = [];
  for (const item of page.items) {
    if (item.kind === "post") {
      posts.push({
        visibleOnly: true,
        id: item.id,
        user: item.user,
        name: item.name,
        text: item.text,
        time: parseDisplayTime(item.time, now),
        reply: handle.safeParse(item.reply).data ?? "",
        avatar: mediaURL(item.avatar),
        stats: item.stats,
        media: item.photos.flatMap((v) => {
          const url = mediaURL(v);
          return url ? [{ url }] : [];
        }),
        card: toCard(item.card),
      });
    } else {
      const normalized = normalizeNoticeText(item.text);
      if (!normalized) continue;
      const notice = notification(normalized, "", parseDisplayTime(item.time, now));
      const safeLink = item.link && /^https:\/\/x\.com\/[A-Za-z0-9_]{1,15}\/status\/\d+$/.test(item.link)
        ? item.link
        : undefined;
      const avatars = (item.avatars ?? (item.avatar ? [item.avatar] : []))
        .map((url) => mediaURL(url))
        .filter((url): url is string => !!url);
      posts.push({
        ...notice,
        avatar: avatars[0],
        avatars: avatars.length ? avatars : undefined,
        link: safeLink,
      });
    }
  }
  return { empty: page.empty, posts };
}
