import type { Post } from "../../shared";

const AD_CARD_ATTR =
  /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+からの広告|Ads?\s+from\s+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+)$/i;

function hasAdCard(p: Post) {
  if (!p.card) return false;
  return [p.card.title, p.card.description, p.card.domain].some(
    (v) => !!v && v.split(/\r?\n/).some((line) => AD_CARD_ATTR.test(line.trim())),
  );
}

// 対象ポストに紐づく返信ツリーを構築する。
// 広告および GraphQL 取得済みの非返信投稿はフィルター設定に関わらず返信一覧から除外する。
export function thread(posts: Post[], root: string) {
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
