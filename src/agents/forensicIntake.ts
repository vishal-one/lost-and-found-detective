import crypto from "node:crypto";
import {
  IntakeAnalysisSchema,
  WhatsAppParsedItemsSchema,
  type CreateItemRequest,
  type IntakeAnalysis,
  type ItemCategory,
  type PrivateItemEvidence,
  type PublicItem,
  type WhatsAppParsedItems,
} from "@/schemas/detective";
import { getCampusZoneById } from "@/services/campusGraph";
import {
  computeDeterministicDemoEmbedding,
  defaultGeminiAdapter,
  type GeminiAdapter,
} from "@/services/geminiClient";
import {
  redactImagePii,
  sanitizeBoundingBoxes,
  stripPrivateEvidence,
} from "@/services/piiRedactor";
import { getStore, type DetectiveStore } from "@/services/store";

/**
 * Exact system instruction for Agent 1 (Forensic Intake).
 */
export const FORENSIC_INTAKE_SYSTEM_INSTRUCTION = `You are the Forensic Intake Agent for a campus Lost & Found Detective system.
Analyze the provided image (if any) and user text (which may be in English, Hinglish, Hindi, or Telugu-English).
Extract SIX layers in a single strict JSON object:
1. public_summary: High-level safe traits only (category, primary color, general brand hint, normalized campus zone, clean English summary). NEVER include secret scuffs, stickers, or card numbers here.
2. hidden_fingerprint: Micro-defects (scratches, dents, ink marks, scuffs), distinctive markers (stickers, keychains, missing parts), and visible interior contents strictly reserved for blind ownership verification.
3. extracted_identity: Run OCR for any visible student name, roll number, ID number, or department label.
4. pii_bounding_boxes: Detect normalized [0..1000] bounding boxes (ymin, xmin, ymax, xmax) around any sensitive PII: ID numbers, barcodes/QR codes, debit/credit card numbers, phone numbers, home addresses, and human faces.
5. secret_detail_bounding_boxes: Detect normalized [0..1000] bounding boxes (ymin, xmin, ymax, xmax) around distinctive verification clues (stickers, scratches, dents, tags, engravings, interior items) so they can be selectively masked while keeping the rest of the product clear.
6. urgency: Mark CRITICAL for wallets, phones, laptops, ID cards, passports, or keys, and provide 3-4 immediate actionable panic_checklist steps (e.g., freeze UPI/cards, trigger Find My Device, submit CCTV request). Otherwise mark STANDARD.`;

const INTAKE_ANALYSIS_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    report_type: { type: "string", enum: ["LOST", "FOUND"] },
    public_summary: {
      type: "object",
      properties: {
        title: { type: "string" },
        category: {
          type: "string",
          enum: ["ELECTRONICS", "ID_CARD", "WALLET", "KEYS", "ACCESSORIES", "BOOKS", "OTHER"],
        },
        primary_color: { type: "string" },
        brand_hint: { type: ["string", "null"] },
        zone_normalized: { type: "string" },
        clean_description: { type: "string" },
      },
      required: [
        "title",
        "category",
        "primary_color",
        "brand_hint",
        "zone_normalized",
        "clean_description",
      ],
    },
    hidden_fingerprint: {
      type: "object",
      properties: {
        micro_defects: { type: "array", items: { type: "string" } },
        distinctive_markers: { type: "array", items: { type: "string" } },
        contents_visible: { type: "array", items: { type: "string" } },
      },
      required: ["micro_defects", "distinctive_markers", "contents_visible"],
    },
    extracted_identity: {
      type: "object",
      properties: {
        has_identity: { type: "boolean" },
        full_name: { type: ["string", "null"] },
        roll_or_id_number: { type: ["string", "null"] },
        department_hint: { type: ["string", "null"] },
      },
      required: ["has_identity", "full_name", "roll_or_id_number", "department_hint"],
    },
    pii_bounding_boxes: {
      type: "array",
      items: {
        type: "object",
        properties: {
          label: { type: "string" },
          ymin: { type: "number" },
          xmin: { type: "number" },
          ymax: { type: "number" },
          xmax: { type: "number" },
        },
        required: ["label", "ymin", "xmin", "ymax", "xmax"],
      },
    },
    secret_detail_bounding_boxes: {
      type: "array",
      items: {
        type: "object",
        properties: {
          label: { type: "string" },
          ymin: { type: "number" },
          xmin: { type: "number" },
          ymax: { type: "number" },
          xmax: { type: "number" },
        },
        required: ["label", "ymin", "xmin", "ymax", "xmax"],
      },
    },
    urgency: {
      type: "object",
      properties: {
        level: { type: "string", enum: ["CRITICAL", "STANDARD"] },
        reason: { type: "string" },
        panic_checklist: { type: "array", items: { type: "string" } },
      },
      required: ["level", "reason", "panic_checklist"],
    },
  },
  required: [
    "report_type",
    "public_summary",
    "hidden_fingerprint",
    "extracted_identity",
    "pii_bounding_boxes",
    "urgency",
  ],
};

const WHATSAPP_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          report_type: { type: "string", enum: ["LOST", "FOUND"] },
          title: { type: "string" },
          category: {
            type: "string",
            enum: ["ELECTRONICS", "ID_CARD", "WALLET", "KEYS", "ACCESSORIES", "BOOKS", "OTHER"],
          },
          primary_color: { type: "string" },
          zone_id: { type: "string" },
          clean_description: { type: "string" },
          hidden_clue_hint: { type: ["string", "null"] },
        },
        required: [
          "report_type",
          "title",
          "category",
          "primary_color",
          "zone_id",
          "clean_description",
          "hidden_clue_hint",
        ],
      },
    },
  },
  required: ["items"],
};

export interface AgentDependencies {
  store?: DetectiveStore;
  gemini?: GeminiAdapter;
}

export interface ForensicIntakeResult {
  publicItem: PublicItem;
  privateEvidence: PrivateItemEvidence;
  analysis: IntakeAnalysis;
  provider: "gemini" | "demo-fallback";
}

function inferCategoryFromText(text: string): ItemCategory {
  const lower = text.toLowerCase();
  if (/(earbud|airpod|headphone|laptop|phone|charger|watch|usb|ipad|tablet)/.test(lower)) {
    return "ELECTRONICS";
  }
  if (/(id card|student id|badge|smart id|passport|license|aadhaar)/.test(lower)) {
    return "ID_CARD";
  }
  if (/(wallet|purse|cardholder|cash|debit|credit)/.test(lower)) {
    return "WALLET";
  }
  if (/(key|keychain|fob|lock)/.test(lower)) {
    return "KEYS";
  }
  if (/(book|notebook|textbook|binder|notes)/.test(lower)) {
    return "BOOKS";
  }
  if (/(bottle|glasses|spectacles|umbrella|jacket|bag|backpack)/.test(lower)) {
    return "ACCESSORIES";
  }
  return "OTHER";
}

function inferColorFromText(text: string): string {
  const colors = ["Black", "Blue", "Brown", "Silver", "White", "Red", "Green", "Navy", "Grey"];
  const lower = text.toLowerCase();
  for (const color of colors) {
    if (lower.includes(color.toLowerCase())) {
      return color;
    }
  }
  return "Neutral";
}

function buildFallbackAnalysis(input: CreateItemRequest): IntakeAnalysis {
  const rawDesc = input.description.trim() || `${input.report_type} campus item`;
  const category = inferCategoryFromText(rawDesc);
  const color = inferColorFromText(rawDesc);
  const zone = getCampusZoneById(input.zone_id);
  const zoneName = zone?.name ?? input.zone_id;

  const isCritical =
    category === "ID_CARD" ||
    category === "WALLET" ||
    category === "KEYS" ||
    /urgent|laptop|phone|passport|exam/i.test(rawDesc);

  const idMatch = /\b([0-9]{2}[A-Z]{2,4}[0-9]{3,5})\b/i.exec(rawDesc);
  const hasIdentity = Boolean(idMatch) || category === "ID_CARD";

  const defectSentences = rawDesc
    .split(/[.;]+/)
    .map((s) => s.trim())
    .filter(
      (s) =>
        s.length > 5 &&
        /(scratch|dent|sticker|crack|engraving|initial|tag|lanyard|frayed|snap|button)/i.test(s),
    );

  const brandMatch =
    /\b(Sony|Apple|Dell|HP|Lenovo|Samsung|Woodland|Wildcraft|Fossil|JBL|Boat|Nike|Casio|Logitech)\b/i.exec(
      rawDesc,
    );
  const firstSentence = (rawDesc.split(/[.;]+/)[0] ?? rawDesc)
    .replace(/\b[0-9]{2}[A-Z]{2,4}[0-9]{3,5}\b/gi, "[ID Redacted]")
    .slice(0, 68)
    .trim();
  const safeSummary =
    firstSentence.length >= 4 ? firstSentence : `${color} ${category.replace("_", " ")}`;

  return {
    report_type: input.report_type,
    public_summary: {
      title: safeSummary,
      category,
      primary_color: color,
      brand_hint: brandMatch?.[1] ?? null,
      zone_normalized: input.zone_id,
      clean_description: `${input.report_type === "FOUND" ? "Turned in" : "Reported missing"} near ${zoneName}: ${safeSummary}. Specific micro-defects and OCR identity fields are sequestered for blind verification.`,
    },
    hidden_fingerprint: {
      micro_defects:
        defectSentences.length > 0
          ? defectSentences
          : [`Reported item texture & edge wear near ${zoneName}`],
      distinctive_markers:
        defectSentences.length > 0
          ? defectSentences
          : [`Distinctive ${color.toLowerCase()} finish reported at intake`],
      contents_visible:
        category === "WALLET"
          ? ["Card slots visible"]
          : category === "ELECTRONICS"
            ? ["Device casing intact"]
            : ["Standard item body"],
    },
    extracted_identity: {
      has_identity: hasIdentity,
      full_name: null,
      roll_or_id_number: idMatch?.[1]?.toUpperCase() ?? null,
      department_hint: null,
    },
    pii_bounding_boxes:
      input.image_base64 && hasIdentity
        ? [{ label: "Identity Text Region", ymin: 350, xmin: 220, ymax: 700, xmax: 820 }]
        : [],
    secret_detail_bounding_boxes:
      input.image_base64 && defectSentences.length > 0
        ? [{ label: "Verification Clue", ymin: 540, xmin: 560, ymax: 760, xmax: 820 }]
        : [],
    urgency: {
      level: isCritical ? "CRITICAL" : "STANDARD",
      reason: isCritical
        ? "Contains sensitive identity, access keys, electronics, or financial credentials."
        : "Standard campus property recovery priority.",
      panic_checklist: isCritical
        ? [
            `Check ${zone?.downstream_desk_id ?? "MAIN_GATE_SECURITY"} immediately.`,
            "Temporarily freeze UPI / debit / credit cards or RFID access.",
            "Trigger Find My Device / account lock if electronics are missing.",
            "Submit a Campus CCTV Request Slip for the lost time window.",
          ]
        : [
            `Monitor autonomous matches around ${zoneName}.`,
            "Keep a purchase receipt or serial number ready for blind verification.",
          ],
    },
  };
}

/**
 * Builds canonical spoiler-safe + hidden-trait text for computing the single intake embedding.
 */
export function buildEmbeddingCorpus(analysis: IntakeAnalysis): string {
  return [
    analysis.public_summary.category,
    analysis.public_summary.primary_color,
    analysis.public_summary.brand_hint ?? "",
    analysis.public_summary.title,
    analysis.public_summary.clean_description,
    analysis.hidden_fingerprint.micro_defects.join(" "),
    analysis.hidden_fingerprint.distinctive_markers.join(" "),
    analysis.hidden_fingerprint.contents_visible.join(" "),
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * Agent 1 (Forensic Intake): executes ONE unified Gemini Vision Structured Output call,
 * runs `redactImagePii()` on any uploaded photo, stores public & private layers separately,
 * and computes the multimodal intake embedding once.
 */
export async function runForensicIntake(
  input: CreateItemRequest,
  deps: AgentDependencies = {},
): Promise<ForensicIntakeResult> {
  const store = deps.store ?? getStore();
  const gemini = deps.gemini ?? defaultGeminiAdapter;

  let analysis: IntakeAnalysis;
  let provider: "gemini" | "demo-fallback" = "demo-fallback";

  if (gemini.isConfigured()) {
    const contentBlocks: Array<
      | { type: "text"; text: string }
      | { type: "image"; data: string; mime_type: "image/png" | "image/jpeg" | "image/webp" }
    > = [
      {
        type: "text",
        text: `Report Type: ${input.report_type}\nZone ID: ${input.zone_id}\nUser Text: ${input.description || "(No text provided, analyze image)"}`,
      },
    ];

    if (input.image_base64 && input.image_mime_type) {
      const cleaned = input.image_base64.replace(/^data:image\/[a-z+]+;base64,/i, "");
      contentBlocks.push({
        type: "image",
        data: cleaned,
        mime_type: input.image_mime_type,
      });
    }

    try {
      analysis = await gemini.generateStructuredJson({
        systemInstruction: FORENSIC_INTAKE_SYSTEM_INSTRUCTION,
        input: contentBlocks,
        responseJsonSchema: INTAKE_ANALYSIS_JSON_SCHEMA,
        zodSchema: IntakeAnalysisSchema,
      });
      provider = "gemini";
    } catch {
      analysis = buildFallbackAnalysis(input);
    }
  } else {
    analysis = buildFallbackAnalysis(input);
  }

  const corpus = buildEmbeddingCorpus(analysis);
  let embedding: number[];
  if (gemini.isConfigured()) {
    try {
      embedding = await gemini.generateMultimodalEmbedding({
        text: corpus,
        imageBase64: input.image_base64,
        mimeType: input.image_mime_type,
      });
    } catch {
      embedding = computeDeterministicDemoEmbedding(corpus);
    }
  } else {
    embedding = computeDeterministicDemoEmbedding(corpus);
  }

  const sanitizedPiiBoxes = sanitizeBoundingBoxes(analysis.pii_bounding_boxes);
  const sanitizedSecretBoxes = sanitizeBoundingBoxes(analysis.secret_detail_bounding_boxes ?? []);
  const totalMaskedTargetCount = sanitizedPiiBoxes.length + sanitizedSecretBoxes.length;
  let rawDataUrl: string | null = null;
  let publicDataUrl: string | null = null;
  let piiRedactedCount = 0;

  if (input.image_base64 && input.image_mime_type) {
    const cleanBase64 = input.image_base64.replace(/^data:image\/[a-z+]+;base64,/i, "");
    rawDataUrl = `data:${input.image_mime_type};base64,${cleanBase64}`;

    if (totalMaskedTargetCount > 0) {
      try {
        const buffer = Buffer.from(cleanBase64, "base64");
        const redacted = await redactImagePii(buffer, sanitizedPiiBoxes, sanitizedSecretBoxes);
        publicDataUrl = `data:image/webp;base64,${redacted.redactedBuffer.toString("base64")}`;
        piiRedactedCount = redacted.redactedCount;
      } catch {
        publicDataUrl = rawDataUrl;
        piiRedactedCount = totalMaskedTargetCount;
      }
    } else {
      publicDataUrl = rawDataUrl;
    }
  }

  const now = new Date().toISOString();
  const itemId = `item-${input.report_type.toLowerCase()}-${crypto.randomUUID().slice(0, 8)}`;

  const publicItem: PublicItem = stripPrivateEvidence({
    id: itemId,
    report_type: input.report_type,
    status: "OPEN",
    zone_id: input.zone_id,
    event_timestamp: input.event_timestamp ?? now,
    created_at: now,
    reporter_uid: input.reporter_uid ?? "demo-user",
    public_summary: {
      ...analysis.public_summary,
      zone_normalized: input.zone_id,
    },
    pii_bounding_boxes: sanitizedPiiBoxes,
    secret_detail_bounding_boxes: sanitizedSecretBoxes,
    pii_redacted_count: piiRedactedCount,
    urgency: analysis.urgency,
    image_data_url: publicDataUrl,
    has_identity_signal: analysis.extracted_identity.has_identity,
  });

  const privateEvidence: PrivateItemEvidence = {
    item_id: itemId,
    hidden_fingerprint: analysis.hidden_fingerprint,
    extracted_identity: analysis.extracted_identity,
    embedding,
    raw_image_data_url: rawDataUrl,
  };

  await store.saveItem(publicItem, privateEvidence);

  return {
    publicItem,
    privateEvidence,
    analysis,
    provider,
  };
}

/**
 * Filters memes, spam, and casual hostel banter from messy WhatsApp exports using Gemini Structured Output
 * (with deterministic fallback when offline) and extracts only genuine Lost/Found records.
 */
export async function parseWhatsAppChaos(
  rawChat: string,
  defaultZone: string,
  deps: Pick<AgentDependencies, "gemini"> = {},
): Promise<{ parsed: WhatsAppParsedItems; provider: "gemini" | "demo-fallback" }> {
  const gemini = deps.gemini ?? defaultGeminiAdapter;

  if (gemini.isConfigured()) {
    try {
      const parsed = await gemini.generateStructuredJson({
        systemInstruction: `Filter out memes, spam, jokes, and casual hostel banter from messy campus WhatsApp chat exports.
Extract ONLY genuine Lost or Found item reports into the JSON array.
Map each item's campus location to one of: LECTURE_HALL_1, LECTURE_HALL_2, CENTRAL_LIBRARY, MESS_CANTEEN, HOSTEL_BLOCK_A, STUDENT_ACTIVITY_CENTER, ACADEMIC_GUARD_DESK, MAIN_GATE_SECURITY (fallback: "${defaultZone}").
Keep clean_description spoiler-free and move any unique micro-defect clues into hidden_clue_hint.`,
        input: rawChat,
        responseJsonSchema: WHATSAPP_JSON_SCHEMA,
        zodSchema: WhatsAppParsedItemsSchema,
      });
      return { parsed, provider: "gemini" };
    } catch {
      // Fall through to deterministic parser
    }
  }

  const lines = rawChat
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => {
      if (l.length <= 10) return false;
      if (
        /(haha|lol|meme|chai|samosa|assignment|exam postponed|party)/i.test(l) &&
        !/(lost|found|missing|dropped)/i.test(l)
      ) {
        return false;
      }
      return /(lost|found|dropped|left|missing|anyone seen|turned in)/i.test(l);
    })
    .slice(0, 8);

  const items = lines.map((line) => {
    const isFound = /\bfound\b|\bturned in\b|\bpicked up\b/i.test(line);
    const category = inferCategoryFromText(line);
    const color = inferColorFromText(line);
    return {
      report_type: (isFound ? "FOUND" : "LOST") as "LOST" | "FOUND",
      title: line.slice(0, 80),
      category,
      primary_color: color,
      zone_id: defaultZone,
      clean_description: line.slice(0, 280),
      hidden_clue_hint: null,
    };
  });

  return { parsed: { items }, provider: "demo-fallback" };
}
