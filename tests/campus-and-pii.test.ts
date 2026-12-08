import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { computeDriftScore } from "@/services/campusGraph";
import { clampBoundingBox, redactImagePii } from "@/services/piiRedactor";

describe("campusGraph.computeDriftScore", () => {
  it("returns 1.0 for identical lost and found zones", () => {
    const res = computeDriftScore("LECTURE_HALL_1", "LECTURE_HALL_1");
    expect(res.score).toBe(1);
    expect(res.walkMinutes).toBe(0);
    expect(res.path).toEqual(["LECTURE_HALL_1"]);
  });

  it("applies +15% downstream security desk bonus on shortest path", () => {
    const toGuard = computeDriftScore("LECTURE_HALL_1", "ACADEMIC_GUARD_DESK");
    const toLibrary = computeDriftScore("LECTURE_HALL_1", "CENTRAL_LIBRARY");
    expect(toGuard.walkMinutes).toBe(3);
    expect(toGuard.reason).toContain("+15% security desk drift bonus");
    expect(toGuard.score).toBeGreaterThan(toLibrary.score);
    expect(toGuard.score).toBeLessThanOrEqual(1);
  });
});

describe("piiRedactor", () => {
  it("clamps inverted and out-of-range normalized bounding boxes safely", () => {
    const rect = clampBoundingBox(
      { label: "ID Number", ymin: 900, xmin: -50, ymax: 300, xmax: 1200 },
      800,
      600,
    );
    expect(rect.left).toBe(0);
    expect(rect.top).toBe(180);
    expect(rect.width).toBe(800);
    expect(rect.height).toBe(360);
  });

  it("redacts detected PII boxes on an image buffer via sharp into WebP", async () => {
    const pngBuffer = await sharp({
      create: {
        width: 200,
        height: 120,
        channels: 3,
        background: { r: 240, g: 245, b: 250 },
      },
    })
      .png()
      .toBuffer();

    const { redactedBuffer, redactedCount } = await redactImagePii(pngBuffer, [
      { label: "Student ID", ymin: 200, xmin: 200, ymax: 600, xmax: 800 },
    ]);

    expect(redactedCount).toBe(1);
    const meta = await sharp(redactedBuffer).metadata();
    expect(meta.format).toBe("webp");
    expect(meta.width).toBe(200);
    expect(meta.height).toBe(120);
  });
});
