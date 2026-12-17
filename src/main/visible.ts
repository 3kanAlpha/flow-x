import { z } from "zod";
import { handle, type Post } from "../shared";
import { mediaURL } from "./posts";

// ユーザーが開いたホーム・プロフィール内の表示済み投稿に限定し、クリックやスクロールは行わない。
export const visibleScript = String.raw`(()=>{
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
  // 固定のテストIDがない画面では操作ボタンと反応欄の読み上げラベルを使う。
  const labels=[/返信|リプライ|repl(?:y|ies)/i,/リポスト|リツイート|reposts?|retweets?/i,/いいね|likes?/i,/表示件数|表示回数|件の表示|views?/i]
  const number=/[0-9]+(?:[.,][0-9]+)*[KMB万億]?/i
  const group=card.querySelector('[role="group"][aria-label]')?.getAttribute('aria-label')||''
  const actions=Array.from(card.querySelectorAll('button[aria-label],[role="button"][aria-label],a[aria-label]'))
  const stats=['[data-testid="reply"]','[data-testid="retweet"],[data-testid="unretweet"]','[data-testid="like"],[data-testid="unlike"]','a[href$="/analytics"]'].map((selector,i)=>{
   const action=card.querySelector(selector)||actions.find(a=>labels[i].test(a.getAttribute('aria-label')))
   const summary=group.normalize('NFKC').split(/、|,\s+|,(?!\d{3}\b)/).find(part=>labels[i].test(part))
   for(const value of [action?.getAttribute('aria-label'),action?.innerText,summary]){
    const n=value?.normalize('NFKC').match(number)
    if(n)return n[0]
   }
   return '–'
  })
  const ad=!!card.closest('[data-testid="placementTracking"]')||!!card.querySelector('[data-testid="placementTracking"],[data-testid="promotedIndicator"]')||
   Array.from(card.querySelectorAll('span')).some(el=>!el.closest('[data-testid="tweetText"],[lang],a,button,[data-testid="User-Name"]')&&/^(広告|プロモーション|Ad|Promoted|Sponsored)$/i.test(el.innerText?.trim()))
  rows.push({ad,stats,id:match[2],user:match[1],name:name||match[1],text:body.slice(0,30000),time:card.querySelector('time')?.dateTime||'',avatar:card.querySelector('img[src^="https://pbs.twimg.com/profile_images/"]')?.src,photos})
  if(rows.length>=60)break
 }
 return {selected:selected?.innerText.trim()||'',rows,links:links.length,articles:root.querySelectorAll('article,[role="article"]').length}
})()`;
const data = z.object({
  selected: z.string(),
  links: z.number(),
  articles: z.number(),
  rows: z
    .array(
      z.object({
        id: z.string().regex(/^\d+$/),
        user: handle,
        name: z.string(),
        text: z.string(),
        time: z.string(),
        ad: z.boolean().optional(),
        stats: z.array(z.string().max(32)).length(4).optional(),
        avatar: z.string().optional(),
        photos: z.array(z.string()).max(4),
      }),
    )
    .max(60),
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
    time: Date.parse(r.time) || 0,
    avatar: mediaURL(r.avatar),
    media: r.photos.flatMap((v) => {
      const url = mediaURL(v);
      return url ? [{ url }] : [];
    }),
  }));
  return { kind, posts, links: page.links, articles: page.articles };
}
