import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { clampBoundingBox, redactImagePii } from "@/services/piiRedactor";

describe("Unit: PII Bounding-Box Clamping & Sharp Redaction", () => {
  it("clamps out-of-range coordinates (< 0 or > 1000) safely to image bounds without throwing", () => {
    const rect = clampBoundingBox(
      { label: "Face & Roll No", ymin: -120, xmin: -40, ymax: 1450, xmax: 1800 },
      640,
      480,
    );

    expect(rect.left).toBe(0);
    expect(rect.top).toBe(0);
    expect(rect.width).toBe(640);
    expect(rect.height).toBe(480);
  });

  it("redacts multiple PII boxes on a valid PNG buffer and returns redactedCount === boxes.length", async () => {
    const pngBuffer = await sharp({
      create: {
        width: 120,
        height: 80,
        channels: 3,
        background: { r: 245, g: 245, b: 245 },
      },
    })
      .png()
      .toBuffer();

    const boxes = [
      { label: "Portrait", ymin: 100, xmin: 100, ymax: 500, xmax: 400 },
      { label: "Student ID", ymin: 200, xmin: 450, ymax: 650, xmax: 900 },
    ];

    const result = await redactImagePii(pngBuffer, boxes);
    expect(result.redactedCount).toBe(boxes.length);

    const outMeta = await sharp(result.redactedBuffer).metadata();
    expect(outMeta.format).toBe("webp");
    expect(outMeta.width).toBe(120);
    expect(outMeta.height).toBe(80);
  });
});
