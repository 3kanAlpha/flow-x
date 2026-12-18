import { createHash } from "node:crypto";
import { z } from "zod";
import { handle, type LinkCard, type Post, type Profile } from "../shared";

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
export function safeHttpURL(input: unknown) {
  try {
    const url = new URL(str(input));
    if ((url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password) return url.href;
  } catch {}
}
function hostnameOf(rawUrl: string) {
  try {
    const host = new URL(rawUrl).hostname.replace(/^www\./i, "");
    return host.toLowerCase() === "t.co" ? "" : host;
  } catch {
    return "";
  }
}
const CARD_IMAGE_KEYS = [
  "photo_image_full_size_large",
  "summary_photo_image_large",
  "thumbnail_image_large",
  "summary_photo_image",
  "photo_image_full_size",
  "thumbnail_image",
  "player_image_large",
  "player_image",
  "photo_image_full_size_original",
  "summary_photo_image_original",
  "thumbnail_image_original",
];
const NON_LINK_CARD =
  /(?:^|:)(?:poll\d|audiospace|broadcast|live_event|periscope|moment|community|list|message_me)/i;
function extractCard(
  tweet: Record<string, unknown>,
  external: Map<string, string>,
  links: Set<string>,
  targets: Set<string>,
  quoteUrls: Set<string>,
): LinkCard | undefined {
  const cardRoot = obj(tweet.card);
  if (!Object.keys(cardRoot).length) return;
  const cardLegacy = obj(cardRoot.legacy);
  const cardName = str(cardLegacy.name ?? cardRoot.name);
  if (cardName && NON_LINK_CARD.test(cardName)) return;

  const bindings = new Map<string, Record<string, unknown>>();
  const rawBindings = cardLegacy.binding_values ?? cardRoot.binding_values;
  if (Array.isArray(rawBindings)) {
    for (const entry of rawBindings) {
      const item = obj(entry);
      const k = str(item.key);
      if (k) bindings.set(k, obj(item.value));
    }
  } else if (rawBindings && typeof rawBindings === "object") {
    for (const [k, v] of Object.entries(rawBindings as Record<string, unknown>)) {
      bindings.set(k, obj(v));
    }
  }
  const bStr = (k: string) => str(bindings.get(k)?.string_value).trim();
  const bImg = (k: string) => mediaURL(obj(bindings.get(k)?.image_value).url);

  let rawUrl = "";
  let title = "";
  let description = "";
  let domain = "";
  let image: string | undefined;

  const unifiedSource = bindings.get("unified_card")?.string_value ?? cardLegacy.unified_card ?? cardRoot.unified_card;
  if (unifiedSource) {
    let unified: Record<string, unknown> = {};
    if (typeof unifiedSource === "string") {
      try {
        unified = obj(JSON.parse(unifiedSource));
      } catch {}
    } else {
      unified = obj(unifiedSource);
    }
    for (const dest of Object.values(obj(unified.destination_objects))) {
      const d = obj(dest);
      const urlData = obj(obj(d.data).url_data);
      const u = str(urlData.url);
      if (u) {
        rawUrl = u;
        domain = str(urlData.vanity).trim();
        break;
      }
    }
    for (const comp of Object.values(obj(unified.component_objects))) {
      const c = obj(comp);
      const data = obj(c.data);
      if (c.type === "details") {
        title ||= str(obj(data.title).content).trim();
        description ||= str(obj(data.subtitle).content).trim();
      }
    }
    for (const media of Object.values(obj(unified.media_entities))) {
      const found = mediaURL(obj(media).media_url_https);
      if (found) {
        image = found;
        break;
      }
    }
  }

  rawUrl ||= bStr("card_url") || str(cardLegacy.url) || str(cardRoot.url) || str(cardRoot.rest_id);
  title ||= bStr("title") || str(cardRoot.title).trim();
  description ||= bStr("description") || str(cardRoot.description).trim();
  domain ||= bStr("vanity_url") || bStr("domain") || str(cardRoot.domain).trim();
  if (!image) {
    for (const k of CARD_IMAGE_KEYS) {
      const candidate = bImg(k);
      if (candidate) {
        image = candidate;
        break;
      }
    }
    image ||= mediaURL(cardRoot.image_url);
  }

  const resolved = external.get(rawUrl) ?? rawUrl;
  const url = safeHttpURL(resolved);
  if (!url) return;
  if (links.has(rawUrl) || targets.has(url) || quoteUrls.has(rawUrl) || quoteUrls.has(url)) return;
  if (!title && !description && !image) return;
  const finalDomain = domain || hostnameOf(url);
  return {
    url,
    title: title ? title.slice(0, 300) : undefined,
    description: description && description !== title ? description.slice(0, 400) : undefined,
    domain: finalDomain ? finalDomain.slice(0, 120) : undefined,
    image,
  };
}
function count(v: unknown) {
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : undefined;
}
export function parseProfile(payload: unknown, expected: string): Profile | undefined {
  const data = obj(obj(payload).data);
  let user = obj(obj(data.user ?? data.user_result ?? data.user_result_by_screen_name).result);
  if (!Object.keys(user).length) {
    for (const value of Object.values(data)) {
      const candidate = obj(obj(value).result);
      if (obj(candidate.core).screen_name || obj(candidate.legacy).screen_name) {
        user = candidate;
        break;
      }
    }
  }
  const legacy = obj(user.legacy),
    core = obj(user.core),
    meta = obj(user.profile_metadata);
  const id = handle.safeParse(core.screen_name ?? legacy.screen_name).data;
  if (!id || id.toLowerCase() !== expected.toLowerCase()) return;
  const entity = obj(arr(obj(obj(legacy.entities).url).urls)[0]);
  const website = str(entity.expanded_url ?? legacy.url);
  const pinnedList = [
    ...arr(legacy.pinned_tweet_ids_str),
    ...arr(user.pinned_tweet_ids_str),
    ...arr(user.pinned_tweet_ids),
    ...arr(meta.pinned_tweet_ids_str),
    ...arr(meta.pinned_tweet_ids),
  ];
  const pinned = pinnedList.map((v) => (typeof v === "number" ? String(v) : str(v))).find((v) => /^\d+$/.test(v));
  return {
    user: id,
    name: str(core.name ?? legacy.name) || id,
    bio: str(legacy.description ?? obj(user.profile_bio).description),
    avatar: mediaURL(obj(user.avatar).image_url ?? legacy.profile_image_url_https),
    banner: mediaURL(legacy.profile_banner_url ?? user.profile_banner_url),
    location: str(obj(user.location).location ?? legacy.location),
    website: /^https?:\/\//i.test(website) ? website : undefined,
    joined: Date.parse(str(core.created_at ?? legacy.created_at)) || undefined,
    followers: count(legacy.followers_count),
    following: count(legacy.friends_count),
    verified: !!(
      user.is_blue_verified ||
      legacy.verified ||
      obj(user.verification).is_blue_verified ||
      obj(user.verification).verified
    ),
    locked: !!(obj(user.privacy).protected ?? legacy.protected),
    pinned,
    fetched: Date.now(),
  };
}
// X はメディア本体を従来の entities または投稿直下の別フィールドに格納する。
// 直下だけを調べ、引用先の画像や投稿者アイコンを本文に取り込まない。
function attachments(tweet: Record<string, unknown>, legacy: Record<string, unknown>) {
  const refs = arr(obj(legacy.entities).media).map(obj);
  const entries = [...arr(obj(legacy.extended_entities).media)];
  for (const value of Object.values(tweet)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item && typeof item === "object" && "media_url_https" in item) entries.push(item);
    }
  }
  const items = new Map<string, Post["media"][number]>();
  const links = new Set<string>();
  const targets = new Set<string>();
  for (const raw of [...entries, ...refs]) {
    const e = obj(raw);
    if (str(e.expanded_url)) targets.add(str(e.expanded_url));
    const url = mediaURL(e.media_url_https);
    if (!url) continue;
    const video = arr(obj(e.video_info).variants)
      .map(obj)
      .filter((v) => v.content_type === "video/mp4")
      .sort((a, b) => (count(b.bitrate) ?? 0) - (count(a.bitrate) ?? 0))
      .map((v) => mediaURL(v.url, "video.twimg.com"))
      .find(Boolean);
    if (!items.has(url) || video) items.set(url, { url, video, gif: e.type === "animated_gif" });
    if (str(e.url)) links.add(str(e.url));
  }
  return { media: [...items.values()], links, refs, targets };
}
// 「返信先」表示と重複する本文先頭の @handle だけを除去し、返信先と異なるユーザーへのメンションは維持する。
export function stripReplyPrefix(text: string, reply: string, hasAttachment = false) {
  const trimmed = text.trim();
  const target = handle.safeParse(reply).data;
  if (!trimmed || !target) return trimmed;
  const stripped = trimmed.replace(new RegExp(`^@${target}(?=$|\\s)[ \\t\\r\\n]*`, "i"), "");
  return stripped || hasAttachment ? stripped : trimmed;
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
  const { media, links, refs, targets } = attachments(t, l);
  if (media.length) {
    for (const ref of refs) {
      if (str(ref.url)) links.add(str(ref.url));
    }
  }
  const urls = [
    ...arr(t.url_entities),
    ...arr(obj(t.entities).urls),
    ...arr(obj(details.entities).urls),
    ...arr(obj(l.entities).urls),
    ...arr(obj(note.entity_set).urls),
  ].map(obj);
  const external = new Map<string, string>();
  for (const e of urls) {
    const short = str(e.url),
      expanded = str(e.expanded_url);
    if (!short) continue;
    if (media.length && targets.has(expanded)) links.add(short);
    else external.set(short, expanded || short);
  }
  const quotePermalink = obj(l.quoted_status_permalink);
  const quoteUrls = new Set<string>(
    [str(quotePermalink.url), str(quotePermalink.expanded)].filter(Boolean),
  );
  // URL が省略される形式では、添付情報があり、通常リンクでも引用でもない末尾だけを対象にする。
  const trailing = text.match(/https?:\/\/t\.co\/[A-Za-z0-9]+(?=\s*$)/)?.[0];
  const end = arr(details.display_text_range)[1];
  const hidden =
    trailing &&
    Number.isInteger(end) &&
    end >= 0 &&
    end <= Array.from(text.slice(0, text.lastIndexOf(trailing))).length;
  if (
    media.length &&
    trailing &&
    !links.size &&
    !external.has(trailing) &&
    trailing !== str(quotePermalink.url) &&
    (targets.size || hidden)
  )
    links.add(trailing);
  text = text.replace(/https?:\/\/t\.co\/[A-Za-z0-9]+/g, (match) =>
    links.has(match) ? "" : (external.get(match) ?? match),
  );
  const link = urls.find(
    (e) => str(e.expanded_url) && !links.has(str(e.url)) && !targets.has(str(e.expanded_url)),
  );
  const card = extractCard(t, external, links, targets, quoteUrls);
  const timestamp = Number(details.created_at_ms);
  const created =
    Number.isFinite(timestamp) && timestamp > 0 && timestamp < 8640000000000000
      ? timestamp
      : Date.parse(str(l.created_at)) || 0;
  const quote = post(obj(t.quoted_status_result ?? t.quoted_tweet_results).result, depth + 1);
  if (!text.trim() && !media.length && !quote && !card) return;
  const reply = str(l.in_reply_to_screen_name ?? details.in_reply_to_screen_name);
  const decoded = text.replaceAll("&amp;", "&").replaceAll("&lt;", "<").replaceAll("&gt;", ">").trim();
  const cleanText = stripReplyPrefix(decoded, reply, !!(media.length || quote || card));
  return {
    id,
    user,
    name: str(c.name ?? a.name) || user,
    avatar: mediaURL(obj(u.avatar).image_url ?? a.profile_image_url_https),
    verified: !!(
      u.is_blue_verified ||
      a.verified ||
      obj(u.verification).is_blue_verified ||
      obj(u.verification).verified
    ),
    locked: !!(obj(u.privacy).protected ?? a.protected),
    bio: str(a.description || obj(u.profile_bio).description),
    text: cleanText,
    media,
    time: created,
    reply,
    parent: str(l.in_reply_to_status_id_str ?? details.in_reply_to_status_id_str),
    quote,
    stats: [
      counts.reply_count ?? l.reply_count,
      counts.retweet_count ?? l.retweet_count,
      counts.favorite_count ?? l.favorite_count,
      obj(t.views).count,
    ].map((n) => String(n ?? "–")),
    link: str(link?.expanded_url),
    card,
  };
}
export function emptyNotifications(payload: unknown) {
  const root = obj(payload),
    objects = obj(root.globalObjects);
  if (arr(root.errors).length) return false;
  const data = obj(root.data);
  const viewerUser = obj(obj(obj(data.viewer_v2).user_results).result);
  const timeline = obj(obj(data.viewer).notifications_timeline ?? viewerUser.notification_timeline);
  const instructions = arr(obj(root.timeline).instructions ?? obj(timeline.timeline).instructions);
  const entries = instructions.flatMap((i) => arr(obj(i).entries ?? obj(obj(i).addEntries).entries));
  const isCursor = (e: unknown) => {
    const item = obj(e);
    const id = str(item.entryId ?? item.entry_id);
    const content = obj(item.content);
    return (
      /^cursor[-_]/i.test(id) ||
      content.__typename === "TimelineTimelineCursor" ||
      content.entryType === "TimelineTimelineCursor"
    );
  };
  if (entries.some((e) => !isCursor(e))) return false;
  const emptyMap = (v: unknown) =>
    v !== null && typeof v === "object" && !Array.isArray(v) && Object.keys(obj(v)).length === 0;
  return (
    (emptyMap(objects.tweets) && (!objects.notifications || emptyMap(objects.notifications))) ||
    instructions.some((i) => Array.isArray(obj(i).entries) || Array.isArray(obj(obj(i).addEntries).entries))
  );
}
export function notification(
  text: string,
  id: string,
  time: number,
  extra?: { avatars?: string[]; link?: string },
): Post {
  const hash = createHash("sha256")
    .update(id || text)
    .digest("hex")
    .slice(0, 24);
  const avatars = extra?.avatars?.length ? extra.avatars : undefined;
  return {
    noticeOnly: true,
    id: `notice-${hash}`,
    user: "",
    name: "通知",
    text,
    avatar: avatars?.[0],
    avatars,
    link: extra?.link,
    media: [],
    time: Number.isFinite(time) ? time : 0,
  };
}
function extractAvatars(root: unknown, max = 8) {
  const urls = new Set<string>();
  function scan(v: unknown, depth: number) {
    if (depth > 12 || urls.size >= max || !v) return;
    if (typeof v === "string") {
      const safe = mediaURL(v);
      if (safe && new URL(safe).pathname.startsWith("/profile_images/")) urls.add(safe);
      return;
    }
    if (Array.isArray(v)) {
      for (const item of v) scan(item, depth + 1);
      return;
    }
    if (typeof v === "object") {
      for (const value of Object.values(v as Record<string, unknown>)) scan(value, depth + 1);
    }
  }
  scan(root, 0);
  return [...urls];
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
    else if (message) {
      const fromAvatars = arr(template.fromUsers)
        .map((entry) => {
          const u = obj(obj(entry).user);
          const uid = str(u.id_str ?? u.id);
          return mediaURL(obj(users[uid]).profile_image_url_https);
        })
        .filter((url): url is string => !!url);
      result.push(notification(message, key, Number(item.timestampMs), { avatars: fromAvatars }));
    }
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
const RELATED_SECTION = /^(?:RelatedTweet|DiscoverMore|MoreTweets|Related)$/i;
const RELATED_LABEL =
  /^(?:さらに見つける|もっと見つける|もっと探す|関連するポスト|関連ポスト|関連するツイート|関連ツイート|その他のポスト|おすすめのポスト|X全体から|Discover more|Related posts?|More posts?|Related tweets?|More to explore|More from X|Sourced from across X)$/i;
function isRelatedConversationNode(o: Record<string, unknown>) {
  const section = str(
    obj(obj(obj(o.clientEventInfo).details).conversationDetails).conversationSection ??
      obj(obj(obj(obj(o.content).clientEventInfo).details).conversationDetails).conversationSection,
  );
  if (section && RELATED_SECTION.test(section)) return true;
  const entryId = str(o.entryId ?? o.entry_id);
  return /^(?:tweetdetail-related|related[-_]|discover[-_]|label-discover)/i.test(entryId);
}
function isRelatedDividerEntry(v: unknown) {
  const o = obj(v);
  const content = obj(o.content);
  const itemContent = obj(content.itemContent);
  const label = str(
    itemContent.text ??
      obj(itemContent.header).text ??
      obj(content.header).text ??
      o.text,
  ).trim();
  if (label && RELATED_LABEL.test(label)) return true;
  const entryId = str(o.entryId ?? o.entry_id);
  return /^label[-_]/i.test(entryId) && /(?:discover|related|more)/i.test(entryId);
}
const AD_CARD_ATTR =
  /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+からの広告|Ads?\s+from\s+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+)$/i;
function isAdCard(card: LinkCard | undefined) {
  if (!card) return false;
  return [card.title, card.description, card.domain].some(
    (v) => !!v && v.split(/\r?\n/).some((line) => AD_CARD_ATTR.test(line.trim())),
  );
}
export function parse(payload: unknown) {
  const found = new Map<string, Post>();
  function visit(v: unknown, depth: number, ad = false, pinned = false, inThread = false) {
    if (depth > 35 || !v || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const entry of v) {
        if (inThread && isRelatedDividerEntry(entry)) break;
        visit(entry, depth + 1, ad, pinned, inThread);
      }
      return;
    }
    const o = v as Record<string, unknown>;
    if (isRelatedConversationNode(o)) return;
    const entryId = str(o.entryId ?? o.entry_id);
    const eventInfo = obj(o.clientEventInfo ?? obj(o.content).clientEventInfo);
    const promoted =
      ad ||
      !!o.promotedMetadata ||
      !!o.promoted_metadata ||
      !!o.promotedContent ||
      !!o.promoted_content ||
      !!o.adMetadata ||
      !!o.ad_metadata ||
      /(?:^|[-_])promoted(?:[-_]|$)/i.test(entryId) ||
      o.__typename === "TimelinePromotedTweet" ||
      str(o.itemType) === "TimelinePromotedTweet" ||
      /^Promoted$/i.test(str(o.tweetDisplayType ?? o.tweet_display_type ?? o.displayType)) ||
      /(?:^|[-_])promoted(?:[-_]|$)/i.test(str(eventInfo.component)) ||
      /(?:^|[-_])promoted(?:[-_]|$)/i.test(str(eventInfo.element));
    const isPinned =
      pinned ||
      o.type === "TimelinePinEntry" ||
      o.__typename === "TimelinePinEntry" ||
      /^pin[-_]/i.test(entryId);
    if (o.itemType === "TimelineNotification" || o.__typename === "TimelineNotification") {
      const inner = obj(o.notification);
      const text =
        str(inner.message) ||
        str(obj(inner.message).text) ||
        str(obj(inner.rich_message).text) ||
        str(obj(o.message).text) ||
        str(obj(o.richMessage).text) ||
        str(obj(o.rich_message).text);
      if (text) {
        const avatars = extractAvatars(o);
        const n = notification(
          text,
          str(o.id || inner.id),
          Number(o.timestampMs ?? o.timestamp_ms ?? inner.timestampMs ?? inner.timestamp_ms),
          { avatars },
        );
        found.set(n.id, n);
      }
    }
    if (o.__typename === "Tweet" || o.__typename === "TweetWithVisibilityResults") {
      const p = post(o);
      if (p) {
        const prev = found.get(p.id);
        found.set(p.id, {
          ...p,
          ad: !!(prev?.ad || promoted || isAdCard(p.card)),
          pinned: isPinned || prev?.pinned || undefined,
        });
      }
      return;
    }
    if (o.tweet_results || o.tweetResult) {
      const p = post(obj(o.tweet_results ?? o.tweetResult).result);
      if (p) {
        const prev = found.get(p.id);
        found.set(p.id, {
          ...p,
          ad: !!(prev?.ad || promoted || isAdCard(p.card)),
          pinned: isPinned || prev?.pinned || undefined,
        });
      }
      return;
    }
    for (const [k, item] of Object.entries(o)) {
      visit(item, depth + 1, promoted, isPinned, inThread || k === "threaded_conversation_with_injections_v2");
    }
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
    !p.card &&
    !p.notice &&
    !p.noticeOnly &&
    p.stats?.slice(0, 3).every((n) => n === "–")
  );
}
export type MergeStrategy = "time" | "prepend" | "append";
function combinePost(old: Post | undefined, incoming: Post): Post {
  if (!old) return incoming;
  if (incoming.noticeOnly && old.noticeOnly) {
    const avatars = incoming.avatars?.length ? incoming.avatars : old.avatars;
    return {
      ...incoming,
      cachedAt: old.cachedAt ?? incoming.cachedAt,
      time: incoming.time || old.time,
      avatar: incoming.avatar ?? avatars?.[0] ?? old.avatar,
      avatars,
      link: incoming.link ?? old.link,
    };
  }
  if (incoming.visibleOnly && !old.visibleOnly) {
    const stats = old.stats?.map((n, i) => (n === "–" ? (incoming.stats?.[i] ?? n) : n)) ?? incoming.stats;
    return {
      ...old,
      stats,
      ad: old.ad || incoming.ad,
      pinned: incoming.pinned ?? old.pinned,
      card: old.card ?? incoming.card,
    };
  }
  // 通常の応答で画像や数値が省略されていれば、画面から取得済みの情報で補う。
  if (old.visibleOnly) {
    const stats = incoming.stats?.map((n, i) => (n === "–" ? (old.stats?.[i] ?? n) : n)) ?? old.stats;
    return {
      ...incoming,
      cachedAt: old.cachedAt ?? incoming.cachedAt,
      stats,
      ad: old.ad || incoming.ad,
      pinned: incoming.pinned ?? old.pinned,
      media: incoming.media.length ? incoming.media : old.media,
      card: incoming.visibleOnly ? incoming.card : (incoming.card ?? old.card),
    };
  }
  return { ...incoming, cachedAt: old.cachedAt ?? incoming.cachedAt };
}
export function merge(current: Post[], next: Post[], strategy: MergeStrategy = "time") {
  const hasNewPinned = next.some((p) => p.pinned);
  const byId = new Map(
    current.map((p) => [p.id, hasNewPinned && p.pinned ? { ...p, pinned: undefined } : p]),
  );
  const compactNotice = (text: string) =>
    text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && l !== "·" && l !== "・")
      .join("")
      .replace(/[·・]\s*(?:(?:\d{4}年)?\d{1,2}月\d{1,2}日|\d+\s*(?:秒前?|分前?|時間前?|日前?|[smhd])|[A-Za-z]{3}\s+\d{1,2}(?:,\s*\d{4})?)?/gi, "")
      .replace(/\s+/g, "");
  const nextOrder: string[] = [];
  const nextSeen = new Set<string>();
  for (const post of next) {
    // 同じ投稿が生テキストの仮通知(noticeOnly)として残っていた場合は構造化済みの投稿に置き換える。
    if (!post.noticeOnly && post.user && post.text) {
      const snippet = post.text.slice(0, 24);
      for (const [id, existing] of byId) {
        if (
          existing.noticeOnly &&
          existing.text.includes(`@${post.user}`) &&
          existing.text.includes(snippet)
        )
          byId.delete(id);
      }
    }
    // 改行や末尾時刻の差だけでIDが変わった旧形式のnoticeOnlyを新しい整形済みnoticeOnlyで置き換え、アイコン等のメタ情報を引き継ぐ。
    let merged = post;
    if (post.noticeOnly && post.text) {
      const sig = compactNotice(post.text);
      for (const [id, existing] of byId) {
        if (id !== post.id && existing.noticeOnly && compactNotice(existing.text) === sig) {
          merged = combinePost(existing, merged);
          byId.delete(id);
        }
      }
    }
    byId.set(merged.id, combinePost(byId.get(merged.id), merged));
    if (!nextSeen.has(merged.id)) {
      nextSeen.add(merged.id);
      nextOrder.push(merged.id);
    }
  }
  if (strategy === "time") return [...byId.values()].sort((a, b) => b.time - a.time).slice(0, 2000);
  const currentOrder: string[] = [];
  const currentSeen = new Set<string>();
  for (const item of current) {
    if (byId.has(item.id) && !currentSeen.has(item.id)) {
      currentSeen.add(item.id);
      currentOrder.push(item.id);
    }
  }
  const orderedIds =
    strategy === "prepend"
      ? [...nextOrder, ...currentOrder.filter((id) => !nextSeen.has(id))]
      : [...currentOrder, ...nextOrder.filter((id) => !currentSeen.has(id))];
  const ordered: Post[] = [];
  for (const id of orderedIds) {
    const item = byId.get(id);
    if (item) ordered.push(item);
    if (ordered.length >= 2000) break;
  }
  return ordered;
}
