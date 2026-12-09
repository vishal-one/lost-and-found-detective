import { GoogleGenAI, ThinkingLevel, type Part } from "@google/genai";
import type { z } from "zod";
import { getServerConfig } from "@/services/env";

let cachedClient: GoogleGenAI | null = null;
let cachedKey: string | null = null;

interface EmbeddingCacheEntry {
  values: number[];
  expiresAt: number;
}

const EMBEDDING_CACHE_MAX = 100;
const EMBEDDING_CACHE_TTL_MS = 10 * 60 * 1000;
const queryEmbeddingCache = new Map<string, EmbeddingCacheEntry>();
const modelCooldownUntil = new Map<string, number>();

export const FALLBACK_GEMINI_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
] as const;

function getCachedEmbedding(key: string): number[] | null {
  const entry = queryEmbeddingCache.get(key);
  if (!entry) {
    return null;
  }
  if (Date.now() > entry.expiresAt) {
    queryEmbeddingCache.delete(key);
    return null;
  }
  queryEmbeddingCache.delete(key);
  queryEmbeddingCache.set(key, entry);
  return entry.values;
}

function setCachedEmbedding(key: string, values: number[]): void {
  if (queryEmbeddingCache.size >= EMBEDDING_CACHE_MAX) {
    const oldestKey = queryEmbeddingCache.keys().next().value;
    if (oldestKey !== undefined) {
      queryEmbeddingCache.delete(oldestKey);
    }
  }
  queryEmbeddingCache.set(key, {
    values,
    expiresAt: Date.now() + EMBEDDING_CACHE_TTL_MS,
  });
}

/**
 * Marks a model on temporary cooldown after `429 RESOURCE_EXHAUSTED` or `503 UNAVAILABLE`
 * so subsequent requests skip straight to a healthy fallback model without waiting.
 */
export function markModelCooldown(model: string, err: unknown): void {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  const status =
    typeof err === "object" && err !== null && "status" in err
      ? Number((err as { status?: unknown }).status)
      : NaN;

  if (status === 429 || msg.includes("429") || msg.includes("resource_exhausted")) {
    modelCooldownUntil.set(model, Date.now() + 10 * 60 * 1000);
  } else if (status === 503 || msg.includes("503") || msg.includes("unavailable")) {
    modelCooldownUntil.set(model, Date.now() + 30 * 1000);
  }
}

/**
 * Returns candidate models ordered by preference, skipping models on active cooldown
 * unless all candidates are cooled down.
 */
export function getCandidateModels(primaryModel: string, allowFallbacks = true): string[] {
  const all = allowFallbacks
    ? Array.from(new Set([primaryModel, ...FALLBACK_GEMINI_MODELS]))
    : [primaryModel];
  const now = Date.now();
  const active = all.filter((m) => (modelCooldownUntil.get(m) ?? 0) <= now);
  return active.length > 0 ? active : all;
}

/**
 * Returns a singleton `@google/genai` client when `GEMINI_API_KEY` is configured, or `null` otherwise.
 * Disables slow built-in SDK retry stalls (`attempts: 1`) so multi-model failover executes immediately.
 */
export function getGeminiClient(): GoogleGenAI | null {
  const { geminiApiKey } = getServerConfig();
  if (!geminiApiKey) {
    return null;
  }
  if (cachedClient && cachedKey === geminiApiKey) {
    return cachedClient;
  }
  cachedClient = new GoogleGenAI({
    apiKey: geminiApiKey,
    httpOptions: {
      timeout: 12_000,
      retryOptions: {
        attempts: 1,
      },
    },
  });
  cachedKey = geminiApiKey;
  return cachedClient;
}

export type StructuredInputBlock =
  | { type: "text"; text: string }
  | {
      type: "image";
      data: string;
      mime_type: "image/png" | "image/jpeg" | "image/webp";
    }
  | {
      type: "audio";
      data: string;
      mime_type: string;
    };

export interface StructuredInteractionParams<T> {
  systemInstruction: string;
  input: string | StructuredInputBlock[];
  responseJsonSchema: Record<string, unknown>;
  zodSchema: z.ZodType<T, z.ZodTypeDef, unknown>;
  model?: string;
}

function toGenerateContentParts(input: string | StructuredInputBlock[]): Part[] {
  if (typeof input === "string") {
    return [{ text: input }];
  }

  return input.map((block): Part => {
    if (block.type === "text") {
      return { text: block.text };
    }
    const cleaned = block.data.replace(/^data:[^;]+;base64,/i, "").replace(/\s+/g, "");
    return {
      inlineData: {
        data: cleaned,
        mimeType: block.mime_type,
      },
    };
  });
}

export function isTransientGeminiError(err: unknown): boolean {
  const status =
    typeof err === "object" && err !== null && "status" in err
      ? Number((err as { status?: unknown }).status)
      : NaN;
  if ([404, 429, 500, 502, 503, 504].includes(status)) {
    return true;
  }
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    msg.includes("503") ||
    msg.includes("unavailable") ||
    msg.includes("high demand") ||
    msg.includes("overloaded") ||
    msg.includes("resource_exhausted") ||
    msg.includes("rate limit") ||
    msg.includes("429")
  );
}

/**
 * Executes a structured JSON request via `@google/genai` `models.generateContent`
 * with low-latency thinking configuration, instant multi-model failover, and strict Zod validation.
 */
export async function generateStructuredJson<T>(
  params: StructuredInteractionParams<T>,
): Promise<T> {
  const client = getGeminiClient();
  if (!client) {
    throw new Error("GEMINI_API_KEY is not configured.");
  }

  const config = getServerConfig();
  const primaryModel = params.model ?? config.geminiModel;
  const candidateModels = getCandidateModels(primaryModel, !params.model);
  const parts = toGenerateContentParts(params.input);

  let lastError: unknown;
  for (let i = 0; i < candidateModels.length; i += 1) {
    const model = candidateModels[i]!;
    try {
      const response = await client.models.generateContent({
        model,
        contents: [{ role: "user", parts }],
        config: {
          systemInstruction: params.systemInstruction,
          responseMimeType: "application/json",
          responseJsonSchema: params.responseJsonSchema,
          ...(model.startsWith("gemini-4")
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
        },
      });

      const rawText = (response.text ?? "").trim();
      if (!rawText) {
        throw new Error(`Gemini (${model}) returned an empty structured response.`);
      }

      const cleaned = rawText
        .replace(/^```json\s*/i, "")
        .replace(/```$/i, "")
        .trim();
      const parsed: unknown = JSON.parse(cleaned);
      return params.zodSchema.parse(parsed);
    } catch (err) {
      lastError = err;
      markModelCooldown(model, err);
      const hasFallback = i < candidateModels.length - 1;
      if (hasFallback && isTransientGeminiError(err)) {
        console.warn(
          `[geminiClient] Model ${model} failed (${err instanceof Error ? err.message.slice(0, 120) : "transient"}); failing over to next model.`,
        );
        continue;
      }
      throw err;
    }
  }

  throw lastError instanceof Error ? lastError : new Error("Gemini structured output failed.");
}

export interface MultimodalEmbeddingParams {
  text: string;
  imageBase64?: string;
  mimeType?: "image/jpeg" | "image/png" | "image/webp";
}

/**
 * Computes a normalized 768-dimensional embedding vector using `gemini-embedding-2`
 * (or falls back to `gemini-embedding-001` text-only if multimodal fails).
 */
export async function generateMultimodalEmbedding(
  params: MultimodalEmbeddingParams,
): Promise<number[]> {
  const isTextOnlyQuery = !params.imageBase64;
  const cacheKey = isTextOnlyQuery ? `q:${params.text.trim().toLowerCase()}` : null;
  if (cacheKey) {
    const cached = getCachedEmbedding(cacheKey);
    if (cached) {
      return cached;
    }
  }

  const client = getGeminiClient();
  if (!client) {
    throw new Error("GEMINI_API_KEY is not configured.");
  }

  const config = getServerConfig();
  const parts: Array<{ text: string } | { inlineData: { data: string; mimeType: string } }> = [
    { text: params.text },
  ];

  if (params.imageBase64 && params.mimeType) {
    const cleaned = params.imageBase64.replace(/^data:image\/[a-z+]+;base64,/i, "");
    parts.push({
      inlineData: {
        data: cleaned,
        mimeType: params.mimeType,
      },
    });
  }

  try {
    const response = await client.models.embedContent({
      model: config.geminiEmbeddingModel,
      contents: [{ role: "user", parts }],
      config: {
        outputDimensionality: 768,
      },
    });

    const values = response.embeddings?.[0]?.values;
    if (!values || values.length === 0) {
      throw new Error("Empty embedding returned from Gemini Embedding API.");
    }
    if (cacheKey) {
      setCachedEmbedding(cacheKey, values);
    }
    return values;
  } catch (err) {
    if (params.imageBase64) {
      const textOnly = await client.models.embedContent({
        model: "gemini-embedding-001",
        contents: params.text,
        config: {
          outputDimensionality: 768,
        },
      });
      const values = textOnly.embeddings?.[0]?.values;
      if (values && values.length > 0) {
        return values;
      }
    }
    throw err;
  }
}

/**
 * Computes cosine similarity between two equal-length numeric vectors in `[-1, 1]`,
 * clamped to `[0, 1]` for normalized matching scores.
 */
export function cosineSimilarity(vecA: number[], vecB: number[]): number {
  if (vecA.length === 0 || vecA.length !== vecB.length) {
    return 0;
  }

  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < vecA.length; i += 1) {
    const a = vecA[i] ?? 0;
    const b = vecB[i] ?? 0;
    dot += a * b;
    normA += a * a;
    normB += b * b;
  }

  if (normA === 0 || normB === 0) {
    return 0;
  }

  const raw = dot / (Math.sqrt(normA) * Math.sqrt(normB));
  return Number(Math.max(0, Math.min(1, raw)).toFixed(4));
}

/**
 * Deterministic lightweight 768-d hash embedding used only when `GEMINI_API_KEY` is absent in Demo Mode.
 * Allows out-of-the-box semantic + token similarity testing with zero external API keys.
 */
export function computeDeterministicDemoEmbedding(text: string, dimensions = 768): number[] {
  const vec = new Array<number>(dimensions).fill(0);
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  for (const token of tokens) {
    let hash = 2166136261;
    for (let i = 0; i < token.length; i += 1) {
      hash ^= token.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const idx1 = Math.abs(hash) % dimensions;
    const idx2 = Math.abs(hash >> 7) % dimensions;
    vec[idx1] = (vec[idx1] ?? 0) + 1.0;
    vec[idx2] = (vec[idx2] ?? 0) + 0.5;
  }

  let norm = 0;
  for (let i = 0; i < dimensions; i += 1) {
    const v = vec[i] ?? 0;
    norm += v * v;
  }
  const denom = Math.sqrt(norm) || 1;
  return vec.map((v) => Number((v / denom).toFixed(6)));
}

/**
 * Dependency-injectable Gemini interface used across all multi-agent modules so tests
 * can inject deterministic mocks cleanly without global module stubbing.
 */
export interface GeminiAdapter {
  isConfigured: () => boolean;
  generateStructuredJson: <T>(params: StructuredInteractionParams<T>) => Promise<T>;
  generateMultimodalEmbedding: (params: MultimodalEmbeddingParams) => Promise<number[]>;
}

/**
 * Default production Gemini adapter backed by `GEMINI_API_KEY`.
 */
export const defaultGeminiAdapter: GeminiAdapter = {
  isConfigured: () => Boolean(getServerConfig().geminiApiKey),
  generateStructuredJson,
  generateMultimodalEmbedding,
};
