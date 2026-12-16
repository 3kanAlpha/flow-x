import { z } from "zod";
import { handle, type Post } from "../shared";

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
  const rt = post(obj(l.retweeted_status_result).result, depth + 1);
  if (rt) return { ...rt, rt: user };
  const note = obj(obj(obj(t.note_tweet).note_tweet_results).result);
  let text = str(note.text ?? l.full_text);
  for (const entry of arr(obj(l.entities).urls)) {
    const e = obj(entry);
    if (e.url && e.expanded_url) text = text.replace(str(e.url), str(e.expanded_url));
  }
  const media: Post["media"] = [];
  for (const entry of arr(obj(l.extended_entities).media)) {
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
    time: Date.parse(str(l.created_at)) || 0,
    reply: str(l.in_reply_to_screen_name),
    parent: str(l.in_reply_to_status_id_str),
    quote: post(obj(t.quoted_status_result).result, depth + 1),
    stats: [l.reply_count, l.retweet_count, l.favorite_count, obj(t.views).count].map((n) =>
      String(n ?? "–"),
    ),
    link: str(obj(arr(obj(l.entities).urls)[0]).expanded_url),
  };
}
function legacyNotifications(payload: unknown) {
  const objects = obj(obj(payload).globalObjects),
    users = obj(objects.users),
    tweets = obj(objects.tweets);
  const entries = Object.values(obj(objects.notifications));
  const result: Post[] = [];
  for (const value of entries) {
    const item = obj(value),
      message = str(obj(item.message).text);
    const template = obj(obj(item.template).aggregateUserActionsV1);
    const target = str(obj(obj(arr(template.targetObjects)[0]).tweet).id);
    const tweet = obj(tweets[target]);
    const author = obj(users[str(tweet.user_id_str)]);
    const p = post({ legacy: tweet, core: { user_results: { result: { legacy: author } } } });
    if (p && message) result.push({ ...p, notice: message, time: Number(item.timestampMs) || p.time });
  }
  if (!entries.length)
    for (const value of Object.values(tweets)) {
      const tweet = obj(value),
        author = obj(users[str(tweet.user_id_str)]);
      const p = post({ legacy: tweet, core: { user_results: { result: { legacy: author } } } });
      if (p) result.push(p);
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
    if (o.tweet_results || o.tweetResult) {
      const p = post(obj(o.tweet_results ?? o.tweetResult).result);
      if (p) found.set(p.id, { ...p, ad: promoted });
      return;
    }
    for (const item of Object.values(o)) visit(item, depth + 1, promoted);
  }
  visit(payload, 0);
  for (const p of legacyNotifications(payload)) found.set(p.id, p);
  return [...found.values()];
}
export function merge(current: Post[], next: Post[]) {
  return [...new Map([...current, ...next].map((p) => [p.id, p])).values()]
    .sort((a, b) => b.time - a.time)
    .slice(0, 2000);
}
