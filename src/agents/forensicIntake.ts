import crypto from "node:crypto";
import { formatCategory, formatZoneName } from "@/lib/formatters";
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
export const FORENSIC_INTAKE_SYSTEM_INSTRUCTION = `You are the Forensic Intake Agent for TraceBack, an intelligent campus recovery system.
Analyze the provided image (if any) and user text (which may be in English, Hinglish, Hindi, or Telugu-English).
Extract SIX layers in a single strict JSON object:
1. public_summary:
   - title: A clean, concise, properly capitalized 3-7 word product title synthesized from the image/text (e.g. "Matte Black OnePlus Earbuds Case"). ALWAYS correct user typos, slang, and Hinglish; NEVER echo raw unedited user text and NEVER leak secret scratches/stickers/ID numbers.
   - category: One of ELECTRONICS, ID_CARD, WALLET, KEYS, ACCESSORIES, BOOKS, OTHER.
   - primary_color: Accurate visible primary color (e.g. "Matte Black", "Navy Blue", "Silver", "Brown"). Avoid "Neutral" whenever a real color is visible.
   - brand_hint: Visible or mentioned brand, or null.
   - zone_normalized: Normalized campus zone ID.
   - clean_description: Clean, polite English summary with zero secret scuffs, stickers, or card numbers.
2. hidden_fingerprint: Micro-defects (scratches, dents, ink marks, scuffs), distinctive markers (stickers, keychains, serial/model engravings, missing parts), and visible interior contents strictly reserved for blind ownership verification.
3. extracted_identity: Run OCR for any visible student name, roll number, ID number, or department label.
4. pii_bounding_boxes: Detect normalized [0..1000] integer bounding boxes (ymin, xmin, ymax, xmax) around any sensitive PII: ID numbers, roll numbers, barcodes/QR codes, debit/credit card numbers, phone numbers, home addresses, and human faces.
5. secret_detail_bounding_boxes: Detect normalized [0..1000] integer bounding boxes (ymin, xmin, ymax, xmax) around distinctive verification clues (stickers, scratches, dents, tags, logos/serial text, interior items) so ONLY those regions are selectively masked while the rest of the product stays clearly visible.
6. urgency: Mark CRITICAL for wallets, phones, laptops, ID cards, passports, or keys, and provide 3-4 immediate actionable panic_checklist steps (use human-readable zone names, never raw enum IDs). Otherwise mark STANDARD.`;

const INTAKE_ANALYSIS_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    report_type: { type: "string", enum: ["LOST", "FOUND"] },
    public_summary: {
      type: "object",
      properties: {
        title: {
          type: "string",
          description:
            "Clean, properly capitalized 3-7 word product title with zero typos or secret clues.",
        },
        category: {
          type: "string",
          enum: ["ELECTRONICS", "ID_CARD", "WALLET", "KEYS", "ACCESSORIES", "BOOKS", "OTHER"],
        },
        primary_color: {
          type: "string",
          description: "Accurate visible color name; avoid Neutral unless truly colorless.",
        },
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
      description:
        "Normalized [0..1000] integer bounding boxes around faces, names, ID/roll numbers, barcodes, and card numbers.",
      items: {
        type: "object",
        properties: {
          label: { type: "string" },
          ymin: { type: "number", minimum: 0, maximum: 1000 },
          xmin: { type: "number", minimum: 0, maximum: 1000 },
          ymax: { type: "number", minimum: 0, maximum: 1000 },
          xmax: { type: "number", minimum: 0, maximum: 1000 },
        },
        required: ["label", "ymin", "xmin", "ymax", "xmax"],
      },
    },
    secret_detail_bounding_boxes: {
      type: "array",
      description:
        "Normalized [0..1000] integer bounding boxes around distinctive stickers, scratches, serial text, or verification clues.",
      items: {
        type: "object",
        properties: {
          label: { type: "string" },
          ymin: { type: "number", minimum: 0, maximum: 1000 },
          xmin: { type: "number", minimum: 0, maximum: 1000 },
          ymax: { type: "number", minimum: 0, maximum: 1000 },
          xmax: { type: "number", minimum: 0, maximum: 1000 },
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
    "secret_detail_bounding_boxes",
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
  extraHiddenHint?: string | null;
  preAnalyzed?: IntakeAnalysis;
}

export interface ForensicIntakeResult {
  publicItem: PublicItem;
  privateEvidence: PrivateItemEvidence;
  analysis: IntakeAnalysis;
  provider: "gemini" | "demo-fallback";
}

function normalizeCommonTypos(text: string): string {
  return text
    .replace(/\b(blck|blak|blk)\b/gi, "Black")
    .replace(/\b(wht|whte)\b/gi, "White")
    .replace(/\b(brwn)\b/gi, "Brown")
    .replace(/\b(silvr)\b/gi, "Silver")
    .replace(/\b(blu)\b/gi, "Blue")
    .replace(/\b(gry)\b/gi, "Grey")
    .replace(/\b(earbds|earbudz|earbds)\b/gi, "Earbuds")
    .replace(/\b(walet|walt)\b/gi, "Wallet")
    .replace(/\b(chgr|chrger)\b/gi, "Charger")
    .replace(/\b(notebk)\b/gi, "Notebook");
}

function dedupeLeadingWords(title: string): string {
  return title.trim().replace(/^([a-z0-9-]+)\s+\1\b/i, "$1").replace(/\s{2,}/g, " ");
}

function formatTitleCaseColor(color: string): string {
  const cleaned = color.trim().replace(/[_-]+/g, " ");
  if (!cleaned) return "Neutral";
  return cleaned
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
}

function inferCategoryFromText(text: string): ItemCategory {
  const lower = text.toLowerCase();
  if (
    /(earbud|earbd|earphone|tws|airpod|headphone|laptop|macbook|phone|mobile|charger|watch|smartwatch|usb|pendrive|powerbank|ipad|tablet|kindle|casio|calculator|mouse|keyboard)/.test(
      lower,
    )
  ) {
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
  if (/(bottle|hydroflask|flask|glasses|spectacles|umbrella|jacket|bag|backpack)/.test(lower)) {
    return "ACCESSORIES";
  }
  return "OTHER";
}

const COLOR_PATTERNS: Array<[RegExp, string]> = [
  [/\bmatte\s+(black|blck|blak|blk)\b/i, "Matte Black"],
  [/\b(black|blck|blak|blk|kaala|kala)\b/i, "Black"],
  [/\bnavy(\s+blue)?\b/i, "Navy"],
  [/\b(blue|blu|neela|nila)\b/i, "Blue"],
  [/\b(brown|brwn|tan|leather)\b/i, "Brown"],
  [/\b(silver|silvr|metallic|chrome)\b/i, "Silver"],
  [/\b(white|wht|whte|safed)\b/i, "White"],
  [/\b(red|maroon|crimson|laal)\b/i, "Red"],
  [/\b(green|olive|emerald|hara)\b/i, "Green"],
  [/\b(grey|gray|gry|graphite|charcoal)\b/i, "Grey"],
  [/\b(gold|golden)\b/i, "Gold"],
  [/\b(yellow|amber)\b/i, "Yellow"],
  [/\b(orange|peach)\b/i, "Orange"],
  [/\b(pink|rose)\b/i, "Pink"],
  [/\b(purple|violet)\b/i, "Purple"],
  [/\b(beige|cream|ivory)\b/i, "Beige"],
];

function inferColorFromText(text: string): string {
  for (const [pattern, label] of COLOR_PATTERNS) {
    if (pattern.test(text)) {
      return label;
    }
  }
  return "Neutral";
}

function inferZoneFromText(text: string, fallbackZone: string): string {
  const lower = text.toLowerCase();
  if (/(lecture hall 1|\blh\s*1\b|\blh1\b|room 101)/.test(lower)) return "LECTURE_HALL_1";
  if (/(lecture hall 2|\blh\s*2\b|\blh2\b|\blab\s*2\b|robotics)/.test(lower)) {
    return "LECTURE_HALL_2";
  }
  if (/(central library|\blibrary\b|silent zone|reading room)/.test(lower)) {
    return "CENTRAL_LIBRARY";
  }
  if (/(mess|canteen|cafeteria|mess counter|dining)/.test(lower)) return "MESS_CANTEEN";
  if (/(hostel|dorm|block a)/.test(lower)) return "HOSTEL_BLOCK_A";
  if (/(student activity|\bsac\b|gym|auditorium)/.test(lower)) {
    return "STUDENT_ACTIVITY_CENTER";
  }
  if (/(academic guard|academic desk)/.test(lower)) return "ACADEMIC_GUARD_DESK";
  if (/(main gate|security gate|shuttle bay)/.test(lower)) return "MAIN_GATE_SECURITY";
  return fallbackZone;
}

function buildFallbackAnalysis(
  input: CreateItemRequest,
  extraHiddenHint?: string | null,
): IntakeAnalysis {
  const rawDesc = input.description.trim() || `${input.report_type} campus item`;
  const category = inferCategoryFromText(rawDesc);
  const color = inferColorFromText(rawDesc);
  const zone = getCampusZoneById(input.zone_id);
  const zoneName = zone?.name ?? formatZoneName(input.zone_id);

  const isCritical =
    category === "ID_CARD" ||
    category === "WALLET" ||
    category === "KEYS" ||
    /urgent|laptop|macbook|phone|mobile|passport|exam/i.test(rawDesc);

  const idMatch = /\b((?:19|20)?[0-9]{2}[-\s]?[A-Z]{2,4}[-\s]?[0-9]{2,5})\b/i.exec(rawDesc);
  const normalizedId = idMatch?.[1] ? idMatch[1].replace(/[-\s]+/g, "").toUpperCase() : null;
  const hasIdentity = Boolean(normalizedId) || category === "ID_CARD";

  // Extract capitalized 2-word name if present alongside ID/student card phrasing
  const nameBeforeIdMatch =
    /\b([A-Z][a-z]{2,15}\s+[A-Z][a-z]{2,15})(?=\s+(?:20|19|[0-9]{2}[A-Z]{2,4}))/.exec(rawDesc) ??
    /(?:name\s*[:\-]\s*)([A-Z][a-z]{2,15}\s+[A-Z][a-z]{2,15})/i.exec(rawDesc);
  const fallbackName = nameBeforeIdMatch?.[1]?.trim() ?? null;

  const defectSentences = rawDesc
    .split(/[.;,]+/)
    .map((s) => s.trim())
    .filter(
      (s) =>
        s.length > 5 &&
        /(scratch|dent|sticker|crack|engraving|initial|tag|lanyard|frayed|snap|button|scuff|peeling)/i.test(
          s,
        ),
    );
  if (extraHiddenHint && extraHiddenHint.trim()) {
    defectSentences.push(extraHiddenHint.trim());
  }

  const brandMatch =
    /\b(OnePlus|Sony|Apple|Dell|HP|Lenovo|Samsung|Woodland|Wildcraft|Fossil|JBL|Boat|Nike|Casio|Logitech|Hydroflask|Stanley)\b/i.exec(
      rawDesc,
    );

  const cleanText = normalizeCommonTypos(rawDesc)
    .replace(/\b(?:19|20)?[0-9]{2}[-\s]?[A-Z]{2,4}[-\s]?[0-9]{2,5}\b/gi, "[ID Redacted]")
    .replace(/(?:,\s*|\s+with\s+)(?:has\s+)?[^.;]*(?:scratch|dent|sticker|crack|engraving|initial|lanyard|frayed|snap)[^.;]*/gi, "")
    .trim();

  const firstClause = dedupeLeadingWords((cleanText.split(/[.;]+/)[0] ?? "").slice(0, 64).trim());
  const categoryLabel = formatCategory(category);
  const specificNoun =
    /(earbud|airpod|tws)/i.test(cleanText)
      ? "Wireless Earbuds Case"
      : /(wallet|purse)/i.test(cleanText)
        ? "Wallet"
        : /(student\s*id|id\s*card|smart\s*id)/i.test(cleanText)
          ? "Student ID Card"
          : categoryLabel;
  const looksGenericOrReportVerb = /^(lost|found|dropped|left|missing)\b/i.test(firstClause);
  const rawSynthesized =
    firstClause.length >= 6 &&
    !looksGenericOrReportVerb &&
    !/^(lost|found)\s+campus\s+item$/i.test(firstClause)
      ? firstClause.charAt(0).toUpperCase() + firstClause.slice(1)
      : `${color !== "Neutral" ? `${color} ` : ""}${brandMatch?.[1] ? `${brandMatch[1]} ` : ""}${specificNoun}`;
  const synthesizedTitle = dedupeLeadingWords(rawSynthesized);

  const downstreamDeskLabel = formatZoneName(zone?.downstream_desk_id ?? "MAIN_GATE_SECURITY");

  return {
    report_type: input.report_type,
    public_summary: {
      title: synthesizedTitle.slice(0, 100),
      category,
      primary_color: color,
      brand_hint: brandMatch?.[1] ?? null,
      zone_normalized: input.zone_id,
      clean_description: `${input.report_type === "FOUND" ? "Turned in" : "Reported missing"} near ${zoneName}: ${synthesizedTitle}. Specific micro-defects and OCR identity fields are sequestered for blind verification.`,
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
      full_name: fallbackName,
      roll_or_id_number: normalizedId,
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
            `Check ${downstreamDeskLabel} immediately.`,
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

  if (deps.preAnalyzed) {
    analysis = deps.preAnalyzed;
    provider = "gemini";
  } else if (gemini.isConfigured()) {
    const promptLines = [
      `Report Type: ${input.report_type}`,
      `Zone ID: ${input.zone_id}`,
      `User Text: ${input.description || "(No text provided, analyze image carefully for title, color, clues, and PII)"}`,
    ];
    if (deps.extraHiddenHint) {
      promptLines.push(`Additional Hidden Clue Note (keep out of public_summary): ${deps.extraHiddenHint}`);
    }

    const contentBlocks: Array<
      | { type: "text"; text: string }
      | { type: "image"; data: string; mime_type: "image/png" | "image/jpeg" | "image/webp" }
    > = [
      {
        type: "text",
        text: promptLines.join("\n"),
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
    } catch (err) {
      console.warn(
        "[forensicIntake] Gemini Vision structured intake fallback:",
        err instanceof Error ? err.message : String(err),
      );
      analysis = buildFallbackAnalysis(input, deps.extraHiddenHint);
    }
  } else {
    analysis = buildFallbackAnalysis(input, deps.extraHiddenHint);
  }

  // Ensure clean, deduplicated public title and Title Case primary color
  analysis.public_summary.title = dedupeLeadingWords(
    normalizeCommonTypos(analysis.public_summary.title),
  );
  analysis.public_summary.primary_color = formatTitleCaseColor(analysis.public_summary.primary_color);

  // Merge extra hidden clue hint cleanly into hidden_fingerprint if provided from WhatsApp import
  if (deps.extraHiddenHint && deps.extraHiddenHint.trim()) {
    const hint = deps.extraHiddenHint.trim();
    if (!analysis.hidden_fingerprint.distinctive_markers.includes(hint)) {
      analysis.hidden_fingerprint.distinctive_markers.push(hint);
    }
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
    } catch (err) {
      console.warn(
        "[forensicIntake] Multimodal embedding fallback:",
        err instanceof Error ? err.message : String(err),
      );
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
      } catch (err) {
        // Fail closed: never expose unredacted raw image if masking boxes existed and sharp failed
        console.error(
          "[forensicIntake] Image redaction failed; withholding raw photo:",
          err instanceof Error ? err.message : String(err),
        );
        publicDataUrl = null;
        piiRedactedCount = 0;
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
    has_identity_signal:
      analysis.extracted_identity.has_identity ||
      Boolean(analysis.extracted_identity.roll_or_id_number || analysis.extracted_identity.full_name),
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
        systemInstruction: `Filter out memes, spam, jokes, general announcements/reminders, and casual hostel banter from messy campus WhatsApp chat exports (English or Hinglish).
Extract ONLY genuine specific Lost or Found item reports into the JSON array (ignore meme sticker jokes and general reminders).
Map each item's campus location to one of: LECTURE_HALL_1, LECTURE_HALL_2, CENTRAL_LIBRARY, MESS_CANTEEN, HOSTEL_BLOCK_A, STUDENT_ACTIVITY_CENTER, ACADEMIC_GUARD_DESK, MAIN_GATE_SECURITY (fallback: "${defaultZone}").
Produce clean, capitalized titles and Title Case primary_color values (e.g., "Black", "Brown", "Blue"), and keep clean_description spoiler-free while moving unique micro-defect clues into hidden_clue_hint.`,
        input: rawChat,
        responseJsonSchema: WHATSAPP_JSON_SCHEMA,
        zodSchema: WhatsAppParsedItemsSchema,
      });
      return {
        parsed: {
          items: parsed.items.map((item) => ({
            ...item,
            title: dedupeLeadingWords(normalizeCommonTypos(item.title)),
            primary_color: formatTitleCaseColor(item.primary_color),
          })),
        },
        provider: "gemini",
      };
    } catch (err) {
      console.warn(
        "[forensicIntake] WhatsApp parser fallback:",
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  const lines = rawChat
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => {
      if (l.length <= 10) return false;
      // Ignore general announcements/reminders and jokes/meme pack banter
      if (/(reminder\s*-|meme sticker|sticker pack|haha|lol|chai|samosa|assignment|exam postponed|party)/i.test(l)) {
        return false;
      }
      return /(lost|found|dropped|left|missing|anyone seen|turned in|chhoot\s+gaya|kho\s+gaya|mila\s+hai|bhool\s+gaya)/i.test(
        l,
      );
    })
    .slice(0, 8);

  const items = lines.map((line) => {
    const cleanedLine = line.replace(/^\[[^\]]+\]\s*[^:]{1,40}:\s*/i, "").trim();
    const isFound = /\b(found|turned in|picked up|mila)\b/i.test(cleanedLine);
    const category = inferCategoryFromText(cleanedLine);
    const color = inferColorFromText(cleanedLine);
    const zoneId = inferZoneFromText(cleanedLine, defaultZone);

    const clueMatch =
      /(?:has\s+a?\s*|with\s+|pe\s+|contains\s+)([^.;]{4,100})$/i.exec(cleanedLine);
    const hiddenClue = clueMatch?.[1]?.trim() ?? null;
    const publicPart = cleanedLine
      .replace(/^(?:bhai|yaar|guys)\s+/i, "")
      .replace(/,?\s*(?:pls help|please help).*$/i, "")
      .replace(/,?\s*(?:has|pe)\s+[^.;]{4,100}$/i, "")
      .trim();
    const brandMatch =
      /\b(OnePlus|Sony|Apple|Dell|HP|Lenovo|Samsung|Woodland|Wildcraft|Fossil|Casio|Hydroflask)\b/i.exec(
        cleanedLine,
      );
    const title =
      publicPart.length >= 6 && publicPart.length <= 64
        ? publicPart.charAt(0).toUpperCase() + publicPart.slice(1)
        : `${color !== "Neutral" ? `${color} ` : ""}${brandMatch?.[1] ? `${brandMatch[1]} ` : ""}${formatCategory(category)}`;

    return {
      report_type: (isFound ? "FOUND" : "LOST") as "LOST" | "FOUND",
      title,
      category,
      primary_color: color,
      zone_id: zoneId,
      clean_description: publicPart.slice(0, 260) || cleanedLine.slice(0, 260),
      hidden_clue_hint: hiddenClue,
    };
  });

  return { parsed: { items }, provider: "demo-fallback" };
}
