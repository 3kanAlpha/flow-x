import { findEditor } from "./intent";
import { observeIntent } from "./trial";

// 投稿画面の分離環境で、本文・添付の有無・操作状態だけを取得する。
export const installComposer = (handle: string) => `(() => {
  ${findEditor}
  const expected = ${JSON.stringify(handle.toLowerCase())};
  const mismatch = () => {
    const link = document.querySelector('a[data-testid="AppTabBar_Profile_Link"], [data-testid="AppTabBar_Profile_Link"] a, nav a[aria-label="プロフィール"], nav a[aria-label="Profile"]');
    return !!link && link.pathname.replaceAll("/", "").toLowerCase() !== expected;
  };
  const editor = () => field.isConnected ? field : null;
  const read = () => {
    const el = editor();
    if (!el) return null;
    if (el instanceof HTMLTextAreaElement) return el.value;
    const copy = el.cloneNode(true);
    for (const img of copy.querySelectorAll('img[alt]')) img.replaceWith(img.alt);
    const blocks = Array.from(copy.querySelectorAll('[data-block="true"]'));
    if (!blocks.length) return el.innerText;
    return blocks.map(block => {
      const spans = Array.from(block.querySelectorAll('[data-text="true"]'));
      return spans.length ? spans.map(span => span.textContent).join('') : block.textContent;
    }).join('\\n');
  };
  const attached = () => !!document.querySelector('[data-testid="attachments"],[data-testid="removeMedia"],[data-testid="mediaPreview"],[data-testid^="pollOption"],[data-testid="pollComposer"],[data-testid="tweetTextarea_1"]');
  let saved = read();
  let dirty = false;
  let composing = false;
  let locked = true;
  let shortcut;
  document.addEventListener("keydown", e => {
    if (e.ctrlKey && e.key === "Enter" && (composing || e.isComposing || e.repeat)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (composing || e.isComposing || !e.isTrusted) return;
    if (e.key === "Escape" || (e.altKey && !e.ctrlKey && !e.metaKey && /^[1-9]$/.test(e.key))) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat && globalThis.flowIntentState() !== "pending") shortcut = e.key;
    }
  }, true);
  field.addEventListener("beforeinput", e => {
    if (globalThis.flowIntentState() === "pending") e.preventDefault();
  }, true);
  const capture = () => {
    const text = read();
    if (text !== null) saved = text;
  };
  field.addEventListener("compositionstart", () => { composing = true; });
  field.addEventListener("compositionend", () => { composing = false; capture(); });
  field.addEventListener("input", () => {
    if (globalThis.flowIntentState() === "pending") return;
    dirty = true;
    capture();
  });
  globalThis.flowCanSend = () => !locked && !composing && !!editor() && !mismatch();
  globalThis.flowCapture = capture;
  ${observeIntent};
  globalThis.flowSnapshot = () => {
    const phase = globalThis.flowIntentState();
    if (phase === "ready" && (locked || dirty) && !composing) capture();
    const key = shortcut;
    shortcut = undefined;
    return {phase, text:saved, dirty, attached:attached(), composing, shortcut:key, mismatch:mismatch()};
  };
  globalThis.flowUnlock = () => {
    locked = false;
    field.focus();
    return true;
  };
  return typeof saved === "string";
})()`;

export const mockEditor = `<html lang="ja"><style>
body{color-scheme:dark;background:#141a22;color:#eef4ff;margin:0;padding:16px 22px;font:14px "Yu Gothic UI",sans-serif}
textarea{background:transparent;color:inherit;resize:none;width:100%;height:55%;font:18px/1.5 sans-serif;border:0;outline:none}
footer{display:flex;align-items:center;gap:10px;border-top:1px solid #394452;padding-top:12px}
button{background:#2a384b;color:inherit;border:0;padding:8px 14px;border-radius:18px;cursor:pointer}
#post{background:#2378d4;margin-left:auto;font-weight:bold}
small{color:#9eb0ce} [role=alert]{padding-top:10px}
</style><body><textarea aria-label="本文" placeholder="いまどうしてる？"></textarea>
<footer><small>モック・外部送信なし</small><button id="attach">添付を模擬</button>
<button id="fail" data-testid="tweetButtonInline">失敗を模擬</button>
<button id="post" data-testid="tweetButton">ポスト</button></footer>
<div role="alert"></div>
<script>
const input = document.querySelector("textarea");
const notice = document.querySelector("[role=alert]");
const send = ok => {
  notice.textContent = "";
  setTimeout(() => { notice.textContent = ok ? "ポストを送信しました" : "ポストを送信できませんでした"; },600);
};
document.querySelector("#post").onclick = () => send(true);
document.querySelector("#fail").onclick = () => send(false);
document.querySelector("#attach").onclick = e => {
  const button = e.currentTarget;
  if (button.dataset.testid) {delete button.dataset.testid; button.textContent="添付を模擬";}
  else {button.dataset.testid="attachments"; button.textContent="添付を解除";}
};
input.onkeydown = e => {if (e.ctrlKey && e.key === "Enter" && !e.isComposing) {e.preventDefault();send(true)}};
</script></body></html>`;
