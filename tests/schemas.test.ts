import { describe, expect, it } from "vitest";
import {
  CreateItemRequestSchema,
  RecoveryConfirmRequestSchema,
  TranscribeRequestSchema,
  VerifyRespondRequestSchema,
  WhatsAppImportRequestSchema,
} from "@/schemas/detective";

describe("Zod validation schemas", () => {
  it("accepts valid text-only LOST intake payload", () => {
    const res = CreateItemRequestSchema.safeParse({
      report_type: "LOST",
      zone_id: "LECTURE_HALL_1",
      description: "Black wireless earbuds case with green strap",
    });
    expect(res.success).toBe(true);
  });

  it("rejects mismatched image_base64 without image_mime_type and unsupported MIME types", () => {
    const missingMime = CreateItemRequestSchema.safeParse({
      report_type: "FOUND",
      zone_id: "CENTRAL_LIBRARY",
      image_base64: "SGVsbG8gd29ybGQgdGhpcyBpcyBhIHRlc3Q=",
    });
    expect(missingMime.success).toBe(false);

    const badMime = CreateItemRequestSchema.safeParse({
      report_type: "FOUND",
      zone_id: "CENTRAL_LIBRARY",
      image_base64: "SGVsbG8gd29ybGQgdGhpcyBpcyBhIHRlc3Q=",
      image_mime_type: "image/gif",
    });
    expect(badMime.success).toBe(false);
  });

  it("rejects oversized base64 image payloads over 4 MB", () => {
    const oversizedBase64 = "A".repeat(5_600_000);
    const res = CreateItemRequestSchema.safeParse({
      report_type: "FOUND",
      zone_id: "CENTRAL_LIBRARY",
      image_base64: oversizedBase64,
      image_mime_type: "image/webp",
    });
    expect(res.success).toBe(false);
  });

  it("validates WhatsApp import length constraints", () => {
    expect(WhatsAppImportRequestSchema.safeParse({ raw_chat: "short" }).success).toBe(false);
    expect(
      WhatsAppImportRequestSchema.safeParse({
        raw_chat: "[09:10] Student: Lost black wallet at Mess Canteen",
      }).success,
    ).toBe(true);
  });

  it("enforces 4-digit numeric OTP on recovery confirmation", () => {
    expect(
      RecoveryConfirmRequestSchema.safeParse({ recovery_id: "handoff-1", otp: "4821" }).success,
    ).toBe(true);
    expect(
      RecoveryConfirmRequestSchema.safeParse({ recovery_id: "handoff-1", otp: "12a4" }).success,
    ).toBe(false);
    expect(
      RecoveryConfirmRequestSchema.safeParse({ recovery_id: "handoff-1", otp: "123" }).success,
    ).toBe(false);
  });

  it("rejects empty verification answers", () => {
    const res = VerifyRespondRequestSchema.safeParse({
      found_item_id: "item-1",
      verification_id: "verify-1",
      answer: " ",
    });
    expect(res.success).toBe(false);
  });

  it("normalizes browser audio MIME types including codecs=opus and Safari audio/mp4", () => {
    const opusRes = TranscribeRequestSchema.safeParse({
      audio_base64: "data:audio/webm;codecs=opus;base64,SGVsbG8=",
      mime_type: "audio/webm;codecs=opus",
    });
    expect(opusRes.success).toBe(true);
    if (opusRes.success) {
      expect(opusRes.data.mime_type).toBe("audio/webm");
    }

    const safariRes = TranscribeRequestSchema.safeParse({
      audio_base64: "SGVsbG8=",
      mime_type: "audio/mp4;codecs=mp4a.40.2",
    });
    expect(safariRes.success).toBe(true);
    if (safariRes.success) {
      expect(safariRes.data.mime_type).toBe("audio/m4a");
    }
  });
});
