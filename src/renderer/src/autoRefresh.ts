import {
  type ActiveRefreshInterval,
  type Column,
  type Config,
  effectiveRefreshInterval,
  type Feed,
  key,
  type RefreshInterval,
  type Source,
} from "../../shared";

export const VISIBILITY_SETTLE_MS = 1800;
export const MAX_BACKOFF_MS = 5 * 60 * 1000;
export const JITTER_MAX_MS = 1500;
export const TOP_SCROLL_THRESHOLD_PX = 4;

export type AutoRefreshPauseReason = "auth" | "challenge";

export type AutoRefreshStatus = {
  pausedAccounts: Record<string, AutoRefreshPauseReason>;
  rateLimitedAccounts: Record<string, number>;
  failureCounts: Record<string, number>;
};

export type AutoRefreshHost = {
  getConfig: () => Config;
  getFeed: (feedKey: string) => Feed | undefined;
  isPending: (feedKey: string) => boolean;
  onRefresh: (source: Source) => Promise<void> | void;
  onStatusChange: (status: AutoRefreshStatus) => void;
  now?: () => number;
  jitter?: () => number;
};

type ScheduledTimer = {
  timer: ReturnType<typeof setTimeout>;
  baseDueAt: number;
};

type RefreshTarget = {
  source: Source;
  intervalSec: ActiveRefreshInterval;
};

function activeWorkspace(config: Config) {
  return config.spaces.find((w) => w.id === config.active) ?? config.spaces[0];
}

export function emptyAutoRefreshStatus(): AutoRefreshStatus {
  return {
    pausedAccounts: {},
    rateLimitedAccounts: {},
    failureCounts: {},
  };
}

export function computeBackoffMs(intervalSec: ActiveRefreshInterval, failureCount: number) {
  const baseMs = intervalSec * 1000;
  if (failureCount <= 0) return baseMs;
  return Math.min(baseMs * 2 ** failureCount, MAX_BACKOFF_MS);
}

export type AutoScrollDecisionInput = {
  autoRefreshTriggered: boolean;
  ready: boolean;
  windowVisible: boolean;
  columnVisible: boolean;
  effectiveIntervalSec: RefreshInterval;
  scrollTop: number;
  dataIds: readonly string[];
  prevDataIds: ReadonlySet<string>;
  readId: string;
};

// 定期自動更新で新着が増え、表示中の有効カラムが最上部にあるときだけ最新位置へ追従する。
export function shouldAutoScrollToTop(input: AutoScrollDecisionInput): boolean {
  if (
    !input.autoRefreshTriggered ||
    !input.ready ||
    !input.windowVisible ||
    !input.columnVisible ||
    input.effectiveIntervalSec <= 0 ||
    input.scrollTop > TOP_SCROLL_THRESHOLD_PX ||
    !input.dataIds.length
  ) {
    return false;
  }
  const readIndex = input.readId ? input.dataIds.indexOf(input.readId) : -1;
  const unreadIds = readIndex >= 0 ? input.dataIds.slice(0, readIndex) : input.dataIds;
  return unreadIds.some((id) => !input.prevDataIds.has(id));
}

// 保留モード以外（自動・手動）は新着が先頭へ即挿入されるため、
// すでに最上部を表示中であれば未読バッジを残さず既読位置を最新へ揃える。
export function shouldClearUnreadAtTop(input: {
  mode: Column["mode"];
  ready: boolean;
  scrollTop: number;
  count: number;
}): boolean {
  return (
    input.mode !== "保留" &&
    input.ready &&
    input.count > 0 &&
    input.scrollTop <= TOP_SCROLL_THRESHOLD_PX
  );
}

export class AutoRefreshScheduler {
  private windowVisible = true;
  private rawVisibleCols = new Set<string>();
  private settledCols = new Set<string>();
  private settleTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private timers = new Map<string, ScheduledTimer>();
  private lastCompletedAt = new Map<string, number>();
  private pausedAccounts: Record<string, AutoRefreshPauseReason> = {};
  private rateLimitedAccounts: Record<string, number> = {};
  private failureCounts: Record<string, number> = {};
  private now: () => number;
  private jitter: () => number;

  constructor(private host: AutoRefreshHost) {
    this.now = host.now ?? (() => Date.now());
    this.jitter = host.jitter ?? (() => Math.round(Math.random() * JITTER_MAX_MS));
  }

  getStatus(): AutoRefreshStatus {
    return {
      pausedAccounts: { ...this.pausedAccounts },
      rateLimitedAccounts: { ...this.rateLimitedAccounts },
      failureCounts: { ...this.failureCounts },
    };
  }

  private emitStatus() {
    this.host.onStatusChange(this.getStatus());
  }

  private clearAllSettleTimers() {
    for (const timer of this.settleTimers.values()) clearTimeout(timer);
    this.settleTimers.clear();
  }

  private clearAllTimers() {
    for (const entry of this.timers.values()) clearTimeout(entry.timer);
    this.timers.clear();
  }

  private scheduleSettle(colId: string) {
    if (!this.windowVisible || this.settledCols.has(colId) || this.settleTimers.has(colId)) return;
    const timer = setTimeout(() => {
      this.settleTimers.delete(colId);
      if (!this.windowVisible || !this.rawVisibleCols.has(colId)) return;
      this.settledCols.add(colId);
      this.reconcile();
    }, VISIBILITY_SETTLE_MS);
    this.settleTimers.set(colId, timer);
  }

  setWindowVisible(visible: boolean) {
    if (this.windowVisible === visible) return;
    this.windowVisible = visible;
    if (!visible) {
      this.clearAllSettleTimers();
      this.settledCols.clear();
      this.clearAllTimers();
      return;
    }
    for (const colId of this.rawVisibleCols) this.scheduleSettle(colId);
    this.reconcile();
  }

  setColumnVisible(colId: string, visible: boolean) {
    if (visible) {
      this.rawVisibleCols.add(colId);
      this.scheduleSettle(colId);
      return;
    }
    this.rawVisibleCols.delete(colId);
    const settle = this.settleTimers.get(colId);
    if (settle) {
      clearTimeout(settle);
      this.settleTimers.delete(colId);
    }
    if (this.settledCols.delete(colId)) this.reconcile();
  }

  recordRefreshStart(feedKey: string) {
    const existing = this.timers.get(feedKey);
    if (existing) {
      clearTimeout(existing.timer);
      this.timers.delete(feedKey);
    }
  }

  recordRefreshResult(
    source: Source,
    feed: Feed | undefined,
    opts: { skipped?: boolean; failed?: boolean } = {},
  ) {
    const feedKey = key(source);
    const now = this.now();
    this.lastCompletedAt.set(feedKey, now);
    if (!opts.skipped) {
      let changed = false;
      if (!opts.failed && feed && !feed.error) {
        if (this.pausedAccounts[source.account]) {
          delete this.pausedAccounts[source.account];
          changed = true;
        }
        if (this.rateLimitedAccounts[source.account]) {
          delete this.rateLimitedAccounts[source.account];
          changed = true;
        }
        if (this.failureCounts[feedKey]) {
          delete this.failureCounts[feedKey];
          changed = true;
        }
      } else if (feed?.errorCode === "auth" || feed?.errorCode === "challenge") {
        if (this.pausedAccounts[source.account] !== feed.errorCode) {
          this.pausedAccounts[source.account] = feed.errorCode;
          changed = true;
        }
      } else if (feed?.errorCode === "rate_limit") {
        const retryAt = feed.retryAt && feed.retryAt > now ? feed.retryAt : now + 60_000;
        const nextRetryAt = Math.max(this.rateLimitedAccounts[source.account] ?? 0, retryAt);
        if (this.rateLimitedAccounts[source.account] !== nextRetryAt) {
          this.rateLimitedAccounts[source.account] = nextRetryAt;
          changed = true;
        }
      } else if (opts.failed || feed?.error) {
        this.failureCounts[feedKey] = (this.failureCounts[feedKey] ?? 0) + 1;
        changed = true;
      }
      if (changed) this.emitStatus();
    }
    this.reconcile();
  }

  recordFeedPush(feedKey: string, accountId: string, feed: Feed) {
    const now = this.now();
    let changed = false;
    if (!feed.error) {
      if (this.pausedAccounts[accountId]) {
        delete this.pausedAccounts[accountId];
        changed = true;
      }
      if (this.rateLimitedAccounts[accountId]) {
        delete this.rateLimitedAccounts[accountId];
        changed = true;
      }
      if (this.failureCounts[feedKey]) {
        delete this.failureCounts[feedKey];
        changed = true;
      }
      if (feed.updated > (this.lastCompletedAt.get(feedKey) ?? 0)) {
        this.lastCompletedAt.set(feedKey, feed.updated);
      }
    } else if (feed.errorCode === "auth" || feed.errorCode === "challenge") {
      if (this.pausedAccounts[accountId] !== feed.errorCode) {
        this.pausedAccounts[accountId] = feed.errorCode;
        changed = true;
      }
    } else if (feed.errorCode === "rate_limit" && feed.retryAt && feed.retryAt > now) {
      const nextRetryAt = Math.max(this.rateLimitedAccounts[accountId] ?? 0, feed.retryAt);
      if (this.rateLimitedAccounts[accountId] !== nextRetryAt) {
        this.rateLimitedAccounts[accountId] = nextRetryAt;
        changed = true;
      }
    }
    if (changed) this.emitStatus();
    this.reconcile();
  }

  clearAccount(accountId?: string) {
    let changed = false;
    if (!accountId) {
      this.lastCompletedAt.clear();
      if (Object.keys(this.pausedAccounts).length) {
        this.pausedAccounts = {};
        changed = true;
      }
      if (Object.keys(this.rateLimitedAccounts).length) {
        this.rateLimitedAccounts = {};
        changed = true;
      }
      if (Object.keys(this.failureCounts).length) {
        this.failureCounts = {};
        changed = true;
      }
    } else {
      for (const k of [...this.lastCompletedAt.keys()]) {
        if (k.startsWith(`${accountId}:`)) this.lastCompletedAt.delete(k);
      }
      if (this.pausedAccounts[accountId]) {
        delete this.pausedAccounts[accountId];
        changed = true;
      }
      if (this.rateLimitedAccounts[accountId]) {
        delete this.rateLimitedAccounts[accountId];
        changed = true;
      }
      for (const k of Object.keys(this.failureCounts)) {
        if (k.startsWith(`${accountId}:`)) {
          delete this.failureCounts[k];
          changed = true;
        }
      }
    }
    if (changed) this.emitStatus();
    this.reconcile();
  }

  sync() {
    this.reconcile();
  }

  destroy() {
    this.clearAllSettleTimers();
    this.clearAllTimers();
    this.rawVisibleCols.clear();
    this.settledCols.clear();
  }

  private computeTargets(): Map<string, RefreshTarget> {
    const targets = new Map<string, RefreshTarget>();
    if (!this.windowVisible) return targets;
    const config = this.host.getConfig();
    const space = activeWorkspace(config);
    if (!space) return targets;
    const accounts = new Set(config.accounts.map((a) => a.id));
    for (const col of space.columns) {
      if (!this.settledCols.has(col.id)) continue;
      if (!accounts.has(col.account)) continue;
      const intervalSec = effectiveRefreshInterval(col, config.refreshInterval);
      if (intervalSec === 0) continue;
      const k = key(col);
      const prev = targets.get(k);
      if (!prev || intervalSec < prev.intervalSec) {
        targets.set(k, {
          source: { account: col.account, kind: col.kind, user: col.user },
          intervalSec,
        });
      }
    }
    return targets;
  }

  private pruneExpiredRateLimits(now: number) {
    let changed = false;
    for (const [accountId, retryAt] of Object.entries(this.rateLimitedAccounts)) {
      if (retryAt <= now) {
        delete this.rateLimitedAccounts[accountId];
        changed = true;
      }
    }
    if (changed) this.emitStatus();
  }

  reconcile() {
    const now = this.now();
    this.pruneExpiredRateLimits(now);
    const targets = this.computeTargets();

    for (const [k, entry] of [...this.timers.entries()]) {
      if (!targets.has(k)) {
        clearTimeout(entry.timer);
        this.timers.delete(k);
      }
    }

    for (const [k, target] of targets) {
      if (this.host.isPending(k) || this.pausedAccounts[target.source.account]) {
        const existing = this.timers.get(k);
        if (existing) {
          clearTimeout(existing.timer);
          this.timers.delete(k);
        }
        continue;
      }

      const effectiveMs = computeBackoffMs(target.intervalSec, this.failureCounts[k] ?? 0);
      const feed = this.host.getFeed(k);
      const lastAt = this.lastCompletedAt.get(k) ?? feed?.updated ?? 0;
      let baseDueAt = lastAt > 0 ? lastAt + effectiveMs : 0;
      const retryAt = this.rateLimitedAccounts[target.source.account] ?? 0;
      if (retryAt > now) baseDueAt = Math.max(baseDueAt, retryAt);

      const existing = this.timers.get(k);
      if (existing && existing.baseDueAt === baseDueAt) continue;
      if (existing) {
        clearTimeout(existing.timer);
        this.timers.delete(k);
      }

      const rawDelay = baseDueAt > 0 ? Math.max(0, baseDueAt - now) : 0;
      const delay = rawDelay + this.jitter();
      const timer = setTimeout(() => {
        this.timers.delete(k);
        const fireNow = this.now();
        this.pruneExpiredRateLimits(fireNow);
        if (!this.windowVisible) return;
        const latest = this.computeTargets().get(k);
        if (!latest) return;
        if (this.host.isPending(k) || this.pausedAccounts[latest.source.account]) return;
        const stillLimited = this.rateLimitedAccounts[latest.source.account] ?? 0;
        if (stillLimited > fireNow) {
          this.reconcile();
          return;
        }
        void this.host.onRefresh(latest.source);
      }, delay);
      this.timers.set(k, { timer, baseDueAt });
    }
  }
}
