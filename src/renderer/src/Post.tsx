import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  Bell,
  ChartNoAxesColumn,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Heart,
  LockKeyhole,
  MessageCircle,
  RefreshCw,
  Repeat2,
  UserPlus,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { key, type LinkCard, link, type Post, type Profile, type Source } from "../../shared";
import { formatUrlDisplay, formatUrlTooltip, tokenizeRichText, truncatePostText } from "./richText";
import { Button } from "./Settings";
import {
  detail,
  get,
  hydrateDetail,
  inspectSource,
  load,
  reloginAndRefresh,
  run,
  save,
  set,
  toast,
  useApp,
} from "./state";
import { hideUrlTooltip, isUrlTooltipTracking, scheduleUrlTooltip } from "./UrlTooltip";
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
function NoticeIcon({ text }: { text: string }) {
  if (/いいね|liked/i.test(text)) return <Heart className="noticeLike" />;
  if (/リポスト|リツイート|repost|retweet/i.test(text)) return <Repeat2 className="noticeRt" />;
  if (/フォロー|follow/i.test(text)) return <UserPlus className="blue" />;
  if (/返信|リプライ|メンション|repli|mention/i.test(text)) return <MessageCircle className="blue" />;
  return <Bell className="muted" />;
}
function UrlLink({
  url,
  className = "inlineLink",
  maxLength,
  children,
}: {
  url: string;
  className?: string;
  maxLength?: number;
  children?: ReactNode;
}) {
  const fullUrl = formatUrlTooltip(url);
  return (
    <button
      className={className}
      onPointerEnter={(e) =>
        scheduleUrlTooltip(e.currentTarget, fullUrl, { pointerX: e.clientX, pointerY: e.clientY })
      }
      onPointerMove={(e) => {
        if (!isUrlTooltipTracking(e.currentTarget)) {
          scheduleUrlTooltip(e.currentTarget, fullUrl, { pointerX: e.clientX, pointerY: e.clientY });
        }
      }}
      onPointerLeave={(e) => hideUrlTooltip(e.currentTarget)}
      onFocus={(e) => {
        if (e.currentTarget.matches(":focus-visible")) {
          scheduleUrlTooltip(e.currentTarget, fullUrl, { immediate: true });
        }
      }}
      onBlur={(e) => hideUrlTooltip(e.currentTarget)}
      onClick={(e) => {
        e.stopPropagation();
        hideUrlTooltip();
        external(url);
      }}
      onAuxClick={(e) => {
        if (e.button === 1) {
          e.stopPropagation();
          hideUrlTooltip();
          external(url);
        }
      }}
    >
      {children ?? formatUrlDisplay(url, { maxLength })}
    </button>
  );
}
function LinkPreview({ card, fallbackUrl }: { card: LinkCard; fallbackUrl?: string }) {
  const targetUrl =
    card.url && !/^https?:\/\/t\.co\//i.test(card.url)
      ? card.url
      : fallbackUrl && !/^https?:\/\/t\.co\//i.test(fallbackUrl)
        ? fallbackUrl
        : card.url || fallbackUrl;
  const domain =
    card.domain ||
    (() => {
      if (!targetUrl) return "";
      try {
        const host = new URL(targetUrl).hostname.replace(/^www\./i, "");
        return host.toLowerCase() === "t.co" ? "" : host;
      } catch {
        return "";
      }
    })();
  const footer =
    domain || (targetUrl ? formatUrlDisplay(targetUrl, { maxLength: Number.POSITIVE_INFINITY }) : "");
  const content = (
    <>
      {card.image && (
        <div className="linkCardMedia">
          <img src={card.image} alt={card.title || "リンクプレビュー画像"} loading="lazy" />
        </div>
      )}
      <div className="linkCardBody">
        {card.title && <span className="linkCardTitle">{card.title}</span>}
        {card.description && <span className="linkCardDesc">{card.description}</span>}
        {footer && (
          <span className="linkCardDomain">
            <ExternalLink />
            <span className="previewText">{footer}</span>
          </span>
        )}
      </div>
    </>
  );
  if (!targetUrl) return <div className="linkCard linkCardStatic">{content}</div>;
  return (
    <UrlLink url={targetUrl} className="linkCard">
      {content}
    </UrlLink>
  );
}
function RichText({ text, account }: { text: string; account: string }) {
  let offset = 0;
  return (
    <>
      {tokenizeRichText(text).map((token) => {
        const start = offset;
        offset += token.kind === "url" ? token.url.length : token.value.length;
        if (token.kind === "text") return token.value;
        if (token.kind === "url") return <UrlLink key={`${start}-url`} url={token.url} />;
        return (
          <button
            key={`${start}-${token.kind}`}
            className="inlineLink"
            onClick={(e) => {
              e.stopPropagation();
              if (token.kind === "mention") detail({ account, user: token.user });
              else external(`https://x.com/search?q=${encodeURIComponent(token.value)}`);
            }}
          >
            {token.value}
          </button>
        );
      })}
    </>
  );
}
function Body({ p, account }: { p: Post; account: string }) {
  const [more, expand] = useState(false);
  const view = more ? { text: p.text, truncated: false } : truncatePostText(p.text, 300);
  return (
    <div className="body">
      <RichText text={view.text} account={account} />
      {view.truncated && (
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
function splitNotice(raw: string) {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (!lines.length) return { heading: raw, excerpt: "" };
  let heading = lines.shift() ?? "";
  const jaCont =
    /^(?:さん(?:と他\d+人)?(?:に|が|の)|と他\d+人(?:に|が)|にフォローされました|があなたをフォロー|があなたの|がリポスト|がリツイート|がいいね)/;
  const enCont = /^(?:and \d+ others?\b|followed you\b|liked your\b|reposted your\b|retweeted your\b)/i;
  const dateOnly =
    /^(?:(?:\d{4}年)?\d{1,2}月\d{1,2}日|\d+\s*(?:秒前?|分前?|時間前?|日前?|[smhd])|[A-Za-z]{3}\s+\d{1,2}(?:,\s*\d{4})?)$/i;
  while (lines.length) {
    if (jaCont.test(lines[0])) heading += lines.shift();
    else if (enCont.test(lines[0])) heading += ` ${lines.shift()}`;
    else break;
  }
  heading = heading
    .replace(
      /\s*[·・]\s*(?:(?:\d{4}年)?\d{1,2}月\d{1,2}日|\d+\s*(?:秒前?|分前?|時間前?|日前?|[smhd])|[A-Za-z]{3}\s+\d{1,2}(?:,\s*\d{4})?)?\s*$/i,
      "",
    )
    .trim();
  while (lines.length && (lines[0] === "·" || lines[0] === "・" || dateOnly.test(lines[0]))) {
    lines.shift();
  }
  return { heading, excerpt: lines.join("\n") };
}
export function Card({ p, account, quote = false }: { p: Post; account: string; quote?: boolean }) {
  if (p.noticeOnly) {
    const { heading, excerpt } = splitNotice(p.text);
    const avatars = p.avatars?.length ? p.avatars : p.avatar ? [p.avatar] : [];
    const meta = (
      <>
        {p.time > 0 && <time title={new Date(p.time).toLocaleString()}>{relative(p.time)}</time>}
        {p.link && (
          <button
            className="icon noticeLink"
            title="Xで開く"
            onClick={(e) => {
              e.stopPropagation();
              external(p.link || "");
            }}
          >
            <ExternalLink />
          </button>
        )}
      </>
    );
    return (
      <article className="noticeOnly">
        <div className="flex gap-2.5 items-start">
          <div className="noticeIconCol">
            <NoticeIcon text={heading} />
          </div>
          <div className="min-w-0 grow">
            {avatars.length > 0 && (
              <div className="noticeAvatars">
                <div className="flex flex-wrap gap-1.5 items-center grow">
                  {avatars.map((src) => (
                    <img key={src} className="noticeAvatar" alt="" src={src} loading="lazy" />
                  ))}
                </div>
                {meta}
              </div>
            )}
            <div className="flex items-start gap-2">
              <div className="noticeHeading grow">
                <RichText text={heading} account={account} />
              </div>
              {!avatars.length && meta}
            </div>
            {excerpt && (
              <div className="noticeExcerpt">
                <RichText text={excerpt} account={account} />
              </div>
            )}
          </div>
        </div>
      </article>
    );
  }
  const profile = () => detail({ account, user: p.user, post: p });
  const avatarButton = (
    <button
      className={quote ? "avatar quoteAvatar" : "avatar"}
      onClick={(e) => {
        e.stopPropagation();
        profile();
      }}
    >
      {p.avatar ? <img alt="" src={p.avatar} /> : p.name[0]}
    </button>
  );
  const header = (
    <div className={quote ? "quoteHeader" : "flex items-center gap-1"}>
      {quote && avatarButton}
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
      {p.time > 0 && <time title={new Date(p.time).toLocaleString()}>{relative(p.time)}</time>}
    </div>
  );
  const content = (
    <>
      {p.reply && (
        <small className="replyLine">
          返信先{" "}
          <button
            className="inlineLink"
            onClick={(e) => {
              e.stopPropagation();
              detail({ account, user: p.reply });
            }}
          >
            @{p.reply}
          </button>
        </small>
      )}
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
      {p.card ? (
        <LinkPreview card={p.card} fallbackUrl={p.link} />
      ) : (
        p.link && (
          <UrlLink url={p.link} className="preview" maxLength={Number.POSITIVE_INFINITY}>
            <ExternalLink />
            <span className="previewText">
              {formatUrlDisplay(p.link, { maxLength: Number.POSITIVE_INFINITY })}
            </span>
          </UrlLink>
        )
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
    </>
  );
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
        <small className="noticeMeta">
          <NoticeIcon text={p.notice} />
          <span>
            {p.notice.startsWith("さん") ? p.name : ""}
            {p.notice}
          </span>
        </small>
      )}
      {p.rt && <small>↻ @{p.rt} がリポスト</small>}
      {quote ? (
        <div className="min-w-0">
          {header}
          <div className="quoteBody">{content}</div>
        </div>
      ) : (
        <div className="flex gap-2 items-start">
          {avatarButton}
          <div className="min-w-0 grow">
            {header}
            {content}
          </div>
        </div>
      )}
    </article>
  );
}
function thread(posts: Post[], root: string) {
  const children = new Map<string, Post[]>();
  for (const p of posts) {
    if (p.id === root) continue;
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
function ProfileCard({
  account,
  value,
  fallback,
  user,
  loading,
}: {
  account: string;
  value?: Profile;
  fallback?: Post;
  user: string;
  loading?: boolean;
}) {
  const p = value ?? fallback;
  function photo(url: string, alt: string, css: string) {
    return (
      <button className={css} onClick={() => set({ image: { index: 0, images: [url] } })}>
        <img src={url} alt={alt} />
      </button>
    );
  }
  return (
    <section className="profile">
      {value?.banner && photo(value.banner, "ヘッダー画像", "cover")}
      <div className="flex items-center gap-3">
        {p?.avatar && photo(p.avatar, "プロフィール画像", "portrait")}
        <div className="min-w-0">
          <strong>{p?.name ?? user}</strong>
          {p?.verified && <BadgeCheck className="inline blue" />}
          {p?.locked && <LockKeyhole className="inline" />}
          <p>@{user}</p>
        </div>
      </div>
      {p?.bio && (
        <div className="my-3 whitespace-pre-wrap">
          <RichText text={p.bio} account={account} />
        </div>
      )}
      {value?.location && <p>所在地　{value.location}</p>}
      {value?.website && <UrlLink url={value.website} className="inlineLink" />}
      {value?.joined && (
        <p>{new Date(value.joined).toLocaleDateString("ja-JP", { year: "numeric", month: "long" })}に登録</p>
      )}
      {value ? (
        <div className="flex flex-wrap gap-4 mt-3">
          {value.following !== undefined && (
            <span>
              <b>{value.following.toLocaleString()}</b> フォロー中
            </span>
          )}
          {value.followers !== undefined && (
            <span>
              <b>{value.followers.toLocaleString()}</b> フォロワー
            </span>
          )}
        </div>
      ) : (
        <small>{loading ? "プロフィールを読み込み中です…" : "「更新」でプロフィールを取得できます。"}</small>
      )}
    </section>
  );
}
export function DetailPanel() {
  const { history, index, feeds, loading, config, mock } = useApp();
  const d = history[index];
  const s: Source = {
    account: d.account,
    user: d.user || "",
    kind: "ユーザー",
    post: d.user ? undefined : d.post?.id,
  };
  const k = key(s);
  const feed = feeds[k];
  const busy = loading[k];
  useEffect(() => {
    void hydrateDetail(s);
  }, [k]);
  const fallback = d.post ?? feed?.posts.find((p) => p.user.toLowerCase() === d.user?.toLowerCase());
  const pinned = d.user
    ? (feed?.profile?.pinned ? feed.posts.find((p) => p.id === feed.profile?.pinned) : undefined) ??
      feed?.posts.find((p) => p.pinned)
    : undefined;
  const fetchedFocal = feed?.posts.find((p) => p.id === d.post?.id);
  const focal =
    fetchedFocal && (!fetchedFocal.visibleOnly || !d.post || d.post.visibleOnly) ? fetchedFocal : d.post;
  const replies = d.user
    ? []
    : thread(
        (feed?.posts ?? []).filter((p) => !config.filter.ads || !p.ad),
        d.post?.id ?? "",
      );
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
          <ProfileCard account={d.account} user={d.user} value={feed?.profile} fallback={fallback} loading={!!busy} />
        ) : (
          focal && <Card p={focal} account={d.account} />
        )}
        <div className="sub">
          <span className="grow">
            {d.user ? "投稿" : "返信"} · @{config.accounts.find((a) => a.id === d.account)?.handle}
          </span>
          {!mock && (
            <button disabled={!!busy} onClick={() => load(s, "refresh")}>
              <RefreshCw className={busy ? "spin" : ""} />
              {busy ? "読み込み中…" : "更新"}
            </button>
          )}
        </div>
        {feed?.error && (
          <div className="warningBox">
            <p className="warning">{feed.error}</p>
            <div className="warningActions">
              {feed.errorCode === "auth" ? (
                <button disabled={!!busy} onClick={() => reloginAndRefresh(d.account, s)}>
                  再ログイン
                </button>
              ) : (
                <button disabled={!!busy} onClick={() => load(s, "refresh")}>
                  再試行
                </button>
              )}
              {!mock && <button onClick={() => inspectSource(s)}>X画面で確認</button>}
            </div>
          </div>
        )}
        {pinned && (
          <>
            <div className="sub">固定ポスト</div>
            <Card p={pinned} account={d.account} />
          </>
        )}
        {d.user && feed?.profile && !feed.posts.length && <p className="p-4">表示できる投稿はありません。</p>}
        {!d.user && feed?.updated && !feed.error && !busy && !replies.length && (
          <p className="p-4">表示できる返信はありません。</p>
        )}
        {(d.user
          ? (feed?.posts ?? []).filter((p) => p.id !== pinned?.id).map((post) => ({ post, depth: 0 }))
          : replies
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
                detail({ account: a.id, post: p });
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
