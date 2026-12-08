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

  it("selectively masks secret_detail_bounding_boxes without obscuring the surrounding product", async () => {
    const pngBuffer = await sharp({
      create: {
        width: 200,
        height: 120,
        channels: 3,
        background: { r: 220, g: 225, b: 235 },
      },
    })
      .png()
      .toBuffer();

    const piiBoxes = [{ label: "Roll No", ymin: 100, xmin: 100, ymax: 350, xmax: 400 }];
    const secretBoxes = [{ label: "Star Sticker", ymin: 550, xmin: 550, ymax: 850, xmax: 850 }];

    const result = await redactImagePii(pngBuffer, piiBoxes, secretBoxes);
    expect(result.redactedCount).toBe(2);
    expect(result.piiCount).toBe(piiBoxes.length);
    expect(result.secretCount).toBe(secretBoxes.length);

    // Corner pixel outside both boxes should remain bright light slate (product visible),
    // whereas the center of secretBoxes should be darker from the frosted mask.
    const { data, info } = await sharp(result.redactedBuffer)
      .raw()
      .toBuffer({ resolveWithObject: true });

    const topLeftIdx = 0; // (x=0, y=0) outside boxes
    const secretCenterIdx =
      (Math.floor(info.height * 0.7) * info.width + Math.floor(info.width * 0.7)) * info.channels;

    expect(data[topLeftIdx]).toBeGreaterThan(200);
    expect(data[secretCenterIdx]).toBeLessThan(120);
  });
});
