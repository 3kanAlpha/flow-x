import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type Config, defaults, type Feed, type Position, schema } from "../shared";
import { incomplete, merge } from "./posts";

const AVATAR_EXT = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/svg+xml": "svg",
} as const;
export type AvatarMime = keyof typeof AVATAR_EXT;
type AvatarMeta = Record<string, { file: string; mime: AvatarMime; source?: string }>;
const SAFE_ID = /^[a-zA-Z0-9_-]{1,64}$/;
const MAX_AVATAR_BYTES = 512 * 1024;

export class Store {
  db: DatabaseSync;
  config: Config;
  constructor(public dir: string) {
    mkdirSync(join(dir, "data", "avatars"), { recursive: true });
    mkdirSync(join(dir, "logs"), { recursive: true });
    this.db = new DatabaseSync(join(dir, "data", "flow.db"));
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS feeds(k TEXT PRIMARY KEY,v TEXT);CREATE TABLE IF NOT EXISTS positions(k TEXT PRIMARY KEY,v TEXT)",
    );
    const read = (name: string, fallback: unknown) =>
      existsSync(join(dir, name)) ? JSON.parse(readFileSync(join(dir, name), "utf8")) : fallback;
    const base = defaults();
    this.config = schema.parse({
      ...base,
      ...read("settings.json", {}),
      ...read("workspaces.json", {}),
      filter: read("filters.json", { filter: base.filter }).filter,
    });
    this.prune();
  }
  save(config: Config) {
    const { spaces, active, filter, ...settings } = schema.parse(config);
    for (const [name, value] of Object.entries({
      "settings.json": settings,
      "workspaces.json": { version: 1, spaces, active },
      "filters.json": { version: 1, filter },
    })) {
      const path = join(this.dir, name);
      writeFileSync(`${path}.tmp`, JSON.stringify(value, null, 2));
      renameSync(`${path}.tmp`, path);
    }
    this.config = config;
  }
  get(k: string): Feed {
    const row = this.db.prepare("SELECT v FROM feeds WHERE k=?").get(k);
    return row ? JSON.parse(String(row.v)) : { posts: [], updated: 0 };
  }
  put(k: string, feed: Feed) {
    this.db.prepare("INSERT OR REPLACE INTO feeds VALUES(?,?)").run(
      k,
      JSON.stringify({
        ...feed,
        posts: feed.posts.map((p) => ({ ...p, cachedAt: p.cachedAt ?? feed.updated })),
      }),
    );
    if (feed.error)
      appendFileSync(join(this.dir, "logs", "flow.log"), `${new Date().toISOString()} ${feed.error}\n`);
  }
  prune() {
    const now = Date.now();
    for (const row of this.db.prepare("SELECT k,v FROM feeds").all()) {
      const f: Feed = JSON.parse(String(row.v));
      if (now - f.updated > 604800000) this.db.prepare("DELETE FROM feeds WHERE k=?").run(row.k);
      else {
        // 旧版が変換できず、IDと表示回数しか残っていない投稿は再取得の対象に戻す。
        const posts = f.posts.filter((p) => !incomplete(p) && now - (p.cachedAt ?? f.updated) <= 604800000);
        if (!posts.length && f.posts.length && !f.profile) f.updated = 0;
        const expired = f.profile && now - f.profile.fetched > 604800000;
        if (expired) delete f.profile;
        if (expired || posts.length !== f.posts.length) {
          const feedKey = String(row.k);
          const preserveOrder = feedKey.includes(":おすすめ:") || feedKey.includes(":フォロー中:");
          this.put(feedKey, { ...f, posts: merge([], posts, preserveOrder ? "append" : "time") });
        }
      }
    }
  }
  position(id: string, value?: Position): Position | undefined {
    if (value) this.db.prepare("INSERT OR REPLACE INTO positions VALUES(?,?)").run(id, JSON.stringify(value));
    const row = this.db.prepare("SELECT v FROM positions WHERE k=?").get(id);
    return row ? JSON.parse(String(row.v)) : undefined;
  }
  private avatarDir() {
    return join(this.dir, "data", "avatars");
  }
  private readAvatarMeta(): AvatarMeta {
    const path = join(this.avatarDir(), "meta.json");
    if (!existsSync(path)) return {};
    try {
      const parsed = JSON.parse(readFileSync(path, "utf8"));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
      const out: AvatarMeta = {};
      for (const [id, raw] of Object.entries(parsed as Record<string, unknown>)) {
        if (!SAFE_ID.test(id) || !raw || typeof raw !== "object" || Array.isArray(raw)) continue;
        const entry = raw as Record<string, unknown>;
        const file = typeof entry.file === "string" ? basename(entry.file) : "";
        const mime = entry.mime;
        if (!file || typeof mime !== "string" || !(mime in AVATAR_EXT)) continue;
        out[id] = {
          file,
          mime: mime as AvatarMime,
          source: typeof entry.source === "string" ? entry.source : undefined,
        };
      }
      return out;
    } catch {
      return {};
    }
  }
  private writeAvatarMeta(meta: AvatarMeta) {
    mkdirSync(this.avatarDir(), { recursive: true });
    const path = join(this.avatarDir(), "meta.json");
    writeFileSync(`${path}.tmp`, JSON.stringify(meta, null, 2));
    renameSync(`${path}.tmp`, path);
  }
  avatarSource(id: string): string | undefined {
    if (!SAFE_ID.test(id)) return;
    const entry = this.readAvatarMeta()[id];
    if (!entry) return;
    const filePath = join(this.avatarDir(), entry.file);
    return existsSync(filePath) ? entry.source : undefined;
  }
  avatarDataUrl(id: string): string | undefined {
    if (!SAFE_ID.test(id)) return;
    const entry = this.readAvatarMeta()[id];
    if (!entry) return;
    const filePath = join(this.avatarDir(), entry.file);
    if (!existsSync(filePath)) return;
    try {
      const buf = readFileSync(filePath);
      if (!buf.length || buf.length > MAX_AVATAR_BYTES) return;
      return `data:${entry.mime};base64,${buf.toString("base64")}`;
    } catch {
      return;
    }
  }
  loadAvatars(): Record<string, string> {
    const avatars: Record<string, string> = {};
    for (const account of this.config.accounts) {
      const url = this.avatarDataUrl(account.id);
      if (url) avatars[account.id] = url;
    }
    return avatars;
  }
  saveAvatar(id: string, data: Buffer, mime: AvatarMime, source?: string): string {
    if (!SAFE_ID.test(id) || !data.length || data.length > MAX_AVATAR_BYTES) throw Error();
    mkdirSync(this.avatarDir(), { recursive: true });
    const file = `${id}.${AVATAR_EXT[mime]}`;
    const filePath = join(this.avatarDir(), file);
    writeFileSync(`${filePath}.tmp`, data);
    renameSync(`${filePath}.tmp`, filePath);
    const meta = this.readAvatarMeta();
    const prev = meta[id]?.file;
    if (prev && prev !== file) {
      try {
        unlinkSync(join(this.avatarDir(), prev));
      } catch {}
    }
    meta[id] = { file, mime, source };
    this.writeAvatarMeta(meta);
    return `data:${mime};base64,${data.toString("base64")}`;
  }
  removeAvatar(id: string) {
    if (!SAFE_ID.test(id)) return;
    const meta = this.readAvatarMeta();
    const entry = meta[id];
    if (!entry) return;
    try {
      unlinkSync(join(this.avatarDir(), entry.file));
    } catch {}
    delete meta[id];
    this.writeAvatarMeta(meta);
  }
  remove(id: string) {
    this.db.prepare("DELETE FROM feeds WHERE k LIKE ?").run(`${id}:%`);
    for (const space of this.config.spaces)
      for (const c of space.columns)
        if (c.account === id) this.db.prepare("DELETE FROM positions WHERE k=?").run(c.id);
    this.removeAvatar(id);
  }
  clear() {
    this.db.exec("DELETE FROM feeds; DELETE FROM positions");
  }
}
