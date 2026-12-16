import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  ChartNoAxesColumn,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Heart,
  LockKeyhole,
  MessageCircle,
  Repeat2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { key, link, type Post, type Source } from "../../shared";
import { Button } from "./Settings";
import { detail, get, load, run, save, set, toast, useApp } from "./state";
export const external = (url: string) => run({ type: "open", url });
export function copy(t: string) {
  navigator.clipboard
    .writeText(t)
    .then(() => toast("コピーしました。"))
    .catch(() => toast("コピーできません。"));
}
function relative(time: number) {
  if (!time) return "";
  const s = (Date.now() - time) / 1000;
  return s < 60
    ? "今"
    : s < 3600
      ? `${Math.floor(s / 60)}分`
      : s < 86400
        ? `${Math.floor(s / 3600)}時間`
        : new Date(time).toLocaleDateString("ja-JP");
}
function Video({ media }: { media: Post["media"][number] }) {
  const auto = useApp((s) => (media.gif ? s.config.gif : s.config.video));
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    const observer = new IntersectionObserver(([item]) => {
      if (!item.isIntersecting) v.pause();
      else if (auto) v.play().catch(() => {});
    });
    observer.observe(v);
    return () => observer.disconnect();
  }, [auto]);
  return (
    <video
      ref={ref}
      src={media.video}
      muted
      controls
      loop={media.gif}
      poster={media.url}
      onClick={(e) => e.stopPropagation()}
    />
  );
}
function Body({ p, account }: { p: Post; account: string }) {
  const [more, expand] = useState(false);
  const text = more ? p.text : p.text.slice(0, 300);
  let i = 0;
  return (
    <div className="body">
      {text.split(/(https?:\/\/[^\s]+|@[\w]+|#[\p{L}\p{N}_]+)/gu).map((part, n) => {
        i += part.length;
        if (!(n % 2)) return part;
        return (
          <button
            key={i}
            className="inlineLink"
            onClick={(e) => {
              e.stopPropagation();
              if (part.startsWith("@")) detail({ account, user: part.slice(1) });
              else
                external(part.startsWith("#") ? `https://x.com/search?q=${encodeURIComponent(part)}` : part);
            }}
          >
            {part}
          </button>
        );
      })}
      {!more && p.text.length > 300 && (
        <button
          className="inlineLink"
          onClick={(e) => {
            e.stopPropagation();
            expand(true);
          }}
        >
          …さらに表示
        </button>
      )}
    </div>
  );
}
export function Card({ p, account, quote = false }: { p: Post; account: string; quote?: boolean }) {
  const profile = () => detail({ account, user: p.user, post: p });
  return (
    <article
      className={quote ? "quote" : ""}
      onClick={(e) => {
        e.stopPropagation();
        detail({ account, post: p });
      }}
      onAuxClick={(e) => {
        if (e.button === 1) {
          e.stopPropagation();
          external(link(p));
        }
      }}
      onContextMenu={(e) => {
        if (window.getSelection()?.toString()) return;
        e.stopPropagation();
        e.preventDefault();
        set({ menu: { p, account, x: e.clientX, y: e.clientY } });
      }}
    >
      {p.notice && (
        <small>
          {p.notice.startsWith("さん") ? p.name : ""}
          {p.notice}
        </small>
      )}
      {p.rt && <small>↻ @{p.rt} がリポスト</small>}
      <div className="flex gap-2 items-start">
        <button
          className="avatar"
          onClick={(e) => {
            e.stopPropagation();
            profile();
          }}
        >
          {p.avatar ? <img alt="" src={p.avatar} /> : p.name[0]}
        </button>
        <div className="min-w-0 grow">
          <div className="flex items-center gap-1">
            <button
              className="author"
              onClick={(e) => {
                e.stopPropagation();
                profile();
              }}
            >
              {p.name}
            </button>
            {p.verified && <BadgeCheck className="blue" />}
            {p.locked && <LockKeyhole />}
            <span className="truncate muted">@{p.user}</span>
            <time title={new Date(p.time).toLocaleString()}>{relative(p.time)}</time>
          </div>
          {p.reply && <small>返信先 @{p.reply}</small>}
          <Body p={p} account={account} />
          {p.media.length > 0 && (
            <div className={`media ${p.media.length > 1 ? "multi" : ""}`}>
              {p.media.map((m, i) =>
                m.video ? (
                  <Video key={m.url} media={m} />
                ) : (
                  <button
                    key={m.url}
                    onClick={(e) => {
                      e.stopPropagation();
                      set({ image: { index: i, images: p.media.map((x) => x.url) } });
                    }}
                  >
                    <img src={m.url} alt="投稿画像" loading="lazy" />
                  </button>
                ),
              )}
            </div>
          )}
          {p.link && (
            <button
              className="preview"
              onClick={(e) => {
                e.stopPropagation();
                external(p.link || "");
              }}
            >
              <ExternalLink />
              {p.link}
            </button>
          )}
          {p.quote && !quote && <Card p={p.quote} quote account={account} />}
          {!quote && p.stats && (
            <div className="stats">
              {[MessageCircle, Repeat2, Heart, ChartNoAxesColumn].map((Icon, i) => (
                <span key={Icon.displayName}>
                  <Icon />
                  {p.stats?.[i]}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </article>
  );
}
function thread(posts: Post[], root: string) {
  const children = new Map<string, Post[]>();
  for (const p of posts) {
    if (p.id === root) continue;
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
export function DetailPanel() {
  const { history, index, feeds, config, mock } = useApp();
  const d = history[index];
  const s: Source = {
    account: d.account,
    user: d.user || "",
    kind: "ユーザー",
    post: d.user ? undefined : d.post?.id,
  };
  const feed = feeds[key(s)];
  useEffect(() => {
    load(s);
  }, [key(s)]);
  const profile = d.post ?? feed?.posts[0];
  return (
    <aside className="detail">
      <header>
        <Button title="戻る" click={() => (index ? set({ index: index - 1 }) : detail())}>
          <ArrowLeft />
        </Button>
        <Button title="進む" click={() => index < history.length - 1 && set({ index: index + 1 })}>
          <ArrowRight />
        </Button>
        <b className="grow">{d.user ? "プロフィール" : "ポスト詳細"}</b>
        <Button title="閉じる" click={() => detail()}>
          <X />
        </Button>
      </header>
      <div className="overflow-y-auto">
        {d.user ? (
          <section className="profile">
            <strong>{profile?.name ?? d.user}</strong>
            <p>@{d.user}</p>
            {profile?.bio}
          </section>
        ) : (
          d.post && <Card p={d.post} account={d.account} />
        )}
        <div className="sub">
          {d.user ? "投稿" : "返信"} · @{config.accounts.find((a) => a.id === d.account)?.handle}
          {!mock && <button onClick={() => load(s, "refresh")}>Xで読み込む</button>}
        </div>
        {feed?.error && <p>{feed.error}</p>}
        {(d.user
          ? (feed?.posts ?? []).map((post) => ({ post, depth: 0 }))
          : thread(feed?.posts ?? [], d.post?.id ?? "")
        ).map(({ post, depth }) => (
          <div
            key={post.id}
            style={{
              marginLeft: Math.min(depth, 4) * 12,
              borderLeft: depth ? "2px solid var(--line)" : undefined,
            }}
          >
            <Card p={post} account={d.account} />
          </div>
        ))}
      </div>
    </aside>
  );
}
export function Menu() {
  const { menu, config } = useApp();
  if (!menu) return null;
  const { p, x, y } = menu;
  function mute(user: boolean, keyword = "") {
    const f = config.filter;
    const word = user ? p.user : keyword.trim();
    if (!word) return;
    const k = user ? "users" : "keywords";
    save({ filter: { ...f, [k]: [f[k], word].filter(Boolean).join(",") } });
  }
  return (
    <div className="back" onClick={() => set({ menu: undefined })}>
      <div
        className="menu"
        style={{ left: Math.min(innerWidth - 250, x), top: Math.min(innerHeight - 330, y) }}
      >
        <button onClick={() => copy(link(p))}>ポストのリンクをコピー</button>
        <button onClick={() => copy(p.text)}>本文をコピー</button>
        <button onClick={() => copy(`@${p.user}`)}>ユーザーIDをコピー</button>
        <button onClick={() => external(link(p))}>ブラウザで開く</button>
        {config.accounts
          .filter((a) => a.id !== menu.account)
          .map((a) => (
            <button
              key={a.id}
              onClick={() => {
                externalAccount(a.id, p);
              }}
            >
              @{a.handle} で閲覧
            </button>
          ))}
        <button onClick={() => mute(true)}>@{p.user} をミュート</button>
        <form
          onClick={(e) => e.stopPropagation()}
          onSubmit={(e) => {
            e.preventDefault();
            mute(false, String(new FormData(e.currentTarget).get("word")));
            set({ menu: undefined });
          }}
        >
          <input
            name="word"
            aria-label="ミュートするキーワード"
            placeholder="キーワードを入力"
            required
            maxLength={100}
          />
          <button>キーワードをミュート</button>
        </form>
      </div>
    </div>
  );
}
function externalAccount(account: string, p: Post) {
  const source: Source = { account, kind: "ユーザー", user: "", post: p.id };
  load(source, "refresh");
}
export function Viewer() {
  const image = useApp((s) => s.image);
  const [scale, zoom] = useState(1),
    [pos, move] = useState({ x: 0, y: 0 });
  function step(n: number) {
    const image = get().image;
    if (!image) return;
    set({ image: { ...image, index: (image.index + n + image.images.length) % image.images.length } });
    zoom(1);
    move({ x: 0, y: 0 });
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") step(-1);
      if (e.key === "ArrowRight") step(1);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  if (!image) return null;
  const url = image.images[image.index];
  async function transfer(type: "copyImage" | "saveImage") {
    if (!url.startsWith("data:")) return run({ type, url });
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = 800;
    canvas.height = 460;
    canvas.getContext("2d")?.drawImage(img, 0, 0, 800, 460);
    return run({ type, url: canvas.toDataURL() });
  }
  return (
    <div className="viewer" onWheel={(e) => zoom(Math.min(8, Math.max(0.3, scale - e.deltaY / 800)))}>
      <img
        src={url}
        alt="拡大表示"
        draggable={false}
        style={{ transform: `translate(${pos.x}px,${pos.y}px) scale(${scale})` }}
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => {
          if (e.buttons === 1) move({ x: pos.x + e.movementX, y: pos.y + e.movementY });
        }}
      />
      <header>
        <span>
          {image.index + 1} / {image.images.length}
        </span>
        <Button title="前の画像" click={() => step(-1)}>
          <ChevronLeft />
        </Button>
        <Button title="次の画像" click={() => step(1)}>
          <ChevronRight />
        </Button>
        <Button title="画像をコピー" click={() => transfer("copyImage")}>
          <Copy />
        </Button>
        <Button title="画像を保存" click={() => transfer("saveImage")}>
          <Download />
        </Button>
        <Button title="閉じる" click={() => set({ image: undefined })}>
          <X />
        </Button>
      </header>
    </div>
  );
}
