import type { Post } from "../../shared";

const AD_CARD_ATTR =
  /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+からの広告|Ads?\s+from\s+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+)$/i;

const STAT_UNITS: Record<string, number> = {
  k: 1_000,
  m: 1_000_000,
  b: 1_000_000_000,
  万: 10_000,
  億: 100_000_000,
};

function hasAdCard(p: Post) {
  if (!p.card) return false;
  return [p.card.title, p.card.description, p.card.domain].some(
    (v) => !!v && v.split(/\r?\n/).some((line) => AD_CARD_ATTR.test(line.trim())),
  );
}

// 統計値文字列（整数・カンマ区切り・K/M/B/万/億表記）を数値へ変換する。未取得や不正値は 0 扱いとする。
export function parseStatCount(raw: string | undefined): number {
  if (!raw) return 0;
  const normalized = raw.normalize("NFKC").trim();
  const match = normalized.match(/^([0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?|[0-9]+(?:\.[0-9]+)?)\s*([kmb万億])?$/i);
  if (!match) return 0;
  const base = Number(match[1].replaceAll(",", ""));
  if (!Number.isFinite(base) || base < 0) return 0;
  const unit = match[2] ? (STAT_UNITS[match[2].toLowerCase()] ?? 1) : 1;
  return Math.round(base * unit);
}

// リポスト数（index 1）といいね数（index 2）の合計を反応スコアとして返す。
function reactionScore(p: Post): number {
  return parseStatCount(p.stats?.[1]) + parseStatCount(p.stats?.[2]);
}

// 対象ポストに紐づく返信ツリーを構築する。
// 広告および GraphQL 取得済みの非返信投稿はフィルター設定に関わらず返信一覧から除外し、
// 各階層で元ポスト作成者本人の返信を先頭（古い順）、それ以外をいいね＋リポスト合計の多い順（同数は新しい順）に並べる。
export function thread(posts: Post[], root: string, author?: string) {
  const rootAuthor = (author || posts.find((p) => p.id === root)?.user || "").toLowerCase();
  const children = new Map<string, Post[]>();
  for (const p of posts) {
    if (p.id === root) continue;
    if (p.ad || hasAdCard(p)) continue;
    // GraphQL取得済みなのに返信先ID(parent)がない投稿は独立した関連投稿のため返信ツリーから除外する。
    if (!p.visibleOnly && !p.parent) continue;
    const parent = p.parent || root;
    const group = children.get(parent) ?? [];
    group.push(p);
    children.set(parent, group);
  }
  const isRootAuthor = (p: Post) => !!rootAuthor && p.user.toLowerCase() === rootAuthor;
  const compareReplies = (a: Post, b: Post) => {
    const aAuthor = isRootAuthor(a);
    const bAuthor = isRootAuthor(b);
    if (aAuthor !== bAuthor) return aAuthor ? -1 : 1;
    if (aAuthor) return a.time - b.time;
    const scoreDiff = reactionScore(b) - reactionScore(a);
    if (scoreDiff !== 0) return scoreDiff;
    return b.time - a.time;
  };
  for (const group of children.values()) {
    group.sort(compareReplies);
  }
  const seen = new Set([root]);
  const result: { post: Post; depth: number }[] = [];
  function visit(id: string, depth: number) {
    if (depth > 60) return;
    for (const post of children.get(id) ?? []) {
      if (seen.has(post.id)) continue;
      seen.add(post.id);
      result.push({ post, depth });
      visit(post.id, depth + 1);
    }
  }
  visit(root, 0);
  return result;
}
