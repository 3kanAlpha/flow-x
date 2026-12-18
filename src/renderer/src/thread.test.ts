import { expect, it } from "vitest";
import type { Post } from "../../shared";
import { thread } from "./thread";

function makePost(overrides: Partial<Post> & Pick<Post, "id" | "text">): Post {
  return {
    user: "alice",
    name: "Alice",
    time: 1_700_000_000_000,
    media: [],
    ...overrides,
  };
}

it("返信ツリーから広告を常に除外し、通常返信と階層返信を保持する", () => {
  const posts: Post[] = [
    makePost({ id: "100", text: "対象ポスト" }),
    makePost({ id: "101", text: "x-web広告", visibleOnly: true, ad: true }),
    makePost({
      id: "107",
      text: "カード内広告表記のみのキャッシュ済み広告",
      visibleOnly: true,
      card: { title: "今すぐ注文", description: "starlink.comからの広告", domain: "starlink.com" },
    }),
    makePost({ id: "102", text: "x-web返信", visibleOnly: true }),
    makePost({ id: "103", text: "GraphQL広告（parent付き）", parent: "100", ad: true }),
    makePost({ id: "104", text: "GraphQL独立投稿" }),
    makePost({ id: "105", text: "GraphQL直接返信", parent: "100" }),
    makePost({ id: "106", text: "GraphQL孫返信", parent: "105" }),
  ];
  expect(thread(posts, "100").map((item) => ({ id: item.post.id, depth: item.depth }))).toEqual([
    { id: "102", depth: 0 },
    { id: "105", depth: 0 },
    { id: "106", depth: 1 },
  ]);
});
