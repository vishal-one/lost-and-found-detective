import { beforeEach, describe, expect, it } from "vitest";
import { cosineSimilarity } from "@/services/geminiClient";
import { checkRateLimit, resetRateLimitStore } from "@/services/rateLimit";

describe("rateLimit.checkRateLimit", () => {
  beforeEach(() => {
    resetRateLimitStore();
  });

  it("enforces sliding-window request caps and resets after window expiration", () => {
    const t0 = 1_000_000;
    const opts = { maxRequests: 2, windowMs: 10_000 };

    const r1 = checkRateLimit("ip-1", { ...opts, now: t0 });
    const r2 = checkRateLimit("ip-1", { ...opts, now: t0 + 500 });
    const r3 = checkRateLimit("ip-1", { ...opts, now: t0 + 1000 });

    expect(r1.allowed).toBe(true);
    expect(r1.remaining).toBe(1);
    expect(r2.allowed).toBe(true);
    expect(r2.remaining).toBe(0);
    expect(r3.allowed).toBe(false);
    expect(r3.retryAfterSeconds).toBeGreaterThanOrEqual(1);

    const r4 = checkRateLimit("ip-1", { ...opts, now: t0 + 11_000 });
    expect(r4.allowed).toBe(true);
  });
});

describe("geminiClient.cosineSimilarity", () => {
  it("computes normalized similarity between equal and orthogonal vectors", () => {
    expect(cosineSimilarity([1, 0, 1], [1, 0, 1])).toBeCloseTo(1, 3);
    expect(cosineSimilarity([1, 0], [0, 1])).toBe(0);
    expect(cosineSimilarity([], [1])).toBe(0);
  });
});
