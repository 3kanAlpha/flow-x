import { expect, it } from "vitest";
import { visiblePosts } from "./visible";

const sample = {
  selected: "For you",
  links: 2,
  articles: 1,
  rows: [
    {
      id: "42",
      user: "example",
      name: "例",
      text: "投稿本文",
      time: "2026-01-01T00:00:00Z",
      photos: ["https://pbs.twimg.com/media/abc", "https://example.org/other"],
    },
  ],
};
it("投稿の識別と画像配信元を検査する", () => {
  const { posts, kind } = visiblePosts(sample);
  expect(kind).toBe("おすすめ");
  expect(posts).toMatchObject([
    {
      id: "42",
      user: "example",
      text: "投稿本文",
      visibleOnly: true,
      media: [{ url: "https://pbs.twimg.com/media/abc" }],
    },
  ]);
  expect(() => visiblePosts({ ...sample, rows: [{ ...sample.rows[0], id: "bad" }] })).toThrow();
});
it("未識別のタブをおすすめとして扱わない", () => {
  expect(visiblePosts({ ...sample, selected: "フォロー中" }).kind).toBe("フォロー中");
  expect(visiblePosts({ ...sample, selected: "" }).kind).toBeUndefined();
});
