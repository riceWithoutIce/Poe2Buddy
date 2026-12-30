/**
 * Dynamic GGG Trade API rate-limit manager.
 * Parses `X-Rate-Limit-Rules`, `X-Rate-Limit-<Rule>`, `X-Rate-Limit-<Rule>-State`,
 * and `Retry-After` headers, keeping a configurable safety margin so local queries
 * never exhaust the user's IP quota.
 */

function getHeader(headers, name) {
  if (!headers) return null;
  const lower = name.toLowerCase();
  if (typeof headers.get === "function") {
    return headers.get(name) ?? headers.get(lower);
  }
  for (const [k, v] of Object.entries(headers)) {
    if (String(k).toLowerCase() === lower) return v;
  }
  return null;
}

export function parseTriplets(raw) {
  if (!raw || typeof raw !== "string") return [];
  return raw
    .split(",")
    .map((chunk) => chunk.trim().split(":").map(Number))
    .filter((parts) => parts.length === 3 && parts.every((n) => Number.isFinite(n)))
    .map(([hits, periodSec, third]) => ({ hits, periodSec, third }));
}

export function parseRateLimitHeaders(headers, fallbackPolicy = "default") {
  const policy = getHeader(headers, "x-rate-limit-policy") || fallbackPolicy;
  const rulesRaw = getHeader(headers, "x-rate-limit-rules");
  const retryAfterRaw = getHeader(headers, "retry-after");
  const retryAfterSec = retryAfterRaw != null && Number.isFinite(Number(retryAfterRaw))
    ? Number(retryAfterRaw)
    : 0;

  const rules = {};
  if (rulesRaw) {
    for (const ruleName of String(rulesRaw).split(",").map((s) => s.trim()).filter(Boolean)) {
      const limitTriplets = parseTriplets(getHeader(headers, `x-rate-limit-${ruleName}`));
      const stateTriplets = parseTriplets(getHeader(headers, `x-rate-limit-${ruleName}-state`));
      const windows = limitTriplets.map((lim, idx) => {
        const st = stateTriplets.find((s) => s.periodSec === lim.periodSec) ?? stateTriplets[idx] ?? null;
        return {
          maxHits: lim.hits,
          periodSec: lim.periodSec,
          penaltySec: lim.third,
          currentHits: st ? st.hits : 0,
          activeTimeoutSec: st ? st.third : 0,
        };
      });
      if (windows.length) rules[ruleName] = windows;
    }
  }

  return { policy, retryAfterSec, rules };
}

export class TradeRateLimiter {
  constructor({ safetyMargin = 1, minSpacingMs = 350, nowFn = () => Date.now(), sleepFn = null } = {}) {
    this.safetyMargin = Math.max(0, Number(safetyMargin) || 0);
    this.minSpacingMs = Math.max(0, Number(minSpacingMs) || 0);
    this.nowFn = nowFn;
    this.sleepFn = sleepFn ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.policies = new Map();
    this.lastRequestAt = new Map();
  }

  updateFromHeaders(policyKey, headers) {
    const parsed = parseRateLimitHeaders(headers, policyKey);
    const now = this.nowFn();
    const key = policyKey || parsed.policy;
    const prev = this.policies.get(key) ?? { retryUntilMs: 0, windows: [], updatedAt: now };

    let retryUntilMs = prev.retryUntilMs;
    if (parsed.retryAfterSec > 0) {
      retryUntilMs = Math.max(retryUntilMs, now + parsed.retryAfterSec * 1000);
    }

    const windows = [];
    for (const [ruleName, ruleWindows] of Object.entries(parsed.rules)) {
      for (const w of ruleWindows) {
        if (w.activeTimeoutSec > 0) {
          retryUntilMs = Math.max(retryUntilMs, now + w.activeTimeoutSec * 1000);
        }
        windows.push({ ruleName, ...w });
      }
    }

    this.policies.set(key, {
      policyName: parsed.policy,
      retryUntilMs,
      windows,
      updatedAt: now,
    });
    return this.policies.get(key);
  }

  nextDelayMs(policyKey) {
    const now = this.nowFn();
    let delay = 0;

    const lastAt = this.lastRequestAt.get(policyKey) ?? 0;
    if (lastAt > 0 && now - lastAt < this.minSpacingMs) {
      delay = Math.max(delay, this.minSpacingMs - (now - lastAt));
    }

    const state = this.policies.get(policyKey);
    if (!state) return delay;

    if (state.retryUntilMs > now) {
      delay = Math.max(delay, state.retryUntilMs - now);
    }

    for (const w of state.windows) {
      const effectiveCap = Math.max(1, w.maxHits - this.safetyMargin);
      if (w.currentHits >= effectiveCap) {
        const elapsedMs = Math.max(0, now - state.updatedAt);
        const waitMs = Math.max(0, w.periodSec * 1000 - elapsedMs + 250);
        delay = Math.max(delay, waitMs);
      }
    }

    return Math.ceil(delay);
  }

  async waitForSlot(policyKey) {
    const delay = this.nextDelayMs(policyKey);
    if (delay > 0) {
      await this.sleepFn(delay);
    }
    this.lastRequestAt.set(policyKey, this.nowFn());
    return delay;
  }
}
