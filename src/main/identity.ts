import { handle } from "../shared";

// X のログイン済みナビゲーションだけを対象とし、タイムライン内の投稿者は候補にしない。
export const readIdentity = `(() => {
 const nav = document.querySelector('[data-testid="AppTabBar_Profile_Link"]')
 const profile = nav?.closest('a') || nav?.querySelector('a') ||
 document.querySelector('header nav a[aria-label="プロフィール"],header nav a[aria-label="Profile"]')
 const button = document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]')
 const edit = document.querySelector('main [data-testid="editProfileButton"],main a[href="/settings/profile"]')
 const accountNav=Array.from(document.querySelectorAll('header nav a[href],nav a[href],[role="navigation"] a[href]')).find(a=>!a.closest('main,[role="main"]')&&/^(Profile|プロフィール)$/i.test((a.getAttribute("aria-label")||a.innerText||"").trim()))
 const switcher=button||document.querySelector('header [aria-label="Account menu"],header [aria-label="アカウントメニュー"]')
 const profileImgRe=/https:\\/\\/(?:pbs\\.twimg\\.com\\/(?:profile_images|default_profile_images)|abs\\.twimg\\.com\\/sticky\\/default_profile_images)\\/[^\\s"')]+/
 const readImg=(root)=>{
  if(!root)return
  for(const img of root.querySelectorAll('img[src]')){
   if(profileImgRe.test(img.src))return img.src
  }
  for(const el of root.querySelectorAll('[style*="profile_images"]')){
   const m=(el.getAttribute('style')||'').match(profileImgRe)
   if(m)return m[0]
  }
 }
 const headerAvatar=Array.from(document.querySelectorAll('header button img[src],[role="banner"] button img[src],header [role="button"] img[src],[role="banner"] [role="button"] img[src],header img[src],[role="banner"] img[src]'))
  .find(img=>!img.closest('main,[role="main"],[data-testid="sidebarColumn"]')&&profileImgRe.test(img.src))?.src
 const ownProfile=edit && document.querySelector('main [data-testid="UserName"]')
 const ownAvatar=ownProfile ? readImg(document.querySelector('main a[href$="/photo"]') || document.querySelector('main [data-testid^="UserAvatar-Container-"]')) : undefined
 return {
  link: profile?.href || accountNav?.href,
  text:switcher?.innerText,
  label:switcher?.getAttribute("aria-label"),
  alt:switcher?.querySelector('img[alt]')?.getAttribute("alt"),
  avatar:switcher?.querySelector('[data-testid^="UserAvatar-Container-"]')?.getAttribute('data-testid'),
  avatarUrl:readImg(switcher)||headerAvatar||ownAvatar,
  own:ownProfile ? location.href : undefined
 }
})()`;
type IdentityHints = {
  link?: string;
  text?: string;
  label?: string;
  alt?: string;
  avatar?: string;
  avatarUrl?: string;
  own?: string;
};
export function avatarURL(input: unknown): string | undefined {
  if (typeof input !== "string") return;
  try {
    const url = new URL(input);
    if (url.protocol !== "https:" || url.username || url.password) return;
    if (
      url.host === "pbs.twimg.com" &&
      (url.pathname.startsWith("/profile_images/") || url.pathname.startsWith("/default_profile_images/"))
    )
      return url.href;
    if (url.host === "abs.twimg.com" && url.pathname.startsWith("/sticky/default_profile_images/"))
      return url.href;
  } catch {}
}
export function avatarKey(input: string): string {
  const safe = avatarURL(input);
  if (!safe) return "";
  const url = new URL(safe);
  url.search = "";
  url.hash = "";
  url.pathname = url.pathname.replace(/_(?:normal|bigger|mini|\d+x\d+)(?=\.[a-z0-9]+$)/i, "");
  return url.href;
}
export function preferredAvatarURLs(input: string): string[] {
  const safe = avatarURL(input);
  if (!safe) return [];
  const urls: string[] = [];
  const upgraded = safe.replace(/_(?:normal|mini)(?=\.[a-z0-9]+(?:$|\?))/i, "_200x200");
  if (upgraded !== safe) urls.push(upgraded);
  urls.push(safe);
  return urls;
}
export function resolveAvatar(hints: IdentityHints): string | undefined {
  return avatarURL(hints.avatarUrl);
}
export function profileHandle(link?: string) {
  if (!link) return;
  const url = URL.parse(link, "https://x.com/");
  if (url?.origin !== "https://x.com") return;
  const id = url.pathname.match(/^\/@?([a-zA-Z0-9_]{1,15})\/?$/)?.[1];
  if (!id || /^(i|home|explore|settings|notifications|login|messages|compose|search)$/i.test(id)) return;
  return id;
}
export function confirmationCandidate(url: string, title: string) {
  const page = URL.parse(url);
  if (page?.origin !== "https://x.com") return;
  const name = profileHandle(url);
  const titleHandle = title.match(/[（(]@([a-zA-Z0-9_]{1,15})[)）]/)?.[1];
  if (name && titleHandle && name.toLowerCase() !== titleHandle.toLowerCase()) return;
  if (name) return name;
  if (/^\/i\/user\/\d+\/?$/.test(page.pathname)) return titleHandle;
}
export function resolveIdentity(hints: IdentityHints) {
  const profile = profileHandle(hints.link);
  if (profile) return profile;
  const avatar = hints.avatar?.match(/^UserAvatar-Container-([a-zA-Z0-9_]{1,15})$/)?.[1];
  const lines = hints.text
    ?.split(/\r?\n/)
    .map((v) => v.trim())
    .filter((v) => /^@[a-zA-Z0-9_]{1,15}$/.test(v));
  const account = lines?.at(-1)?.slice(1);
  if (account) return account;
  if (avatar && !/^\d+$/.test(avatar)) return avatar;
  for (const text of [hints.label, hints.text, hints.alt]) {
    const matches = text?.match(/(?:^|[\s(（,、])@([a-zA-Z0-9_]{1,15})(?!\w)/);
    const value = handle.safeParse(matches?.[1]);
    if (value.success) return value.data;
  }
  return profileHandle(hints.own);
}
