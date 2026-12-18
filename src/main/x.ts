import { BrowserWindow, dialog, Menu, session } from "electron";
import { type FeedErrorCode, key, type Post, type Profile, type Source } from "../shared";
import { confirmationCandidate, readIdentity, resolveAvatar, resolveIdentity } from "./identity";
import { emptyNotifications, parse, parseProfile } from "./posts";
import {
  notificationScript,
  showOriginalScript,
  slicePostDetailVisible,
  visibleNotifications,
  visiblePosts,
  visibleScript,
} from "./visible";

export const fetchPolicy = {
  maxPool: 4,
  idleMs: 5 * 60 * 1000,
  minGapMs: 1100,
  maxGapMs: 1900,
  loadTimeoutMs: 18000,
  settleMs: 1400,
  fallbackWaitMs: 4200,
  postReplyGraceMs: 1800,
  postVisibleRetryMs: 1200,
  profilePostWaitMs: 4500,
  originalRevealWaitMs: 280,
  moreWaitMs: 6500,
  maxCatchupSteps: 4,
  scrollTickMinMs: 70,
  scrollTickMaxMs: 140,
  stepGapMinMs: 850,
  stepGapMaxMs: 1450,
  defaultCooldownMs: 15 * 60 * 1000,
};

export function chromeUserAgent(raw: string) {
  return raw
    .replace(/\s+Electron\/[^\s]+/gi, "")
    .replace(/\s+Flow\/[^\s]+/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export const partition = (id: string) => {
  const ses = session.fromPartition(`persist:flow-${id}`);
  const ua = chromeUserAgent(ses.getUserAgent?.() ?? "");
  if (ua) ses.setUserAgent?.(ua);
  return ses;
};

export function route(s: Source) {
  if (s.post) return `/i/status/${s.post}`;
  switch (s.kind) {
    case "通知":
      return "/notifications";
    case "メンション":
      return "/notifications/mentions";
    case "自分の投稿":
    case "ユーザー":
      return `/${s.user}`;
    default:
      return "/home";
  }
}

const operations: Record<Source["kind"], string[]> = {
  おすすめ: ["HomeTimeline"],
  フォロー中: ["HomeLatestTimeline"],
  通知: ["NotificationsTimeline", "NotificationsAll"],
  メンション: ["NotificationsTimeline", "NotificationsMentions"],
  ユーザー: ["UserTweets", "UserTweetsAndReplies", "UserPosts"],
  自分の投稿: ["UserTweets", "UserPosts"],
};

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

function jitter(min: number, max: number) {
  if (max <= min) return Math.max(0, min);
  return Math.round(min + Math.random() * (max - min));
}

export function parseRetryAt(headers: Record<string, unknown> | undefined, now = Date.now()) {
  if (headers) {
    for (const [name, value] of Object.entries(headers)) {
      const lower = name.toLowerCase();
      const num = Number(value);
      if (!Number.isFinite(num) || num <= 0) continue;
      if (lower === "x-rate-limit-reset") {
        const ms = num > 1e12 ? num : num * 1000;
        if (ms > now + 5000 && ms < now + 3600000) return ms;
      }
      if (lower === "retry-after") {
        const ms = now + num * 1000;
        if (ms > now + 5000 && ms < now + 3600000) return ms;
      }
    }
  }
  return now + fetchPolicy.defaultCooldownMs;
}

function rateLimitMessage(retryAt: number) {
  const time = new Date(retryAt).toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" });
  return `[HTTP 429] 利用制限中です。${time} 以降に再試行してください。`;
}

export function classifyUrl(raw: string, settled = false): "auth" | "challenge" | undefined {
  const url = URL.parse(raw);
  if (!url) return;
  if (url.origin !== "https://x.com") return settled ? "auth" : undefined;
  const path = url.pathname.toLowerCase();
  if (/^\/(i\/flow\/login|login)(\/|$)/.test(path)) return "auth";
  if (/^\/(account\/(access|login_challenge)|i\/flow\/(consent|challenge|verify))(\/|$)/.test(path))
    return "challenge";
  if (settled && (path === "/" || path === "")) return "auth";
}

function windowFor(id: string, hidden = false) {
  const ses = partition(id);
  ses.setPermissionRequestHandler((_w, _p, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  const win = new BrowserWindow({
    width: hidden ? 1280 : 1050,
    height: hidden ? 860 : 850,
    show: !hidden,
    autoHideMenuBar: true,
    webPreferences: {
      session: ses,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: !hidden,
    },
  });
  const wc = win.webContents;
  if (hidden) wc.setAudioMuted?.(true);
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  const guard = (event: Electron.Event, url: string) => {
    if (url === "about:blank") return;
    if (URL.parse(url)?.origin !== "https://x.com") event.preventDefault();
  };
  wc.on("will-navigate", guard);
  wc.on("will-redirect", guard);
  return win;
}

async function identityInfo(win: BrowserWindow): Promise<{ handle?: string; avatar?: string }> {
  const wc = win.webContents;
  if (!wc.getURL().startsWith("https://x.com/")) return {};
  // X側のスクリプトと切り離し、認証フォームには触れずナビゲーションだけを読む。
  const hints = await wc.executeJavaScriptInIsolatedWorld(1001, [{ code: readIdentity }]);
  if (win.isDestroyed() || !wc.getURL().startsWith("https://x.com/")) return {};
  return hints ? { handle: resolveIdentity(hints), avatar: resolveAvatar(hints) } : {};
}

const pageInspectScript = (targetTab: string) => String.raw`(()=>{
 const root=document.querySelector('main,[role="main"]')||document.body
 const challenge=!!document.querySelector('iframe[src*="arkoselabs"],iframe[src*="challenges.cloudflare"],iframe[src*="turnstile"],[data-testid="ocfEnterTextTextInput"]')
 const tabs=Array.from(root.querySelectorAll('[role="tab"],[role="tablist"] a,[role="tablist"] button'))
 const matchForYou=/^(おすすめ|For you)$/i
 const matchFollowing=/^(フォロー中|Following)$/i
 const targetRe=${targetTab === "おすすめ" ? "matchForYou" : targetTab === "フォロー中" ? "matchFollowing" : "null"}
 let selected=''
 let target=null
 for(const el of tabs){
  const text=(el.innerText||'').trim().replace(/\s+/g,' ')
  if(!text)continue
  if(el.getAttribute('aria-selected')==='true'||el.getAttribute('data-state')==='active'||el.getAttribute('aria-current')==='page')selected=text
  if(targetRe&&targetRe.test(text)&&!target){
   const r=el.getBoundingClientRect()
   target={x:r.left,y:r.top,width:r.width,height:r.height}
  }
 }
 return {selected,target,challenge,scrollY:window.scrollY||0,innerHeight:window.innerHeight||860,scrollHeight:document.documentElement?.scrollHeight||document.body?.scrollHeight||0}
})()`;

const clickTabFallbackScript = (targetTab: string) => String.raw`(()=>{
 const root=document.querySelector('main,[role="main"]')||document.body
 const tabs=Array.from(root.querySelectorAll('[role="tab"],[role="tablist"] a,[role="tablist"] button'))
 const targetRe=${targetTab === "おすすめ" ? "/^(おすすめ|For you)$/i" : "/^(フォロー中|Following)$/i"}
 for(const el of tabs){
  const text=(el.innerText||'').trim().replace(/\s+/g,' ')
  if(targetRe.test(text)){el.click();return true}
 }
 return false
})()`;

const scrollMetricsScript = `(()=>{
 const se=document.scrollingElement||document.documentElement||document.body
 return {scrollY:window.scrollY||se?.scrollTop||0,innerHeight:window.innerHeight||860,scrollHeight:se?.scrollHeight||0}
})()`;

const scrollStepScript = (delta: number) =>
  `window.scrollBy({top:${Math.round(delta)},behavior:"smooth"});true`;

export const windows = new Map<string, BrowserWindow>();
export const cooldowns = new Map<string, number>();

export function login(id: string, expected?: string) {
  closeAccountHidden(id);
  const win = windowFor(id, false);
  windows.set(id, win);
  const wc = win.webContents;
  let profileTitle = "";
  win.on("page-title-updated", (e, title) => {
    e.preventDefault();
    profileTitle = title;
  });
  win.setTitle("Flow ｜ Xにログインしてください");
  return new Promise<{ handle: string; avatar?: string }>((resolve, reject) => {
    let done = false,
      checking = false,
      closing = false;
    const timer = setInterval(check, 750);
    let declined = "";
    let onHome = false;
    function finish(value?: { handle: string; avatar?: string }, error = "ログインを中止しました。") {
      if (done) return;
      done = true;
      clearInterval(timer);
      windows.delete(id);
      if (value) {
        cooldowns.delete(id);
        resolve(value);
      } else reject(new Error(error));
      if (!win.isDestroyed()) win.destroy();
    }
    async function check() {
      if (done || checking) return;
      checking = true;
      try {
        const info = await Promise.race([
          identityInfo(win),
          new Promise<{ handle?: string; avatar?: string }>((r) => setTimeout(() => r({}), 2000)),
        ]).catch(() => ({}) as { handle?: string; avatar?: string });
        let value = info.handle;
        let detectedAvatar = info.handle ? info.avatar : undefined;
        if (done || win.isDestroyed()) return;
        const page = URL.parse(wc.getURL());
        if (page?.origin === "https://x.com" && /^\/home\/?$/.test(page.pathname)) onHome = true;
        if (!value && (onHome || closing)) {
          const url = wc.getURL();
          const candidate = confirmationCandidate(url, profileTitle || wc.getTitle());
          if (candidate && (candidate !== declined || closing)) {
            const result = await dialog.showMessageBox(win, {
              type: "question",
              title: "Flow ｜ アカウントの確認",
              message: `ログイン中のアカウントは @${candidate} ですか？`,
              detail:
                "ログイン中の本人のプロフィールを開いている場合だけ追加してください。他のユーザーのプロフィールを開いている場合は戻ってください。",
              buttons: ["このアカウントを追加", "戻る", "中止"],
              defaultId: 1,
              cancelId: 1,
            });
            if (done || win.isDestroyed()) return;
            if (result.response === 2) {
              finish();
              return;
            }
            if (result.response === 0 && wc.getURL() === url) {
              value = candidate;
              detectedAvatar = info.avatar;
            } else {
              declined = candidate;
              closing = false;
              return;
            }
          }
        }
        if (value) {
          if (expected && expected.toLowerCase() !== value.toLowerCase())
            finish(undefined, "登録済みのアカウントでログインしてください。");
          else finish({ handle: value, avatar: detectedAvatar });
          return;
        }
        const url = URL.parse(wc.getURL());
        const onSite =
          url?.origin === "https://x.com" && !/^\/(i\/flow|login|account\/access)(\/|$)/.test(url.pathname);
        if (onSite)
          win.setTitle("Flow ｜ IDを確認中です。追加されない場合はXの「プロフィール」を開いてください");
        if (!closing) return;
        if (onSite) {
          const choice = await dialog.showMessageBox(win, {
            type: "question",
            message: "ログイン中のユーザーIDを確認できませんでした。",
            detail: "「確認を続ける」を選び、Xのメニューから自分のプロフィールを開いてください。",
            buttons: ["確認を続ける", "追加を中止"],
            defaultId: 0,
            cancelId: 0,
          });
          if (choice.response === 0) {
            closing = false;
            return;
          }
        }
        finish();
      } finally {
        checking = false;
      }
    }
    win.on("close", (event) => {
      if (done) return;
      event.preventDefault();
      if (closing) return;
      closing = true;
      void check();
    });
    win.on("closed", () => finish());
    wc.on("did-finish-load", check);
    wc.on("did-navigate-in-page", check);
    void win.loadURL("https://x.com/home").catch((err) => {
      if (err.code !== "ERR_ABORTED" && err.errno !== -3) finish(undefined, "Xに接続できません。");
    });
  });
}

function operation(s: Source, raw: string) {
  const url = URL.parse(raw);
  if (!url || !["https://x.com", "https://api.x.com"].includes(url.origin)) return;
  if (
    !s.post &&
    ((s.kind === "通知" && url.pathname === "/i/api/2/notifications/all.json") ||
      (s.kind === "メンション" && url.pathname === "/i/api/2/notifications/mentions.json"))
  )
    return "posts";
  if (!/^\/(?:i\/api\/)?graphql\//.test(url.pathname)) return;
  // 同じホームでもクライアントやアカウントにより操作名に Query やバージョンが付く。
  const name = (url.pathname.split("/").pop() ?? "").replace(/(?:V\d+|Query)+$/, "");
  if (!s.post && s.user && ["UserByScreenName", "UserByRestId", "ProfileSpotlights"].includes(name))
    return "profile";
  if (s.post) {
    if (name === "TweetDetail") return "posts";
    // TweetResultByRestId は対象ポスト単体のみを返すため、返信を含む TweetDetail の到着を待てるよう区別する。
    if (name === "TweetResultByRestId") return "focal";
    return;
  }
  if (operations[s.kind].includes(name)) return "posts";
  if (
    !s.post &&
    (s.kind === "ユーザー" || s.kind === "自分の投稿") &&
    /^(?:User|Profile).*(?:Tweets|Posts|Timeline)$/i.test(name) &&
    !/(?:Media|Likes|Highlights|Articles|Affiliates|Followers|Following)/i.test(name)
  )
    return "posts";
  if (
    (s.kind === "フォロー中" && name === "HomeTimeline") ||
    (s.kind === "おすすめ" && name === "HomeLatestTimeline")
  )
    return "other";
}

function onTarget(s: Source, raw: string) {
  const url = URL.parse(raw);
  if (url?.origin !== "https://x.com") return false;
  const path = url.pathname.toLowerCase().replace(/\/$/, "");
  return s.post ? path.endsWith(`/status/${s.post}`) : path === route(s).toLowerCase();
}

type CollectorError = { code: FeedErrorCode; message: string; retryAt?: number };

type Collector = {
  posts: Post[];
  profile?: Profile;
  emptyNotifications: boolean;
  sawEmptyResponse: boolean;
  sawOtherTab: boolean;
  sawTargetPosts: boolean;
  sawFocal: boolean;
  sawProfile: boolean;
  error?: CollectorError;
  inFlight: Set<Promise<void>>;
  notify: () => void;
};

export type PoolEntry = {
  key: string;
  account: string;
  source: Source;
  win: BrowserWindow;
  ready: boolean;
  busy: boolean;
  loaded: boolean;
  lastUsed: number;
  idleTimer?: ReturnType<typeof setTimeout>;
  pending: Map<string, "posts" | "profile" | "focal">;
  ignored: Set<string>;
  collector?: Collector;
  onLoadDone?: () => void;
};

export const pool = new Map<string, PoolEntry>();
const queues = new Map<string, Promise<unknown>>();
const lastRunAt = new Map<string, number>();

function destroyEntry(entry: PoolEntry) {
  if (entry.idleTimer) clearTimeout(entry.idleTimer);
  entry.idleTimer = undefined;
  entry.pending.clear();
  entry.ignored.clear();
  pool.delete(entry.key);
  if (!entry.win.isDestroyed()) {
    try {
      entry.win.webContents.debugger.detach?.();
    } catch {}
    entry.win.destroy();
  }
}

function scheduleIdle(entry: PoolEntry) {
  if (entry.idleTimer) clearTimeout(entry.idleTimer);
  entry.lastUsed = Date.now();
  entry.idleTimer = setTimeout(() => {
    if (!entry.busy && pool.get(entry.key) === entry) destroyEntry(entry);
  }, fetchPolicy.idleMs);
}

function evictIfNeeded(exceptKey?: string) {
  while (pool.size >= fetchPolicy.maxPool) {
    let oldest: PoolEntry | undefined;
    for (const entry of pool.values()) {
      if (entry.busy || entry.key === exceptKey) continue;
      if (!oldest || entry.lastUsed < oldest.lastUsed) oldest = entry;
    }
    if (!oldest) break;
    destroyEntry(oldest);
  }
}

export function closeAccountHidden(accountId: string) {
  for (const entry of [...pool.values()]) {
    if (entry.account === accountId) destroyEntry(entry);
  }
}

export function closeAccount(accountId: string) {
  closeAccountHidden(accountId);
  cooldowns.delete(accountId);
  lastRunAt.delete(accountId);
  const win = windows.get(accountId);
  if (win && !win.isDestroyed()) win.destroy();
  windows.delete(accountId);
}

export function closeHidden() {
  for (const entry of [...pool.values()]) {
    if (!entry.busy) destroyEntry(entry);
  }
}

export function destroyAll() {
  for (const entry of [...pool.values()]) destroyEntry(entry);
  for (const win of [...windows.values()]) if (!win.isDestroyed()) win.destroy();
  windows.clear();
  cooldowns.clear();
  lastRunAt.clear();
  queues.clear();
}

function enqueue<T>(accountId: string, task: () => Promise<T>): Promise<T> {
  const prev = queues.get(accountId) ?? Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(async () => {
      const last = lastRunAt.get(accountId);
      if (last) {
        const gap = jitter(fetchPolicy.minGapMs, fetchPolicy.maxGapMs);
        const wait = last + gap - Date.now();
        if (wait > 0) await sleep(wait);
      }
      try {
        return await task();
      } finally {
        lastRunAt.set(accountId, Date.now());
      }
    });
  const tracked = next.catch(() => {});
  queues.set(accountId, tracked);
  void tracked.finally(() => {
    if (queues.get(accountId) === tracked) queues.delete(accountId);
  });
  return next;
}

async function createPoolEntry(s: Source): Promise<PoolEntry> {
  const k = key(s);
  evictIfNeeded(k);
  const win = windowFor(s.account, true);
  const wc = win.webContents;
  const d = wc.debugger;
  const entry: PoolEntry = {
    key: k,
    account: s.account,
    source: s,
    win,
    ready: false,
    busy: true,
    loaded: false,
    lastUsed: Date.now(),
    pending: new Map(),
    ignored: new Set(),
  };
  pool.set(k, entry);

  win.on("closed", () => {
    if (entry.idleTimer) clearTimeout(entry.idleTimer);
    entry.pending.clear();
    entry.ignored.clear();
    if (pool.get(k) === entry) pool.delete(k);
    if (entry.collector && !entry.collector.error) {
      entry.collector.error = { code: "network", message: "[CLOSED] バックグラウンド取得が中断されました。" };
      entry.collector.notify();
    }
  });
  wc.on("render-process-gone", () => {
    if (entry.collector && !entry.collector.error) {
      entry.collector.error = {
        code: "network",
        message: "[WINDOW] 取得処理が停止しました。再試行してください。",
      };
      entry.collector.notify();
    }
    destroyEntry(entry);
  });
  wc.on("did-fail-load", (_, code, _desc, _url, mainFrame) => {
    if (mainFrame && code !== -3 && entry.collector && !entry.collector.error) {
      entry.collector.error = {
        code: "network",
        message: `[NAV ${code}] Xの読み込みに失敗しました。接続を確認して再試行してください。`,
      };
      entry.collector.notify();
    }
  });
  wc.on("did-finish-load", () => {
    const currentUrl = wc.getURL();
    if (currentUrl === "about:blank") return;
    entry.loaded = true;
    const status = classifyUrl(currentUrl, true);
    if (status && entry.collector && !entry.collector.error) {
      entry.collector.error =
        status === "auth"
          ? { code: "auth", message: "[LOGIN] Xのログインが切れています。再ログインしてください。" }
          : {
              code: "challenge",
              message: "[CHALLENGE] X側で確認画面が表示されました。「X画面で確認」から対応してください。",
            };
      entry.collector.notify();
    }
    entry.onLoadDone?.();
  });
  wc.on("did-navigate-in-page", () => {
    const status = classifyUrl(wc.getURL(), false);
    if (status && entry.collector && !entry.collector.error) {
      entry.collector.error =
        status === "auth"
          ? { code: "auth", message: "[LOGIN] Xのログインが切れています。再ログインしてください。" }
          : {
              code: "challenge",
              message: "[CHALLENGE] X側で確認画面が表示されました。「X画面で確認」から対応してください。",
            };
      entry.collector.notify();
    }
  });

  try {
    await win.loadURL("about:blank");
    d.attach("1.3");
    await Promise.race([
      d.sendCommand("Network.enable"),
      new Promise((_, reject) => setTimeout(() => reject(Error()), 8000)),
    ]);
  } catch {
    destroyEntry(entry);
    throw new Error("[INIT] バックグラウンド取得を開始できません。再試行してください。");
  }

  d.on("message", (_e, method, p) => {
    const col = entry.collector;
    if (!col || entry.win.isDestroyed()) return;
    if (method === "Network.requestWillBeSent") {
      if (p.request?.method === "OPTIONS" || p.type === "Preflight") entry.ignored.add(p.requestId);
      return;
    }
    if (method === "Network.responseReceived") {
      const status = Number(p.response?.status);
      if (
        entry.ignored.delete(p.requestId) ||
        p.type === "Preflight" ||
        (status === 200 && p.response?.mimeType === "")
      )
        return;
      const type = operation(entry.source, p.response.url);
      if (!type) return;
      if (type === "other") {
        col.sawOtherTab = true;
        col.notify();
        return;
      }
      if (status === 429) {
        const retryAt = parseRetryAt(p.response?.headers);
        cooldowns.set(entry.account, retryAt);
        col.error = { code: "rate_limit", message: rateLimitMessage(retryAt), retryAt };
        col.notify();
        return;
      }
      if (status === 401 || status === 403) {
        col.error = {
          code: "auth",
          message: `[HTTP ${status}] ログイン状態または閲覧権限を確認してください。`,
        };
        col.notify();
        return;
      }
      if (status !== 200) {
        col.error = { code: "network", message: `[HTTP ${status}] 対象の応答を取得できませんでした。` };
        col.notify();
        return;
      }
      entry.pending.set(p.requestId, type);
      return;
    }
    if (method === "Network.loadingFailed" || method === "Network.loadingFinished") {
      entry.ignored.delete(p.requestId);
    }
    const type = entry.pending.get(p.requestId);
    if (!type) return;
    if (method === "Network.loadingFailed") {
      entry.pending.delete(p.requestId);
      if (!p.canceled && !col.sawTargetPosts && !col.sawProfile) {
        col.error = { code: "network", message: "[NETWORK] 通信が中断されました。" };
        col.notify();
      }
      return;
    }
    if (method !== "Network.loadingFinished") return;
    entry.pending.delete(p.requestId);
    if (p.encodedDataLength > 8000000) {
      col.error = { code: "unknown", message: "[SIZE] 応答が大きすぎます。" };
      col.notify();
      return;
    }
    const task = (async () => {
      try {
        const result = await d.sendCommand("Network.getResponseBody", { requestId: p.requestId });
        const raw = JSON.parse(
          result.base64Encoded ? Buffer.from(result.body, "base64").toString() : result.body,
        );
        if (type === "profile") {
          const prof = parseProfile(raw, entry.source.user);
          if (prof) {
            col.profile = prof;
            col.sawProfile = true;
          }
        } else {
          const parsed = parse(raw);
          if (parsed.length) {
            col.posts.push(...parsed);
            if (type === "focal") col.sawFocal = true;
            else col.sawTargetPosts = true;
          } else if (entry.source.kind === "通知" || entry.source.kind === "メンション") {
            col.sawEmptyResponse = true;
            if (emptyNotifications(raw)) col.emptyNotifications = true;
          }
        }
      } catch {
        // 一時的なボディ取得失敗は後続応答やDOM補完で回復する。
      } finally {
        col.notify();
      }
    })();
    col.inFlight.add(task);
    void task.finally(() => col.inFlight.delete(task));
  });

  return entry;
}

function makeCollector(): { collector: Collector; waitEvent: (ms: number) => Promise<void> } {
  let wake: (() => void) | undefined;
  const collector: Collector = {
    posts: [],
    emptyNotifications: false,
    sawEmptyResponse: false,
    sawOtherTab: false,
    sawTargetPosts: false,
    sawFocal: false,
    sawProfile: false,
    inFlight: new Set(),
    notify: () => {
      const fn = wake;
      wake = undefined;
      fn?.();
    },
  };
  const waitEvent = (ms: number) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        if (wake === done) wake = undefined;
        resolve();
      }, ms);
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      wake = done;
    });
  return { collector, waitEvent };
}

async function flushInFlight(col: Collector) {
  while (col.inFlight.size) {
    await Promise.allSettled([...col.inFlight]);
  }
}

async function inspectDom(win: BrowserWindow, targetTab: string) {
  if (win.isDestroyed()) return;
  try {
    return (await win.webContents.executeJavaScriptInIsolatedWorld(1001, [
      { code: pageInspectScript(targetTab) },
    ])) as {
      selected: string;
      target: { x: number; y: number; width: number; height: number } | null;
      challenge: boolean;
      scrollY: number;
      innerHeight: number;
      scrollHeight: number;
    };
  } catch {
    return;
  }
}

function tabMatches(kind: Source["kind"], selected: string) {
  if (kind === "おすすめ") return /^(おすすめ|For you)$/i.test(selected);
  if (kind === "フォロー中") return /^(フォロー中|Following)$/i.test(selected);
  return true;
}

async function switchTabNaturally(win: BrowserWindow, kind: "おすすめ" | "フォロー中") {
  const info = await inspectDom(win, kind);
  if (!info || win.isDestroyed()) return { switched: false, challenge: false };
  if (info.challenge) return { switched: false, challenge: true };
  if (info.selected && tabMatches(kind, info.selected)) return { switched: false, challenge: false };
  const wc = win.webContents;
  if (info.target && info.target.width > 0 && info.target.height > 0 && wc.sendInputEvent) {
    const x = Math.round(info.target.x + info.target.width * (0.35 + Math.random() * 0.3));
    const y = Math.round(info.target.y + info.target.height * (0.35 + Math.random() * 0.3));
    wc.sendInputEvent({ type: "mouseMove", x, y });
    await sleep(jitter(60, 120));
    if (win.isDestroyed()) return { switched: false, challenge: false };
    wc.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
    await sleep(jitter(40, 85));
    if (win.isDestroyed()) return { switched: false, challenge: false };
    wc.sendInputEvent({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
    await sleep(320);
    const after = await inspectDom(win, kind);
    if (after?.selected && tabMatches(kind, after.selected)) return { switched: true, challenge: false };
  }
  const clicked = await wc
    .executeJavaScriptInIsolatedWorld(1001, [{ code: clickTabFallbackScript(kind) }])
    .catch(() => false);
  return { switched: !!clicked, challenge: false };
}

async function scrollNaturally(win: BrowserWindow) {
  if (win.isDestroyed()) return { beforeY: 0, afterY: 0, beforeH: 0, afterH: 0 };
  const wc = win.webContents;
  const readMetrics = async () =>
    (await wc
      .executeJavaScriptInIsolatedWorld(1001, [{ code: scrollMetricsScript }])
      .catch(() => ({ scrollY: 0, innerHeight: 860, scrollHeight: 0 }))) as {
      scrollY: number;
      innerHeight: number;
      scrollHeight: number;
    };
  const before = await readMetrics();
  const ticks = 5 + Math.floor(Math.random() * 3);
  const x = jitter(540, 740);
  const y = jitter(360, 520);
  if (wc.sendInputEvent) {
    wc.sendInputEvent({ type: "mouseMove", x, y });
    for (let i = 0; i < ticks; i++) {
      if (win.isDestroyed()) break;
      const deltaY = -jitter(260, 420);
      wc.sendInputEvent({ type: "mouseWheel", x, y, deltaX: 0, deltaY });
      await sleep(jitter(fetchPolicy.scrollTickMinMs, fetchPolicy.scrollTickMaxMs));
    }
  }
  let after = await readMetrics();
  // 非表示ウィンドウ環境でホイール入力が反映されなかった場合のみ段階スクロールで補完する。
  if (after.scrollY <= before.scrollY + 40 && after.scrollHeight > after.innerHeight) {
    const remaining = Math.max(0, after.scrollHeight - (after.scrollY + after.innerHeight));
    const step = Math.min(Math.max(remaining, 900), 1800);
    await wc.executeJavaScriptInIsolatedWorld(1001, [{ code: scrollStepScript(step) }]).catch(() => {});
    await sleep(260);
    after = await readMetrics();
  }
  return { beforeY: before.scrollY, afterY: after.scrollY, beforeH: before.scrollHeight, afterH: after.scrollHeight };
}

async function revealOriginalPosts(win: BrowserWindow, s: Source) {
  if (win.isDestroyed() || !onTarget(s, win.webContents.getURL())) return 0;
  const res = (await win.webContents
    .executeJavaScriptInIsolatedWorld(1001, [{ code: showOriginalScript }])
    .catch(() => undefined)) as { clicked?: number } | undefined;
  const clicked = typeof res?.clicked === "number" ? res.clicked : 0;
  if (clicked > 0 && !win.isDestroyed() && fetchPolicy.originalRevealWaitMs > 0) {
    await sleep(fetchPolicy.originalRevealWaitMs);
  }
  return clicked;
}

async function verifyAccount(
  win: BrowserWindow,
  expected: string,
): Promise<{ status: "ok" | "mismatch" | "unknown"; avatar?: string }> {
  for (let i = 0; i < 4 && !win.isDestroyed(); i++) {
    const info = await identityInfo(win).catch(() => ({}) as { handle?: string; avatar?: string });
    if (info.handle) {
      return info.handle.toLowerCase() === expected.toLowerCase()
        ? { status: "ok", avatar: info.avatar }
        : { status: "mismatch" };
    }
    await sleep(300);
  }
  return { status: "unknown" };
}

export type FetchResult = {
  posts: Post[];
  profile?: Profile;
  accountAvatar?: string;
  error?: string;
  errorCode?: FeedErrorCode;
  retryAt?: number;
  moreStopped?: boolean;
  skipped?: boolean;
};

async function loadPage(entry: PoolEntry, expected: string): Promise<FetchResult> {
  const s = entry.source;
  const wc = entry.win.webContents;
  const postPage = !!s.post;
  const profilePage = !s.post && (s.kind === "自分の投稿" || s.kind === "ユーザー");
  const isHomeTab = !s.post && (s.kind === "おすすめ" || s.kind === "フォロー中");
  const canReadVisible = profilePage || isHomeTab || postPage;
  const expectedTab = profilePage ? "投稿" : s.kind;

  entry.pending.clear();
  entry.ignored.clear();
  entry.loaded = false;
  const { collector, waitEvent } = makeCollector();
  entry.collector = collector;
  entry.onLoadDone = () => collector.notify();

  const targetUrl = `https://x.com${route(s)}`;
  const startedAt = Date.now();
  let loadDoneAt = 0;
  let profilePartialAt = 0;
  let postFocalOnlyAt = 0;
  let lastVisibleTryAt = 0;
  let visibleAttempts = 0;
  let switchedTab = false;
  let triedVisible = false;
  let triedNotifications = false;

  void entry.win.loadURL(targetUrl).catch((err) => {
    if (!entry.win.isDestroyed() && err.code !== "ERR_ABORTED" && err.errno !== -3 && !collector.error) {
      collector.error = { code: "network", message: "[NAV] Xへの移動に失敗しました。再試行してください。" };
      collector.notify();
    }
  });

  try {
    while (!entry.win.isDestroyed()) {
      await flushInFlight(collector);
      if (collector.error) {
        if (collector.error.code === "auth" || collector.error.code === "challenge") entry.ready = false;
        return {
          posts: [],
          profile: collector.profile,
          error: collector.error.message,
          errorCode: collector.error.code,
          retryAt: collector.error.retryAt,
        };
      }

      const now = Date.now();
      if (entry.loaded && !loadDoneAt) loadDoneAt = now;
      if (profilePage && (collector.sawProfile || collector.sawTargetPosts) && !profilePartialAt)
        profilePartialAt = now;

      // ホームで別タブの応答が先に来た場合、対象タブへ自動切替する。
      if (isHomeTab && !switchedTab && !collector.sawTargetPosts && (collector.sawOtherTab || (loadDoneAt && now - loadDoneAt >= fetchPolicy.settleMs))) {
        switchedTab = true;
        const { challenge } = await switchTabNaturally(entry.win, s.kind as "おすすめ" | "フォロー中");
        if (challenge) {
          entry.ready = false;
          return {
            posts: [],
            error: "[CHALLENGE] X側で確認画面が表示されました。「X画面で確認」から対応してください。",
            errorCode: "challenge",
          };
        }
        await waitEvent(500);
        continue;
      }

      // 通知・メンションでカーソルのみ・空応答、またはアイコン欠落の通知が返った場合、表示中の通知から補完する。
      const needsNoticeSupplement =
        (s.kind === "通知" || s.kind === "メンション") &&
        !triedNotifications &&
        onTarget(s, wc.getURL()) &&
        ((collector.sawEmptyResponse && !collector.posts.length) ||
          (collector.sawTargetPosts &&
            collector.posts.some((p) => p.noticeOnly && !p.avatar && !p.avatars?.length)));
      if (needsNoticeSupplement) {
        triedNotifications = true;
        for (const wait of [650, 550, 550]) {
          await sleep(wait);
          if (entry.win.isDestroyed() || !onTarget(s, wc.getURL())) break;
          await revealOriginalPosts(entry.win, s);
          if (entry.win.isDestroyed() || !onTarget(s, wc.getURL())) break;
          const raw = await wc
            .executeJavaScriptInIsolatedWorld(1001, [{ code: notificationScript }])
            .catch(() => undefined);
          if (!raw) continue;
          const page = visibleNotifications(raw);
          if (page.empty) collector.emptyNotifications = true;
          if (page.posts.length) {
            // 通知カードは先に出てもアバター画像の描画が1拍遅れることがあるため、アイコン欠落時は一度だけ再確認する。
            const needsAvatar = page.posts.some((p) => p.noticeOnly && !p.avatar && !p.avatars?.length);
            if (needsAvatar && wait === 650) continue;
            collector.posts.push(...page.posts);
            break;
          }
          if (page.empty) break;
        }
        if (collector.posts.length || collector.emptyNotifications) collector.sawTargetPosts = true;
      }

      // 応答が十分に揃ったか判定する（プロフィールはプロフィールと投稿の両方を待つ）。
      const profileComplete =
        profilePage &&
        ((collector.sawProfile && collector.sawTargetPosts) ||
          (profilePartialAt > 0 && now - profilePartialAt >= fetchPolicy.profilePostWaitMs));
      const feedComplete = !profilePage && collector.sawTargetPosts;
      if (feedComplete || profileComplete) {
        if (profilePage && !collector.posts.length && !triedVisible && onTarget(s, wc.getURL())) {
          triedVisible = true;
          await revealOriginalPosts(entry.win, s);
          if (!entry.win.isDestroyed() && onTarget(s, wc.getURL())) {
            const dom = await wc
              .executeJavaScriptInIsolatedWorld(1001, [{ code: visibleScript }])
              .catch(() => undefined);
            if (dom) {
              const page = visiblePosts(dom);
              if ((!page.kind || page.kind === expectedTab) && page.posts.length) collector.posts.push(...page.posts);
            }
          }
        }
        break;
      }

      // GraphQL応答が来ない場合、画面DOMからの補完を試す（x-webのポスト詳細は初回SSR描画のためDOMから取得する）。
      const shouldTryVisible = postPage
        ? loadDoneAt > 0 &&
          ((visibleAttempts === 0 && now - loadDoneAt >= fetchPolicy.fallbackWaitMs) ||
            (postFocalOnlyAt > 0 && now - postFocalOnlyAt >= fetchPolicy.postReplyGraceMs) ||
            (postFocalOnlyAt === 0 &&
              visibleAttempts > 0 &&
              visibleAttempts < 3 &&
              now - lastVisibleTryAt >= fetchPolicy.postVisibleRetryMs))
        : canReadVisible && !triedVisible && loadDoneAt > 0 && now - loadDoneAt >= fetchPolicy.fallbackWaitMs;
      if (shouldTryVisible) {
        const firstTry = !triedVisible;
        triedVisible = true;
        visibleAttempts++;
        lastVisibleTryAt = now;
        if (firstTry) {
          const domCheck = await inspectDom(entry.win, expectedTab);
          if (domCheck?.challenge) {
            entry.ready = false;
            return {
              posts: [],
              error: "[CHALLENGE] X側で確認画面が表示されました。「X画面で確認」から対応してください。",
              errorCode: "challenge",
            };
          }
        }
        if (onTarget(s, wc.getURL())) {
          await revealOriginalPosts(entry.win, s);
          if (!entry.win.isDestroyed() && onTarget(s, wc.getURL())) {
            const dom = await wc
              .executeJavaScriptInIsolatedWorld(1001, [{ code: visibleScript }])
              .catch(() => undefined);
            if (dom) {
              const page = visiblePosts(dom);
              if (postPage && s.post) {
                const sliced = slicePostDetailVisible(page.posts, s.post, page.relatedIds);
                if (sliced.hasFocal) {
                  const graceElapsed = postFocalOnlyAt > 0 && now - postFocalOnlyAt >= fetchPolicy.postReplyGraceMs;
                  if (sliced.posts.length > 1 || graceElapsed) {
                    collector.posts.push(...sliced.posts);
                    collector.sawTargetPosts = true;
                    break;
                  }
                  if (!postFocalOnlyAt) postFocalOnlyAt = now;
                }
              } else if ((!page.kind || page.kind === expectedTab) && page.posts.length) {
                collector.posts.push(...page.posts);
                collector.sawTargetPosts = true;
                break;
              }
            }
          }
        }
      }

      if (now - startedAt >= fetchPolicy.loadTimeoutMs) {
        if (collector.profile || collector.emptyNotifications || collector.sawFocal) break;
        const urlIssue = classifyUrl(wc.getURL(), true);
        if (urlIssue === "auth") {
          entry.ready = false;
          return {
            posts: [],
            error: "[LOGIN] Xのログインが切れています。再ログインしてください。",
            errorCode: "auth",
          };
        }
        if (urlIssue === "challenge") {
          entry.ready = false;
          return {
            posts: [],
            error: "[CHALLENGE] X側で確認画面が表示されました。「X画面で確認」から対応してください。",
            errorCode: "challenge",
          };
        }
        return {
          posts: [],
          error: "[WAIT] 応答がタイムアウトしました。接続やログイン状態を確認してください。",
          errorCode: "network",
        };
      }

      await waitEvent(400);
    }

    await flushInFlight(collector);
    if (collector.error) {
      return {
        posts: [],
        profile: collector.profile,
        error: collector.error.message,
        errorCode: collector.error.code,
        retryAt: collector.error.retryAt,
      };
    }

    const accountCheck = await verifyAccount(entry.win, expected);
    if (accountCheck.status === "mismatch") {
      entry.ready = false;
      return {
        posts: [],
        error: "[ACCOUNT] 登録したアカウントと一致しません。再ログインしてください。",
        errorCode: "auth",
      };
    }

    const ownLower = expected.toLowerCase();
    const accountAvatar =
      accountCheck.avatar ??
      (collector.profile && collector.profile.user.toLowerCase() === ownLower
        ? collector.profile.avatar
        : undefined) ??
      collector.posts.find((p) => !p.noticeOnly && p.user.toLowerCase() === ownLower && p.avatar)?.avatar;

    entry.ready = true;
    cooldowns.delete(entry.account);
    return {
      posts: collector.posts,
      profile: collector.profile,
      ...(accountAvatar ? { accountAvatar } : {}),
    };
  } finally {
    entry.collector = undefined;
    entry.onLoadDone = undefined;
  }
}

async function scrollForMore(
  entry: PoolEntry,
  existingIds: Set<string>,
  maxSteps: number,
): Promise<FetchResult> {
  const s = entry.source;
  const collected: Post[] = [];
  const seen = new Set(existingIds);
  let stalled = 0;

  for (let step = 0; step < maxSteps; step++) {
    if (entry.win.isDestroyed()) {
      return { posts: collected, error: "[CLOSED] バックグラウンド取得が中断されました。", errorCode: "network" };
    }
    if (step > 0) await sleep(jitter(fetchPolicy.stepGapMinMs, fetchPolicy.stepGapMaxMs));

    const { collector, waitEvent } = makeCollector();
    entry.collector = collector;
    try {
      const metrics = await scrollNaturally(entry.win);
      const deadline = Date.now() + fetchPolicy.moreWaitMs;
      while (!entry.win.isDestroyed() && Date.now() < deadline) {
        await flushInFlight(collector);
        if (collector.error) {
          return {
            posts: collected,
            error: collector.error.message,
            errorCode: collector.error.code,
            retryAt: collector.error.retryAt,
          };
        }
        if (collector.sawTargetPosts) break;
        await waitEvent(350);
      }
      await flushInFlight(collector);
      if (collector.error) {
        return {
          posts: collected,
          error: collector.error.message,
          errorCode: collector.error.code,
          retryAt: collector.error.retryAt,
        };
      }

      // GraphQL応答が得られない場合はDOM上の表示投稿や通知からも新規分を確認する。
      if (!collector.posts.length && !s.post) {
        if (s.kind === "通知" || s.kind === "メンション") {
          await revealOriginalPosts(entry.win, s);
          if (!entry.win.isDestroyed() && onTarget(s, entry.win.webContents.getURL())) {
            const dom = await entry.win.webContents
              .executeJavaScriptInIsolatedWorld(1001, [{ code: notificationScript }])
              .catch(() => undefined);
            if (dom) {
              const page = visibleNotifications(dom);
              if (page.posts.length) collector.posts.push(...page.posts);
            }
          }
        } else if (
          s.kind === "おすすめ" ||
          s.kind === "フォロー中" ||
          s.kind === "ユーザー" ||
          s.kind === "自分の投稿"
        ) {
          await revealOriginalPosts(entry.win, s);
          if (!entry.win.isDestroyed() && onTarget(s, entry.win.webContents.getURL())) {
            const dom = await entry.win.webContents
              .executeJavaScriptInIsolatedWorld(1001, [{ code: visibleScript }])
              .catch(() => undefined);
            if (dom) {
              const page = visiblePosts(dom);
              if (page.posts.length) collector.posts.push(...page.posts);
            }
          }
        }
      }

      let added = 0;
      for (const p of collector.posts) {
        if (!seen.has(p.id)) {
          seen.add(p.id);
          collected.push(p);
          added++;
        }
      }
      if (added > 0) {
        cooldowns.delete(entry.account);
        return { posts: collected, moreStopped: false };
      }

      const afterMetrics = (await entry.win.webContents
        .executeJavaScriptInIsolatedWorld(1001, [{ code: scrollMetricsScript }])
        .catch(() => ({ scrollY: metrics.afterY, innerHeight: 860, scrollHeight: metrics.afterH }))) as {
        scrollY: number;
        innerHeight: number;
        scrollHeight: number;
      };
      if (afterMetrics.scrollHeight <= metrics.beforeH && afterMetrics.scrollY <= metrics.beforeY + 20) {
        stalled++;
        if (stalled >= 2) return { posts: collected, moreStopped: true };
      } else {
        stalled = 0;
      }
    } finally {
      entry.collector = undefined;
    }
  }
  return { posts: collected, moreStopped: collected.length === 0 };
}

export async function fetchFeed(
  s: Source,
  expected: string,
  mode: "refresh" | "more",
  opts: { existingIds?: Set<string>; manual?: boolean; auto?: boolean } = {},
): Promise<FetchResult> {
  if (opts.auto && windows.has(s.account)) return { posts: [], skipped: true };
  const blockedUntil = cooldowns.get(s.account);
  if (blockedUntil && blockedUntil > Date.now()) {
    return { posts: [], error: rateLimitMessage(blockedUntil), errorCode: "rate_limit", retryAt: blockedUntil };
  }
  if (blockedUntil) cooldowns.delete(s.account);

  return enqueue(s.account, async () => {
    const again = cooldowns.get(s.account);
    if (again && again > Date.now()) {
      return { posts: [], error: rateLimitMessage(again), errorCode: "rate_limit", retryAt: again };
    }
    if (windows.has(s.account)) {
      if (opts.auto) return { posts: [], skipped: true };
      return {
        posts: [],
        error: "このアカウントのX画面が開いています。閉じてから再試行してください。",
        errorCode: "unknown",
      };
    }

    const k = key(s);
    let entry = pool.get(k);
    if (entry?.win.isDestroyed()) {
      destroyEntry(entry);
      entry = undefined;
    }
    try {
      entry ??= await createPoolEntry(s);
    } catch (err) {
      return {
        posts: [],
        error: err instanceof Error ? err.message : "[INIT] 取得処理を開始できませんでした。",
        errorCode: "network",
      };
    }

    if (entry.idleTimer) clearTimeout(entry.idleTimer);
    entry.busy = true;
    entry.source = s;
    entry.win.webContents.setBackgroundThrottling?.(false);

    try {
      if (mode === "refresh") {
        const res = await loadPage(entry, expected);
        if (res.errorCode === "auth" || res.errorCode === "challenge") destroyEntry(entry);
        return res;
      }

      // 無限スクロール（more）: 保持中ならそのままスクロールし、破棄済みなら再読み込みしてから最大数回だけ探す。
      const aliveOnTarget = entry.ready && !entry.win.isDestroyed() && onTarget(s, entry.win.webContents.getURL());
      if (!aliveOnTarget) {
        const init = await loadPage(entry, expected);
        if (init.error) {
          if (init.errorCode === "auth" || init.errorCode === "challenge") destroyEntry(entry);
          return init;
        }
      }
      const existing = opts.existingIds ?? new Set<string>();
      const res = await scrollForMore(entry, existing, fetchPolicy.maxCatchupSteps);
      if (res.errorCode === "auth" || res.errorCode === "challenge") destroyEntry(entry);
      return res;
    } finally {
      if (pool.get(k) === entry && !entry.win.isDestroyed()) {
        entry.busy = false;
        entry.win.webContents.setBackgroundThrottling?.(true);
        scheduleIdle(entry);
      }
    }
  });
}

// 認証切れ・チャレンジ確認・自動取得失敗時の手動確認用ウィンドウ（旧 observe 互換）。
export async function observe(
  s: Source,
  expected: string,
  receive: (posts: Post[], error?: string, profile?: Profile) => void,
  onAvatar?: (url: string) => void,
) {
  const existingPool = pool.get(key(s));
  if (existingPool) destroyEntry(existingPool);
  const win = windowFor(s.account, false),
    wc = win.webContents,
    d = wc.debugger;
  windows.set(s.account, win);
  const pending = new Map<string, "posts" | "profile" | "focal">();
  const ignored = new Set<string>();
  const target = s.post ? "ポスト詳細" : s.kind;
  const instruction =
    s.kind === "フォロー中" || s.kind === "おすすめ"
      ? `Xの「${s.kind}」タブを選択してください`
      : `${target}を読み込み中`;
  win.on("page-title-updated", (e) => e.preventDefault());
  let confirmed: Promise<boolean> | undefined;
  let received = false,
    diagnostic = "",
    closed = false;
  function title(message: string) {
    if (!win.isDestroyed()) win.setTitle(`Flow ｜ ${message}`);
  }
  function fail(message: string) {
    if (closed || diagnostic === message) return;
    diagnostic = message;
    title(message);
    receive([], message);
  }
  const postPage = !!s.post;
  const profilePage = !s.post && (s.kind === "自分の投稿" || s.kind === "ユーザー");
  const canReadVisible = profilePage || postPage || (!s.post && (s.kind === "おすすめ" || s.kind === "フォロー中"));
  const expectedTab = profilePage ? "投稿" : s.kind;
  let reading = false,
    attempted = false;
  async function readVisible(manual: boolean) {
    if (closed || reading || (!manual && (received || attempted))) return;
    if (!onTarget(s, wc.getURL())) {
      if (manual) fail("[PAGE] 対象のX画面を開いてください。");
      return;
    }
    reading = true;
    try {
      const page = visiblePosts(await wc.executeJavaScriptInIsolatedWorld(1001, [{ code: visibleScript }]));
      if (closed || (!manual && received)) return;
      if (!postPage && page.kind && page.kind !== expectedTab) {
        fail(`[TAB] Xの「${expectedTab}」タブを選択してください。`);
        return;
      }
      const extracted =
        postPage && s.post ? slicePostDetailVisible(page.posts, s.post, page.relatedIds).posts : page.posts;
      if (!extracted.length) {
        if (manual || (!profilePage && !diagnostic))
          fail(
            `[VIEW ${page.articles}/${page.links}] 表示中の投稿を識別できません。タブを確認して Ctrl+Enter で再試行してください。`,
          );
        return;
      }
      const info = await identityInfo(win);
      const user = info.handle;
      if (closed || (!manual && received)) return;
      if (user && user.toLowerCase() !== expected.toLowerCase()) {
        fail("[ACCOUNT] 登録したアカウントと一致しません。");
        return;
      }
      if (!manual && !postPage && !page.kind && diagnostic.startsWith("[TAB]")) return;
      attempted = true;
      if ((!postPage && !page.kind) || !user) {
        const result = await dialog.showMessageBox(win, {
          type: "question",
          message: `@${expected} の「${target}」を表示していますか？`,
          detail: "アカウントと表示内容を確認してから、表示中の投稿を取り込んでください。",
          buttons: ["表示中の投稿を取り込む", "キャンセル"],
          defaultId: 1,
          cancelId: 1,
        });
        if (result.response !== 0 || closed) return;
      }
      if (!onTarget(s, wc.getURL()) || (!manual && received)) return;
      received = true;
      diagnostic = "";
      cooldowns.delete(s.account);
      const ownLower = expected.toLowerCase();
      const detectedAvatar =
        info.avatar ?? extracted.find((p) => !p.noticeOnly && p.user.toLowerCase() === ownLower && p.avatar)?.avatar;
      if (detectedAvatar) onAvatar?.(detectedAvatar);
      title(`表示中の${extracted.length}件を取得しました。Ctrl+Enter で追加の取り込みができます`);
      receive(extracted);
    } catch {
      if (!closed && !received) fail("[VIEW] 画面を読み取れません。対象のX画面を開いて再試行してください。");
    } finally {
      reading = false;
    }
  }
  if (canReadVisible) {
    win.setMenu(
      Menu.buildFromTemplate([
        { label: "表示中の投稿を取り込む", accelerator: "Ctrl+Enter", click: () => void readVisible(true) },
      ]),
    );
    win.setAutoHideMenuBar(false);
    win.setMenuBarVisibility(true);
  }
  title(canReadVisible ? `${instruction} ｜ 反応がない場合は Ctrl+Enter` : instruction);
  const fallback = setInterval(() => {
    if (!canReadVisible || received || closed || attempted) {
      clearInterval(fallback);
      return;
    }
    if (reading || pending.size || (diagnostic && !/^\[(TAB|WAIT|FORMAT|BODY|PARSE|VIEW)\b/.test(diagnostic)))
      return;
    void readVisible(false);
  }, 5500);
  const timer = setTimeout(() => {
    if (!received && !diagnostic)
      fail(
        profilePage
          ? "[WAIT] 投稿を取得できません。Xの「投稿」タブに投稿が表示されたら Ctrl+Enter で取り込めます。"
          : "[WAIT] 対象の応答を待っています。Xの表示とログイン状態を確認してください。",
      );
  }, 20000);
  win.on("closed", () => {
    clearTimeout(timer);
    clearInterval(fallback);
    pending.clear();
    ignored.clear();
    closed = true;
    windows.delete(s.account);
    if (!received && !diagnostic)
      receive([], "[CLOSED] 取得前に画面が閉じました。読み込み完了まで画面を開いてください。");
  });
  wc.on("did-fail-load", (_, code, _desc, _url, mainFrame) => {
    if (mainFrame && code !== -3)
      fail(`[NAV ${code}] Xの読み込みに失敗しました。接続を確認し、再読み込みしてください。`);
  });
  wc.on("did-finish-load", () => {
    if (wc.getURL().startsWith("https://x.com/i/flow/login")) fail("[LOGIN] Xに再ログインしてください。");
  });
  wc.on("render-process-gone", () => fail("[WINDOW] Xの画面が停止しました。閉じて再試行してください。"));
  try {
    await win.loadURL("about:blank");
    d.attach("1.3");
    await Promise.race([
      d.sendCommand("Network.enable"),
      new Promise((_, reject) => setTimeout(() => reject(Error()), 8000)),
    ]);
  } catch {
    fail("[INIT] 読み取りを開始できません。Xの画面を閉じて再試行してください。");
    return;
  }
  d.on("message", async (_, method, p) => {
    if (closed) return;
    if (method === "Network.requestWillBeSent") {
      if (p.request?.method === "OPTIONS" || p.type === "Preflight") ignored.add(p.requestId);
      return;
    }
    if (method === "Network.responseReceived") {
      const status = Number(p.response.status);
      if (
        ignored.delete(p.requestId) ||
        p.type === "Preflight" ||
        (status === 200 && p.response?.mimeType === "")
      )
        return;
      const type = operation(s, p.response.url);
      if (!type) return;
      if (type === "other") {
        if (!received && !pending.size) fail(`[TAB] Xの「${expectedTab}」タブを選択してください。`);
        return;
      }
      if (status === 429) {
        const retryAt = parseRetryAt(p.response?.headers);
        cooldowns.set(s.account, retryAt);
        fail(rateLimitMessage(retryAt));
        return;
      }
      if (status === 401 || status === 403) {
        fail(`[HTTP ${status}] ログイン状態と閲覧権限を確認してください。`);
        return;
      }
      if (status !== 200) {
        fail(`[HTTP ${status}] 対象の応答を取得できませんでした。`);
        return;
      }
      pending.set(p.requestId, type);
      return;
    }
    if (method === "Network.loadingFailed" || method === "Network.loadingFinished") ignored.delete(p.requestId);
    const type = pending.get(p.requestId);
    if (!type) return;
    if (method === "Network.loadingFailed") {
      pending.delete(p.requestId);
      if (!p.canceled) fail("[NETWORK] 通信が中断されました。");
      return;
    }
    if (method !== "Network.loadingFinished") return;
    pending.delete(p.requestId);
    if (p.encodedDataLength > 8000000) {
      fail("[SIZE] 応答が大きすぎます。");
      return;
    }
    let stage = "BODY";
    try {
      const result = await d.sendCommand("Network.getResponseBody", { requestId: p.requestId });
      stage = "PARSE";
      const raw = JSON.parse(
        result.base64Encoded ? Buffer.from(result.body, "base64").toString() : result.body,
      );
      const profile = type === "profile" ? parseProfile(raw, s.user) : undefined;
      if (type === "profile" && !profile) return;
      const posts = type === "posts" || type === "focal" ? parse(raw) : [];
      let empty = false;
      if (!posts.length && (s.kind === "通知" || s.kind === "メンション") && onTarget(s, wc.getURL())) {
        empty = emptyNotifications(raw);
        for (const wait of [800, 600, 600]) {
          await new Promise((r) => setTimeout(r, wait));
          if (closed || !onTarget(s, wc.getURL())) return;
          const page = visibleNotifications(
            await wc.executeJavaScriptInIsolatedWorld(1001, [{ code: notificationScript }]),
          );
          if (page.empty) empty = true;
          posts.push(...page.posts);
          if (posts.length || page.empty) break;
        }
      }
      if (!posts.length && !profile && !empty) {
        if (!received && !s.user)
          fail("[FORMAT] 表示できる投稿を判別できませんでした。X画面の内容を確認してください。");
        return;
      }
      stage = "ACCOUNT";
      for (let i = 0; i < 16 && !closed; i++) {
        const info = await identityInfo(win).catch(() => ({}) as { handle?: string; avatar?: string });
        let user = info.handle;
        if (!user && !closed && i >= 5 && onTarget(s, wc.getURL())) {
          confirmed ??= dialog
            .showMessageBox(win, {
              type: "question",
              message: `Xで @${expected} としてログイン中ですか？`,
              detail:
                "Flowはログイン中のIDを自動確認できませんでした。別のアカウントの場合は取り込まないでください。",
              buttons: ["このアカウントで取り込む", "取り込まない"],
              defaultId: 1,
              cancelId: 1,
            })
            .then((r) => r.response === 0);
          if (!(await confirmed)) {
            fail("[ACCOUNT] アカウントを確認できないため、取り込みを中止しました。");
            return;
          }
          user = expected;
        }
        if (closed) return;
        if (user && onTarget(s, wc.getURL())) {
          if (user.toLowerCase() !== expected.toLowerCase()) {
            fail("[ACCOUNT] 登録したアカウントと一致しません。");
            return;
          }
          const ownLower = expected.toLowerCase();
          const detectedAvatar =
            info.avatar ??
            (profile && profile.user.toLowerCase() === ownLower ? profile.avatar : undefined) ??
            posts.find((p) => !p.noticeOnly && p.user.toLowerCase() === ownLower && p.avatar)?.avatar;
          if (detectedAvatar) onAvatar?.(detectedAvatar);
          received ||= type !== "focal" && (!profilePage || !!posts.length);
          if (profile && diagnostic) {
            receive([], diagnostic, profile);
            return;
          }
          diagnostic = "";
          cooldowns.delete(s.account);
          title(
            profilePage && !received
              ? "プロフィールを取得しました。投稿を確認中です（Ctrl+Enter で取り込み）"
              : type === "focal" && !received
                ? "対象ポストを取得しました。返信を確認中です（Ctrl+Enter で取り込み）"
                : `${target}を取得しました。画面を閉じてFlowに戻れます`,
          );
          receive(posts, undefined, profile);
          return;
        }
        await new Promise((r) => setTimeout(r, 500));
      }
      if (!received && !closed)
        fail(
          onTarget(s, wc.getURL())
            ? "[ACCOUNT] ログイン中のアカウントを識別できません。"
            : "[PAGE] 読み込み先が対象ページと一致しません。",
        );
    } catch {
      if (!closed)
        fail(
          canReadVisible
            ? `[${stage}] データを読み取れません。Ctrl+Enter で表示中の投稿を取り込めます。`
            : `[${stage}] データを読み取れません。Xの画面を再読み込みしてください。`,
        );
    }
  });
  void win.loadURL(`https://x.com${route(s)}`).catch((err) => {
    if (!closed && !diagnostic && !received && err.code !== "ERR_ABORTED" && err.errno !== -3)
      fail("[NAV] Xへの移動に失敗しました。画面を閉じて再試行してください。");
  });
}
