import { expect, it } from "vitest";
import type { Post } from "../../shared";
import { parseStatCount, thread } from "./thread";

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

it("統計値文字列の整数・カンマ・単位表記・未取得を正しく数値変換する", () => {
  expect(parseStatCount("0")).toBe(0);
  expect(parseStatCount("42")).toBe(42);
  expect(parseStatCount("1,234")).toBe(1234);
  expect(parseStatCount("3.4K")).toBe(3400);
  expect(parseStatCount("2.5m")).toBe(2_500_000);
  expect(parseStatCount("1.2B")).toBe(1_200_000_000);
  expect(parseStatCount("1.2万")).toBe(12_000);
  expect(parseStatCount("1.5億")).toBe(150_000_000);
  expect(parseStatCount("１，２００")).toBe(1200);
  expect(parseStatCount("–")).toBe(0);
  expect(parseStatCount("")).toBe(0);
  expect(parseStatCount(undefined)).toBe(0);
  expect(parseStatCount("abc")).toBe(0);
});

it("作成者本人のリプライを古い順で先頭にし、それ以外はいいね＋リポスト合計順（同数は新しい順）で並べる", () => {
  const posts: Post[] = [
    makePost({ id: "100", user: "Alice", text: "元ポスト", time: 1000 }),
    makePost({ id: "201", user: "bob", text: "超高反応リプライ", parent: "100", time: 1100, stats: ["5", "100", "500", "9000"] }),
    makePost({ id: "202", user: "alice", text: "本人補足2（後）", parent: "100", time: 1300, stats: ["0", "0", "1", "10"] }),
    makePost({ id: "203", user: "ALICE", text: "本人補足1（先）", parent: "100", time: 1200, stats: ["0", "0", "0", "10"] }),
    makePost({ id: "204", user: "carol", text: "同スコア・古い", parent: "100", time: 1150, stats: ["0", "5", "15", "200"] }),
    makePost({ id: "205", user: "dave", text: "同スコア・新しい", parent: "100", time: 1400, stats: ["0", "12", "8", "200"] }),
    makePost({ id: "206", user: "erin", text: "統計なし・新しい", parent: "100", time: 1500, stats: ["–", "–", "–", "–"] }),
    makePost({ id: "207", user: "frank", text: "0件・古い", parent: "100", time: 1250, stats: ["0", "0", "0", "50"] }),
    makePost({ id: "208", user: "grace", text: "stats欠損・中間", parent: "100", time: 1350 }),
  ];

  expect(thread(posts, "100").map((item) => item.post.id)).toEqual([
    "203", // 本人（古い）
    "202", // 本人（新しい）
    "201", // 反応 600
    "205", // 反応 20・新しい
    "204", // 反応 20・古い
    "206", // 反応 0（–）・time 1500
    "208", // 反応 0（欠損）・time 1350
    "207", // 反応 0・time 1250
  ]);
});

it("DOM取得時の単位表記と明示的なauthor指定でも正しく並び替える", () => {
  const posts: Post[] = [
    makePost({ id: "301", user: "bob", text: "1.2Kいいね", visibleOnly: true, time: 1000, stats: ["1", "50", "1.2K", "1万"] }),
    makePost({ id: "302", user: "carol", text: "1.2万いいね", visibleOnly: true, time: 1100, stats: ["2", "300", "1.2万", "5万"] }),
    makePost({ id: "303", user: "dave", text: "1,500いいね", visibleOnly: true, time: 1200, stats: ["0", "10", "1,500", "3,000"] }),
    makePost({ id: "304", user: "owner", text: "本人返信", visibleOnly: true, time: 900, stats: ["0", "0", "0", "10"] }),
  ];

  expect(thread(posts, "100", "Owner").map((item) => item.post.id)).toEqual([
    "304", // 本人
    "302", // 12,300
    "303", // 1,510
    "301", // 1,250
  ]);
});

it("子リプライ階層内でも本人優先・反応順を適用し、他人の親リプライは先頭へ持ち上げない", () => {
  const posts: Post[] = [
    makePost({ id: "100", user: "alice", text: "元ポスト", time: 1000 }),
    makePost({ id: "201", user: "bob", text: "高反応リプライ", parent: "100", time: 1100, stats: ["0", "10", "40", "500"] }),
    makePost({ id: "202", user: "carol", text: "低反応だが本人が返信したリプライ", parent: "100", time: 1200, stats: ["1", "0", "2", "50"] }),
    makePost({ id: "301", user: "dave", text: "carolへの高反応子返信", parent: "202", time: 1250, stats: ["0", "5", "25", "100"] }),
    makePost({ id: "302", user: "alice", text: "carolへの本人返信2", parent: "202", time: 1400, stats: ["0", "0", "1", "20"] }),
    makePost({ id: "303", user: "alice", text: "carolへの本人返信1", parent: "202", time: 1300, stats: ["0", "0", "0", "20"] }),
    makePost({ id: "304", user: "erin", text: "carolへの低反応子返信", parent: "202", time: 1350, stats: ["0", "1", "1", "20"] }),
  ];

  expect(thread(posts, "100").map((item) => ({ id: item.post.id, depth: item.depth }))).toEqual([
    { id: "201", depth: 0 }, // 高反応（50）のため先頭のまま
    { id: "202", depth: 0 }, // 本人が子返信していても親自体は持ち上がらない（反応 2）
    { id: "303", depth: 1 }, // 子階層内で本人返信1（古い）が先頭
    { id: "302", depth: 1 }, // 子階層内で本人返信2（新しい）
    { id: "301", depth: 1 }, // 子階層内で高反応（30）
    { id: "304", depth: 1 }, // 子階層内で低反応（2）
  ]);
});
