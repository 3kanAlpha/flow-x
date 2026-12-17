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
 return {
  link: profile?.href || accountNav?.href,
  text:switcher?.innerText,
  label:switcher?.getAttribute("aria-label"),
  alt:switcher?.querySelector('img[alt]')?.getAttribute("alt"),
  avatar:switcher?.querySelector('[data-testid^="UserAvatar-Container-"]')?.getAttribute('data-testid'),
  own:edit && document.querySelector('main [data-testid="UserName"]') ? location.href : undefined
 }
})()`;
type IdentityHints = { link?: string; text?: string; label?: string; alt?: string; avatar?: string; own?: string };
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
