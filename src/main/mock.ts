import type { Post, Source } from "../shared";

const palettes = [
  ["#3b82f6", "#1d4ed8", "#bfdbfe"],
  ["#10b981", "#047857", "#a7f3d0"],
  ["#f59e0b", "#b45309", "#fde68a"],
  ["#ec4899", "#be185d", "#fbcfe8"],
  ["#8b5cf6", "#6d28d9", "#ddd6fe"],
  ["#06b6d4", "#0e7490", "#a5f3fc"],
] as const;

// デモ環境でアカウントごとの見た目とリング枠を検証するためのサンプルアイコンを生成する。
export function mockAvatarSvg(handle: string): Buffer {
  let hash = 0;
  for (let i = 0; i < handle.length; i++) hash = (hash * 31 + handle.charCodeAt(i)) >>> 0;
  const [c1, c2, c3] = palettes[hash % palettes.length];
  const shift = (hash % 17) - 8;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96">` +
    `<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/>` +
    `</linearGradient></defs>` +
    `<rect width="96" height="96" fill="url(#bg)"/>` +
    `<circle cx="${48 + shift}" cy="26" r="14" fill="${c3}" opacity="0.35"/>` +
    `<circle cx="48" cy="36" r="16" fill="#ffffff" opacity="0.92"/>` +
    `<path d="M18 92c4-20 18-30 30-30s26 10 30 30z" fill="#ffffff" opacity="0.92"/>` +
    `</svg>`;
  return Buffer.from(svg, "utf8");
}

const names = ["空と散歩", "桜井 葵", "朝の珈琲", "東京の記録", "野原研究室"];
const users = ["sky_walk", "aoi", "coffee", "city", "note_lab"];
const bodies = [
  "夕暮れの空がきれいだったので、少し遠回りして帰りました。風が心地よくて気持ちいいです。 #散歩\nhttps://example.com/。",
  "新しい作業環境を整えています。今週はキーボードを試す予定で、候補の比較記事を読み比べています。\nhttps://example.com/articles/2026/04/ergonomic-keyboard-layout-comparison?ref=flow&tab=overview",
  "今日の豆はエチオピア。浅煎りで、冷めると少し桃のような香りがします。お気に入りの焙煎所メモです。\nhttp://coffee.example.jp/beans/ethiopia-washed-2026",
  "週末は美術館めぐり。気になっていた展示をようやく見に行けました。解説ページも読んで復習中です。\n参考（https://ja.wikipedia.org/wiki/%E3%82%B3%E3%83%BC%E3%83%92%E3%83%BC）",
  "小さな変化を毎日記録すると、季節の移り変わりがよくわかる。",
];
export function samples(s: Source, start: number, count = 30): Post[] {
  return Array.from({ length: count }, (_, i) => {
    const n = start - i * 60000,
      j = Math.abs(Math.floor(n / 60000)) % 5;
    const user = s.user && !s.post ? s.user : users[j];
    const text =
      j === 4
        ? `${bodies[4].repeat(9)} 詳細ログ https://notes.example.org/journals/2026/seasonal-observation-archive/entry-042 続きのメモ。`
        : bodies[j];
    const replyRt = (i * 7) % 19;
    const replyLike = (i * 17 + 3) % 97;
    const p: Post = {
      id: String(n),
      user,
      name: user === users[j] ? names[j] : user,
      bio: "日々の記録と好きなもの。 https://example.com/profile/daily-notes-archive #記録 @sky_walk",
      time: n,
      text,
      media: [],
      verified: j === 1,
      locked: j === 4,
      stats: s.post
        ? [String(i % 5), String(replyRt), String(replyLike), String(120 + (replyRt + replyLike) * 9)]
        : ["2", "8", "31", "425"],
    };
    if (j === 1) {
      p.link =
        "https://example.com/articles/2026/04/ergonomic-keyboard-layout-comparison?ref=flow&tab=overview";
    }
    if (j === 3) {
      p.link = "https://museum.example.org/exhibitions/2026/spring-retrospective-special";
      p.card = {
        url: p.link,
        title: "春の企画展 特別解説ページ — 東京の美術館めぐり",
        description: "展示作品の見どころと音声ガイドの案内をまとめています。",
        domain: "museum.example.org",
        image:
          "data:image/svg+xml," +
          encodeURIComponent(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 314"><defs><linearGradient id="cg" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#1e3a5f"/><stop offset="1" stop-color="#3b82f6"/></linearGradient></defs><rect width="600" height="314" fill="url(#cg)"/><rect x="44" y="48" width="512" height="218" rx="16" fill="#ffffff" opacity="0.14"/><text x="72" y="136" fill="#ffffff" font-family="sans-serif" font-size="30" font-weight="700">Spring Exhibition 2026</text><text x="72" y="182" fill="#dbeafe" font-family="sans-serif" font-size="18">museum.example.org</text></svg>',
          ),
      };
    }
    if (j === 0)
      p.media = [0, 1].map((k) => ({
        url:
          "data:image/svg+xml," +
          encodeURIComponent(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 230"><defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="' +
              (k ? "#433b81" : "#46749b") +
              '"/><stop offset="1" stop-color="#fba683"/></linearGradient></defs><rect width="400" height="230" fill="url(#g)"/><circle cx="270" cy="135" r="34" fill="#ffdfa2"/><path d="M0 210L120 120L200 180L340 145L400 176V230H0Z" fill="#253955"/></svg>',
          ),
      }));
    if (j === 1) p.quote = { ...p, user: users[3], name: names[3], id: String(n - 2), text: bodies[3] };
    if (j === 2) p.rt = "sky_walk";
    if (s.kind === "通知" || s.kind === "メンション")
      p.notice = s.kind === "通知" ? "さんがいいねしました" : "さんからのメンション";
    if (s.post || j === 3) p.reply = "aoi";
    if (s.post) p.parent = s.post;
    return p;
  });
}
