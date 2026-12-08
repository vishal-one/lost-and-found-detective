import { describe, expect, it } from "vitest";
import { POST as postTranscribe } from "@/app/api/transcribe/route";
import {
  CreateItemRequestSchema,
  RecoveryConfirmRequestSchema,
  TranscribeRequestSchema,
  WhatsAppImportRequestSchema,
} from "@/schemas/detective";

describe("Unit: Zod Input & Upload Validation", () => {
  it("rejects invalid MIME types such as application/pdf and .exe", () => {
    const pdfPayload = CreateItemRequestSchema.safeParse({
      report_type: "FOUND",
      zone_id: "CENTRAL_LIBRARY",
      image_base64: "JVBERi0xLjQKJcOkw7zDtsOf",
      image_mime_type: "application/pdf",
    });
    expect(pdfPayload.success).toBe(false);

    const exePayload = CreateItemRequestSchema.safeParse({
      report_type: "FOUND",
      zone_id: "CENTRAL_LIBRARY",
      image_base64: "TVqQAAMAAAAEAAAA",
      image_mime_type: "application/x-msdownload",
    });
    expect(exePayload.success).toBe(false);
  });

  it("rejects oversized (> 4 MB decoded) image payloads", () => {
    const oversized = "A".repeat(5_600_000);
    const res = CreateItemRequestSchema.safeParse({
      report_type: "FOUND",
      zone_id: "MAIN_GATE_SECURITY",
      image_base64: oversized,
      image_mime_type: "image/webp",
    });
    expect(res.success).toBe(false);
  });

  it("rejects invalid 4-digit OTP formats", () => {
    expect(
      RecoveryConfirmRequestSchema.safeParse({ recovery_id: "handoff-1", otp: "123" }).success,
    ).toBe(false);
    expect(
      RecoveryConfirmRequestSchema.safeParse({ recovery_id: "handoff-1", otp: "12345" }).success,
    ).toBe(false);
    expect(
      RecoveryConfirmRequestSchema.safeParse({ recovery_id: "handoff-1", otp: "ab12" }).success,
    ).toBe(false);
    expect(
      RecoveryConfirmRequestSchema.safeParse({ recovery_id: "handoff-1", otp: "9042" }).success,
    ).toBe(true);
  });

  it("rejects overly long WhatsApp pastes (> 25,000 chars)", () => {
    const hugeChat = "Found wallet at library\n".repeat(1200);
    expect(hugeChat.length).toBeGreaterThan(25_000);
    expect(WhatsAppImportRequestSchema.safeParse({ raw_chat: hugeChat }).success).toBe(false);
  });

  it("normalizes audio MIME codecs and rejects invalid or > 3 MB audio payloads in TranscribeRequestSchema & /api/transcribe", async () => {
    const sampleAudioBase64 = Buffer.from("RIFF0000WAVEfmt-demo-audio").toString("base64");

    const parsedCodec = TranscribeRequestSchema.safeParse({
      audio_base64: `data:audio/webm;codecs=opus;base64,${sampleAudioBase64}`,
      mime_type: "audio/webm;codecs=opus",
    });
    expect(parsedCodec.success).toBe(true);
    if (parsedCodec.success) {
      expect(parsedCodec.data.mime_type).toBe("audio/webm");
    }

    expect(
      TranscribeRequestSchema.safeParse({
        audio_base64: sampleAudioBase64,
        mime_type: "application/pdf",
      }).success,
    ).toBe(false);

    expect(
      TranscribeRequestSchema.safeParse({
        audio_base64: sampleAudioBase64,
        mime_type: "text/plain",
      }).success,
    ).toBe(false);

    expect(
      TranscribeRequestSchema.safeParse({
        audio_base64: "",
        mime_type: "audio/webm",
      }).success,
    ).toBe(false);

    const oversizedAudio = "A".repeat(4_200_000);
    expect(
      TranscribeRequestSchema.safeParse({
        audio_base64: oversizedAudio,
        mime_type: "audio/webm",
      }).success,
    ).toBe(false);

    const okRes = await postTranscribe(
      new Request("http://localhost/api/transcribe", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.91" },
        body: JSON.stringify({
          audio_base64: sampleAudioBase64,
          mime_type: "audio/webm;codecs=opus",
        }),
      }),
    );
    expect(okRes.status).toBe(200);
    const okJson = await okRes.json();
    expect(typeof okJson.transcript).toBe("string");
    expect(okJson.transcript.length).toBeGreaterThan(0);
    expect(okJson.mime_type).toBe("audio/webm");

    const badRes = await postTranscribe(
      new Request("http://localhost/api/transcribe", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.92" },
        body: JSON.stringify({
          audio_base64: sampleAudioBase64,
          mime_type: "text/plain",
        }),
      }),
    );
    expect(badRes.status).toBe(400);
  });
});
