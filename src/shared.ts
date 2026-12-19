import { z } from "zod";
export const kinds = ["フォロー中", "おすすめ", "通知", "メンション", "自分の投稿", "ユーザー"] as const;
export const refreshIntervals = [0, 15, 30, 45, 60] as const;
export type RefreshInterval = (typeof refreshIntervals)[number];
export type ActiveRefreshInterval = Exclude<RefreshInterval, 0>;
export const columnRefreshIntervals = [-1, 0, 15, 30, 45, 60] as const;
export type ColumnRefreshInterval = (typeof columnRefreshIntervals)[number];
const refreshIntervalSchema = z.union([
  z.literal(0),
  z.literal(15),
  z.literal(30),
  z.literal(45),
  z.literal(60),
]);
const columnRefreshIntervalSchema = z.union([
  z.literal(-1),
  z.literal(0),
  z.literal(15),
  z.literal(30),
  z.literal(45),
  z.literal(60),
]);
export const handle = z.string().regex(/^[A-Za-z0-9_]{1,15}$/);
const id = z.uuid();
const name = z.string().max(100);
const color = z.string().regex(/^#[a-f0-9]{6}$/i);
const filter = z.object({
  keywords: z.string().max(4000),
  users: z.string().max(4000),
  regex: z.string().max(200),
  rt: z.boolean(),
  reply: z.boolean(),
  media: z.boolean(),
  ads: z.boolean(),
});
export const blank = {
  keywords: "",
  users: "",
  regex: "",
  rt: false,
  reply: false,
  media: false,
  ads: false,
};
export const source = z.object({
  account: id,
  kind: z.enum(kinds),
  user: handle.or(z.literal("")),
  post: z.string().regex(/^\d+$/).optional(),
});
const column = source.extend({
  id,
  title: name,
  width: z.number().int().min(260).max(900),
  density: z.number().int().min(-1).max(2),
  mode: z.enum(["保留", "自動", "手動"]),
  refreshInterval: columnRefreshIntervalSchema.default(-1),
  filter,
});
export const schema = z
  .object({
    version: z.literal(1),
    accounts: z.array(z.object({ id, handle, color, notify: z.boolean() })),
    spaces: z.array(z.object({ id, name, columns: z.array(column) })).min(1),
    active: id,
    filter,
    theme: z.enum(["ダーク", "ライト", "ブラック", "システム"]),
    density: z.number().int().min(0).max(2),
    font: name,
    size: z.number().min(0).max(28),
    accent: color,
    width: z.number().int().min(260).max(900),
    radius: z.number().min(0).max(24),
    refreshInterval: refreshIntervalSchema.default(0),
    tray: z.boolean(),
    startup: z.boolean(),
    video: z.boolean(),
    gif: z.boolean(),
  })
  .refine((s) => s.spaces.some((w) => w.id === s.active));
export type Config = z.infer<typeof schema>;
export type Column = z.infer<typeof column>;
export type Source = z.infer<typeof source>;
export type Account = Config["accounts"][number];
export function defaults(): Config {
  const active = crypto.randomUUID();
  return {
    version: 1,
    accounts: [],
    spaces: [{ id: active, name: "メイン", columns: [] }],
    active,
    filter: blank,
    theme: "ダーク",
    density: 0,
    font: "Yu Gothic UI",
    size: 0,
    accent: "#479aff",
    width: 350,
    radius: 10,
    refreshInterval: 0,
    tray: true,
    startup: false,
    video: false,
    gif: true,
  };
}
export type LinkCard = {
  url?: string;
  title?: string;
  description?: string;
  domain?: string;
  image?: string;
};
export type Post = {
  id: string;
  name: string;
  user: string;
  text: string;
  time: number;
  cachedAt?: number;
  parent?: string;
  avatar?: string;
  avatars?: string[];
  verified?: boolean;
  locked?: boolean;
  media: { url: string; video?: string; gif?: boolean }[];
  quote?: Post;
  rt?: string;
  reply?: string;
  stats?: string[];
  notice?: string;
  noticeOnly?: boolean;
  visibleOnly?: boolean;
  pinned?: boolean;
  ad?: boolean;
  bio?: string;
  link?: string;
  card?: LinkCard;
};
export type Profile = Pick<Post, "user" | "name" | "avatar" | "verified" | "locked" | "bio"> & {
  banner?: string;
  location?: string;
  website?: string;
  joined?: number;
  followers?: number;
  following?: number;
  pinned?: string;
  fetched: number;
};
export type FeedErrorCode = "auth" | "challenge" | "rate_limit" | "network" | "unknown";
export type Feed = {
  profile?: Profile;
  posts: Post[];
  updated: number;
  error?: string;
  errorCode?: FeedErrorCode;
  retryAt?: number;
};
export type Position = { top: string; read: string; offset: number };
export function key(s: Source) {
  return [s.account, s.kind === "自分の投稿" ? "ユーザー" : s.kind, s.user.toLowerCase(), s.post || ""].join(
    ":",
  );
}
export function effectiveRefreshInterval(
  col: Pick<Column, "mode" | "refreshInterval">,
  globalInterval: RefreshInterval,
): RefreshInterval {
  if (col.mode === "手動") return 0;
  return col.refreshInterval === -1 ? globalInterval : col.refreshInterval;
}
export const link = (p: Post) => `https://x.com/${p.user}/status/${p.id}`;
export type ComposePhase =
  "idle" | "loading" | "ready" | "pending" | "success" | "failure" | "unknown" | "cancelled" | "error";
export type ComposeState = {
  phase: ComposePhase;
  account?: string;
  draft: boolean;
  message?: string;
  shortcut?: string;
};
export type Action =
  | { type: "compose"; command: "select" | "status" | "close" | "discard" | "retry"; id?: string }
  | { type: "intentPreview"; id: string; manual?: boolean }
  | { type: "intentStatus" }
  | { type: "closePreview" }
  | { type: "init" }
  | { type: "save"; config: Config }
  | { type: "login"; id?: string }
  | { type: "remove"; id: string }
  | { type: "read" | "refresh" | "more" | "inspect"; source: Source; manual?: boolean; auto?: boolean }
  | { type: "position"; id: string; value?: Position }
  | { type: "open" | "copyImage" | "saveImage"; url: string }
  | { type: "clear" | "export" | "import" | "quit" };
export type Result = {
  composer?: ComposeState;
  diagnosis?: string;
  observing?: boolean;
  mock?: boolean;
  config?: Config;
  account?: Account;
  avatar?: string;
  avatars?: Record<string, string>;
  feed?: Feed;
  position?: Position;
  moreStopped?: boolean;
  skipped?: boolean;
  error?: string;
};
export type Bridge = {
  run: (action: Action) => Promise<Result>;
  listen: (callback: (key: string, feed: Feed) => void) => () => void;
  listenAvatar: (callback: (accountId: string, avatar: string) => void) => () => void;
};
declare global {
  interface Window {
    flow: Bridge;
  }
}
