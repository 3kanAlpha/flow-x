import * as Dialog from "@radix-ui/react-dialog";
import { LoaderCircle, PenLine, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Action, ComposeState } from "../../shared";
import { AccountFace, Button } from "./Settings";
import { refreshAfterPost, run, set, toast, useApp } from "./state";

type Command = Extract<Action, { type: "compose" }>["command"];

export function Composer() {
  const accounts = useApp((s) => s.config.accounts);
  const avatars = useApp((s) => s.avatars);
  const mock = useApp((s) => s.mock);
  const [state, update] = useState<ComposeState>({ phase: "idle", draft: false });
  const busy = useRef(false);
  const done = useRef(false);
  const account = accounts.find((a) => a.id === state.account);
  const locked = state.phase === "pending";
  const loading = state.phase === "loading";
  const send = async (command: Command, id?: string) => {
    if (busy.current || done.current) return;
    busy.current = true;
    try {
      const result = await run({ type: "compose", command, id }, { silent: true });
      const current = result.composer;
      if (!current) {
        toast(result.error ?? "投稿画面を開けませんでした。");
        return;
      }
      update(current);
      if (current.phase === "success" || current.phase === "cancelled") {
        done.current = true;
        const posted = accounts.find((a) => a.id === current.account);
        await run({ type: "compose", command: "close" });
        set({ modal: "" });
        if (current.phase === "success" && posted) {
          toast(
            mock ? "モック投稿が完了しました（外部送信なし）" : `@${posted.handle} としてポストしました`,
            3000,
          );
          refreshAfterPost(posted);
        }
      } else if (command === "close" && current.phase === "idle") {
        done.current = true;
        set({ modal: "" });
      } else if (current.shortcut) {
        const target = accounts[Number(current.shortcut) - 1];
        busy.current = false;
        if (current.shortcut === "Escape") await send("close");
        else if (target && target.id !== current.account) await send("select", target.id);
      }
    } catch {
      toast("投稿状態を確認できません。再送せずプロフィールを確認してください。");
    } finally {
      busy.current = false;
    }
  };
  useEffect(() => {
    const previous = document.activeElement;
    void send(accounts.length === 1 ? "select" : "status", accounts[0]?.id);
    const timer = window.setInterval(() => void send("status"), 300);
    const keydown = (e: KeyboardEvent) => {
      if (e.isComposing || e.repeat || !e.altKey || e.ctrlKey || e.metaKey || !/^[1-9]$/.test(e.key)) return;
      const target = accounts[Number(e.key) - 1];
      if (!target) return;
      e.preventDefault();
      void send("select", target.id);
    };
    window.addEventListener("keydown", keydown);
    return () => {
      clearInterval(timer);
      window.removeEventListener("keydown", keydown);
      if (!done.current) void run({ type: "compose", command: "close" });
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    };
  }, []);
  const close = () => {
    if (!locked) void send("close");
  };
  return (
    <Dialog.Root
      open
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <Dialog.Overlay className="shade" />
      <Dialog.Content
        className="composer"
        aria-describedby={undefined}
        onEscapeKeyDown={(e) => {
          if (e.isComposing || e.repeat) e.preventDefault();
        }}
      >
        <header>
          <PenLine />
          <Dialog.Title>ポストを作成</Dialog.Title>
          {mock && <span className="demo">モック</span>}
          <div className="grow" />
          <Button
            title="下書きを破棄"
            disabled={!state.draft || locked || loading}
            click={() => void send("discard")}
          >
            <Trash2 />
          </Button>
          <Button title="閉じる" disabled={locked} click={close}>
            <X />
          </Button>
        </header>
        <div className="composerAccounts">
          {accounts.map((a, i) => (
            <button
              key={a.id}
              className="badge"
              aria-pressed={a.id === account?.id}
              style={{ borderColor: a.id === account?.id ? a.color : "transparent" }}
              disabled={locked || loading}
              aria-label={`@${a.handle} で投稿`}
              title={`@${a.handle}${i < 9 ? `（Alt + ${i + 1}）` : ""}`}
              onClick={() => {
                if (a.id !== account?.id || state.phase === "error") void send("select", a.id);
              }}
            >
              <AccountFace handle={a.handle} avatar={avatars[a.id]} />
            </button>
          ))}
        </div>
        <div className="composerStatus" role="status">
          {account && <b>@{account.handle}</b>}
          <span>
            {loading
              ? "投稿画面を読み込み中…"
              : state.phase === "ready"
                ? "投稿先を確認して Ctrl + Enter で投稿"
                : state.phase === "idle"
                  ? state.draft
                    ? "下書きあり"
                    : "Alt + 1〜9 でアカウントを選択"
                  : state.phase === "failure"
                    ? "投稿に失敗しました"
                    : state.phase === "pending"
                      ? state.message
                      : ""}
          </span>
          {state.phase === "failure" && <button onClick={() => void send("retry")}>再試行を有効化</button>}
        </div>
        <div className="composerEmpty">
          {loading ? (
            <LoaderCircle className="spin" />
          ) : state.phase === "idle" ? (
            <>
              <PenLine />
              <strong>投稿するアカウントを選択してください</strong>
            </>
          ) : (
            (state.phase === "error" || state.phase === "unknown") && (
              <>
                <strong>{state.message}</strong>
                {state.phase === "error" && account && (
                  <button onClick={() => void send("select", account.id)}>読み込みを再試行</button>
                )}
                <button onClick={close}>閉じる</button>
              </>
            )
          )}
        </div>
      </Dialog.Content>
    </Dialog.Root>
  );
}
