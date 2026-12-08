/**
 * Server-side environment configuration helpers.
 * Server-only secrets (`GEMINI_API_KEY`, `FIREBASE_PRIVATE_KEY`, etc.) are only accessed on the server.
 */

export interface ServerConfig {
  geminiApiKey: string | null;
  geminiModel: string;
  geminiEmbeddingModel: string;
  firebaseProjectId: string | null;
  firebaseClientEmail: string | null;
  firebasePrivateKey: string | null;
  firebaseStorageBucket: string | null;
  demoMode: boolean;
  rateLimitMax: number;
  rateLimitWindowMs: number;
}

/**
 * Reads and normalizes server environment variables.
 * Never throws when optional credentials are missing so demo fallback works out of the box.
 */
export function getServerConfig(): ServerConfig {
  const geminiApiKey = process.env.GEMINI_API_KEY?.trim() || null;
  const firebaseProjectId = process.env.FIREBASE_PROJECT_ID?.trim() || null;
  const firebaseClientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim() || null;
  const rawPrivateKey = process.env.FIREBASE_PRIVATE_KEY?.trim() || null;
  const firebasePrivateKey = rawPrivateKey ? rawPrivateKey.replace(/\\n/g, "\n") : null;
  const firebaseStorageBucket = process.env.FIREBASE_STORAGE_BUCKET?.trim() || null;

  const hasFirebaseAdmin = Boolean(firebaseProjectId && firebaseClientEmail && firebasePrivateKey);
  const explicitDemo = process.env.DEMO_MODE?.trim().toLowerCase() === "true";

  const parsedMax = Number.parseInt(process.env.AI_RATE_LIMIT_MAX ?? "20", 10);
  const parsedWindow = Number.parseInt(process.env.AI_RATE_LIMIT_WINDOW_MS ?? "60000", 10);

  return {
    geminiApiKey,
    geminiModel: process.env.GEMINI_MODEL?.trim() || "gemini-4-hydrogen",
    geminiEmbeddingModel: process.env.GEMINI_EMBEDDING_MODEL?.trim() || "gemini-embedding-2",
    firebaseProjectId,
    firebaseClientEmail,
    firebasePrivateKey,
    firebaseStorageBucket,
    demoMode: explicitDemo || !hasFirebaseAdmin,
    rateLimitMax: Number.isFinite(parsedMax) && parsedMax > 0 ? parsedMax : 20,
    rateLimitWindowMs: Number.isFinite(parsedWindow) && parsedWindow > 0 ? parsedWindow : 60_000,
  };
}

/**
 * Returns true if live Gemini API calls can be executed.
 */
export function isGeminiConfigured(): boolean {
  return Boolean(getServerConfig().geminiApiKey);
}

/**
 * Returns true if Firebase Admin SDK is configured and demo mode is not forced.
 */
export function isFirestoreActive(): boolean {
  return !getServerConfig().demoMode;
}
