import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  Notification,
  nativeImage,
  net,
  shell,
  Tray,
} from "electron";
import { z } from "zod";
import {
  type Account,
  type Action,
  type Feed,
  type FeedErrorCode,
  key,
  type Post,
  type Profile,
  type Result,
  schema,
  source,
} from "../shared";
import { avatarKey, avatarURL, preferredAvatarURLs } from "./identity";
import { mockAvatarSvg, samples } from "./mock";
import { closePreview, preview, trialStatus } from "./preview";
import { compose, confirmQuit, hasComposition } from "./composer";
import { type MergeStrategy, mediaURL, merge } from "./posts";
import { Store } from "./store";
import { closeAccount, closeHidden, destroyAll, fetchFeed, login, observe, partition, windows } from "./x";

declare const __MOCK__: boolean;
const mock = __MOCK__ || (!app.isPackaged && process.env.FLOW_TEST_MOCK === "1");
app.setName("Flow");
app.setPath(
  "userData",
  !app.isPackaged && process.env.FLOW_TEST_DIR
    ? process.env.FLOW_TEST_DIR
    : join(app.getPath("appData"), mock ? "Flow-Mock" : "Flow"),
);
if (!app.requestSingleInstanceLock()) app.exit(0);
let store: Store,
  main: BrowserWindow,
  tray: Tray,
  quitting = false;
const accounts = new Map<string, Account>();
const inFlightAvatars = new Map<string, string>();
async function syncAccountAvatar(accountId: string, rawUrl?: string): Promise<string | undefined> {
  if (!accounts.has(accountId)) return;
  const safe = avatarURL(rawUrl);
  if (!safe) return;
  const sourceKey = avatarKey(safe);
  if (!sourceKey) return;
  if (store.avatarSource(accountId) === sourceKey) return store.avatarDataUrl(accountId);
  if (inFlightAvatars.get(accountId) === sourceKey) return;
  inFlightAvatars.set(accountId, sourceKey);
  try {
    for (const candidate of preferredAvatarURLs(safe)) {
      const res = await net.fetch(candidate, { redirect: "error" }).catch(() => undefined);
      if (!res?.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (!buf.length || buf.length > 2_000_000) continue;
      const image = nativeImage.createFromBuffer(buf);
      if (image.isEmpty()) continue;
      const size = image.getSize();
      const resized =
        size.width > 128 || size.height > 128
          ? image.resize(
              size.width >= size.height ? { width: 128, quality: "better" } : { height: 128, quality: "better" },
            )
          : image;
      const png = resized.toPNG();
      if (!png.length || !accounts.has(accountId)) return;
      const dataUrl = store.saveAvatar(accountId, png, "image/png", sourceKey);
      if (main && !main.isDestroyed()) main.webContents.send("avatar", accountId, dataUrl);
      return dataUrl;
    }
  } catch {
    // アイコン取得失敗時は既存のローカル画像または先頭2文字表示を維持する。
  } finally {
    if (inFlightAvatars.get(accountId) === sourceKey) inFlightAvatars.delete(accountId);
  }
}
async function run(a: Action): Promise<Result> {
  const config = store.config;
  switch (a.type) {
    case "compose": {
      const command = z.enum(["select", "status", "close", "discard", "retry"]).parse(a.command);
      if (command === "select" && a.id && windows.has(a.id))
        return { error: "開いているX画面を閉じてください。" };
      return {
        composer: await compose(main, { ...a, command }, config.accounts, (id) =>
          mock ? undefined : partition(id),
        ),
      };
    }
    case "intentPreview": {
      if (!import.meta.env.DEV || app.isPackaged) throw Error();
      const account = config.accounts.find((entry) => entry.id === a.id);
      if (!account || windows.has(account.id)) throw Error();
      return {
        diagnosis: await preview(main, account, mock ? undefined : partition(account.id), a.manual === true),
      };
    }
    case "intentStatus":
      if (!import.meta.env.DEV || app.isPackaged) throw Error();
      return trialStatus();
    case "closePreview":
      closePreview();
      return {};
    case "init":
      return { mock, config, avatars: store.loadAvatars() };
    case "save": {
      const next = schema.parse(a.config);
      next.accounts = next.accounts.map((entry) => {
        const original = accounts.get(entry.id);
        if (!original || original.handle !== entry.handle) throw Error();
        return entry;
      });
      if (!mock && app.isPackaged && config.startup !== next.startup)
        app.setLoginItemSettings({ openAtLogin: next.startup });
      store.save(next);
      return {};
    }
    case "login": {
      closePreview();
      const id = a.id ? z.uuid().parse(a.id) : crypto.randomUUID();
      const old = accounts.get(id);
      if (a.id && !old) throw Error();
      if (windows.has(id)) return { error: "開いているX画面を閉じてください。" };
      const logged = mock
        ? { handle: old?.handle ?? `demo_${id.slice(0, 5)}`, avatar: undefined }
        : await login(id, old?.handle).catch(async (err) => {
            if (!old) await partition(id).clearStorageData();
            throw err;
          });
      const handle = logged.handle;
      const account = old ?? { id, handle, color: "#479aff", notify: false };
      if (!old) {
        if ([...accounts.values()].some((a) => a.handle.toLowerCase() === handle.toLowerCase())) {
          if (!mock) await partition(id).clearStorageData();
          return { error: "このアカウントはすでに追加されています。" };
        }
        store.save({ ...store.config, accounts: [...store.config.accounts, account] });
      }
      accounts.set(id, account);
      let avatar: string | undefined;
      if (mock) {
        avatar = store.saveAvatar(id, mockAvatarSvg(handle), "image/svg+xml", `mock:${handle}`);
        if (main && !main.isDestroyed()) main.webContents.send("avatar", id, avatar);
      } else if (logged.avatar) {
        avatar = await Promise.race([
          syncAccountAvatar(id, logged.avatar),
          new Promise<undefined>((r) => setTimeout(() => r(undefined), 2500)),
        ]);
      }
      if (!app.isPackaged) console.info("Flow: account ready");
      return { account, avatar: avatar ?? store.avatarDataUrl(id) };
    }
    case "remove": {
      closePreview();
      const id = z.uuid().parse(a.id);
      if (!accounts.has(id)) throw Error();
      closeAccount(id);
      inFlightAvatars.delete(id);
      if (!mock) {
        const ses = partition(id);
        await ses.clearStorageData();
        await ses.clearCache();
      }
      store.remove(id);
      accounts.delete(id);
      store.save({ ...config, accounts: config.accounts.filter((x) => x.id !== id) });
      return {};
    }
    case "read":
    case "refresh":
    case "more":
    case "inspect": {
      const s = source.parse(a.source),
        account = accounts.get(s.account);
      if (!account) return { error: "アカウント未設定" };
      if (s.kind === "自分の投稿") s.user = account.handle;
      if (s.kind === "ユーザー" && !s.user && !s.post) throw Error();
      const k = key(s),
        feed = store.get(k);
      if (a.type === "read" && (!mock || feed.updated)) return { feed };
      const preserveOrder = !s.post && (s.kind === "おすすめ" || s.kind === "フォロー中");
      const strategy: MergeStrategy = preserveOrder ? (a.type === "more" ? "append" : "prepend") : "time";
      function receive(
        posts: Post[],
        error?: string,
        profile?: Profile,
        meta?: { errorCode?: FeedErrorCode; retryAt?: number; keepUpdated?: boolean },
      ) {
        if (!accounts.has(s.account)) return;
        const old = store.get(k);
        const base = s.post && a.type === "refresh" ? [] : old.posts;
        const next: Feed = {
          profile: profile ?? old.profile,
          posts: error ? old.posts : merge(base, posts, strategy),
          updated: error ? old.updated : meta?.keepUpdated && old.updated ? old.updated : Date.now(),
          error,
          errorCode: error ? meta?.errorCode : undefined,
          retryAt: error ? meta?.retryAt : undefined,
        };
        store.put(k, next);
        if (!app.isPackaged) console.info("Flow: posts", posts.length, "error", !!error);
        if (!main.isDestroyed()) main.webContents.send("feed", k, next);
        if (!error && !mock && profile?.avatar && profile.user.toLowerCase() === account?.handle.toLowerCase()) {
          void syncAccountAvatar(s.account, profile.avatar);
        }
        if (
          !error &&
          !meta?.keepUpdated &&
          store.config.accounts.find((x) => x.id === s.account)?.notify &&
          s.kind === "通知" &&
          old.updated &&
          posts.some((p) => p.time > old.updated)
        )
          new Notification({ title: "Flow", body: `@${account?.handle} に新しい通知があります` }).show();
      }
      if (mock) {
        if (a.type === "inspect") return { feed };
        const more = a.type === "more";
        receive(
          samples(
            s,
            more ? (feed.posts.at(-1)?.time ?? Date.now()) - 60000 : Date.now(),
            feed.updated && !more ? 1 : 30,
          ),
          undefined,
          s.user && !s.post
            ? {
                user: s.user,
                name: s.user,
                bio: "デモ用プロフィール https://example.com/about-demo-profile-page #デモ @sky_walk",
                website: "https://example.com/portfolio/2026/flow-reader-showcase",
                followers: 120,
                following: 65,
                location: "東京",
                fetched: Date.now(),
              }
            : undefined,
          { keepUpdated: more },
        );
        return { feed: store.get(k) };
      }
      if (a.type === "inspect") {
        if (windows.has(s.account)) {
          windows.get(s.account)?.focus();
          return { error: "このアカウントのX画面を閉じてから再試行してください。" };
        }
        await observe(
          s,
          account.handle,
          (posts, error, profile) => receive(posts, error, profile),
          (avatarUrl) => void syncAccountAvatar(s.account, avatarUrl),
        );
        return { feed: store.get(k) };
      }
      if (a.type === "read") return { feed };
      const res = await fetchFeed(s, account.handle, a.type, {
        existingIds: new Set(feed.posts.map((p) => p.id)),
        manual: a.manual,
        auto: a.auto,
      });
      if (res.accountAvatar) void syncAccountAvatar(s.account, res.accountAvatar);
      if (res.skipped) return { feed: store.get(k), skipped: true };
      receive(res.posts, res.error, res.profile, {
        errorCode: res.errorCode,
        retryAt: res.retryAt,
        keepUpdated: a.type === "more",
      });
      return { feed: store.get(k), moreStopped: res.moreStopped };
    }
    case "position":
      return {
        position: store.position(
          z.uuid().parse(a.id),
          a.value && z.object({ top: z.string(), read: z.string(), offset: z.number() }).parse(a.value),
        ),
      };
    case "clear":
      store.clear();
      return {};
    case "quit":
      app.quit();
      return {};
    case "open": {
      const url = new URL(a.url);
      if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) throw Error();
      await shell.openExternal(url.href);
      return {};
    }
    case "copyImage":
    case "saveImage": {
      if (!mediaURL(a.url) && !(mock && a.url.startsWith("data:image/png;base64,"))) throw Error();
      const image = a.url.startsWith("data:")
        ? nativeImage.createFromDataURL(a.url)
        : nativeImage.createFromBuffer(
            Buffer.from(await (await net.fetch(a.url, { redirect: "error" })).arrayBuffer()),
          );
      if (image.isEmpty()) return { error: "画像を変換できません。" };
      if (a.type === "copyImage") clipboard.writeImage(image);
      else {
        const { filePath } = await dialog.showSaveDialog(main, { defaultPath: "Flow.png" });
        if (filePath) writeFileSync(filePath, image.toPNG());
      }
      return {};
    }
    case "export": {
      const { filePath } = await dialog.showSaveDialog(main, { defaultPath: "Flow-settings.json" });
      if (filePath)
        writeFileSync(filePath, JSON.stringify({ ...config, accounts: [], startup: false }, null, 2));
      return {};
    }
    case "import": {
      const { filePaths } = await dialog.showOpenDialog(main, {
        filters: [{ name: "Flow", extensions: ["json"] }],
      });
      if (!filePaths.length) return {};
      const next = schema.parse(JSON.parse(readFileSync(filePaths[0], "utf8")));
      return { config: { ...next, accounts: config.accounts, startup: config.startup } };
    }
  }
  return { error: "未対応の操作です。" };
}
let checkingQuit = false;
app.on("before-quit", (event) => {
  if (!quitting && main && !main.isDestroyed() && hasComposition()) {
    event.preventDefault();
    if (checkingQuit) return;
    checkingQuit = true;
    main.show();
    void confirmQuit(main)
      .then((ok) => {
        if (!ok) return;
        quitting = true;
        app.quit();
      })
      .finally(() => {
        checkingQuit = false;
      });
    return;
  }
  closePreview();
  quitting = true;
  destroyAll();
});
app.on("second-instance", () => main?.show());
app
  .whenReady()
  .then(() => {
    const dir = app.getPath("userData");
    store = new Store(dir);
    for (const item of store.config.accounts) accounts.set(item.id, item);
    setInterval(() => store.prune(), 3600000);
    const path = join(dir, "bounds.json");
    const bounds = existsSync(path)
      ? z
          .object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() })
          .parse(JSON.parse(readFileSync(path, "utf8")))
      : { width: 1280, height: 840 };
    main = new BrowserWindow({
      ...bounds,
      minWidth: 720,
      minHeight: 520,
      title: "Flow",
      backgroundColor: "#13161b",
      autoHideMenuBar: true,
      webPreferences: {
        preload: join(__dirname, "../preload/index.js"),
        sandbox: true,
        nodeIntegration: false,
        contextIsolation: true,
      },
    });
    main.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    main.webContents.on("will-navigate", (e) => e.preventDefault());
    main.webContents.session.setPermissionRequestHandler((_w, _p, cb) => cb(false));
    ipcMain.handle("flow", async (e, a: Action) => {
      if (e.senderFrame !== main.webContents.mainFrame) throw Error();
      try {
        return await run(a);
      } catch (err) {
        return {
          error:
            err instanceof Error && /^(ログイン|登録済み|Xに|Xの)/.test(err.message)
              ? err.message
              : "処理に失敗しました。設定や接続を確認してください。",
        };
      }
    });
    main.on("close", (e) => {
      writeFileSync(path, JSON.stringify(main.getNormalBounds()));
      if (!quitting && store.config.tray) {
        e.preventDefault();
        closeHidden();
        main.hide();
      } else if (!quitting) {
        e.preventDefault();
        app.quit();
      }
    });
    const icon = nativeImage.createFromBitmap(Buffer.from(Array(256).fill([250, 145, 62, 255]).flat()), {
      width: 16,
      height: 16,
    });
    tray = new Tray(icon);
    tray.setToolTip("Flow");
    tray.on("click", () => main.show());
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: "Flow を表示", click: () => main.show() },
        { label: "終了", click: () => app.quit() },
      ]),
    );
    if (process.env.ELECTRON_RENDERER_URL && !app.isPackaged) main.loadURL(process.env.ELECTRON_RENDERER_URL);
    else main.loadFile(join(__dirname, "../renderer/index.html"));
  })
  .catch(() => {
    dialog.showErrorBox("Flow", "初期化できませんでした。保存された設定を確認してください。");
    app.quit();
  });
