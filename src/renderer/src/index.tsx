import { DndContext, PointerSensor, useSensor, useSensors } from "@dnd-kit/core";
import { arrayMove, horizontalListSortingStrategy, SortableContext, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ArrowUp,
  Bookmark,
  Columns3,
  GripVertical,
  Layers,
  PenLine,
  Plus,
  RefreshCw,
  Settings2,
  SlidersHorizontal,
  UsersRound,
  Waves,
} from "lucide-react";
import {
  type CSSProperties,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createRoot } from "react-dom/client";
import { type Column, effectiveRefreshInterval, key, link, type Position } from "../../shared";
import { shouldAutoScrollToTop, shouldClearUnreadAtTop } from "./autoRefresh";
import { Card, copy, DetailPanel, Menu, Viewer } from "./Post";
import { AccountFace, Button, Modal } from "./Settings";
import { UrlTooltipHost } from "./UrlTooltip";
import { Composer } from "./Composer";
import {
  change,
  columns,
  detail,
  get,
  hydrateColumn,
  inspectSource,
  load,
  matcher,
  receive,
  receiveAvatar,
  refreshWorkspace,
  reloginAndRefresh,
  run,
  save,
  set,
  setColumnVisible,
  setWindowVisible,
  useApp,
  workspace,
} from "./state";
import "./style.css";

const modal = (modal: string) => set({ modal });
function Timeline({ col: c, deckRef }: { col: Column; deckRef: RefObject<HTMLDivElement | null> }) {
  const { config, focus, mock } = useApp();
  const feedKey = key(c);
  const feed = useApp((s) => s.feeds[feedKey]);
  const busy = useApp((s) => s.loading[feedKey]);
  const stopped = useApp((s) => !!s.moreStopped[feedKey]);
  const autoRefresh = useApp((s) => s.autoRefresh);
  const autoRefreshSeq = useApp((s) => s.autoRefreshSeq[feedKey] ?? 0);
  const account = config.accounts.find((a) => a.id === c.account);
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id: c.id });
  const sectionRef = useRef<HTMLElement | null>(null);
  const bindSectionRef = useCallback(
    (node: HTMLElement | null) => {
      sectionRef.current = node;
      setNodeRef(node);
    },
    [setNodeRef],
  );
  const ref = useRef<HTMLDivElement>(null);
  const [selected, select] = useState(-1);
  const [position, restore] = useState<Position>();
  const pendingPosition = useRef<Position | undefined>(undefined);
  const timeout = useRef<number | undefined>(undefined);
  function flush() {
    if (pendingPosition.current) {
      run({ type: "position", id: c.id, value: pendingPosition.current });
      pendingPosition.current = undefined;
    }
  }
  useEffect(() => {
    window.addEventListener("beforeunload", flush);
    return () => {
      window.removeEventListener("beforeunload", flush);
      clearTimeout(timeout.current);
      flush();
    };
  }, []);
  const [boundary, mark] = useState("");
  const ready = useRef(false);
  const data = useMemo(
    () => feed?.posts.filter(matcher(config.filter)).filter(matcher(c.filter)) ?? [],
    [feed, c.filter, config.filter],
  );
  const count = position?.read
    ? Math.max(
        0,
        data.findIndex((p) => p.id === position.read),
      )
    : 0;
  const hidden = c.mode === "保留" ? count : 0;
  const rows = useMemo(() => data.slice(hidden), [data, hidden]);
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => ref.current,
    estimateSize: () => 130,
    overscan: 6,
    getItemKey: (i) => rows[i].id,
  });
  const density = c.density < 0 ? config.density : c.density;
  const active = c.id === focus;
  const [width, resize] = useState(0);
  const visibleRef = useRef(true);
  useEffect(() => {
    const el = sectionRef.current;
    const root = deckRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      visibleRef.current = true;
      setColumnVisible(c.id, true);
      return () => {
        visibleRef.current = false;
        setColumnVisible(c.id, false);
      };
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (entry) {
          visibleRef.current = entry.isIntersecting;
          setColumnVisible(c.id, entry.isIntersecting);
        }
      },
      { root, threshold: 0.05 },
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
      visibleRef.current = false;
      setColumnVisible(c.id, false);
    };
  }, [c.id, deckRef]);
  const effectiveInterval = effectiveRefreshInterval(c, config.refreshInterval);
  const pausedReason = autoRefresh.pausedAccounts[c.account];
  const rateLimitedUntil = autoRefresh.rateLimitedAccounts[c.account] ?? 0;
  const failureCount = autoRefresh.failureCounts[feedKey] ?? 0;
  const autoBadge =
    effectiveInterval > 0
      ? pausedReason
        ? {
            label: "自動停止中",
            tone: "warn",
            title:
              pausedReason === "auth"
                ? "ログイン状態の確認が必要なため自動更新を停止しています（再ログインまたは手動更新で再開）"
                : "X側での確認が必要なため自動更新を停止しています（確認後に手動更新で再開）",
          }
        : rateLimitedUntil > Date.now()
          ? {
              label: "制限中",
              tone: "warn",
              title: `${new Date(rateLimitedUntil).toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" })} 以降に自動更新を再開します`,
            }
          : failureCount > 0
            ? {
                label: "再試行待機",
                tone: "muted",
                title: `通信エラーのため間隔を延ばして自動再試行します（通常 ${effectiveInterval}秒）`,
              }
            : {
                label: `${effectiveInterval}秒`,
                tone: "active",
                title: `${effectiveInterval}秒ごとに自動更新`,
              }
      : null;
  useEffect(() => {
    if (!account) return;
    let alive = true;
    ready.current = false;
    run({ type: "position", id: c.id }).then(({ position: p }) => {
      if (alive) {
        restore(p ?? { top: "", offset: 0, read: "" });
        mark(p?.read ?? "");
      }
    });
    void hydrateColumn(c);
    return () => {
      alive = false;
    };
  }, [account?.id, feedKey]);
  useEffect(() => {
    if (!position || !rows.length || ready.current) return;
    ready.current = true;
    const i = rows.findIndex((p) => p.id === position.top);
    if (i > 0) virtual.scrollToIndex(i, { align: "start" });
    if (position.offset) requestAnimationFrame(() => virtual.scrollBy(position.offset));
    if (!position.read) remember({ ...position, top: rows[0].id, read: rows[0].id });
  }, [position, rows]);
  const lastAutoSeqRef = useRef(autoRefreshSeq);
  const prevDataIdsRef = useRef<Set<string>>(new Set(data.map((p) => p.id)));
  useLayoutEffect(() => {
    const dataIds = data.map((p) => p.id);
    const autoRefreshTriggered = autoRefreshSeq > lastAutoSeqRef.current;
    if (autoRefreshTriggered) lastAutoSeqRef.current = autoRefreshSeq;
    const el = ref.current;
    const shouldFollow =
      !!el &&
      !!position &&
      shouldAutoScrollToTop({
        autoRefreshTriggered,
        ready: ready.current,
        windowVisible: typeof document === "undefined" || !document.hidden,
        columnVisible: visibleRef.current,
        effectiveIntervalSec: effectiveInterval,
        scrollTop: el.scrollTop,
        dataIds,
        prevDataIds: prevDataIdsRef.current,
        readId: position.read,
      });
    prevDataIdsRef.current = new Set(dataIds);
    if (shouldFollow && data.length) {
      remember({ top: data[0].id, read: data[0].id, offset: 0 });
      virtual.scrollToOffset(0);
      return;
    }
    if (
      el &&
      position &&
      data.length &&
      shouldClearUnreadAtTop({
        mode: c.mode,
        ready: ready.current,
        scrollTop: el.scrollTop,
        count,
      })
    ) {
      if (position.read) mark(position.read);
      remember({ top: data[0].id, read: data[0].id, offset: 0 });
      virtual.scrollToOffset(0);
    }
  }, [autoRefreshSeq, c.mode, count, data, effectiveInterval, position]);
  function remember(p: Position) {
    restore(p);
    pendingPosition.current = p;
    clearTimeout(timeout.current);
    timeout.current = window.setTimeout(flush, 180);
  }
  function latest() {
    if (!data.length) return;
    mark(position?.read ?? "");
    remember({ top: data[0].id, read: data[0].id, offset: 0 });
    requestAnimationFrame(() => virtual.scrollToOffset(0));
  }
  function scroll() {
    const el = ref.current;
    if (!el || !ready.current || !position) return;
    const top = virtual.getVirtualItems().find((v) => v.end > el.scrollTop);
    if (top && rows[top.index]) {
      if (
        data.length &&
        shouldClearUnreadAtTop({
          mode: c.mode,
          ready: ready.current,
          scrollTop: el.scrollTop,
          count,
        })
      ) {
        if (position.read) mark(position.read);
        remember({ top: data[0].id, read: data[0].id, offset: 0 });
      } else {
        remember({ ...position, top: rows[top.index].id, offset: el.scrollTop - top.start });
      }
    }
    const blocked =
      feed?.errorCode === "auth" ||
      feed?.errorCode === "challenge" ||
      (feed?.errorCode === "rate_limit" && (feed.retryAt ?? 0) > Date.now());
    if (
      !busy &&
      !stopped &&
      !blocked &&
      rows.length > 0 &&
      data.length < 2000 &&
      el.scrollHeight - el.scrollTop - el.clientHeight < 350
    ) {
      void load(c, "more");
    }
  }
  useEffect(() => {
    if (!active) return;
    function press(e: KeyboardEvent) {
      const state = get();
      if (
        state.modal ||
        state.image ||
        state.menu ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement
      )
        return;
      const k = e.key.toLowerCase();
      if (k === "r" && !e.ctrlKey) load(c, "refresh");
      if (k === "home") {
        e.preventDefault();
        latest();
      }
      if (k === "j" || k === "k") {
        const i = Math.min(rows.length - 1, Math.max(0, selected + (k === "j" ? 1 : -1)));
        select(i);
        if (i >= 0) virtual.scrollToIndex(i);
      }
      const p = rows[selected];
      if (!p || p.noticeOnly) return;
      if (k === "enter") {
        e.preventDefault();
        detail({ post: p, account: c.account });
      }
      if (k === "c" && e.ctrlKey && !window.getSelection()?.toString()) {
        e.preventDefault();
        copy(link(p));
      }
    }
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  });
  const style = {
    width: width || c.width,
    transform: CSS.Transform.toString(transform),
    transition,
    "--account": account?.color ?? "#777",
    "--avatar": `${[32, 40, 48][density]}px`,
    "--text": `${config.size ? Math.max(10, config.size) : [13, 14, 16][density]}px`,
    "--pad": `${[10, 14, 18][density]}px`,
  } as CSSProperties;
  return (
    <section
      ref={bindSectionRef}
      id={c.id}
      style={style}
      className={`column ${active ? "active" : ""}`}
      onPointerDown={() => set({ focus: c.id })}
    >
      <header>
        <button className="grip" {...attributes} {...listeners} aria-label="カラムを移動">
          <GripVertical />
        </button>
        <div className="grow min-w-0">
          <b className="truncate block">{c.title || (c.kind === "ユーザー" ? `@${c.user}` : c.kind)}</b>
          <small>{account ? `@${account.handle}` : "アカウント未設定"}</small>
        </div>
        {account && (
          <Button title="更新" disabled={!!busy} click={() => load(c, "refresh")}>
            <RefreshCw className={busy === "refresh" ? "spin" : ""} />
          </Button>
        )}
        <Button title="カラム設定" click={() => modal(c.id)}>
          <SlidersHorizontal />
        </Button>
      </header>
      {account && (
        <div className="sub">
          <span className="grow truncate">
            {busy === "refresh"
              ? "更新中…"
              : feed?.updated
                ? `${new Date(feed.updated).toLocaleTimeString()} 更新`
                : "未取得"}
          </span>
          {autoBadge && (
            <span className={`autoBadge ${autoBadge.tone}`} title={autoBadge.title}>
              {autoBadge.label}
            </span>
          )}
          <Button
            title="既読位置へ"
            click={() => {
              const i = rows.findIndex((p) => p.id === boundary);
              if (i >= 0) virtual.scrollToIndex(i, { align: "start" });
            }}
          >
            <Bookmark />
          </Button>
          <Button title="最新へ" click={latest}>
            <ArrowUp />
          </Button>
        </div>
      )}
      {account && c.user && (
        <button onClick={() => detail({ account: c.account, user: c.user })}>@{c.user} のプロフィール</button>
      )}
      {feed?.error && (
        <div className="warningBox">
          <p className="warning">{feed.error}</p>
          <div className="warningActions">
            {feed.errorCode === "auth" ? (
              <button disabled={!!busy} onClick={() => reloginAndRefresh(c.account, c)}>
                再ログイン
              </button>
            ) : (
              <button disabled={!!busy} onClick={() => load(c, "refresh")}>
                再試行
              </button>
            )}
            {!mock && <button onClick={() => inspectSource(c)}>X画面で確認</button>}
          </div>
        </div>
      )}
      {count > 0 && (
        <button className="new" onClick={latest}>
          ↑ 新着 {count} 件
        </button>
      )}
      {!account ? (
        <button onClick={() => modal(c.id)}>アカウントを選択</button>
      ) : !rows.length ? (
        <div className="empty">
          <p>
            {data.length || feed?.posts.length
              ? "フィルターに一致する投稿がありません"
              : feed?.updated && !feed.error && (c.kind === "通知" || c.kind === "メンション")
                ? `${c.kind}はありません。`
                : feed?.profile
                  ? "表示できる投稿はありません。"
                  : "まだ投稿を読み込んでいません"}
          </p>
          <button disabled={!!busy} onClick={() => load(c, "refresh")}>
            {busy ? "読み込み中…" : "読み込む"}
          </button>
        </div>
      ) : null}
      <div ref={ref} className="scroll" onScroll={scroll}>
        <div style={{ height: virtual.getTotalSize(), position: "relative" }}>
          {virtual.getVirtualItems().map((v) => {
            const p = rows[v.index];
            return (
              <div
                data-index={v.index}
                ref={virtual.measureElement}
                key={p.id}
                style={{ position: "absolute", width: "100%", transform: `translateY(${v.start}px)` }}
                className={active && selected === v.index ? "selected" : ""}
                onPointerDown={() => select(v.index)}
              >
                {boundary === p.id && v.index > 0 && <div className="marker">ここまで既読</div>}
                <Card p={p} account={c.account} />
              </div>
            );
          })}
        </div>
        {busy === "more" && (
          <div className="moreStatus">
            <RefreshCw className="spin" /> 読み込み中…
          </div>
        )}
        {!busy && stopped && !!rows.length && data.length < 2000 && (
          <button className="loadMore" onClick={() => load(c, "more", { manual: true })}>
            さらに読み込む
          </button>
        )}
      </div>
      <div
        className="resize"
        onPointerDown={(e) => {
          e.stopPropagation();
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId))
            resize(
              Math.round(
                Math.max(
                  260,
                  Math.min(
                    900,
                    e.clientX - (e.currentTarget.parentElement?.getBoundingClientRect().left || 0),
                  ),
                ),
              ),
            );
        }}
        onPointerUp={() => {
          if (width) change(c.id, { width });
          resize(0);
        }}
      />
    </section>
  );
}
function App() {
  const composing = useApp((s) => s.modal === "投稿");
  const createPost = () => modal(get().config.accounts.length ? "投稿" : "アカウント");
  const { config: c, avatars, mock, message, index, image, loading } = useApp();
  const w = workspace(c);
  const deckRef = useRef<HTMLDivElement>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  useEffect(() => {
    const syncVisibility = () => setWindowVisible(!document.hidden);
    syncVisibility();
    document.addEventListener("visibilitychange", syncVisibility);
    return () => document.removeEventListener("visibilitychange", syncVisibility);
  }, []);
  useEffect(() => {
    function press(e: KeyboardEvent) {
      const s = get();
      if (s.modal) return;
      if (e.key === "Escape") {
        if (s.image) set({ image: undefined });
        else if (s.menu) set({ menu: undefined });
        else detail();
        return;
      }
      if (s.image || e.target instanceof HTMLSelectElement) return;
      if (e.ctrlKey && e.key === ",") modal("設定");
      const k = e.key.toLowerCase();
      if (
        k === "n" &&
        !s.menu &&
        !e.isComposing &&
        !e.repeat &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.shiftKey &&
        !e.altKey &&
        !(e.target instanceof HTMLElement && e.target.closest("input,textarea,[contenteditable]"))
      ) {
        e.preventDefault();
        createPost();
        return;
      }
      if (k === "h" || k === "l") {
        const cols = workspace().columns;
        const next =
          cols[
            Math.max(
              0,
              Math.min(cols.length - 1, cols.findIndex((col) => col.id === s.focus) + (k === "h" ? -1 : 1)),
            )
          ];
        if (next) {
          set({ focus: next.id });
          document.getElementById(next.id)?.scrollIntoView({ inline: "nearest" });
        }
      }
    }
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, []);
  useEffect(() => {
    if (!w.columns.some((x) => x.id === get().focus)) set({ focus: w.columns[0]?.id ?? "" });
  }, [w]);
  const canRefreshAll = w.columns.some(
    (col) => col.mode !== "手動" && c.accounts.some((a) => a.id === col.account),
  );
  const refreshingAny = w.columns.some((col) => loading[key(col)] === "refresh");
  const style = {
    "--blue": c.accent,
    "--radius": `${c.radius}px`,
    fontFamily: `${c.font},sans-serif`,
  } as CSSProperties;
  return (
    <main style={style} data-theme={c.theme}>
      <nav>
        <Waves className="logo" />
        <button className="plus" aria-label="追加メニュー" onClick={() => modal("カラムを追加")}>
          <Plus />
        </button>
        <button
          className="composeButton"
          aria-label="ポストを作成"
          title="ポストを作成（N）"
          onClick={createPost}
        >
          <PenLine />
        </button>
        <Button title="アカウント" click={() => modal("アカウント")}>
          <UsersRound />
        </Button>
        <div className="grow overflow-y-auto railAccounts">
          {c.accounts.map((a) => (
            <button
              key={a.id}
              title={`@${a.handle}`}
              aria-label={`@${a.handle}`}
              className="badge"
              style={{ borderColor: a.color }}
              onClick={() => detail({ account: a.id, user: a.handle })}
            >
              <AccountFace handle={a.handle} avatar={avatars[a.id]} />
            </button>
          ))}
        </div>
        <Button title="設定" click={() => modal("設定")}>
          <Settings2 />
        </Button>
      </nav>
      <div className="flex flex-col min-w-0 grow">
        <div className="top">
          <strong>Flow</strong>
          <span className="sep" />
          <Layers />
          <select
            aria-label="ワークスペース選択"
            value={w.id}
            onChange={(e) => {
              detail();
              save({ active: e.target.value });
            }}
          >
            {c.spaces.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
          <Button title="ワークスペース" click={() => modal("ワークスペース")}>
            <Settings2 />
          </Button>
          <span className="grow" />
          {w.columns.length > 0 && (
            <button
              className="topBtn"
              disabled={!canRefreshAll || refreshingAny}
              onClick={refreshWorkspace}
            >
              <RefreshCw className={refreshingAny ? "spin" : ""} />
              すべて更新
            </button>
          )}
          {mock && <span className="demo">デモ環境</span>}
          <span className="muted">{w.columns.length} カラム</span>
        </div>
        <div className="flex grow min-h-0">
          {!w.columns.length ? (
            <div className="empty grow">
              <Columns3 />
              <h1>カラムがありません</h1>
              <p>アカウントと表示したい内容を選んでください。</p>
              <button
                className="primary"
                onClick={() => modal(c.accounts.length ? "カラムを追加" : "アカウント")}
              >
                <Plus />
                {c.accounts.length ? "カラムを追加" : "アカウントを追加"}
              </button>
            </div>
          ) : (
            <div className="deck" ref={deckRef}>
              <DndContext
                sensors={sensors}
                onDragEnd={({ active, over }) => {
                  if (over && active.id !== over.id)
                    columns(
                      arrayMove(
                        w.columns,
                        w.columns.findIndex((v) => v.id === active.id),
                        w.columns.findIndex((v) => v.id === over.id),
                      ),
                    );
                }}
              >
                <SortableContext items={w.columns} strategy={horizontalListSortingStrategy}>
                  {w.columns.map((col) => (
                    <Timeline key={col.id + key(col)} col={col} deckRef={deckRef} />
                  ))}
                </SortableContext>
              </DndContext>
              <button className="end" aria-label="カラムを追加" onClick={() => modal("カラムを追加")}>
                <Plus />
              </button>
            </div>
          )}
          {index >= 0 && <DetailPanel key={index} />}
        </div>
      </div>
      {composing ? <Composer /> : <Modal />}
      <Menu />
      {image && <Viewer />}
      {message && <div className="toast">{message}</div>}
      <UrlTooltipHost />
    </main>
  );
}
async function start() {
  const { mock, config, avatars } = await run({ type: "init" });
  if (!config || mock === undefined) throw Error();
  set({ mock, config, avatars: avatars ?? {} });
  window.flow.listen(receive);
  window.flow.listenAvatar(receiveAvatar);
  createRoot(document.getElementById("root") as HTMLElement).render(<App />);
}
start().catch(() => {
  document.body.textContent = "Flowを起動できません。設定を確認してください。";
});
