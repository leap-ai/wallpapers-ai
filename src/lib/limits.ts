import { hashIdentifier, timingSafeStringEqual } from "./tokens";

export interface SpendLimitConfig {
  maxPerVisitorPerDay: number;
  maxDailySpendUsd: number;
  maxSingleRunUsd: number;
  accessToken: string | null;
  upstashUrl: string | null;
  upstashToken: string | null;
  isVercel: boolean;
}

export interface DeploymentGuardResult {
  ok: boolean;
  reason?: string;
}

export interface VisitorKeys {
  ipHash: string;
  cookieHash: string;
}

export interface QuotaStatus {
  allowed: boolean;
  reason?: string;
  remainingForVisitor: number;
  dailySpendUsd: number;
  maxDailySpendUsd: number;
}

export interface ReserveResult {
  ok: boolean;
  reason?: string;
  statusCode?: number;
  remainingForVisitor: number;
  dayKey?: string;
}

function parseNonNegativeNumber(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function readSpendLimitConfig(env: Record<string, string | undefined> = process.env): SpendLimitConfig {
  return {
    maxPerVisitorPerDay: Math.floor(parseNonNegativeNumber(env.MAX_GENERATIONS_PER_VISITOR_PER_DAY, 3)),
    maxDailySpendUsd: parseNonNegativeNumber(env.MAX_DAILY_SPEND_USD, 1.0),
    maxSingleRunUsd: parseNonNegativeNumber(env.MAX_SINGLE_RUN_USD, 0.35),
    accessToken: env.APP_ACCESS_TOKEN?.trim() || null,
    upstashUrl: env.UPSTASH_REDIS_REST_URL?.trim().replace(/\/+$/, "") || null,
    upstashToken: env.UPSTASH_REDIS_REST_TOKEN?.trim() || null,
    isVercel: Boolean(env.VERCEL && env.VERCEL !== "0" && env.VERCEL !== "false"),
  };
}

/**
 * Fail closed when Redis is half-configured or when a multi-instance Vercel deployment
 * has neither shared Upstash Redis spend caps nor a private APP_ACCESS_TOKEN.
 */
export function validateDeploymentSpendGuard(config: SpendLimitConfig): DeploymentGuardResult {
  const hasUrl = Boolean(config.upstashUrl);
  const hasToken = Boolean(config.upstashToken);
  if (hasUrl !== hasToken) {
    return {
      ok: false,
      reason:
        "Incomplete Upstash Redis configuration: set both UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN, or clear both.",
    };
  }
  if (config.isVercel && !hasUrl && !config.accessToken) {
    return {
      ok: false,
      reason:
        "Serverless generation requires Upstash Redis (UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN) for shared daily spend caps, or APP_ACCESS_TOKEN for a private deployment.",
    };
  }
  return { ok: true };
}

export function extractClientIp(headers: Headers, isVercel = Boolean(process.env.VERCEL)): string {
  // Only trust x-vercel-forwarded-for when actually running on Vercel.
  if (isVercel) {
    const vercelIp = headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
    if (vercelIp) return vercelIp;
  }
  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  const xff = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (xff) return xff;
  return "local";
}

export function deriveVisitorKeys(baseSecret: string, ip: string, cookieVisitorId: string): VisitorKeys {
  return {
    ipHash: hashIdentifier(baseSecret, "ip-v1", ip),
    cookieHash: hashIdentifier(baseSecret, "cookie-v1", cookieVisitorId),
  };
}

export function checkAccessToken(config: SpendLimitConfig, headers: Headers): boolean {
  if (!config.accessToken) return true;
  const supplied = headers.get("x-access-token")?.trim();
  if (!supplied) return false;
  return timingSafeStringEqual(supplied, config.accessToken);
}

export function utcDayKey(nowMs = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export interface LimitStore {
  getStatus(visitor: VisitorKeys, config: SpendLimitConfig, nowMs?: number): Promise<QuotaStatus>;
  reserve(
    visitor: VisitorKeys,
    nonce: string,
    costUsd: number,
    config: SpendLimitConfig,
    nowMs?: number,
  ): Promise<ReserveResult>;
  refund(visitor: VisitorKeys, costUsd: number, dayKey: string): Promise<void>;
}

/**
 * In-memory atomic store for single-instance local development or private servers.
 */
export class MemoryLimitStore implements LimitStore {
  private readonly visitorCounts = new Map<string, number>();
  private readonly dailySpendCents = new Map<string, number>();
  private readonly usedNonces = new Map<string, number>();

  private pruneNonces(nowMs: number) {
    for (const [nonce, exp] of this.usedNonces.entries()) {
      if (exp <= nowMs) this.usedNonces.delete(nonce);
    }
  }

  async getStatus(visitor: VisitorKeys, config: SpendLimitConfig, nowMs = Date.now()): Promise<QuotaStatus> {
    const day = utcDayKey(nowMs);
    const ipCount = this.visitorCounts.get(`${day}:ip:${visitor.ipHash}`) ?? 0;
    const ckCount = this.visitorCounts.get(`${day}:ck:${visitor.cookieHash}`) ?? 0;
    const used = Math.max(ipCount, ckCount);
    const spendUsd = (this.dailySpendCents.get(day) ?? 0) / 100;
    const remainingForVisitor = Math.max(0, config.maxPerVisitorPerDay - used);

    if (config.maxPerVisitorPerDay <= 0 || config.maxDailySpendUsd <= 0) {
      return {
        allowed: false,
        reason: "Generation is turned off by the server spend cap.",
        remainingForVisitor: 0,
        dailySpendUsd: spendUsd,
        maxDailySpendUsd: config.maxDailySpendUsd,
      };
    }
    if (remainingForVisitor <= 0) {
      return {
        allowed: false,
        reason: `Daily visitor limit reached (${config.maxPerVisitorPerDay} per day). Try again tomorrow or run locally with your own key.`,
        remainingForVisitor: 0,
        dailySpendUsd: spendUsd,
        maxDailySpendUsd: config.maxDailySpendUsd,
      };
    }
    if (spendUsd >= config.maxDailySpendUsd) {
      return {
        allowed: false,
        reason: "Daily site generation budget reached. Browse the gallery or deploy your own copy with your Leap API key.",
        remainingForVisitor,
        dailySpendUsd: spendUsd,
        maxDailySpendUsd: config.maxDailySpendUsd,
      };
    }

    return {
      allowed: true,
      remainingForVisitor,
      dailySpendUsd: spendUsd,
      maxDailySpendUsd: config.maxDailySpendUsd,
    };
  }

  async reserve(
    visitor: VisitorKeys,
    nonce: string,
    costUsd: number,
    config: SpendLimitConfig,
    nowMs = Date.now(),
  ): Promise<ReserveResult> {
    this.pruneNonces(nowMs);

    if (costUsd > config.maxSingleRunUsd) {
      return {
        ok: false,
        statusCode: 400,
        reason: `Quoted run ($${costUsd.toFixed(2)}) exceeds the per-run cap ($${config.maxSingleRunUsd.toFixed(2)}).`,
        remainingForVisitor: 0,
      };
    }
    if (this.usedNonces.has(nonce)) {
      return {
        ok: false,
        statusCode: 409,
        reason: "This quote was already used. Check the price again for a new wallpaper.",
        remainingForVisitor: 0,
      };
    }

    const day = utcDayKey(nowMs);
    const ipKey = `${day}:ip:${visitor.ipHash}`;
    const ckKey = `${day}:ck:${visitor.cookieHash}`;
    const ipCount = this.visitorCounts.get(ipKey) ?? 0;
    const ckCount = this.visitorCounts.get(ckKey) ?? 0;
    const used = Math.max(ipCount, ckCount);

    if (config.maxPerVisitorPerDay <= 0 || used >= config.maxPerVisitorPerDay) {
      return {
        ok: false,
        statusCode: 429,
        reason: `Daily visitor limit reached (${config.maxPerVisitorPerDay} per day).`,
        remainingForVisitor: 0,
      };
    }

    const costCents = Math.round(costUsd * 100);
    const maxDailyCents = Math.round(config.maxDailySpendUsd * 100);
    const currentCents = this.dailySpendCents.get(day) ?? 0;
    if (currentCents + costCents > maxDailyCents) {
      return {
        ok: false,
        statusCode: 429,
        reason: "Daily site generation budget reached. Deploy your own copy with your Leap API key.",
        remainingForVisitor: Math.max(0, config.maxPerVisitorPerDay - used),
      };
    }

    this.usedNonces.set(nonce, nowMs + 10 * 60 * 1000);
    this.visitorCounts.set(ipKey, ipCount + 1);
    this.visitorCounts.set(ckKey, ckCount + 1);
    this.dailySpendCents.set(day, currentCents + costCents);

    return {
      ok: true,
      remainingForVisitor: Math.max(0, config.maxPerVisitorPerDay - (used + 1)),
      dayKey: day,
    };
  }

  async refund(visitor: VisitorKeys, costUsd: number, dayKey: string): Promise<void> {
    const ipKey = `${dayKey}:ip:${visitor.ipHash}`;
    const ckKey = `${dayKey}:ck:${visitor.cookieHash}`;
    const ipCount = this.visitorCounts.get(ipKey) ?? 0;
    const ckCount = this.visitorCounts.get(ckKey) ?? 0;
    if (ipCount > 0) this.visitorCounts.set(ipKey, ipCount - 1);
    if (ckCount > 0) this.visitorCounts.set(ckKey, ckCount - 1);

    const costCents = Math.round(costUsd * 100);
    const currentCents = this.dailySpendCents.get(dayKey) ?? 0;
    this.dailySpendCents.set(dayKey, Math.max(0, currentCents - costCents));
  }
}

export const UPSTASH_RESERVE_LUA = `
local nonceKey = KEYS[1]
local ipKey = KEYS[2]
local ckKey = KEYS[3]
local spendKey = KEYS[4]

local maxPerVisitor = tonumber(ARGV[1])
local maxDailyCents = tonumber(ARGV[2])
local costCents = tonumber(ARGV[3])
local dayTtl = tonumber(ARGV[4])
local nonceTtl = tonumber(ARGV[5])

if redis.call("EXISTS", nonceKey) == 1 then
  return {0, "REPLAY", 0}
end

local ipCount = tonumber(redis.call("GET", ipKey) or "0")
local ckCount = tonumber(redis.call("GET", ckKey) or "0")
local used = math.max(ipCount, ckCount)
if maxPerVisitor <= 0 or used >= maxPerVisitor then
  return {0, "VISITOR_LIMIT", 0}
end

local currentCents = tonumber(redis.call("GET", spendKey) or "0")
if currentCents + costCents > maxDailyCents then
  return {0, "DAILY_BUDGET", math.max(0, maxPerVisitor - used)}
end

redis.call("SET", nonceKey, "1", "EX", nonceTtl)
redis.call("INCR", ipKey)
redis.call("EXPIRE", ipKey, dayTtl)
redis.call("INCR", ckKey)
redis.call("EXPIRE", ckKey, dayTtl)
redis.call("INCRBY", spendKey, costCents)
redis.call("EXPIRE", spendKey, dayTtl)
return {1, "OK", math.max(0, maxPerVisitor - (used + 1))}
`;

export const UPSTASH_REFUND_LUA = `
local ipKey = KEYS[1]
local ckKey = KEYS[2]
local spendKey = KEYS[3]
local costCents = tonumber(ARGV[1])

local ipCount = tonumber(redis.call("GET", ipKey) or "0")
if ipCount > 0 then redis.call("DECR", ipKey) end

local ckCount = tonumber(redis.call("GET", ckKey) or "0")
if ckCount > 0 then redis.call("DECR", ckKey) end

local currentCents = tonumber(redis.call("GET", spendKey) or "0")
local nextCents = math.max(0, currentCents - costCents)
redis.call("SET", spendKey, tostring(nextCents), "KEEPTTL")
return 1
`;

/**
 * Atomic Upstash Redis REST store for multi-instance serverless deployments.
 */
export class UpstashLimitStore implements LimitStore {
  constructor(
    private readonly url: string,
    private readonly token: string,
  ) {}

  private async command(args: unknown[]): Promise<unknown> {
    const res = await fetch(this.url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(args),
      redirect: "error",
    });
    if (!res.ok) {
      throw new Error(`Upstash Redis request failed: HTTP ${res.status}`);
    }
    const data = (await res.json()) as { result?: unknown; error?: string };
    if (data.error) throw new Error(`Upstash Redis error: ${data.error}`);
    return data.result;
  }

  async getStatus(visitor: VisitorKeys, config: SpendLimitConfig, nowMs = Date.now()): Promise<QuotaStatus> {
    const day = utcDayKey(nowMs);
    const values = (await this.command([
      "MGET",
      `wp:${day}:ip:${visitor.ipHash}`,
      `wp:${day}:ck:${visitor.cookieHash}`,
      `wp:${day}:spend`,
    ])) as Array<string | null>;

    const used = Math.max(Number(values[0] ?? 0), Number(values[1] ?? 0));
    const spendUsd = Number(values[2] ?? 0) / 100;
    const remainingForVisitor = Math.max(0, config.maxPerVisitorPerDay - used);

    if (config.maxPerVisitorPerDay <= 0 || config.maxDailySpendUsd <= 0) {
      return {
        allowed: false,
        reason: "Generation is turned off by the server spend cap.",
        remainingForVisitor: 0,
        dailySpendUsd: spendUsd,
        maxDailySpendUsd: config.maxDailySpendUsd,
      };
    }
    if (remainingForVisitor <= 0) {
      return {
        allowed: false,
        reason: `Daily visitor limit reached (${config.maxPerVisitorPerDay} per day).`,
        remainingForVisitor: 0,
        dailySpendUsd: spendUsd,
        maxDailySpendUsd: config.maxDailySpendUsd,
      };
    }
    if (spendUsd >= config.maxDailySpendUsd) {
      return {
        allowed: false,
        reason: "Daily site generation budget reached. Deploy your own copy with your Leap API key.",
        remainingForVisitor,
        dailySpendUsd: spendUsd,
        maxDailySpendUsd: config.maxDailySpendUsd,
      };
    }
    return {
      allowed: true,
      remainingForVisitor,
      dailySpendUsd: spendUsd,
      maxDailySpendUsd: config.maxDailySpendUsd,
    };
  }

  async reserve(
    visitor: VisitorKeys,
    nonce: string,
    costUsd: number,
    config: SpendLimitConfig,
    nowMs = Date.now(),
  ): Promise<ReserveResult> {
    if (costUsd > config.maxSingleRunUsd) {
      return {
        ok: false,
        statusCode: 400,
        reason: `Quoted run ($${costUsd.toFixed(2)}) exceeds the per-run cap ($${config.maxSingleRunUsd.toFixed(2)}).`,
        remainingForVisitor: 0,
      };
    }
    const day = utcDayKey(nowMs);
    const result = (await this.command([
      "EVAL",
      UPSTASH_RESERVE_LUA,
      "4",
      `wp:nonce:${nonce}`,
      `wp:${day}:ip:${visitor.ipHash}`,
      `wp:${day}:ck:${visitor.cookieHash}`,
      `wp:${day}:spend`,
      String(config.maxPerVisitorPerDay),
      String(Math.round(config.maxDailySpendUsd * 100)),
      String(Math.round(costUsd * 100)),
      String(48 * 3600),
      String(600),
    ])) as [number, string, number];

    const [ok, code, remaining] = result;
    if (ok === 1) {
      return { ok: true, remainingForVisitor: Number(remaining), dayKey: day };
    }
    if (code === "REPLAY") {
      return {
        ok: false,
        statusCode: 409,
        reason: "This quote was already used. Check the price again for a new wallpaper.",
        remainingForVisitor: 0,
      };
    }
    if (code === "VISITOR_LIMIT") {
      return {
        ok: false,
        statusCode: 429,
        reason: `Daily visitor limit reached (${config.maxPerVisitorPerDay} per day).`,
        remainingForVisitor: 0,
      };
    }
    return {
      ok: false,
      statusCode: 429,
      reason: "Daily site generation budget reached. Deploy your own copy with your Leap API key.",
      remainingForVisitor: Number(remaining),
    };
  }

  async refund(visitor: VisitorKeys, costUsd: number, dayKey: string): Promise<void> {
    await this.command([
      "EVAL",
      UPSTASH_REFUND_LUA,
      "3",
      `wp:${dayKey}:ip:${visitor.ipHash}`,
      `wp:${dayKey}:ck:${visitor.cookieHash}`,
      `wp:${dayKey}:spend`,
      String(Math.round(costUsd * 100)),
    ]);
  }
}

const globalForLimits = globalThis as { __wallpapersMemoryStore?: MemoryLimitStore };

export function getLimitStore(config: SpendLimitConfig): LimitStore {
  if (config.upstashUrl && config.upstashToken) {
    return new UpstashLimitStore(config.upstashUrl, config.upstashToken);
  }
  if (!globalForLimits.__wallpapersMemoryStore) {
    globalForLimits.__wallpapersMemoryStore = new MemoryLimitStore();
  }
  return globalForLimits.__wallpapersMemoryStore;
}
