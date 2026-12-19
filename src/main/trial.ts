type Outcome = "success" | "failure" | "cancelled";
export const messages = {
  ready: "入力待機",
  pending: "送信操作を検出・結果を確認中",
  success: "投稿成功の通知を確認",
  failure: "投稿失敗の通知を確認",
  cancelled: "キャンセルを確認",
  unknown: "結果不明。再送せずプロフィールで確認してください。",
};

// 通知の全文は分離環境の外に出さない。見覚えのない文言は推測しない。
export function classifyNotice(text: string): Outcome | undefined {
  if (
    /^(?:ポストを送信しました|ポストが送信されました|Your post was sent|Your post has been sent)[。.!！]?(?:\s*(?:表示|見る|View))?$/i.test(
      text,
    )
  )
    return "success";
  if (
    /^(?:ポストを送信できませんでした|ポストの送信に失敗しました|Your post was not sent|Post not sent|Failed to send post)[。.!！]?$/i.test(
      text,
    )
  )
    return "failure";
  if (/^(?:ポストを破棄しました|Post discarded)[。.!！]?$/i.test(text)) return "cancelled";
}

// 本人の操作と新しい通知のみ観測する。入力内容は取得せず、イベントも発行しない。
export const observeIntent = `(() => {
  const classify = (${classifyNotice.toString()});
  let phase = "ready";
  let started = 0;
  const begin = e => {
    if (phase !== "ready" || e.repeat || e.isComposing || globalThis.flowCanSend?.() === false) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    globalThis.flowCapture?.();
    started = Date.now();
    phase = "pending";
  };
  document.addEventListener("click", e => {
    if (!e.isTrusted || !(e.target instanceof Element)) return;
    const button = e.target.closest('button,[role="button"]');
    if (!button || button.matches(':disabled,[aria-disabled="true"]')) return;
    if (button.matches('[data-testid="tweetButton"],[data-testid="tweetButtonInline"]') ||
        /^(ポスト|ポストする|Post)$/.test(button.innerText.trim())) begin(e);
  }, true);
  document.addEventListener("keydown", e => {
    if (e.isTrusted && e.ctrlKey && e.key === "Enter" && !e.isComposing && !e.repeat &&
        e.target instanceof Element && e.target.closest('textarea,[contenteditable="true"],[contenteditable="plaintext-only"]')) begin(e);
  }, true);
  const selector = '[role="alert"],[role="status"],[data-testid="toast"]';
  const seen = new WeakMap();
  const check = initial => {
    for (const el of document.querySelectorAll(selector)) {
      if (el.closest('[contenteditable],article,[role="article"]')) continue;
      const outcome = classify(el.innerText.trim());
      const previous = seen.get(el);
      seen.set(el, outcome);
      if (initial || !outcome || previous === outcome) continue;
      if ((phase === "pending" && outcome !== "cancelled") ||
          (phase === "ready" && outcome === "cancelled")) phase = outcome;
    }
  };
  check(true);
  new MutationObserver(() => check(false)).observe(document.body, {childList:true, subtree:true, characterData:true});
  globalThis.flowRetry = () => {
    if (phase === "failure") phase = "ready";
    return phase;
  };
  globalThis.flowIntentState = () => {
    if (phase === "pending" && Date.now() - started > 15000) phase = "unknown";
    if (phase === "ready" && !document.querySelector('textarea:not([hidden]),[contenteditable="true"],[contenteditable="plaintext-only"]')) phase = "unknown";
    return phase;
  };
  return true;
})()`;

// モック専用。実際の投稿先には接続しない。
export const mockTrial = `<body style="background:#17202a;color:white;font:18px sans-serif;padding:36px">
<h2>投稿操作のモック（外部送信なし）</h2>
<textarea rows="5" cols="48" aria-label="テスト本文"></textarea>
<p><button data-testid="tweetButton">ポスト</button>
<button id="fail" data-testid="tweetButtonInline">失敗を再現</button>
<button id="cancel">破棄</button></p>
<div role="alert"></div>
<script>
const notice = document.querySelector('[role=alert]');
const send = () => setTimeout(() => { notice.innerText = "ポストを送信しました"; }, 800);
document.querySelector('button').onclick = send;
document.querySelector('#fail').onclick = () => { notice.innerText = "ポストを送信できませんでした"; };
document.querySelector('#cancel').onclick = () => { notice.innerText = "ポストを破棄しました"; };
document.querySelector('textarea').onkeydown = e => { if (e.ctrlKey && e.key === 'Enter' && !e.isComposing) send(); };
</script>`;
