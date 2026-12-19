import { afterEach, describe, expect, it, vi } from "vitest";
import {
  blank,
  type Column,
  type Config,
  defaults,
  effectiveRefreshInterval,
  type Feed,
  key,
  type Source,
} from "../../shared";
import {
  AutoRefreshScheduler,
  computeBackoffMs,
  MAX_BACKOFF_MS,
  shouldAutoScrollToTop,
  shouldClearUnreadAtTop,
  TOP_SCROLL_THRESHOLD_PX,
  VISIBILITY_SETTLE_MS,
} from "./autoRefresh";

function makeColumn(overrides: Partial<Column> = {}): Column {
  return {
    id: crypto.randomUUID(),
    account: crypto.randomUUID(),
    kind: "フォロー中",
    user: "",
    title: "",
    width: 350,
    density: -1,
    mode: "保留",
    refreshInterval: -1,
    filter: blank,
    ...overrides,
  };
}

function makeConfig(columns: Column[], extra: Partial<Config> = {}): Config {
  const base = defaults();
  const accountIds = [...new Set(columns.map((c) => c.account))];
  return {
    ...base,
    accounts: accountIds.map((id, i) => ({
      id,
      handle: `user${i}`,
      color: "#479aff",
      notify: false,
    })),
    spaces: [{ id: base.active, name: "メイン", columns }],
    ...extra,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("effectiveRefreshInterval とバックオフ計算", () => {
  it("全体設定・カラム個別設定・手動モードの優先順を正しく解決する", () => {
    expect(effectiveRefreshInterval({ mode: "保留", refreshInterval: -1 }, 0)).toBe(0);
    expect(effectiveRefreshInterval({ mode: "保留", refreshInterval: -1 }, 15)).toBe(15);
    expect(effectiveRefreshInterval({ mode: "保留", refreshInterval: -1 }, 30)).toBe(30);
    expect(effectiveRefreshInterval({ mode: "自動", refreshInterval: -1 }, 45)).toBe(45);
    expect(effectiveRefreshInterval({ mode: "自動", refreshInterval: -1 }, 60)).toBe(60);
    expect(effectiveRefreshInterval({ mode: "保留", refreshInterval: 0 }, 30)).toBe(0);
    expect(effectiveRefreshInterval({ mode: "保留", refreshInterval: 15 }, 0)).toBe(15);
    expect(effectiveRefreshInterval({ mode: "保留", refreshInterval: 45 }, 30)).toBe(45);
    expect(effectiveRefreshInterval({ mode: "保留", refreshInterval: 60 }, 0)).toBe(60);
    expect(effectiveRefreshInterval({ mode: "手動", refreshInterval: -1 }, 15)).toBe(0);
    expect(effectiveRefreshInterval({ mode: "手動", refreshInterval: 45 }, 60)).toBe(0);
  });

  it("連続失敗時のバックオフが指数的に伸びて上限で止まる", () => {
    expect(computeBackoffMs(15, 0)).toBe(15_000);
    expect(computeBackoffMs(15, 1)).toBe(30_000);
    expect(computeBackoffMs(15, 2)).toBe(60_000);
    expect(computeBackoffMs(15, 4)).toBe(240_000);
    expect(computeBackoffMs(15, 5)).toBe(MAX_BACKOFF_MS);
    expect(computeBackoffMs(30, 0)).toBe(30_000);
    expect(computeBackoffMs(30, 1)).toBe(60_000);
    expect(computeBackoffMs(30, 2)).toBe(120_000);
    expect(computeBackoffMs(30, 3)).toBe(240_000);
    expect(computeBackoffMs(30, 4)).toBe(MAX_BACKOFF_MS);
    expect(computeBackoffMs(45, 0)).toBe(45_000);
    expect(computeBackoffMs(45, 1)).toBe(90_000);
    expect(computeBackoffMs(45, 2)).toBe(180_000);
    expect(computeBackoffMs(45, 3)).toBe(MAX_BACKOFF_MS);
    expect(computeBackoffMs(60, 3)).toBe(MAX_BACKOFF_MS);
  });
});

describe("AutoRefreshScheduler", () => {
  it("表示安定待ち（横スクロール素通り除外）と再表示時の間隔判定を行う", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const col = makeColumn({ refreshInterval: 30 });
    const config = makeConfig([col]);
    const feedKey = key(col);
    const feeds: Record<string, Feed> = { [feedKey]: { posts: [], updated: Date.now() - 10_000 } };
    const refreshed: Source[] = [];

    const scheduler = new AutoRefreshScheduler({
      getConfig: () => config,
      getFeed: (k) => feeds[k],
      isPending: () => false,
      onRefresh: (src) => {
        refreshed.push(src);
        feeds[feedKey] = { posts: [], updated: Date.now() };
        scheduler.recordRefreshResult(src, feeds[feedKey]);
      },
      onStatusChange: () => {},
      jitter: () => 0,
    });

    // 素通り（1秒で画面外へ）では発火しない
    scheduler.setColumnVisible(col.id, true);
    await vi.advanceTimersByTimeAsync(1000);
    scheduler.setColumnVisible(col.id, false);
    await vi.advanceTimersByTimeAsync(50_000);
    expect(refreshed).toHaveLength(0);

    // 画面内に留まると安定待ち後に前回更新からの経過時間（既に50秒超）により即更新される
    scheduler.setColumnVisible(col.id, true);
    await vi.advanceTimersByTimeAsync(VISIBILITY_SETTLE_MS - 1);
    expect(refreshed).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2);
    expect(refreshed).toHaveLength(1);

    // 次の更新は完了時点から30秒後
    await vi.advanceTimersByTimeAsync(29_999);
    expect(refreshed).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2);
    expect(refreshed).toHaveLength(2);

    // ウィンドウ非表示中は更新されない
    scheduler.setWindowVisible(false);
    await vi.advanceTimersByTimeAsync(90_000);
    expect(refreshed).toHaveLength(2);

    // ウィンドウ復帰後は安定待ちを経て即1回更新（90秒経過済み）
    scheduler.setWindowVisible(true);
    await vi.advanceTimersByTimeAsync(VISIBILITY_SETTLE_MS + 1);
    expect(refreshed).toHaveLength(3);
    scheduler.destroy();
  });

  it("同一取得元を共有するカラムでは表示中の最短間隔で1回だけ更新し、非アクティブワークスペースは抑制する", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(2_000_000);
    const account = crypto.randomUUID();
    const fast = makeColumn({ account, kind: "フォロー中", refreshInterval: 30 });
    const slow = makeColumn({ account, kind: "フォロー中", refreshInterval: 60 });
    const otherSpaceId = crypto.randomUUID();
    const otherCol = makeColumn({ account, kind: "おすすめ", refreshInterval: 30 });
    const config = makeConfig([fast, slow]);
    config.spaces.push({ id: otherSpaceId, name: "別空間", columns: [otherCol] });

    const sharedKey = key(fast);
    const feeds: Record<string, Feed> = {
      [sharedKey]: { posts: [], updated: Date.now() },
      [key(otherCol)]: { posts: [], updated: Date.now() },
    };
    const refreshed: string[] = [];

    const scheduler = new AutoRefreshScheduler({
      getConfig: () => config,
      getFeed: (k) => feeds[k],
      isPending: () => false,
      onRefresh: (src) => {
        const k = key(src);
        refreshed.push(k);
        feeds[k] = { posts: [], updated: Date.now() };
        scheduler.recordRefreshResult(src, feeds[k]);
      },
      onStatusChange: () => {},
      jitter: () => 0,
    });

    scheduler.setColumnVisible(fast.id, true);
    scheduler.setColumnVisible(slow.id, true);
    scheduler.setColumnVisible(otherCol.id, true);
    await vi.advanceTimersByTimeAsync(VISIBILITY_SETTLE_MS);

    // 30秒後に共有フィードだけ1回更新（別ワークスペースは更新しない）
    await vi.advanceTimersByTimeAsync(30_000 - VISIBILITY_SETTLE_MS);
    expect(refreshed).toEqual([sharedKey]);

    // 30秒カラムが画面外に出ると、残る60秒カラムの間隔に切り替わる
    scheduler.setColumnVisible(fast.id, false);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(refreshed).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(refreshed).toEqual([sharedKey, sharedKey]);
    scheduler.destroy();
  });

  it("auth/challenge停止・rate_limit待機再開・networkバックオフ・skipped非カウントを正しく制御する", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(3_000_000);
    const account = crypto.randomUUID();
    const col = makeColumn({ account, refreshInterval: 30 });
    const config = makeConfig([col]);
    const feedKey = key(col);
    const feeds: Record<string, Feed> = { [feedKey]: { posts: [], updated: Date.now() } };
    let nextResult: { feed?: Feed; skipped?: boolean } = { feed: { posts: [], updated: Date.now() } };
    let calls = 0;

    const scheduler = new AutoRefreshScheduler({
      getConfig: () => config,
      getFeed: (k) => feeds[k],
      isPending: () => false,
      onRefresh: (src) => {
        calls++;
        if (nextResult.feed) feeds[feedKey] = nextResult.feed;
        scheduler.recordRefreshResult(src, nextResult.feed, { skipped: nextResult.skipped });
      },
      onStatusChange: () => {},
      jitter: () => 0,
    });

    scheduler.setColumnVisible(col.id, true);
    await vi.advanceTimersByTimeAsync(VISIBILITY_SETTLE_MS);

    // 1回目: skipped の場合はバックオフせず30秒後に再実行
    nextResult = { feed: feeds[feedKey], skipped: true };
    await vi.advanceTimersByTimeAsync(30_000 - VISIBILITY_SETTLE_MS);
    expect(calls).toBe(1);
    expect(scheduler.getStatus().failureCounts[feedKey]).toBeUndefined();

    // 2回目: network エラーで 60秒バックオフ
    nextResult = { feed: { posts: [], updated: Date.now(), error: "通信失敗", errorCode: "network" } };
    await vi.advanceTimersByTimeAsync(30_000);
    expect(calls).toBe(2);
    expect(scheduler.getStatus().failureCounts[feedKey]).toBe(1);

    await vi.advanceTimersByTimeAsync(59_999);
    expect(calls).toBe(2);

    // 3回目: rate_limit (発火時刻から120秒後解除)
    nextResult = {
      feed: {
        posts: [],
        updated: Date.now() + 1,
        error: "429",
        errorCode: "rate_limit",
        retryAt: Date.now() + 1 + 120_000,
      },
    };
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toBe(3);
    expect(scheduler.getStatus().rateLimitedAccounts[account]).toBeGreaterThan(Date.now());

    // 解除時刻までは実行されず、解除時刻に自動再開
    await vi.advanceTimersByTimeAsync(119_999);
    expect(calls).toBe(3);

    nextResult = { feed: { posts: [], updated: Date.now() + 1, error: "認証切れ", errorCode: "auth" } };
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toBe(4);
    expect(scheduler.getStatus().pausedAccounts[account]).toBe("auth");

    // auth 停止中は時間が経っても実行されない
    await vi.advanceTimersByTimeAsync(300_000);
    expect(calls).toBe(4);

    // 手動更新の成功で自動再開し、失敗カウントもリセットされる
    const recovered: Feed = { posts: [], updated: Date.now() };
    feeds[feedKey] = recovered;
    scheduler.recordRefreshResult(col, recovered);
    expect(scheduler.getStatus().pausedAccounts[account]).toBeUndefined();
    expect(scheduler.getStatus().failureCounts[feedKey]).toBeUndefined();

    nextResult = { feed: { posts: [], updated: Date.now() } };
    await vi.advanceTimersByTimeAsync(30_000);
    expect(calls).toBe(5);
    scheduler.destroy();
  });

  it("15秒と45秒の共有取得元でも最短間隔で更新し、離脱後に45秒へ切り替わる", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(4_000_000);
    const account = crypto.randomUUID();
    const fast = makeColumn({ account, kind: "フォロー中", refreshInterval: 15 });
    const mid = makeColumn({ account, kind: "フォロー中", refreshInterval: 45 });
    const config = makeConfig([fast, mid]);
    const sharedKey = key(fast);
    const feeds: Record<string, Feed> = { [sharedKey]: { posts: [], updated: Date.now() } };
    const refreshed: string[] = [];

    const scheduler = new AutoRefreshScheduler({
      getConfig: () => config,
      getFeed: (k) => feeds[k],
      isPending: () => false,
      onRefresh: (src) => {
        const k = key(src);
        refreshed.push(k);
        feeds[k] = { posts: [], updated: Date.now() };
        scheduler.recordRefreshResult(src, feeds[k]);
      },
      onStatusChange: () => {},
      jitter: () => 0,
    });

    scheduler.setColumnVisible(fast.id, true);
    scheduler.setColumnVisible(mid.id, true);
    await vi.advanceTimersByTimeAsync(VISIBILITY_SETTLE_MS);

    await vi.advanceTimersByTimeAsync(15_000 - VISIBILITY_SETTLE_MS);
    expect(refreshed).toHaveLength(1);

    // 15秒カラムが画面外に出ると、残る45秒カラムの間隔に切り替わる
    scheduler.setColumnVisible(fast.id, false);
    await vi.advanceTimersByTimeAsync(44_999);
    expect(refreshed).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(refreshed).toHaveLength(2);
    scheduler.destroy();
  });
});

describe("shouldAutoScrollToTop", () => {
  const base = {
    autoRefreshTriggered: true,
    ready: true,
    windowVisible: true,
    columnVisible: true,
    effectiveIntervalSec: 15 as const,
    scrollTop: 0,
    dataIds: ["n1", "p1", "p2"],
    prevDataIds: new Set(["p1", "p2"]),
    readId: "p1",
  };

  it("定期自動更新で新着があり最上部（微小誤差内）なら自動スクロール対象になる", () => {
    expect(shouldAutoScrollToTop(base)).toBe(true);
    expect(shouldAutoScrollToTop({ ...base, scrollTop: TOP_SCROLL_THRESHOLD_PX })).toBe(true);
  });

  it("未読保留が既にある状態で最上部にいる場合、新着が増えたときだけまとめて展開する", () => {
    expect(
      shouldAutoScrollToTop({
        ...base,
        dataIds: ["n3", "n2", "n1", "p1", "p2"],
        prevDataIds: new Set(["n2", "n1", "p1", "p2"]),
        readId: "p1",
      }),
    ).toBe(true);

    expect(
      shouldAutoScrollToTop({
        ...base,
        dataIds: ["n2", "n1", "p1", "p2"],
        prevDataIds: new Set(["n2", "n1", "p1", "p2"]),
        readId: "p1",
      }),
    ).toBe(false);
  });

  it("下スクロール中・手動更新・無効カラム・非表示・新着なしでは自動スクロールしない", () => {
    expect(shouldAutoScrollToTop({ ...base, scrollTop: TOP_SCROLL_THRESHOLD_PX + 1 })).toBe(false);
    expect(shouldAutoScrollToTop({ ...base, autoRefreshTriggered: false })).toBe(false);
    expect(shouldAutoScrollToTop({ ...base, effectiveIntervalSec: 0 })).toBe(false);
    expect(shouldAutoScrollToTop({ ...base, columnVisible: false })).toBe(false);
    expect(shouldAutoScrollToTop({ ...base, windowVisible: false })).toBe(false);
    expect(shouldAutoScrollToTop({ ...base, ready: false })).toBe(false);
    expect(shouldAutoScrollToTop({ ...base, dataIds: ["p1", "p2"], prevDataIds: new Set(["p1", "p2"]) })).toBe(
      false,
    );
    expect(
      shouldAutoScrollToTop({
        ...base,
        dataIds: ["p1", "p2", "old1"],
        prevDataIds: new Set(["p1", "p2"]),
        readId: "p1",
      }),
    ).toBe(false);
  });

  it("既読IDが一覧から外れている場合も、新規投稿が増えたときだけ追従する", () => {
    expect(
      shouldAutoScrollToTop({
        ...base,
        readId: "gone",
        dataIds: ["n1", "p1", "p2"],
        prevDataIds: new Set(["p1", "p2"]),
      }),
    ).toBe(true);
    expect(
      shouldAutoScrollToTop({
        ...base,
        readId: "gone",
        dataIds: ["p1", "p2"],
        prevDataIds: new Set(["p1", "p2"]),
      }),
    ).toBe(false);
  });
});

describe("shouldClearUnreadAtTop", () => {
  it("手動・自動モードで最上部に新着が表示済みなら未読状態を解消する", () => {
    expect(shouldClearUnreadAtTop({ mode: "手動", ready: true, scrollTop: 0, count: 3 })).toBe(true);
    expect(
      shouldClearUnreadAtTop({ mode: "自動", ready: true, scrollTop: TOP_SCROLL_THRESHOLD_PX, count: 1 }),
    ).toBe(true);
  });

  it("保留モードや下スクロール中・未読0件・初期化前では解消しない", () => {
    expect(shouldClearUnreadAtTop({ mode: "保留", ready: true, scrollTop: 0, count: 3 })).toBe(false);
    expect(
      shouldClearUnreadAtTop({ mode: "手動", ready: true, scrollTop: TOP_SCROLL_THRESHOLD_PX + 1, count: 3 }),
    ).toBe(false);
    expect(shouldClearUnreadAtTop({ mode: "手動", ready: true, scrollTop: 0, count: 0 })).toBe(false);
    expect(shouldClearUnreadAtTop({ mode: "手動", ready: false, scrollTop: 0, count: 3 })).toBe(false);
  });
});
