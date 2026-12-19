import * as Dialog from "@radix-ui/react-dialog";
import { ArrowDown, ArrowUp, Plus, Trash2, UserRound, X } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { type Account, blank, type Column, type Config, handle, kinds } from "../../shared";
import {
  change,
  clearAutoFetch,
  columns,
  get,
  matcher,
  run,
  save,
  set,
  toast,
  useApp,
  workspace,
} from "./state";
export function AccountFace({ handle: accountHandle, avatar }: { handle: string; avatar?: string }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    setBroken(false);
  }, [avatar]);
  return (
    <span className="accountFace">
      {avatar && !broken ? (
        <img src={avatar} alt="" draggable={false} onError={() => setBroken(true)} />
      ) : (
        accountHandle.slice(0, 2)
      )}
    </span>
  );
}
export function Button({
  title,
  children,
  click,
  disabled,
}: {
  title: string;
  children: ReactNode;
  click: () => void;
  disabled?: boolean;
}) {
  return (
    <button className="icon" aria-label={title} title={title} disabled={disabled} onClick={click}>
      {children}
    </button>
  );
}
function Filters({ value, update }: { value: Config["filter"]; update: (v: Config["filter"]) => void }) {
  const [regex, setRegex] = useState(value.regex);
  const [invalid, error] = useState(false);
  return (
    <fieldset>
      <legend>フィルター</legend>
      <label>
        キーワード
        <input
          maxLength={4000}
          placeholder="カンマ区切り"
          value={value.keywords}
          onChange={(e) => update({ ...value, keywords: e.target.value })}
        />
      </label>
      <label>
        ユーザー
        <input
          maxLength={4000}
          placeholder="@ID, @ID"
          value={value.users}
          onChange={(e) => update({ ...value, users: e.target.value })}
        />
      </label>
      <label>
        正規表現
        <input
          maxLength={200}
          value={regex}
          onChange={(e) => {
            const v = { ...value, regex: e.target.value };
            setRegex(v.regex);
            try {
              matcher(v);
              update(v);
              error(false);
            } catch {
              error(true);
            }
          }}
        />
      </label>
      {invalid && <p>正規表現を確認してください。前の設定を使用中です。</p>}
      {(["rt", "reply", "media", "ads"] as const).map((k, i) => (
        <label key={k}>
          {["リポストを非表示", "返信を非表示", "メディアのみ", "広告を非表示"][i]}
          <input
            type="checkbox"
            checked={value[k]}
            onChange={(e) => update({ ...value, [k]: e.target.checked })}
          />
        </label>
      ))}
    </fieldset>
  );
}
function Density({
  value,
  update,
  inherit,
}: {
  value: number;
  update: (n: number) => void;
  inherit?: boolean;
}) {
  return (
    <label>
      表示密度
      <select value={value} onChange={(e) => update(Number(e.target.value))}>
        {inherit && <option value={-1}>全体設定</option>}
        <option value={0}>コンパクト</option>
        <option value={1}>標準</option>
        <option value={2}>ゆったり</option>
      </select>
    </label>
  );
}
export function close() {
  set({ modal: "" });
}
const uid = () => crypto.randomUUID();
function append(c: Column) {
  columns([...workspace().columns, c]);
  set({ focus: c.id });
  close();
  requestAnimationFrame(() => document.getElementById(c.id)?.scrollIntoView({ inline: "end" }));
}
function Editor({ col }: { col?: Column }) {
  const config = useApp((s) => s.config);
  const [account, select] = useState(
    config.accounts.find((a) => a.id === col?.account)?.id || (!col ? config.accounts[0]?.id : "") || "",
  );
  const [kind, pick] = useState<Column["kind"]>(col?.kind ?? kinds[0]);
  const [user, input] = useState(col?.user ?? "");
  const [mode, setMode] = useState<Column["mode"]>(col?.mode ?? "保留");
  const [refreshInterval, setRefreshInterval] = useState<Column["refreshInterval"]>(col?.refreshInterval ?? -1);
  const info = config.accounts.find((a) => a.id === account);
  const target = kind === "ユーザー" ? user : kind === "自分の投稿" ? (info?.handle ?? "") : "";
  const [filter, update] = useState(col?.filter ?? blank);
  if (!config.accounts.length)
    return (
      <>
        <p>まずアカウントを追加してください。</p>
        <button className="primary" onClick={() => set({ modal: "アカウント" })}>
          アカウント管理
        </button>
      </>
    );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!info || (kind === "ユーザー" && !handle.safeParse(target).success)) {
          toast("アカウントとユーザーIDを確認してください。");
          return;
        }
        const data = new FormData(e.currentTarget);
        const next: Column = {
          id: col?.id ?? uid(),
          account,
          kind,
          user: target,
          title: String(data.get("title") || "").trim(),
          width: Number(data.get("width")),
          density: Number(data.get("density")),
          mode,
          refreshInterval,
          filter,
        };
        if (col) {
          change(col.id, next);
          close();
        } else append(next);
      }}
    >
      <label>
        アカウント
        <select value={account} onChange={(e) => select(e.target.value)}>
          <option value="" disabled>
            未設定
          </option>
          {config.accounts.map((a) => (
            <option value={a.id} key={a.id}>
              @{a.handle}
            </option>
          ))}
        </select>
      </label>
      <div className="grid grid-cols-2 gap-2 my-3">
        {kinds.map((k) => (
          <button key={k} type="button" className={kind === k ? "chosen" : ""} onClick={() => pick(k)}>
            {k}
          </button>
        ))}
      </div>
      {kind === "ユーザー" && (
        <label>
          ユーザーID
          <input
            value={user}
            placeholder="@username"
            onChange={(e) => input(e.target.value.replace(/^@/, ""))}
          />
        </label>
      )}
      <label>
        カラム名
        <input name="title" maxLength={80} defaultValue={col?.title} placeholder={kind} />
      </label>
      <label>
        幅（px）
        <input
          name="width"
          type="number"
          min={260}
          max={900}
          required
          defaultValue={col?.width ?? config.width}
        />
      </label>
      <label>
        表示密度
        <select name="density" defaultValue={col?.density ?? -1}>
          <option value={-1}>全体設定</option>
          <option value={0}>コンパクト</option>
          <option value={1}>標準</option>
          <option value={2}>ゆったり</option>
        </select>
      </label>
      <label>
        更新方式
        <select value={mode} onChange={(e) => setMode(e.target.value as Column["mode"])}>
          <option value="保留">保留（起動時取得・新着はボタン保留）</option>
          <option value="自動">自動（起動時取得・新着を即表示）</option>
          <option value="手動">手動（更新ボタン押下時のみ取得）</option>
        </select>
      </label>
      <label>
        自動更新間隔
        <select
          value={refreshInterval}
          disabled={mode === "手動"}
          onChange={(e) => setRefreshInterval(Number(e.target.value) as Column["refreshInterval"])}
        >
          <option value={-1}>
            全体設定（現在: {config.refreshInterval === 0 ? "無効" : `${config.refreshInterval}秒`}）
          </option>
          <option value={0}>自動更新無効</option>
          <option value={15}>15秒</option>
          <option value={30}>30秒</option>
          <option value={45}>45秒</option>
          <option value={60}>60秒</option>
        </select>
      </label>
      {mode === "手動" && <small>手動モードのカラムは自動定期更新の対象外です。</small>}
      <details>
        <summary>個別フィルター</summary>
        <Filters value={filter} update={update} />
      </details>
      <footer>
        {col && (
          <>
            <button
              type="button"
              className="danger"
              onClick={() => {
                columns(workspace().columns.filter((c) => c.id !== col.id));
                close();
              }}
            >
              削除
            </button>
            <button type="button" onClick={() => append({ ...col, id: uid() })}>
              複製
            </button>
          </>
        )}
        <button type="submit" className="primary">
          {col ? "保存" : "追加"}
        </button>
      </footer>
    </form>
  );
}
function IntentPreview({
  account,
  manual,
  mock,
  close,
}: {
  account: Account;
  manual: boolean;
  mock: boolean;
  close: () => void;
}) {
  const id = account.id;
  const [phase, setPhase] = useState("");
  const [status, update] = useState("投稿画面を確認しています…");
  useEffect(() => {
    let active = true;
    let poll: number | undefined;
    const refresh = async () => {
      const result = await run({ type: "intentStatus" }, { silent: true }).catch(() => undefined);
      if (!active || !result?.diagnosis) return;
      setPhase(result.diagnosis);
      if (result.observing) poll = window.setTimeout(refresh, 350);
    };
    const started = Date.now();
    const timer = window.setInterval(() => {
      const seconds = Math.floor((Date.now() - started) / 1000);
      if (seconds >= 35) {
        window.clearInterval(timer);
        active = false;
        update("診断処理から応答がありません。閉じて再度お試しください。");
        void run({ type: "closePreview" }).catch(() => {});
      } else update(`投稿画面を確認しています…（${seconds}秒経過・診断期限30秒）`);
    }, 1000);
    void run({ type: "intentPreview", id, manual }, { silent: true })
      .then((result) => {
        if (active) update(result.diagnosis ?? result.error ?? "診断を開始できませんでした。");
        if (active && manual && result.diagnosis) void refresh();
      })
      .catch(() => {
        if (active) update("診断処理との通信に失敗しました。");
      })
      .finally(() => window.clearInterval(timer));
    return () => {
      active = false;
      window.clearTimeout(poll);
      window.clearInterval(timer);
      void run({ type: "closePreview" }).catch(() => {});
    };
  }, [id, manual]);
  return (
    <Dialog.Root
      open
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Content
          aria-describedby={undefined}
          style={{ position: "fixed", inset: 0, zIndex: 1000, background: "#13161b", padding: 16 }}
        >
          <header className="flex items-center justify-between">
            <Dialog.Title>
              {manual
                ? `${mock ? "モック・送信なし" : "実投稿可能"} ／ @${account.handle}`
                : `投稿診断 ／ ${mock ? "モック" : "X"}・閲覧のみ`}
            </Dialog.Title>
            <button onClick={close}>診断を閉じる</button>
          </header>
          <p role="status">
            {status} {phase && <strong>{phase}</strong>}
          </p>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
function Accounts() {
  const [preview, setPreview] = useState<{ account: Account; manual: boolean }>();
  const {
    config: { accounts },
    avatars,
    mock,
  } = useApp();
  const [busy, wait] = useState(false);
  async function login(id?: string) {
    wait(true);
    try {
      const { account, avatar, error } = await run({ type: "login", id });
      if (!error && id) clearAutoFetch(id);
      if (account && !id) {
        const state = get();
        set({
          config: { ...state.config, accounts: [...state.config.accounts, account] },
          avatars: avatar ? { ...state.avatars, [account.id]: avatar } : state.avatars,
        });
        toast("アカウントを追加しました。");
      } else if (avatar && id) {
        set((s) => ({ avatars: { ...s.avatars, [id]: avatar } }));
      }
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <p>
        {mock
          ? "デモ用のアカウントを追加できます。"
          : "Xでログインし、追加されない場合はXのメニューから自分のプロフィールを開いてください。"}
      </p>
      {accounts.map((a, i) => {
        const patch = (v: Partial<Account>) =>
          save({ accounts: accounts.map((x) => (a.id === x.id ? { ...x, ...v } : x)) });
        const move = (delta: number) => {
          const next = [...accounts];
          if (!next[i + delta]) return;
          next.splice(i, 1);
          next.splice(i + delta, 0, a);
          save({ accounts: next });
        };
        return (
          <fieldset key={a.id}>
            <div className="flex items-center gap-2">
              <span className="accountAvatar" style={{ borderColor: a.color }} aria-hidden="true">
                <AccountFace handle={a.handle} avatar={avatars[a.id]} />
              </span>
              <input
                aria-label="識別カラー"
                type="color"
                value={a.color}
                onChange={(e) => patch({ color: e.target.value })}
              />
              <b className="grow truncate">@{a.handle}</b>
              <Button title="上へ" click={() => move(-1)}>
                <ArrowUp />
              </Button>
              <Button title="下へ" click={() => move(1)}>
                <ArrowDown />
              </Button>
              <Button
                title="アカウント削除"
                click={async () => {
                  if (!confirm("セッションとキャッシュを削除しますか？")) return;
                  if (!(await run({ type: "remove", id: a.id })).error) {
                    clearAutoFetch(a.id);
                    save({ accounts: accounts.filter((x) => x.id !== a.id) });
                    set({
                      avatars: Object.fromEntries(
                        Object.entries(get().avatars).filter(([k]) => k !== a.id),
                      ),
                      feeds: Object.fromEntries(
                        Object.entries(get().feeds).filter(([k]) => !k.startsWith(`${a.id}:`)),
                      ),
                      history: [],
                      index: -1,
                    });
                  }
                }}
              >
                <Trash2 />
              </Button>
            </div>
            <label>
              Windows 通知
              <input
                type="checkbox"
                checked={a.notify}
                onChange={(e) => patch({ notify: e.target.checked })}
              />
            </label>
            <button disabled={busy} onClick={() => login(a.id)}>
              再ログイン
            </button>
            {import.meta.env.DEV && (
              <div className="flex flex-wrap gap-2">
                <button disabled={busy} onClick={() => setPreview({ account: a, manual: false })}>
                  {mock ? "モック投稿診断" : "固定の診断文をXでプレビュー"}
                </button>
                <button
                  disabled={busy}
                  onClick={() => {
                    if (
                      !mock &&
                      !confirm(
                        `@${a.handle} の投稿操作を検証します。\nX のボタンや Ctrl+Enter で実際に投稿される可能性があります。投稿先を確認し、1件だけお試しください。\n投稿画面を開きますか？`,
                      )
                    )
                      return;
                    setPreview({ account: a, manual: true });
                  }}
                >
                  {mock ? "モック投稿操作を検証" : "投稿操作を検証（実投稿可能）"}
                </button>
              </div>
            )}
          </fieldset>
        );
      })}
      <button className="primary" disabled={busy} onClick={() => login()}>
        <UserRound /> {busy ? "ログイン中…" : "アカウントを追加"}
      </button>
      {preview && <IntentPreview {...preview} mock={mock} close={() => setPreview(undefined)} />}
    </>
  );
}
function Settings() {
  const c = useApp((s) => s.config);
  return (
    <>
      <fieldset>
        <legend>外観</legend>
        <label>
          テーマ
          <select value={c.theme} onChange={(e) => save({ theme: e.target.value as Config["theme"] })}>
            {["ダーク", "ライト", "ブラック", "システム"].map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        <Density value={c.density} update={(density) => save({ density })} />
        <label>
          フォント
          <input value={c.font} maxLength={100} onChange={(e) => save({ font: e.target.value })} />
        </label>
        <label>
          アクセント
          <input type="color" value={c.accent} onChange={(e) => save({ accent: e.target.value })} />
        </label>
        {(["size", "width", "radius"] as const).map((k, i) => (
          <label key={k}>
            {["文字サイズ", "初期幅", "角丸"][i]} {c[k] || (k === "size" ? "自動" : 0)}
            <input
              type="range"
              min={k === "width" ? 260 : 0}
              max={[28, 900, 24][i]}
              value={c[k]}
              onChange={(e) => save({ [k]: Number(e.target.value) })}
            />
          </label>
        ))}
      </fieldset>
      <fieldset>
        <legend>更新</legend>
        <label>
          自動更新間隔
          <select
            value={c.refreshInterval}
            onChange={(e) => save({ refreshInterval: Number(e.target.value) as Config["refreshInterval"] })}
          >
            <option value={0}>自動更新無効</option>
            <option value={15}>15秒</option>
            <option value={30}>30秒</option>
            <option value={45}>45秒</option>
            <option value={60}>60秒</option>
          </select>
        </label>
      </fieldset>
      {(["video", "gif", "tray", "startup"] as const).map((k, i) => (
        <label key={k}>
          {["動画の自動再生", "GIFの自動再生", "閉じるとトレイに格納", "自動起動（配布版）"][i]}
          <input type="checkbox" checked={c[k]} onChange={(e) => save({ [k]: e.target.checked })} />
        </label>
      ))}
      <Filters value={c.filter} update={(filter) => save({ filter })} />
      <footer>
        <button onClick={() => run({ type: "export" })}>書き出し</button>
        <button
          onClick={async () => {
            const r = await run({ type: "import" });
            if (r.config && confirm("現在の設定を置き換えますか？")) {
              try {
                matcher(r.config.filter);
                for (const w of r.config.spaces) for (const col of w.columns) matcher(col.filter);
              } catch {
                toast("正規表現が不正です。");
                return;
              }
              save(r.config);
              close();
            }
          }}
        >
          読み込み
        </button>
        <button
          onClick={async () => {
            if (confirm("キャッシュと閲覧位置を削除しますか？")) {
              await run({ type: "clear" });
              location.reload();
            }
          }}
        >
          キャッシュ削除
        </button>
      </footer>
      <button onClick={() => run({ type: "quit" })}>Flow を終了</button>
    </>
  );
}
function Spaces() {
  const c = useApp((s) => s.config),
    w = workspace(c);
  return (
    <>
      <label>
        名前
        <input
          maxLength={60}
          value={w.name}
          onChange={(e) =>
            save({ spaces: c.spaces.map((x) => (x.id === w.id ? { ...x, name: e.target.value } : x)) })
          }
        />
      </label>
      <footer>
        {c.spaces.length > 1 && (
          <button
            className="danger"
            onClick={() => {
              if (confirm("このワークスペースとカラムを削除しますか？")) {
                const spaces = c.spaces.filter((x) => x.id !== w.id);
                save({ spaces, active: spaces[0].id });
                close();
              }
            }}
          >
            削除
          </button>
        )}
        <button
          className="primary"
          onClick={() => {
            const active = uid();
            save({
              active,
              spaces: [
                ...c.spaces,
                { id: active, name: `ワークスペース ${c.spaces.length + 1}`, columns: [] },
              ],
            });
            close();
          }}
        >
          <Plus />
          新規作成
        </button>
      </footer>
    </>
  );
}
export function Modal() {
  const { modal, config } = useApp();
  const col = workspace(config).columns.find((c) => c.id === modal);
  return (
    <Dialog.Root
      open={!!modal}
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="shade" />
        <Dialog.Content className="modal" aria-describedby={undefined}>
          <header>
            <Dialog.Title>{col ? "カラム設定" : modal}</Dialog.Title>
            <Button title="閉じる" click={close}>
              <X />
            </Button>
          </header>
          {modal === "アカウント" ? (
            <Accounts />
          ) : modal === "設定" ? (
            <Settings />
          ) : modal === "ワークスペース" ? (
            <Spaces />
          ) : (
            <Editor col={col} />
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
