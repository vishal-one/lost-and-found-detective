import { ThinkingLevel } from "@google/genai";
import { NextResponse } from "next/server";
import { MAX_AUDIO_DECODED_BYTES, TranscribeRequestSchema } from "@/schemas/detective";
import { getServerConfig } from "@/services/env";
import {
  getCandidateModels,
  getGeminiClient,
  isTransientGeminiError,
  markModelCooldown,
} from "@/services/geminiClient";
import { checkRateLimit, getRateLimitIdentifier } from "@/services/rateLimit";

const TRANSCRIBE_PROMPT =
  "Transcribe the spoken words in this campus lost-and-found audio recording accurately into clean, natural text. Preserve English, Hinglish, Hindi, or Telugu phrasing, brand names, colors, and campus locations. If there is only silence or non-speech noise with no spoken words, return exactly NO_SPEECH. Return ONLY the transcript text with no quotes or preamble.";

async function parseIncomingAudioPayload(request: Request): Promise<unknown> {
  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  if (contentType.includes("multipart/form-data")) {
    const formData = await request.formData();
    const audioField = formData.get("audio") ?? formData.get("file");
    if (audioField instanceof Blob) {
      const buf = Buffer.from(await audioField.arrayBuffer());
      const mimeField = formData.get("mime_type");
      const mimeType =
        typeof mimeField === "string" && mimeField.trim()
          ? mimeField.trim()
          : audioField.type || "audio/webm";
      return {
        audio_base64: buf.toString("base64"),
        mime_type: mimeType,
      };
    }
    return {
      audio_base64: typeof formData.get("audio_base64") === "string" ? formData.get("audio_base64") : "",
      mime_type: typeof formData.get("mime_type") === "string" ? formData.get("mime_type") : "",
    };
  }
  return request.json();
}

/**
 * Cross-browser audio transcription endpoint powered by Gemini multimodal (`GEMINI_MODEL` with fallback).
 * Accepts base64 JSON or `multipart/form-data` WebM/M4A/OGG/WAV/MPEG recordings produced by `MediaRecorder`.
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
    body = await parseIncomingAudioPayload(request);
  } catch {
    return NextResponse.json({ error: "Invalid audio request payload." }, { status: 400 });
  }

  const parsed = TranscribeRequestSchema.safeParse(body);
  if (!parsed.success) {
    const primaryIssue = parsed.error.issues[0]?.message;
    return NextResponse.json(
      {
        error: primaryIssue || "Invalid audio transcription request.",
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

  const config = getServerConfig();
  const candidateModels = getCandidateModels(config.geminiModel, true);
  let lastError: unknown;

  for (let i = 0; i < candidateModels.length; i += 1) {
    const model = candidateModels[i]!;
    try {
      const response = await client.models.generateContent({
        model,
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
        config: {
          temperature: 0,
          ...(model.startsWith("gemini-4")
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
        },
      });

      const finishReason = response.candidates?.[0]?.finishReason;
      const transcript = (response.text ?? "")
        .trim()
        .replace(/^["'`]+|["'`]+$/g, "")
        .trim();

      if (
        !transcript ||
        transcript === "NO_SPEECH" ||
        /^\[?(inaudible|silence|no speech)\]?\.?$/i.test(transcript)
      ) {
        return NextResponse.json(
          {
            error:
              finishReason === "SAFETY"
                ? "Audio could not be transcribed due to safety filtering. Try speaking again."
                : "No speech detected in the recording. Please speak closer to the mic.",
          },
          { status: 422 },
        );
      }

      return NextResponse.json({
        transcript,
        mime_type: normalizedMime,
        provider: "gemini",
        model,
      });
    } catch (err) {
      lastError = err;
      markModelCooldown(model, err);
      if (i < candidateModels.length - 1 && isTransientGeminiError(err)) {
        continue;
      }
      break;
    }
  }

  const rawMsg = lastError instanceof Error ? lastError.message : "Audio transcription failed.";
  console.error("[/api/transcribe] Gemini audio error:", rawMsg);
  return NextResponse.json(
    {
      error: "Voice transcription service encountered an error. Please try again or type manually.",
    },
    { status: 502 },
  );
}
