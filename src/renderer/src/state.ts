import { RE2JS } from "re2js";
import { create } from "zustand";
import {
  type Action,
  type Column,
  type Config,
  defaults,
  type Feed,
  key,
  type Post,
  type Source,
} from "../../shared";
export type Detail = { account: string; post?: Post; user?: string };
type State = {
  config: Config;
  mock: boolean;
  feeds: Record<string, Feed>;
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
  mock: false,
  feeds: {},
  message: "",
  modal: "",
  focus: "",
  history: [],
  index: -1,
}));
export const set = useApp.setState,
  get = useApp.getState;
let timer: number;
export function toast(message: string) {
  set({ message });
  clearTimeout(timer);
  timer = window.setTimeout(() => set({ message: "" }), 5500);
}
export async function run(a: Action) {
  const result = await window.flow.run(a);
  if (result.error) toast(result.error);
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
  set((s) => ({ feeds: { ...s.feeds, [k]: feed } }));
}
const pending = new Set<string>();
export async function load(s: Source, type: "read" | "refresh" | "more" = "read") {
  const k = key(s);
  if (pending.has(k)) return;
  pending.add(k);
  try {
    if (!get().mock && type === "refresh")
      toast(`Xで「${s.post ? "ポスト詳細" : s.kind}」を表示し、取得完了後にX画面を閉じてください。`);
    const { feed } = await run({ type, source: s });
    if (feed && get().config.accounts.some((a) => a.id === s.account)) receive(k, feed);
  } finally {
    pending.delete(k);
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
