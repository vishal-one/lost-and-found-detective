import { NextResponse } from "next/server";
import { MAX_AUDIO_DECODED_BYTES, TranscribeRequestSchema } from "@/schemas/detective";
import { getServerConfig } from "@/services/env";
import { getGeminiClient } from "@/services/geminiClient";
import { checkRateLimit, getRateLimitIdentifier } from "@/services/rateLimit";

const TRANSCRIBE_PROMPT =
  "Transcribe this campus lost-and-found voice recording accurately into clean, natural text. Preserve English, Hinglish, Hindi, or Telugu phrasing, brand names, colors, and campus locations. Return ONLY the transcript text with no quotes or preamble.";

/**
 * Cross-browser audio transcription endpoint powered by Gemini multimodal (`GEMINI_MODEL`).
 * Accepts base64 WebM/MP4/OGG/WAV/MPEG recordings produced by standard `MediaRecorder`.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const rate = checkRateLimit(`transcribe:${getRateLimitIdentifier(request)}`);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded for voice transcription. Please try again shortly." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = TranscribeRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Invalid audio transcription request.",
        issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      },
      { status: 400 },
    );
  }

  const cleanBase64 = parsed.data.audio_base64
    .replace(/^data:.*?;base64,/i, "")
    .replace(/\s+/g, "");
  const byteSize = Buffer.from(cleanBase64, "base64").byteLength;
  if (byteSize <= 0 || byteSize > MAX_AUDIO_DECODED_BYTES) {
    return NextResponse.json(
      { error: "Audio payload must be greater than 0 bytes and at most 3 MB." },
      { status: 400 },
    );
  }

  const normalizedMime = parsed.data.mime_type;
  const client = getGeminiClient();

  if (!client) {
    return NextResponse.json({
      transcript: "Black Casio fx-991EX calculator with small scratch near Lecture Hall 2",
      mime_type: normalizedMime,
      provider: "demo-fallback",
    });
  }

  try {
    const config = getServerConfig();
    const response = await client.models.generateContent({
      model: config.geminiModel,
      contents: [
        {
          role: "user",
          parts: [
            { text: TRANSCRIBE_PROMPT },
            {
              inlineData: {
                mimeType: normalizedMime,
                data: cleanBase64,
              },
            },
          ],
        },
      ],
    });

    const transcript = (response.text ?? "")
      .trim()
      .replace(/^["'`]+|["'`]+$/g, "")
      .trim();

    if (!transcript) {
      return NextResponse.json(
        { error: "No speech detected in the recording. Please speak closer to the mic." },
        { status: 422 },
      );
    }

    return NextResponse.json({
      transcript,
      mime_type: normalizedMime,
      provider: "gemini",
    });
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : "Audio transcription failed.";
    console.error("[/api/transcribe] Gemini audio error:", rawMsg);
    return NextResponse.json(
      {
        error:
          "Voice transcription service encountered an error. Please try again or type manually.",
      },
      { status: 502 },
    );
  }
}
