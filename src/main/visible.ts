import { z } from "zod";
import { handle, type Post } from "../shared";
import { mediaURL, notification } from "./posts";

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

// ユーザーが開いたホーム・プロフィール内の表示済み投稿に限定し、クリックやスクロールは行わない。
export const visibleScript = String.raw`(()=>{
 ${statsHelper}
 const root=document.querySelector('main,[role="main"]')||document.body
 const selected=root.querySelector('[role="tab"][aria-selected="true"],[role="tab"][data-state="active"],[role="tablist"] [aria-current="page"]')
 const links=Array.from(root.querySelectorAll('a[href*="/status/"]'))
 const cards=new Set()
 const rows=[]
 for(const link of links){
  const match=link.pathname.match(/^\/([A-Za-z0-9_]{1,15})\/status\/(\d+)\/?$/)
  if(!match||link.origin!=='https://x.com'||!link.getClientRects().length)continue
  let card=link.closest('article,[role="article"],[data-testid="tweet"],[data-testid="cellInnerDiv"]')
  if(!card){
   let parent=link.parentElement
   for(let level=0;parent&&parent!==root&&level<10;level++,parent=parent.parentElement){
    if(parent.querySelectorAll('time').length>1)break
    if(parent.querySelector('[data-testid="tweetText"],[lang],p')&&parent.innerText.includes('@'+match[1])){card=parent;break}
   }
  }
  if(!card||cards.has(card))continue
  cards.add(card)
  const author=card.querySelector('[data-testid="User-Name"],[data-testid="UserName"]')
  const text=card.querySelector('[data-testid="tweetText"],[lang],p')
  const photos=Array.from(card.querySelectorAll('img[src^="https://pbs.twimg.com/media/"]')).slice(0,4).map(img=>img.src)
  const name=author?.innerText.split('\n')[0]||Array.from(card.querySelectorAll('a')).find(a=>a.pathname==='/'+match[1]&&a.innerText.trim())?.innerText.split('\n')[0]
  const body=text?.innerText||card.innerText
  if(!body&&!photos.length)continue
  const stats=readStats(card)
  const ad=!!card.closest('[data-testid="placementTracking"]')||!!card.querySelector('[data-testid="placementTracking"],[data-testid="promotedIndicator"]')||
   Array.from(card.querySelectorAll('span')).some(el=>!el.closest('[data-testid="tweetText"],[lang],a,button,[data-testid="User-Name"]')&&/^(広告|プロモーション|Ad|Promoted|Sponsored)$/i.test(el.innerText?.trim()))
  rows.push({ad,stats,id:match[2],user:match[1],name:name||match[1],text:body.slice(0,30000),time:card.querySelector('time')?.dateTime||'',avatar:card.querySelector('img[src^="https://pbs.twimg.com/profile_images/"]')?.src,photos})
  if(rows.length>=60)break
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
  const avatars=Array.from(new Set(Array.from(card.querySelectorAll('img[src^="https://pbs.twimg.com/profile_images/"]')).map(img=>img.src))).slice(0,8)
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
   const tweetTextEl=card.querySelector('[data-testid="tweetText"]')
   const langTexts=Array.from(card.querySelectorAll('[lang]'))
    .filter(el=>!el.closest('button,[data-testid="User-Name"],[data-testid="UserName"]')&&!el.parentElement?.closest('[lang]'))
    .map(el=>(el.innerText||'').trim())
    .filter(Boolean)
   let body=''
   if(tweetTextEl){
    body=tweetTextEl.innerText.trim()
   }else if(langTexts.length){
    body=langTexts.join('\n')
   }else{
    const cleaned=[...lines]
    while(cleaned.length){
     const head=cleaned[0]
     if(head===name||head.toLowerCase()==='@'+user.toLowerCase()||head==='·'||head==='・'||dateLine.test(head)||/^(返信先[:：]|Replying to)/i.test(head))cleaned.shift()
     else break
    }
    while(cleaned.length){
     const tail=cleaned[cleaned.length-1]
     if(/^[0-9]+(?:[.,][0-9]+)*[KMB万億]?$/i.test(tail)||/^(さらに表示|Show more|翻訳する|ポストを翻訳)$/i.test(tail))cleaned.pop()
     else break
    }
    body=cleaned.join('\n')
   }
   body=body.replace(/\s*(?:さらに表示|Show more)\s*$/i,'').trim()
   if(body||photos.length){
    items.push({kind:'post',id,user,name:name||user,text:body.slice(0,30000),time,reply,avatar,photos,stats:readStats(card)})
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

const rowSchema = z.object({
  id: z.string().regex(/^\d+$/),
  user: handle,
  name: z.string(),
  text: z.string(),
  time: z.string(),
  reply: z.string().optional(),
  ad: z.boolean().optional(),
  stats: z.array(z.string().max(32)).length(4).optional(),
  avatar: z.string().optional(),
  photos: z.array(z.string()).max(4),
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

export function visiblePosts(raw: unknown) {
  const page = data.parse(raw);
  const kind = /^(おすすめ|For you)$/i.test(page.selected)
    ? "おすすめ"
    : /^(フォロー中|Following)$/i.test(page.selected)
      ? "フォロー中"
      : /^(投稿|ポスト|Posts|Tweets)$/i.test(page.selected)
        ? "投稿"
        : undefined;
  const posts: Post[] = page.rows.map((r) => ({
    visibleOnly: true,
    ad: r.ad,
    stats: r.stats,
    id: r.id,
    user: r.user,
    name: r.name,
    text: r.text,
    time: parseDisplayTime(r.time),
    avatar: mediaURL(r.avatar),
    media: r.photos.flatMap((v) => {
      const url = mediaURL(v);
      return url ? [{ url }] : [];
    }),
  }));
  return { kind, posts, links: page.links, articles: page.articles };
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
