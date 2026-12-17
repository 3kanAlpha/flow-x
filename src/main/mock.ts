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
  "夕暮れの空がきれいだったので、少し遠回りして帰りました。 #散歩",
  "新しい作業環境を整えています。今週はキーボードを試す予定。",
  "今日の豆はエチオピア。浅煎りで、冷めると少し桃のような香りがします。",
  "週末は美術館めぐり。気になっていた展示をようやく見に行けました。",
  "小さな変化を毎日記録すると、季節の移り変わりがよくわかる。",
];
export function samples(s: Source, start: number, count = 30): Post[] {
  return Array.from({ length: count }, (_, i) => {
    const n = start - i * 60000,
      j = Math.abs(Math.floor(n / 60000)) % 5;
    const user = s.user && !s.post ? s.user : users[j];
    const p: Post = {
      id: String(n),
      user,
      name: user === users[j] ? names[j] : user,
      bio: "日々の記録と好きなもの。",
      time: n,
      text: bodies[j].repeat(j === 4 ? 10 : 1),
      media: [],
      verified: j === 1,
      locked: j === 4,
      stats: ["2", "8", "31", "425"],
    };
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
    return p;
  });
}
