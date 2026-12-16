import { createHash } from "node:crypto";
import { z } from "zod";
import { handle, type Post, type Profile } from "../shared";

const object = z.record(z.string(), z.unknown());
function obj(v: unknown): Record<string, unknown> {
  return object.safeParse(v).data ?? {};
}
function arr(v: unknown) {
  return Array.isArray(v) ? v : [];
}
function str(v: unknown) {
  return typeof v === "string" ? v : "";
}
export function mediaURL(input: unknown, host = "pbs.twimg.com") {
  try {
    const url = new URL(str(input));
    if (url.protocol === "https:" && url.host === host && !url.username && !url.password) return url.href;
  } catch {}
}
function count(v: unknown) {
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : undefined;
}
export function parseProfile(payload: unknown, expected: string): Profile | undefined {
  const data = obj(obj(payload).data);
  const user = obj(obj(data.user ?? data.user_result).result);
  const legacy = obj(user.legacy),
    core = obj(user.core);
  const id = handle.safeParse(core.screen_name ?? legacy.screen_name).data;
  if (!id || id.toLowerCase() !== expected.toLowerCase()) return;
  const entity = obj(arr(obj(obj(legacy.entities).url).urls)[0]);
  const website = str(entity.expanded_url ?? legacy.url);
  const pinned = str(arr(legacy.pinned_tweet_ids_str)[0]);
  return {
    user: id,
    name: str(core.name ?? legacy.name) || id,
    bio: str(legacy.description ?? obj(user.profile_bio).description),
    avatar: mediaURL(obj(user.avatar).image_url ?? legacy.profile_image_url_https),
    banner: mediaURL(legacy.profile_banner_url),
    location: str(obj(user.location).location ?? legacy.location),
    website: /^https?:\/\//i.test(website) ? website : undefined,
    joined: Date.parse(str(core.created_at ?? legacy.created_at)) || undefined,
    followers: count(legacy.followers_count),
    following: count(legacy.friends_count),
    verified: !!(user.is_blue_verified || legacy.verified),
    locked: !!(obj(user.privacy).protected ?? legacy.protected),
    pinned: /^\d+$/.test(pinned) ? pinned : undefined,
    fetched: Date.now(),
  };
}
function post(raw: unknown, depth = 0): Post | undefined {
  if (depth > 2) return;
  const root = obj(raw),
    t = obj(root.tweet ?? root),
    l = obj(t.legacy);
  const u = obj(obj(obj(t.core).user_results).result),
    a = obj(u.legacy),
    c = obj(u.core);
  const user = handle.safeParse(c.screen_name ?? a.screen_name).data;
  const id = str(t.rest_id ?? l.id_str);
  if (!user || !/^\d+$/.test(id)) return;
  // アカウントにより投稿情報が legacy と details / counts に分かれる。
  const details = obj(t.details),
    counts = obj(t.counts);
  const rt = post(
    obj(l.retweeted_status_result ?? l.retweeted_status_results ?? t.retweeted_status_results).result,
    depth + 1,
  );
  if (rt) return { ...rt, rt: user };
  const note = obj(obj(obj(t.note_tweet).note_tweet_results).result);
  let text = str(note.text) || str(details.full_text) || str(l.full_text);
  const urls = arr(t.url_entities).length ? arr(t.url_entities) : arr(obj(l.entities).urls);
  for (const entry of urls) {
    const e = obj(entry);
    if (e.url && e.expanded_url) text = text.replace(str(e.url), str(e.expanded_url));
  }
  const media: Post["media"] = [];
  const candidates =
    [obj(l.extended_entities).media, t.media_entities, obj(l.entities).media]
      .map(arr)
      .find((v) => v.length) ?? [];
  for (const entry of candidates) {
    const e = obj(entry),
      url = mediaURL(e.media_url_https);
    if (!url) continue;
    const mp4 = arr(obj(e.video_info).variants)
      .map(obj)
      .filter((v) => v.content_type === "video/mp4")
      .sort((a, b) => Number(b.bitrate) - Number(a.bitrate))[0];
    media.push({ url, video: mediaURL(mp4?.url, "video.twimg.com"), gif: e.type === "animated_gif" });
    if (e.url) text = text.replace(str(e.url), "");
  }
  const timestamp = Number(details.created_at_ms);
  const created =
    Number.isFinite(timestamp) && timestamp > 0 && timestamp < 8640000000000000
      ? timestamp
      : Date.parse(str(l.created_at)) || 0;
  const quote = post(obj(t.quoted_status_result ?? t.quoted_tweet_results).result, depth + 1);
  if (!text.trim() && !media.length && !quote) return;
  return {
    id,
    user,
    name: str(c.name ?? a.name) || user,
    avatar: mediaURL(obj(u.avatar).image_url ?? a.profile_image_url_https),
    verified: !!(u.is_blue_verified || a.verified),
    locked: !!(obj(u.privacy).protected ?? a.protected),
    bio: str(a.description),
    text: text.replaceAll("&amp;", "&").replaceAll("&lt;", "<").replaceAll("&gt;", ">").trim(),
    media,
    time: created,
    reply: str(l.in_reply_to_screen_name ?? details.in_reply_to_screen_name),
    parent: str(l.in_reply_to_status_id_str ?? details.in_reply_to_status_id_str),
    quote,
    stats: [
      counts.reply_count ?? l.reply_count,
      counts.retweet_count ?? l.retweet_count,
      counts.favorite_count ?? l.favorite_count,
      obj(t.views).count,
    ].map((n) => String(n ?? "–")),
    link: str(obj(urls[0]).expanded_url),
  };
}
export function emptyNotifications(payload: unknown) {
  const root = obj(payload),
    objects = obj(root.globalObjects);
  if (arr(root.errors).length) return false;
  const data = obj(root.data),
    timeline = obj(obj(data.viewer).notifications_timeline);
  const instructions = arr(obj(root.timeline).instructions ?? obj(timeline.timeline).instructions);
  const entries = instructions.flatMap((i) => arr(obj(i).entries ?? obj(obj(i).addEntries).entries));
  if (entries.some((e) => !/^cursor[-_]/i.test(str(obj(e).entryId)))) return false;
  const emptyMap = (v: unknown) =>
    v !== null && typeof v === "object" && !Array.isArray(v) && Object.keys(obj(v)).length === 0;
  return (
    (emptyMap(objects.tweets) && (!objects.notifications || emptyMap(objects.notifications))) ||
    instructions.some((i) => Array.isArray(obj(i).entries) || Array.isArray(obj(obj(i).addEntries).entries))
  );
}
export function notification(text: string, id: string, time: number): Post {
  const hash = createHash("sha256")
    .update(id || text)
    .digest("hex")
    .slice(0, 24);
  return {
    noticeOnly: true,
    id: `notice-${hash}`,
    user: "",
    name: "通知",
    text,
    media: [],
    time: Number.isFinite(time) ? time : 0,
  };
}
function legacyNotifications(payload: unknown) {
  const objects = obj(obj(payload).globalObjects),
    users = obj(objects.users),
    tweets = obj(objects.tweets);
  const entries = Object.entries(obj(objects.notifications));
  const result: Post[] = [];
  for (const [key, value] of entries) {
    const item = obj(value),
      message = str(obj(item.message).text);
    const template = obj(obj(item.template).aggregateUserActionsV1);
    const ref = obj(obj(arr(template.targetObjects)[0]).tweet);
    const target = str(ref.id_str ?? ref.id);
    const tweet = obj(tweets[target]);
    const author = obj(users[str(tweet.user_id_str)]);
    const p = post({ legacy: tweet, core: { user_results: { result: { legacy: author } } } });
    if (p && message) result.push({ ...p, notice: message, time: Number(item.timestampMs) || p.time });
    else if (message) result.push(notification(message, key, Number(item.timestampMs)));
  }
  const notified = new Set(result.map((p) => p.id));
  for (const value of Object.values(tweets)) {
    const tweet = obj(value),
      author = obj(users[str(tweet.user_id_str)]);
    const p = post({ legacy: tweet, core: { user_results: { result: { legacy: author } } } });
    if (p && !notified.has(p.id) && (!entries.length || p.reply)) result.push(p);
  }
  return result;
}
export function parse(payload: unknown) {
  const found = new Map<string, Post>();
  function visit(v: unknown, depth: number, ad = false) {
    if (depth > 35 || !v || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const entry of v) visit(entry, depth + 1, ad);
      return;
    }
    const o = v as Record<string, unknown>;
    const promoted = ad || !!o.promotedMetadata || str(o.entryId).startsWith("promoted-");
    if (o.itemType === "TimelineNotification" || o.__typename === "TimelineNotification") {
      const text =
        str(obj(o.notification).message) ||
        str(obj(obj(o.notification).message).text) ||
        str(obj(o.message).text) ||
        str(obj(o.richMessage).text);
      if (text) {
        const n = notification(text, str(o.id), Number(o.timestampMs));
        found.set(n.id, n);
      }
    }
    if (o.__typename === "Tweet" || o.__typename === "TweetWithVisibilityResults") {
      const p = post(o);
      if (p) found.set(p.id, { ...p, ad: promoted });
      return;
    }
    if (o.tweet_results || o.tweetResult) {
      const p = post(obj(o.tweet_results ?? o.tweetResult).result);
      if (p) found.set(p.id, { ...p, ad: promoted });
      return;
    }
    for (const item of Object.values(o)) visit(item, depth + 1, promoted);
  }
  visit(payload, 0);
  for (const p of legacyNotifications(payload)) found.set(p.id, p);
  return [...found.values()].filter((p) => !incomplete(p));
}
export function incomplete(p: Post) {
  return (
    !p.text &&
    !p.time &&
    !p.quote &&
    !p.media.length &&
    !p.notice &&
    !p.noticeOnly &&
    p.stats?.slice(0, 3).every((n) => n === "–")
  );
}
export function merge(current: Post[], next: Post[]) {
  const byId = new Map(current.map((p) => [p.id, p]));
  for (const post of next) {
    const old = byId.get(post.id);
    if (old && post.visibleOnly && !old.visibleOnly) continue;
    // 通常の応答で画像や数値が省略されていれば、画面から取得済みの情報で補う。
    if (old?.visibleOnly) {
      const stats = post.stats?.map((n, i) => (n === "–" ? (old.stats?.[i] ?? n) : n)) ?? old.stats;
      byId.set(post.id, { ...post, stats, media: post.media.length ? post.media : old.media });
    } else byId.set(post.id, post);
  }
  return [...byId.values()].sort((a, b) => b.time - a.time).slice(0, 2000);
}
