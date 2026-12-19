import { RE2JS } from "re2js";
import { create } from "zustand";
import {
  type Action,
  type Account,
  type Column,
  type Config,
  defaults,
  type Feed,
  key,
  type Post,
  type Source,
} from "../../shared";
import {
  AutoRefreshScheduler,
  type AutoRefreshStatus,
  emptyAutoRefreshStatus,
} from "./autoRefresh";
export type Detail = { account: string; post?: Post; user?: string };
type State = {
  config: Config;
  avatars: Record<string, string>;
  mock: boolean;
  feeds: Record<string, Feed>;
  loading: Record<string, "refresh" | "more">;
  moreStopped: Record<string, boolean>;
  autoRefresh: AutoRefreshStatus;
  autoRefreshSeq: Record<string, number>;
  message: string;
  modal: string;
  focus: string;
  history: Detail[];
  index: number;
  image?: { images: string[]; index: number };
  menu?: { p: Post; x: number; y: number; account: string };
};
export const useApp = create<State>(() => ({
  config: defaults(),
  avatars: {},
  mock: false,
  feeds: {},
  loading: {},
  moreStopped: {},
  autoRefresh: emptyAutoRefreshStatus(),
  autoRefreshSeq: {},
  message: "",
  modal: "",
  focus: "",
  history: [],
  index: -1,
}));
export const set = useApp.setState,
  get = useApp.getState;
let timer: number;
export function toast(message: string, duration = 5500) {
  set({ message });
  clearTimeout(timer);
  timer = window.setTimeout(() => set({ message: "" }), duration);
}
export async function run(a: Action, opts: { silent?: boolean } = {}) {
  const result = await window.flow.run(a);
  if (result.error && !opts.silent) toast(result.error);
  return result;
}
export function save(patch: Partial<Config>) {
  const config = { ...get().config, ...patch };
  set({ config });
  void run({ type: "save", config });
}
export function workspace(config = get().config) {
  return config.spaces.find((w) => w.id === config.active) ?? config.spaces[0];
}
export function columns(next: Column[]) {
  const c = get().config;
  save({ spaces: c.spaces.map((w) => (w.id === c.active ? { ...w, columns: next } : w)) });
}
export function change(id: string, patch: Partial<Column>) {
  columns(workspace().columns.map((c) => (c.id === id ? { ...c, ...patch } : c)));
}
export function detail(d?: Detail) {
  if (!d) {
    set({ history: [], index: -1 });
    return;
  }
  const { history, index } = get();
  set({ history: [...history.slice(0, index + 1), d], index: index + 1, menu: undefined });
}
export function receive(k: string, feed: Feed) {
  const autoHit = inFlightAuto.has(k) && !feed.error;
  if (autoHit) inFlightAuto.delete(k);
  set((s) => ({
    feeds: { ...s.feeds, [k]: feed },
    autoRefreshSeq: autoHit
      ? { ...s.autoRefreshSeq, [k]: (s.autoRefreshSeq[k] ?? 0) + 1 }
      : s.autoRefreshSeq,
  }));
  const accountId = k.split(":")[0];
  if (accountId) autoScheduler.recordFeedPush(k, accountId, feed);
}
export function receiveAvatar(accountId: string, avatar: string) {
  if (!get().config.accounts.some((a) => a.id === accountId)) return;
  set((s) => ({ avatars: { ...s.avatars, [accountId]: avatar } }));
}

const pending = new Set<string>();
const inFlightAuto = new Set<string>();
const autoFetchedAt = new Map<string, number>();
const AUTO_FETCH_COOLDOWN_MS = 5 * 60 * 1000;

const autoScheduler = new AutoRefreshScheduler({
  getConfig: () => get().config,
  getFeed: (k) => get().feeds[k],
  isPending: (k) => pending.has(k),
  onRefresh: (source) => {
    void load(source, "refresh", { auto: true });
  },
  onStatusChange: (autoRefresh) => set({ autoRefresh }),
});

useApp.subscribe((state, prev) => {
  if (state.config !== prev.config) autoScheduler.sync();
});

export function setWindowVisible(visible: boolean) {
  autoScheduler.setWindowVisible(visible);
}

export function setColumnVisible(columnId: string, visible: boolean) {
  autoScheduler.setColumnVisible(columnId, visible);
}

export function clearAutoFetch(accountId?: string) {
  if (!accountId) {
    autoFetchedAt.clear();
  } else {
    for (const k of [...autoFetchedAt.keys()]) {
      if (k.startsWith(`${accountId}:`)) autoFetchedAt.delete(k);
    }
  }
  autoScheduler.clearAccount(accountId);
}

export async function load(
  s: Source,
  type: "read" | "refresh" | "more" = "read",
  opts: { manual?: boolean; auto?: boolean } = {},
) {
  const k = key(s);
  if (pending.has(k)) return;
  pending.add(k);
  if (type === "refresh" && opts.auto) inFlightAuto.add(k);
  if (type === "refresh") autoScheduler.recordRefreshStart(k);
  if (type === "refresh" || type === "more") {
    set((st) => ({
      loading: { ...st.loading, [k]: type },
      moreStopped: type === "refresh" ? { ...st.moreStopped, [k]: false } : st.moreStopped,
    }));
  }
  let refreshFeed: Feed | undefined;
  let refreshSkipped = false;
  let refreshFailed = false;
  try {
    if (type === "refresh") autoFetchedAt.set(k, Date.now());
    const result = await run({ type, source: s, manual: opts.manual, auto: opts.auto }, { silent: !!opts.auto });
    refreshSkipped = !!result.skipped;
    refreshFailed = !!result.error;
    refreshFeed = result.feed;
    if (!result.skipped && result.feed && get().config.accounts.some((a) => a.id === s.account)) {
      receive(k, result.feed);
    }
    if (type === "more") {
      set((st) => ({
        moreStopped: { ...st.moreStopped, [k]: !!result.moreStopped },
      }));
    }
    return result.feed;
  } catch (err) {
    refreshFailed = true;
    throw err;
  } finally {
    pending.delete(k);
    if (type === "refresh" && opts.auto) inFlightAuto.delete(k);
    if (type === "refresh" || type === "more") {
      set((st) => {
        const next = { ...st.loading };
        delete next[k];
        return { loading: next };
      });
    }
    if (type === "refresh") {
      autoScheduler.recordRefreshResult(s, refreshFeed, { skipped: refreshSkipped, failed: refreshFailed });
    }
  }
}

export async function hydrateColumn(c: Column) {
  const k = key(c);
  await load(c, "read");
  if (get().mock || c.mode === "手動") return;
  const last = autoFetchedAt.get(k) ?? 0;
  if (Date.now() - last < AUTO_FETCH_COOLDOWN_MS) return;
  await load(c, "refresh");
}

export async function hydrateDetail(s: Source) {
  const k = key(s);
  const feed = await load(s, "read");
  if (get().mock) return;
  if (feed?.updated) return;
  const last = autoFetchedAt.get(k) ?? 0;
  if (Date.now() - last < AUTO_FETCH_COOLDOWN_MS) return;
  await load(s, "refresh");
}

export function refreshAfterPost(account: Account) {
  const { autoRefresh, history, index, feeds } = get();
  if (autoRefresh.pausedAccounts[account.id] || autoRefresh.rateLimitedAccounts[account.id] > Date.now())
    return;
  const own = (user?: string) => user?.toLowerCase() === account.handle.toLowerCase();
  const shown = history[index];
  const visible = workspace().columns.some(
    (c) => c.account === account.id && (c.kind === "自分の投稿" || (c.kind === "ユーザー" && own(c.user))),
  );
  if (!visible && !(shown?.account === account.id && own(shown.user))) return;
  const source: Source = { account: account.id, user: account.handle, kind: "ユーザー" };
  if ((feeds[key(source)]?.retryAt ?? 0) > Date.now()) return;
  void load(source, "refresh", { auto: true });
}
export function refreshWorkspace() {
  const { config } = get();
  const seen = new Set<string>();
  for (const col of workspace(config).columns) {
    const k = key(col);
    if (col.mode === "手動" || seen.has(k)) continue;
    if (!config.accounts.some((a) => a.id === col.account)) continue;
    seen.add(k);
    void load(col, "refresh");
  }
}

export async function inspectSource(s: Source) {
  await run({ type: "inspect", source: s });
}

export async function reloginAndRefresh(accountId: string, s: Source) {
  const result = await run({ type: "login", id: accountId });
  if (!result.error) {
    if (result.avatar) receiveAvatar(accountId, result.avatar);
    clearAutoFetch(accountId);
    await load(s, "refresh");
  }
}

export function matcher(f: Config["filter"]) {
  const words = (v: string) =>
    v
      .toLowerCase()
      .split(/[,、\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
  const muted = words(f.keywords),
    users = words(f.users).map((u) => u.replace(/^@/, ""));
  const pattern = f.regex ? RE2JS.compile(f.regex) : null;
  return (p: Post) =>
    !(
      (f.rt && p.rt) ||
      (f.reply && p.reply) ||
      (f.media && !p.media.length) ||
      (f.ads && p.ad) ||
      users.includes(p.user.toLowerCase()) ||
      muted.some((w) => p.text.toLowerCase().includes(w)) ||
      pattern?.matcher(p.text).find()
    );
}
