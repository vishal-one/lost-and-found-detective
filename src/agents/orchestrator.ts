import crypto from "node:crypto";
import {
  evaluateVerificationResponse,
  startBlindVerification,
  type SecondaryProofInput,
} from "@/agents/blindVerifier";
import { parseWhatsAppChaos, runForensicIntake } from "@/agents/forensicIntake";
import { runSpatioTemporalMatching } from "@/agents/spatioTemporalMatcher";
import { runTriageAndNotifications, type TriageResult } from "@/agents/triageNotifier";
import type {
  AgentTraceEvent,
  CreateItemRequest,
  MatchCandidate,
  PublicItem,
  VerificationSession,
} from "@/schemas/detective";
import { defaultGeminiAdapter, type GeminiAdapter } from "@/services/geminiClient";
import { getStore, type DetectiveStore } from "@/services/store";

export interface OrchestratorDeps {
  store?: DetectiveStore;
  gemini?: GeminiAdapter;
}

async function emitTrace(
  store: DetectiveStore,
  correlationId: string,
  agentName: AgentTraceEvent["agent_name"],
  action: string,
  summary: string,
  startMs: number,
  status: AgentTraceEvent["status"] = "COMPLETED",
): Promise<AgentTraceEvent> {
  const event: AgentTraceEvent = {
    id: `trace-${crypto.randomUUID().slice(0, 8)}`,
    correlation_id: correlationId,
    agent_name: agentName,
    action,
    summary,
    duration_ms: Math.max(1, Date.now() - startMs),
    status,
    timestamp: new Date().toISOString(),
  };
  await store.addAgentTrace(event);
  return event;
}

export interface NewItemPipelineResult {
  correlationId: string;
  item: PublicItem;
  matches: MatchCandidate[];
  triage: TriageResult;
  provider: "gemini" | "demo-fallback";
  traces: AgentTraceEvent[];
}

/**
 * Coordinates the full Lost/Found intake pipeline:
 * Agent 1 (Forensic Intake) -> Agent 2 (Spatio-Temporal Matcher) -> Agent 4 (Triage & Notifier),
 * persisting timestamped `AgentTraceEvent` records to `agent_traces`.
 */
export async function processNewItemPipeline(
  input: CreateItemRequest,
  deps: OrchestratorDeps = {},
): Promise<NewItemPipelineResult> {
  const store = deps.store ?? getStore();
  const gemini = deps.gemini ?? defaultGeminiAdapter;
  const correlationId = `corr-${crypto.randomUUID().slice(0, 8)}`;
  const traces: AgentTraceEvent[] = [];

  // 1. Agent 1: Forensic Intake
  const t1 = Date.now();
  const intake = await runForensicIntake(input, { store, gemini });
  traces.push(
    await emitTrace(
      store,
      correlationId,
      "ForensicIntakeAgent",
      "UNIFIED_VISION_AND_EMBEDDING",
      `Extracted 5 layers (${intake.publicItem.public_summary.category}, ${intake.publicItem.urgency.level}), redacted ${intake.publicItem.pii_redacted_count} PII region(s), computed 768-d embedding (${intake.provider}).`,
      t1,
    ),
  );

  // 2. Agent 2: Spatio-Temporal Matcher
  const t2 = Date.now();
  const matches = await runSpatioTemporalMatching(intake.publicItem, intake.privateEvidence, {
    store,
    gemini,
  });
  traces.push(
    await emitTrace(
      store,
      correlationId,
      "SpatioTemporalMatcherAgent",
      "CAUSAL_GRAPH_AND_MICRODEFECT_MATCH",
      `Evaluated opposite-type candidates with causality guard and campus drift scoring; found ${matches.length} match(es) >= 65%.`,
      t2,
    ),
  );

  // 3. Agent 4: Triage & Notifier
  const t3 = Date.now();
  const triage = await runTriageAndNotifications(intake.publicItem, intake.analysis, matches, {
    store,
  });
  traces.push(
    await emitTrace(
      store,
      correlationId,
      "TriageNotifierAgent",
      "OCR_AND_ALERT_ROUTING",
      `OCR alert: ${triage.proactiveOcrAlert ? "SENT" : "NONE"} • CCTV slip: ${triage.cctvSlip?.reference_code ?? "N/A"} • Match cards: ${triage.whatsappMatchCards.length}.`,
      t3,
    ),
  );

  return {
    correlationId,
    item: intake.publicItem,
    matches,
    triage,
    provider: intake.provider,
    traces,
  };
}

export interface WhatsAppImportPipelineResult {
  correlationId: string;
  ignoredMessagesCount: number;
  importedCount: number;
  items: PublicItem[];
  instantMatches: MatchCandidate[];
  matchesFound: number;
  provider: "gemini" | "demo-fallback";
  traces: AgentTraceEvent[];
}

/**
 * Coordinates unstructured WhatsApp chat parsing -> per-item intake + matching + triage.
 */
export async function processWhatsAppImportPipeline(
  rawChat: string,
  defaultZone: string,
  reporterUid = "whatsapp-import",
  deps: OrchestratorDeps = {},
): Promise<WhatsAppImportPipelineResult> {
  const store = deps.store ?? getStore();
  const gemini = deps.gemini ?? defaultGeminiAdapter;
  const correlationId = `corr-wa-${crypto.randomUUID().slice(0, 8)}`;
  const traces: AgentTraceEvent[] = [];

  const totalMessages = rawChat
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0).length;

  const t0 = Date.now();
  const { parsed, provider } = await parseWhatsAppChaos(rawChat, defaultZone, { gemini });
  const ignoredMessagesCount = Math.max(0, totalMessages - parsed.items.length);

  traces.push(
    await emitTrace(
      store,
      correlationId,
      "ForensicIntakeAgent",
      "WHATSAPP_CHAOS_FILTER",
      `Filtered ${ignoredMessagesCount} noise message(s) and extracted ${parsed.items.length} structured Lost/Found report(s) (${provider}).`,
      t0,
    ),
  );

  const createdItems: PublicItem[] = [];
  const instantMatches: MatchCandidate[] = [];

  for (const entry of parsed.items) {
    const subResult = await processNewItemPipeline(
      {
        report_type: entry.report_type,
        zone_id: entry.zone_id,
        description: entry.hidden_clue_hint
          ? `${entry.clean_description}. ${entry.hidden_clue_hint}`
          : entry.clean_description,
        reporter_uid: reporterUid,
      },
      { store, gemini },
    );
    createdItems.push(subResult.item);
    instantMatches.push(...subResult.matches);
    traces.push(...subResult.traces);
  }

  return {
    correlationId,
    ignoredMessagesCount,
    importedCount: createdItems.length,
    items: createdItems,
    instantMatches,
    matchesFound: instantMatches.length,
    provider,
    traces,
  };
}

export interface VerificationPipelineResult {
  correlationId: string;
  session: VerificationSession;
  traces: AgentTraceEvent[];
}

/**
 * Coordinates Blind Verification start or response evaluation with agent tracing.
 */
export async function processVerificationPipeline(
  params:
    | {
        mode: "START";
        foundItemId: string;
        claimantUid: string;
        lostItemId?: string;
      }
    | {
        mode: "RESPOND";
        verificationId: string;
        answer: string;
        secondaryProof?: SecondaryProofInput;
      },
  deps: OrchestratorDeps = {},
): Promise<VerificationPipelineResult> {
  const store = deps.store ?? getStore();
  const gemini = deps.gemini ?? defaultGeminiAdapter;
  const correlationId = `corr-ver-${crypto.randomUUID().slice(0, 8)}`;
  const traces: AgentTraceEvent[] = [];

  const t0 = Date.now();
  let session: VerificationSession;

  if (params.mode === "START") {
    session = await startBlindVerification(params.foundItemId, params.claimantUid, {
      store,
      gemini,
      lostItemId: params.lostItemId,
    });
    traces.push(
      await emitTrace(
        store,
        correlationId,
        "BlindVerifierAgent",
        "START_BLIND_CHALLENGE",
        session.account_flagged
          ? `Anti-scam guard flagged claimant ${params.claimantUid} for Security Admin review.`
          : `Generated ${session.questions_asked.length} spoiler-free verification question(s).`,
        t0,
        session.account_flagged ? "FLAGGED" : "COMPLETED",
      ),
    );
  } else {
    session = await evaluateVerificationResponse(
      params.verificationId,
      params.answer,
      params.secondaryProof,
      { store, gemini },
    );
    traces.push(
      await emitTrace(
        store,
        correlationId,
        "BlindVerifierAgent",
        "EVALUATE_BLIND_RUBRIC",
        `Scored blind response: ${session.status} (${session.points_score ?? Math.round(session.confidence_score * 100)}/100).`,
        t0,
        session.status === "ESCALATED_ADMIN" ? "FLAGGED" : "COMPLETED",
      ),
    );
  }

  return { correlationId, session, traces };
}
