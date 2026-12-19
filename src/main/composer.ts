import { dialog, type BrowserWindow, type Session, type WebContents } from "electron";
import type { Account, Action, ComposeState } from "../shared";
import { installComposer, mockEditor } from "./editor";
import { preview, closePreview } from "./preview";

type Command = Extract<Action, { type: "compose" }>;
type Snapshot = {
  phase: "ready" | "pending" | "success" | "failure" | "unknown" | "cancelled";
  text: string;
  dirty: boolean;
  attached: boolean;
  composing: boolean;
  shortcut?: string;
  mismatch?: boolean;
};
const unknown = "投稿結果が不明です。再送せずプロフィールを確認してください。";
let draft = "";
let state: ComposeState = { phase: "idle", draft: false };
let editor: WebContents | undefined;
let generation = 0;
let attachments = false;
let composing = false;
let shortcut: string | undefined;
let request: Promise<void> | undefined;

export function hasComposition() {
  return !!editor || !!draft || state.phase === "loading";
}

function detach() {
  generation++;
  editor = undefined;
  request = undefined;
  shortcut = undefined;
  attachments = false;
  composing = false;
  closePreview();
}

function finish(phase: ComposeState["phase"], message?: string) {
  detach();
  if (phase === "success" || phase === "cancelled") draft = "";
  state = { account: state.account, phase, message, draft: !!draft };
}

async function execute(wc: WebContents, code: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      wc.executeJavaScriptInIsolatedWorld(1001, [{ code }]),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error()), 4000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function sync() {
  const wc = editor;
  if (!wc || state.phase === "loading") return;
  if (request) return request;
  request = (async () => {
    try {
      const data: Snapshot = await execute(wc, "globalThis.flowSnapshot()");
      if (editor !== wc) return;
      if (typeof data.text !== "string") throw Error();
      if (data.dirty) draft = data.text;
      if (data.mismatch)
        return finish("error", "投稿先が変わったため中止しました。アカウントを確認してください。");
      attachments = data.attached;
      composing = data.composing;
      if (data.shortcut) shortcut = data.shortcut;
      if (data.phase === "success" || data.phase === "cancelled") return finish(data.phase);
      if (data.phase === "unknown") return finish("unknown", unknown);
      state.phase = data.phase;
      state.message =
        data.phase === "failure"
          ? "投稿に失敗しました。内容を確認してください。"
          : data.phase === "pending"
            ? "送信結果を確認中…"
            : undefined;
    } catch {
      if (editor === wc) finish("unknown", unknown);
    } finally {
      if (editor === wc) request = undefined;
    }
  })();
  return request;
}

async function open(main: BrowserWindow, account: Account, session?: Session) {
  const token = ++generation;
  state = { phase: "loading", account: account.id, draft: !!draft };
  let restoreError = false;
  const error = await preview(main, account, session, true, {
    draft,
    mockHTML: mockEditor,
    detached() {
      if (token === generation && editor) finish("unknown", unknown);
    },
    async attach(wc) {
      if (!session) await execute(wc, `document.querySelector("textarea").value = ${JSON.stringify(draft)}`);
      if ((await execute(wc, installComposer(account.handle))) !== true) throw Error();
      for (let attempt = 0; attempt < 10; attempt++) {
        if (token !== generation) throw Error();
        const initial: Snapshot = await execute(wc, "globalThis.flowSnapshot()");
        if (initial.mismatch) throw Error();
        if (initial.text === draft || initial.text?.trim() === draft) break;
        if (attempt === 9) {
          restoreError = true;
          throw Error();
        }
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      await execute(wc, "globalThis.flowUnlock()");
      if (token !== generation) throw Error();
      editor = wc;
      wc.on("before-input-event", (event, input) => {
        if (editor !== wc || input.type !== "keyDown" || input.isComposing || composing) return;
        const key = input.key;
        if (key === "Escape" || (input.alt && !input.control && !input.meta && /^[1-9]$/.test(key))) {
          event.preventDefault();
          if (!input.isAutoRepeat && state.phase !== "pending") shortcut = key;
        }
      });
    },
  });
  if (token !== generation) return;
  if (error || !editor) {
    finish(
      "error",
      restoreError
        ? "入力欄と下書きが一致しません。原文を保持しました。"
        : error || "投稿画面を開けませんでした。",
    );
  } else state.phase = "ready";
}

function confirm(main: BrowserWindow, message: string, action: string) {
  return (
    dialog.showMessageBoxSync(main, {
      type: "warning",
      message,
      buttons: ["キャンセル", action],
      cancelId: 0,
      defaultId: 0,
    }) === 1
  );
}

export async function confirmQuit(main: BrowserWindow) {
  await sync();
  return (
    !(draft || attachments || state.phase === "pending" || composing) ||
    confirm(main, "未送信の下書きや添付は失われます。送信中の操作は取り消せません。終了しますか？", "終了")
  );
}

export async function compose(
  main: BrowserWindow,
  action: Command,
  accounts: Account[],
  sessionFor: (id: string) => Session | undefined,
): Promise<ComposeState> {
  const { command, id } = action;
  await sync();
  const result = (): ComposeState => ({ ...state, draft: !!draft || attachments });
  if (command === "status") {
    const key = shortcut;
    shortcut = undefined;
    return { ...result(), shortcut: key };
  }
  if (state.phase === "pending" || composing) return result();
  if (command === "retry") {
    if (state.phase === "failure" && editor) {
      await execute(editor, "globalThis.flowRetry();globalThis.flowUnlock()");
      await sync();
      editor?.focus();
    }
    return result();
  }
  const account = accounts.find((a) => a.id === id);
  if (command === "select" && (!account || state.phase === "loading")) return result();
  if (command === "discard") {
    if (!confirm(main, "下書きと添付を破棄しますか？", "破棄")) return result();
    draft = "";
  } else if (
    attachments &&
    !confirm(main, "添付や追加のポストは引き継げません。本文だけを保持して続けますか？", "続行")
  )
    return result();
  detach();
  state = { phase: "idle", draft: !!draft };
  if (command === "select" && account) {
    void open(main, account, sessionFor(account.id)).catch(() => {
      if (state.phase === "loading" && state.account === account.id)
        finish("error", "投稿画面を開けませんでした。");
    });
  }
  return result();
}
