import type { Post, Source } from "../shared";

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
