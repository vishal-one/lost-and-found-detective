import {
  IntakeAnalysisSchema,
  WhatsAppParsedItemsSchema,
  type CreateItemRequest,
  type IntakeAnalysis,
  type ItemCategory,
  type WhatsAppParsedItems,
} from "@/schemas/detective";
import { getCampusZoneById } from "@/services/campusGraph";
import { isGeminiConfigured } from "@/services/env";
import {
  computeDeterministicDemoEmbedding,
  generateMultimodalEmbedding,
  generateStructuredJson,
} from "@/services/geminiClient";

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

function buildDemoIntakeAnalysis(input: CreateItemRequest): IntakeAnalysis {
  const rawDesc = input.description.trim() || `${input.report_type} campus item`;
  const category = inferCategoryFromText(rawDesc);
  const color = inferColorFromText(rawDesc);
  const zone = getCampusZoneById(input.zone_id);
  const zoneName = zone?.name ?? input.zone_id;

  const isCritical =
    category === "ID_CARD" ||
    category === "WALLET" ||
    category === "KEYS" ||
    /urgent|laptop|medication|passport|exam/i.test(rawDesc);

  const idMatch = /\b([0-9]{2}[A-Z]{2,4}[0-9]{3,5})\b/i.exec(rawDesc);
  const hasIdentity = Boolean(idMatch) || category === "ID_CARD";

  const defectSentences = rawDesc
    .split(/[.;]+/)
    .map((s) => s.trim())
    .filter(
      (s) => s.length > 5 && /(scratch|dent|sticker|crack|engraving|initial|tag|lanyard)/i.test(s),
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
    secret_detail_bounding_boxes: [],
    urgency: {
      level: isCritical ? "CRITICAL" : "STANDARD",
      reason: isCritical
        ? "Contains sensitive identity, access keys, or financial credentials."
        : "Standard campus property recovery priority.",
      panic_checklist: isCritical
        ? [
            `Check ${zone?.downstream_desk_id ?? "MAIN_GATE_SECURITY"} immediately.`,
            "Temporarily lock linked cards or RFID badge if unrecovered within 2 hours.",
          ]
        : [
            `Monitor autonomous matches around ${zoneName}.`,
            "Keep a secondary receipt or serial note ready for blind verification.",
          ],
    },
  };
}

/**
 * Executes ONE unified Gemini Vision Structured Output call per item intake
 * (extracting public summary, hidden micro-defects, OCR identity, PII bounding boxes, and urgency together).
 * Falls back gracefully to deterministic local analysis when `GEMINI_API_KEY` is omitted.
 */
export async function analyzeIntakeItem(
  input: CreateItemRequest,
): Promise<{ analysis: IntakeAnalysis; provider: "gemini" | "demo-fallback" }> {
  if (!isGeminiConfigured()) {
    return {
      analysis: buildDemoIntakeAnalysis(input),
      provider: "demo-fallback",
    };
  }

  const systemInstruction = `You are The Lost & Found Detective Intake Analyst.
In ONE single structured JSON pass, inspect the submitted photo (if present) and description for a campus ${input.report_type} report in zone "${input.zone_id}".
Rules:
1. public_summary must NEVER reveal specific micro-defects, serial numbers, names, ID numbers, or secret contents inside wallets/bags.
2. hidden_fingerprint must capture subtle scratches, stickers, engravings, wear marks, and internal contents only the true owner would know.
3. extracted_identity must extract any OCR full name, roll/ID number, or department visible on badges/cards/notes.
4. pii_bounding_boxes must return normalized [0..1000] coordinates (ymin, xmin, ymax, xmax) for every face photo, name, roll/ID number, phone number, or QR/barcode containing PII.
5. urgency must classify IDs, wallets, keys, medication, laptops, and exam essentials as CRITICAL with actionable panic_checklist steps.`;

  const contentBlocks: Array<
    | { type: "text"; text: string }
    | { type: "image"; data: string; mime_type: "image/png" | "image/jpeg" | "image/webp" }
  > = [
    {
      type: "text",
      text: `Report Type: ${input.report_type}\nZone ID: ${input.zone_id}\nUser Description: ${input.description || "(No text provided, analyze image)"}`,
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
    const analysis = await generateStructuredJson({
      systemInstruction,
      input: contentBlocks,
      responseJsonSchema: INTAKE_ANALYSIS_JSON_SCHEMA,
      zodSchema: IntakeAnalysisSchema,
    });
    return { analysis, provider: "gemini" };
  } catch {
    return {
      analysis: buildDemoIntakeAnalysis(input),
      provider: "demo-fallback",
    };
  }
}

/**
 * Computes a single vector embedding at intake time from the analyzed summary and optional image.
 */
export async function computeIntakeEmbedding(
  analysis: IntakeAnalysis,
  imageBase64?: string,
  mimeType?: "image/jpeg" | "image/png" | "image/webp",
): Promise<number[]> {
  const canonicalText = [
    analysis.public_summary.category,
    analysis.public_summary.primary_color,
    analysis.public_summary.brand_hint ?? "",
    analysis.public_summary.title,
    analysis.public_summary.clean_description,
    analysis.hidden_fingerprint.micro_defects.join(" "),
    analysis.hidden_fingerprint.distinctive_markers.join(" "),
  ]
    .filter(Boolean)
    .join(" ");

  if (!isGeminiConfigured()) {
    return computeDeterministicDemoEmbedding(canonicalText);
  }

  try {
    return await generateMultimodalEmbedding({
      text: canonicalText,
      imageBase64,
      mimeType,
    });
  } catch {
    return computeDeterministicDemoEmbedding(canonicalText);
  }
}

/**
 * Parses an unstructured WhatsApp / campus group chat export into structured Lost & Found candidate items.
 */
export async function parseWhatsAppChat(
  rawChat: string,
  defaultZone: string,
): Promise<{ parsed: WhatsAppParsedItems; provider: "gemini" | "demo-fallback" }> {
  if (!isGeminiConfigured()) {
    const lines = rawChat
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 10 && /(lost|found|dropped|left|missing|anyone seen)/i.test(l))
      .slice(0, 6);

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

  try {
    const parsed = await generateStructuredJson({
      systemInstruction: `Extract Lost and Found item reports from a campus WhatsApp chat transcript.
Map each item's location to one of: LECTURE_HALL_1, LECTURE_HALL_2, CENTRAL_LIBRARY, MESS_CANTEEN, HOSTEL_BLOCK_A, STUDENT_ACTIVITY_CENTER, ACADEMIC_GUARD_DESK, MAIN_GATE_SECURITY (fallback to "${defaultZone}").
Keep clean_description spoiler-free and put secret clues into hidden_clue_hint.`,
      input: rawChat,
      responseJsonSchema: WHATSAPP_JSON_SCHEMA,
      zodSchema: WhatsAppParsedItemsSchema,
    });
    return { parsed, provider: "gemini" };
  } catch {
    return { parsed: { items: [] }, provider: "demo-fallback" };
  }
}
