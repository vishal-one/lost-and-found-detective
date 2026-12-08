import { getServerConfig } from "@/services/env";

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
  retryAfterSeconds: number;
}

export interface RateLimitOptions {
  maxRequests?: number;
  windowMs?: number;
  now?: number;
}

interface BucketEntry {
  timestamps: number[];
}

const globalForRateLimit = globalThis as unknown as {
  __lfdRateBuckets?: Map<string, BucketEntry>;
};

function getBuckets(): Map<string, BucketEntry> {
  if (!globalForRateLimit.__lfdRateBuckets) {
    globalForRateLimit.__lfdRateBuckets = new Map<string, BucketEntry>();
  }
  return globalForRateLimit.__lfdRateBuckets;
}

/**
 * Extracts a rate-limit identifier combining client IP and optional session header.
 */
export function getRateLimitIdentifier(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  const realIp = request.headers.get("x-real-ip");
  const sessionId = request.headers.get("x-session-id") ?? "anon";
  const ip = forwarded?.split(",")[0]?.trim() || realIp?.trim() || "127.0.0.1";
  return `${ip}:${sessionId}`;
}

/**
 * Evaluates a sliding-window rate limit for the given caller key.
 */
export function checkRateLimit(key: string, options: RateLimitOptions = {}): RateLimitResult {
  const config = getServerConfig();
  const limit = options.maxRequests ?? config.rateLimitMax;
  const windowMs = options.windowMs ?? config.rateLimitWindowMs;
  const now = options.now ?? Date.now();
  const cutoff = now - windowMs;

  const buckets = getBuckets();
  const entry = buckets.get(key) ?? { timestamps: [] };
  const active = entry.timestamps.filter((ts) => ts > cutoff);

  if (active.length >= limit) {
    const oldest = active[0] ?? now;
    const resetAt = oldest + windowMs;
    const retryAfterSeconds = Math.max(1, Math.ceil((resetAt - now) / 1000));
    buckets.set(key, { timestamps: active });
    return {
      allowed: false,
      limit,
      remaining: 0,
      resetAt,
      retryAfterSeconds,
    };
  }

  active.push(now);
  buckets.set(key, { timestamps: active });

  const oldest = active[0] ?? now;
  return {
    allowed: true,
    limit,
    remaining: Math.max(0, limit - active.length),
    resetAt: oldest + windowMs,
    retryAfterSeconds: 0,
  };
}

/**
 * Clears all rate-limit buckets (intended for deterministic unit tests).
 */
export function resetRateLimitStore(): void {
  getBuckets().clear();
}
