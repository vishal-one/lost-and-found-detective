import { NextResponse } from "next/server";
import { getServerConfig, isFirestoreActive, isGeminiConfigured } from "@/services/env";
import { getStore } from "@/services/store";

/**
 * Returns non-sensitive operational status for the detective backend.
 */
export async function GET(): Promise<NextResponse> {
  const config = getServerConfig();
  const store = getStore();
  const firebaseActive = store.mode === "firebase" && isFirestoreActive();
  const geminiActive = isGeminiConfigured();

  return NextResponse.json({
    status: "ok",
    mode: firebaseActive ? "firebase" : "demo",
    services: {
      gemini: geminiActive,
      firebase: firebaseActive,
    },
    timestamp: new Date().toISOString(),
    ok: true,
    store_mode: store.mode,
    firestore_active: firebaseActive,
    gemini_configured: geminiActive,
    gemini_model: config.geminiModel,
    embedding_model: config.geminiEmbeddingModel,
    demo_mode: !firebaseActive,
  });
}
