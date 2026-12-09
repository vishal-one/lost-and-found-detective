import { z } from "zod";

/**
 * Supported item categories across Lost & Found intake and matching.
 */
export const ItemCategoryEnum = z.enum([
  "ELECTRONICS",
  "ID_CARD",
  "WALLET",
  "KEYS",
  "ACCESSORIES",
  "BOOKS",
  "OTHER",
]);

export type ItemCategory = z.infer<typeof ItemCategoryEnum>;

/**
 * Report direction indicating whether an item was lost or found.
 */
export const ReportTypeEnum = z.enum(["LOST", "FOUND"]);
export type ReportType = z.infer<typeof ReportTypeEnum>;

/**
 * Normalized bounding box (`0..1000`) identifying sensitive PII regions in an uploaded photo.
 */
export const PiiBoundingBoxSchema = z.object({
  label: z.string().min(1).max(60),
  ymin: z.number().min(0).max(1000),
  xmin: z.number().min(0).max(1000),
  ymax: z.number().min(0).max(1000),
  xmax: z.number().min(0).max(1000),
});

export type PiiBoundingBox = z.infer<typeof PiiBoundingBoxSchema>;

/**
 * Unified Gemini Vision Structured Output schema produced in ONE pass per item intake.
 */
export const IntakeAnalysisSchema = z.object({
  report_type: ReportTypeEnum,
  public_summary: z.object({
    title: z.string().min(2).max(120),
    category: ItemCategoryEnum,
    primary_color: z.string().min(1).max(50),
    brand_hint: z.string().max(80).nullable(),
    zone_normalized: z.string().min(1).max(80),
    clean_description: z.string().min(4).max(500),
  }),
  hidden_fingerprint: z.object({
    micro_defects: z.array(z.string().min(1).max(200)).max(10),
    distinctive_markers: z.array(z.string().min(1).max(200)).max(10),
    contents_visible: z.array(z.string().min(1).max(200)).max(10),
  }),
  extracted_identity: z.object({
    has_identity: z.boolean(),
    full_name: z.string().max(120).nullable(),
    roll_or_id_number: z.string().max(80).nullable(),
    department_hint: z.string().max(100).nullable(),
  }),
  pii_bounding_boxes: z.array(PiiBoundingBoxSchema).max(15),
  secret_detail_bounding_boxes: z.array(PiiBoundingBoxSchema).max(15).optional().default([]),
  urgency: z.object({
    level: z.enum(["CRITICAL", "STANDARD"]),
    reason: z.string().min(2).max(300),
    panic_checklist: z.array(z.string().min(2).max(200)).max(6),
  }),
});

export type IntakeAnalysis = z.infer<typeof IntakeAnalysisSchema>;

export const ALLOWED_IMAGE_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

/** Max raw decoded image payload allowed (4 MB; client compressor targets < 600 KB WebP). */
export const MAX_IMAGE_DECODED_BYTES = 4 * 1024 * 1024;

/**
 * Validates incoming Lost/Found item intake payloads.
 */
export const CreateItemRequestSchema = z
  .object({
    report_type: ReportTypeEnum,
    description: z.string().trim().max(1000).optional().default(""),
    zone_id: z.string().trim().min(1).max(80),
    coordinates: z
      .object({
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180),
      })
      .optional(),
    event_timestamp: z
      .string()
      .datetime({ offset: true })
      .optional()
      .or(z.string().datetime().optional()),
    image_base64: z.string().max(6_000_000).optional(),
    image_mime_type: z.enum(ALLOWED_IMAGE_MIME_TYPES).optional(),
    reporter_uid: z.string().trim().min(1).max(128).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.image_base64 && !data.image_mime_type) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["image_mime_type"],
        message: "image_mime_type is required when image_base64 is provided.",
      });
    }
    if (data.image_mime_type && !data.image_base64) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["image_base64"],
        message: "image_base64 is required when image_mime_type is provided.",
      });
    }
    if (data.image_base64) {
      const cleaned = data.image_base64.replace(/^data:image\/[a-z+]+;base64,/i, "");
      const estimatedBytes = Math.floor((cleaned.length * 3) / 4);
      if (estimatedBytes > MAX_IMAGE_DECODED_BYTES) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["image_base64"],
          message: "Decoded image exceeds 4 MB limit.",
        });
      }
      if (!/^[A-Za-z0-9+/=\r\n]+$/.test(cleaned) || cleaned.length < 16) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["image_base64"],
          message: "image_base64 must be a valid base64-encoded image.",
        });
      }
    }
    if (!data.image_base64 && data.description.trim().length < 5) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["description"],
        message: "Provide either a photo or a description of at least 5 characters.",
      });
    }
  });

export type CreateItemRequest = z.infer<typeof CreateItemRequestSchema>;

/**
 * Validates bulk WhatsApp / campus chat export parsing requests.
 */
export const WhatsAppImportRequestSchema = z.object({
  raw_chat: z.string().trim().min(10).max(25_000),
  default_zone: z.string().trim().min(1).max(80).optional().default("MAIN_GATE_SECURITY"),
  reporter_uid: z.string().trim().min(1).max(128).optional(),
});

export type WhatsAppImportRequest = z.infer<typeof WhatsAppImportRequestSchema>;

/**
 * Structured output schema for extracting Lost/Found reports from unstructured chat logs.
 */
export const WhatsAppParsedItemsSchema = z.object({
  items: z
    .array(
      z.object({
        report_type: ReportTypeEnum,
        title: z.string().min(2).max(120),
        category: ItemCategoryEnum,
        primary_color: z.string().min(1).max(50),
        zone_id: z.string().min(1).max(80),
        clean_description: z.string().min(4).max(400),
        hidden_clue_hint: z.string().max(200).nullable(),
      }),
    )
    .max(8),
});

export type WhatsAppParsedItems = z.infer<typeof WhatsAppParsedItemsSchema>;

/**
 * Validates initiating a spoiler-free blind ownership verification session.
 */
export const VerifyStartRequestSchema = z.object({
  found_item_id: z.string().trim().min(1).max(120),
  lost_item_id: z.string().trim().min(1).max(120).optional(),
  claimant_uid: z.string().trim().min(1).max(128).optional(),
});

export type VerifyStartRequest = z.infer<typeof VerifyStartRequestSchema>;

/**
 * Validates submitting an answer during blind ownership verification.
 */
export const VerifyRespondRequestSchema = z.object({
  found_item_id: z.string().trim().min(1).max(120),
  verification_id: z.string().trim().min(1).max(120),
  answer: z.string().trim().min(2).max(1500),
  secondary_proof_note: z.string().trim().max(500).optional(),
  secondary_proof_base64: z.string().max(2_000_000).optional(),
});

export type VerifyRespondRequest = z.infer<typeof VerifyRespondRequestSchema>;

/**
 * Validates escalating a verification session directly to Campus Management for in-person review.
 */
export const VerifyEscalateRequestSchema = z.object({
  verification_id: z.string().trim().min(1).max(120),
  found_item_id: z.string().trim().min(1).max(120),
  reason: z.string().trim().min(10).max(1000),
  contact_info: z.string().trim().min(3).max(120),
  in_person_proof_note: z.string().trim().max(500).optional(),
});

export type VerifyEscalateRequest = z.infer<typeof VerifyEscalateRequestSchema>;

export const ALLOWED_AUDIO_MIME_TYPES = [
  "audio/webm",
  "audio/ogg",
  "audio/wav",
  "audio/mpeg",
  "audio/mp3",
  "audio/m4a",
  "audio/aac",
  "audio/opus",
  "audio/flac",
] as const;

export const MAX_AUDIO_DECODED_BYTES = 3 * 1024 * 1024;
export const MAX_AUDIO_BASE64_CHARS = 4_500_000;

/**
 * Normalizes MediaRecorder / browser MIME types (stripping codec parameters and mapping
 * Safari `audio/mp4` or `audio/x-wav` aliases to Gemini-supported audio MIME types).
 */
export function normalizeAudioMimeType(rawMime: string): string {
  const base = rawMime.split(";")[0]?.trim().toLowerCase() ?? "";
  if (base === "audio/mp4" || base === "audio/x-m4a") {
    return "audio/m4a";
  }
  if (base === "audio/x-wav" || base === "audio/wave") {
    return "audio/wav";
  }
  if (base === "video/webm") {
    return "audio/webm";
  }
  return base;
}

/**
 * Validates cross-browser MediaRecorder audio payloads for Gemini transcription.
 * Strips codec suffixes (e.g., `audio/webm;codecs=opus` -> `audio/webm`) and enforces 3 MB max.
 */
export const TranscribeRequestSchema = z
  .object({
    audio_base64: z
      .string()
      .trim()
      .min(1, "Audio recording is empty.")
      .max(MAX_AUDIO_BASE64_CHARS, "Encoded audio exceeds maximum payload size."),
    mime_type: z
      .string()
      .trim()
      .min(1, "Audio MIME type is required.")
      .transform(normalizeAudioMimeType),
  })
  .superRefine((data, ctx) => {
    if (
      !ALLOWED_AUDIO_MIME_TYPES.includes(
        data.mime_type as (typeof ALLOWED_AUDIO_MIME_TYPES)[number],
      )
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["mime_type"],
        message: `Unsupported audio MIME type '${data.mime_type}'. Allowed: ${ALLOWED_AUDIO_MIME_TYPES.join(", ")}.`,
      });
    }

    const cleaned = data.audio_base64.replace(/^data:.*?;base64,/i, "").replace(/\s+/g, "");
    if (!cleaned || !/^[A-Za-z0-9+/=]+$/.test(cleaned)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["audio_base64"],
        message: "audio_base64 must be valid base64-encoded audio.",
      });
      return;
    }

    const decodedBytes = Buffer.from(cleaned, "base64").byteLength;
    if (decodedBytes <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["audio_base64"],
        message: "Decoded audio payload cannot be empty.",
      });
    } else if (decodedBytes > MAX_AUDIO_DECODED_BYTES) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["audio_base64"],
        message: "Decoded audio exceeds 3 MB limit.",
      });
    }
  });

export type TranscribeRequest = z.infer<typeof TranscribeRequestSchema>;

/**
 * Structured output schema for blind verification question generation (Phase A).
 */
export const BlindQuestionsSchema = z.object({
  questions: z.array(z.string().min(6).max(280)).min(2).max(3),
});

export type BlindQuestionsResult = z.infer<typeof BlindQuestionsSchema>;

/**
 * Structured output schema for blind verification 100-point rubric grading (Phase B).
 */
export const VerificationEvaluationSchema = z.object({
  confidence_score: z.number().min(0).max(1),
  total_points: z.number().min(0).max(100).optional(),
  rubric_breakdown: z
    .object({
      hidden_visual_details: z.number().min(0).max(45),
      contents_or_accessories: z.number().min(0).max(25),
      time_and_zone_plausibility: z.number().min(0).max(15),
      secondary_proof: z.number().min(0).max(15),
    })
    .optional(),
  decision: z.enum(["VERIFIED", "ESCALATED_ADMIN", "NEEDS_MORE_PROOF", "REJECTED"]),
  detective_reply: z.string().min(4).max(600),
  next_question: z.string().max(300).nullable(),
  admin_comparison: z.string().max(800).nullable().optional(),
  matched_evidence_count: z.number().int().min(0).max(10),
});

export type VerificationEvaluation = z.infer<typeof VerificationEvaluationSchema>;

/**
 * Structured output schema for batched top-5 pairwise micro-defect comparison.
 */
export const BatchVisualComparisonSchema = z.object({
  candidates: z.array(
    z.object({
      candidate_id: z.string(),
      refined_visual_similarity: z.number().min(0).max(1),
      micro_defect_overlap_note: z.string().max(260),
    }),
  ),
});

export type BatchVisualComparison = z.infer<typeof BatchVisualComparisonSchema>;

/**
 * Validates scheduling a safe campus recovery handoff after verification passes.
 */
export const RecoveryScheduleRequestSchema = z.object({
  verification_id: z.string().trim().min(1).max(120),
  found_item_id: z.string().trim().min(1).max(120),
  handoff_zone_id: z.string().trim().min(1).max(80),
  scheduled_slot: z.string().trim().min(3).max(100),
  claimant_uid: z.string().trim().min(1).max(128).optional(),
});

export type RecoveryScheduleRequest = z.infer<typeof RecoveryScheduleRequestSchema>;

/**
 * Validates completing recovery handoff with the 4-digit OTP confirmation code.
 */
export const RecoveryConfirmRequestSchema = z.object({
  recovery_id: z.string().trim().min(1).max(120),
  otp: z.string().regex(/^\d{4}$/, "OTP must be a 4-digit numeric code."),
});

export type RecoveryConfirmRequest = z.infer<typeof RecoveryConfirmRequestSchema>;

/**
 * Validates marking notifications as read.
 */
export const NotificationReadSchema = z.object({
  notification_id: z.string().trim().min(1).max(120).optional(),
  mark_all: z.boolean().optional().default(false),
});

export type NotificationReadRequest = z.infer<typeof NotificationReadSchema>;

/**
 * Item lifecycle status across intake, matching, verification, and handoff.
 */
export type ItemStatus = "OPEN" | "MATCHED" | "VERIFIED" | "HANDOFF_SCHEDULED" | "RECOVERED";

/**
 * Public, spoiler-free representation of a Lost or Found item.
 * NEVER includes hidden micro-defects, OCR identity, raw unredacted image, or vector embeddings.
 */
export interface PublicItem {
  id: string;
  report_type: ReportType;
  status: ItemStatus;
  zone_id: string;
  event_timestamp: string;
  created_at: string;
  reporter_uid: string;
  public_summary: IntakeAnalysis["public_summary"];
  pii_bounding_boxes: PiiBoundingBox[];
  secret_detail_bounding_boxes?: PiiBoundingBox[];
  pii_redacted_count: number;
  urgency: IntakeAnalysis["urgency"];
  image_data_url: string | null;
  has_identity_signal: boolean;
}

/**
 * Server-only private evidence associated with an item (stored in `items_private`).
 */
export interface PrivateItemEvidence {
  item_id: string;
  hidden_fingerprint: IntakeAnalysis["hidden_fingerprint"];
  extracted_identity: IntakeAnalysis["extracted_identity"];
  embedding: number[];
  raw_image_data_url: string | null;
}

/**
 * Ranked autonomous match between a LOST item and a FOUND item.
 */
export interface MatchScoreBreakdown {
  visual_similarity: number;
  semantic_similarity: number;
  drift_score: number;
  time_compatibility: number;
}

export interface MatchCandidate {
  id: string;
  lost_item_id: string;
  found_item_id: string;
  lost_item: PublicItem;
  found_item: PublicItem;
  overall_score: number;
  embedding_similarity: number;
  drift_score: number;
  attribute_score: number;
  breakdown?: MatchScoreBreakdown;
  reasoning?: string;
  drift_path: string[];
  drift_reason: string;
  match_reasons: string[];
  created_at: string;
}

/**
 * Single turn in a blind ownership verification conversation.
 */
export interface VerificationMessage {
  id: string;
  role: "detective" | "claimant" | "system";
  content: string;
  timestamp: string;
}

/**
 * Blind ownership verification session state.
 */
export interface VerificationSession {
  id: string;
  found_item_id: string;
  lost_item_id: string | null;
  claimant_uid: string;
  status: "IN_PROGRESS" | "VERIFIED" | "ESCALATED_ADMIN" | "REJECTED";
  escalation_source?: "AI_GRAY_ZONE" | "ANTI_SCAM_GUARD" | "USER_REQUESTED";
  ticket_code?: string | null;
  user_escalation_reason?: string | null;
  user_contact_info?: string | null;
  in_person_proof_note?: string | null;
  assigned_desk?: string | null;
  admin_note?: string | null;
  confidence_score: number;
  points_score?: number;
  rubric_scores?: {
    hidden_visual_details: number;
    contents_or_accessories: number;
    time_and_zone_plausibility: number;
    secondary_proof: number;
  };
  admin_comparison?: string | null;
  account_flagged?: boolean;
  turns_count: number;
  questions_asked: string[];
  messages: VerificationMessage[];
  created_at: string;
  updated_at: string;
}

/**
 * Structured Campus CCTV Request Slip generated for CRITICAL lost reports.
 */
export interface CctvRequestSlip {
  reference_code: string;
  building_zone: string;
  lost_window_start: string;
  lost_window_end: string;
  item_summary: string;
  created_at: string;
}

/**
 * Campus student/staff directory entry for proactive OCR alerting.
 */
export interface CampusDirectoryEntry {
  uid: string;
  full_name: string;
  roll_or_id_number: string;
  department: string;
  email: string;
}

/**
 * Timestamped multi-agent collaboration trace record.
 */
export interface AgentTraceEvent {
  id: string;
  correlation_id: string;
  agent_name:
    | "ForensicIntakeAgent"
    | "SpatioTemporalMatcherAgent"
    | "BlindVerifierAgent"
    | "TriageNotifierAgent"
    | "RecoveryCoordinatorAgent"
    | "Orchestrator";
  action: string;
  summary: string;
  duration_ms: number;
  status: "COMPLETED" | "FLAGGED" | "SKIPPED" | "ERROR";
  timestamp: string;
}

/**
 * Proactive notification triggered by autonomous matching, OCR identity hits, verification, or handoff events.
 */
export interface NotificationRecord {
  id: string;
  recipient_uid: string;
  type:
    | "MATCH_FOUND"
    | "PROACTIVE_OCR_ALERT"
    | "VERIFICATION_PASSED"
    | "VERIFICATION_UPDATE"
    | "HANDOFF_SCHEDULED"
    | "RECOVERED";
  title: string;
  message: string;
  related_item_id: string;
  match_score: number | null;
  whatsapp_match_card?: string | null;
  cctv_slip?: CctvRequestSlip | null;
  read: boolean;
  created_at: string;
}

/**
 * Safe recovery handoff plan unlocked only after blind verification succeeds.
 */
export interface HandoffRecord {
  id: string;
  verification_id: string;
  found_item_id: string;
  claimant_uid: string;
  finder_uid?: string;
  handoff_zone_id: string;
  scheduled_slot: string;
  otp_code: string;
  otp_hash?: string;
  qr_data_url?: string;
  karma_awarded?: number;
  status: "SCHEDULED" | "RECOVERED";
  created_at: string;
  recovered_at: string | null;
}

/**
 * Campus topology zone metadata used for spatial drift scoring and map visualization.
 */
export interface CampusZone {
  id: string;
  name: string;
  type: "ACADEMIC" | "HOSTEL" | "DINING" | "SECURITY_DESK" | "COMMON";
  lat: number;
  lng: number;
  svg_x: number;
  svg_y: number;
  downstream_desk_id: string;
  neighbors: Array<{
    zone_id: string;
    walk_minutes: number;
  }>;
}
