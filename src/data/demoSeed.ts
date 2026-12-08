import type {
  AgentTraceEvent,
  CampusDirectoryEntry,
  MatchCandidate,
  NotificationRecord,
  PrivateItemEvidence,
  PublicItem,
  VerificationSession,
} from "@/schemas/detective";
import { computeDriftScore } from "@/services/campusGraph";
import { computeDeterministicDemoEmbedding } from "@/services/geminiClient";

function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

const EARBUDS_BLACK_SVG = svgDataUrl(
  `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="300" viewBox="0 0 320 220"><rect width="320" height="220" fill="#09090b"/><rect x="95" y="46" width="130" height="106" rx="26" fill="#27272a" stroke="#52525b" stroke-width="3"/><line x1="95" y1="84" x2="225" y2="84" stroke="#71717a" stroke-width="2.5"/><circle cx="160" cy="105" r="5" fill="#22c55e"/><rect x="205" y="102" width="54" height="44" rx="7" fill="#1e1b4b" fill-opacity="0.94" stroke="#818cf8" stroke-width="1.5" stroke-dasharray="3 2"/><text x="232" y="128" text-anchor="middle" fill="#e4e4e7" font-family="sans-serif" font-size="8" font-weight="700">MASKED</text><text x="160" y="188" text-anchor="middle" fill="#e4e4e7" font-family="sans-serif" font-size="12" font-weight="600">Matte Black Audio Case</text></svg>`,
);

const EARBUDS_WHITE_SVG = svgDataUrl(
  `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="300" viewBox="0 0 320 220"><rect width="320" height="220" fill="#09090b"/><rect x="102" y="46" width="116" height="108" rx="28" fill="#f4f4f5" stroke="#a1a1aa" stroke-width="3"/><line x1="102" y1="84" x2="218" y2="84" stroke="#d4d4d8" stroke-width="2"/><rect x="140" y="95" width="46" height="28" rx="6" fill="#1e1b4b" fill-opacity="0.92" stroke="#818cf8" stroke-width="1.5" stroke-dasharray="3 2"/><text x="163" y="112" text-anchor="middle" fill="#e4e4e7" font-family="sans-serif" font-size="7" font-weight="700">CLUE</text><text x="160" y="188" text-anchor="middle" fill="#e4e4e7" font-family="sans-serif" font-size="12" font-weight="600">White Wireless Earbuds Case</text></svg>`,
);

const ID_CARD_SVG = svgDataUrl(
  `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="300" viewBox="0 0 320 220"><rect width="320" height="220" fill="#09090b"/><rect x="45" y="34" width="230" height="146" rx="12" fill="#f8fafc" stroke="#3f3f46" stroke-width="2.5"/><rect x="45" y="34" width="230" height="32" rx="10" fill="#4338ca"/><text x="160" y="54" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="11" font-weight="bold">CAMPUS SMART ID</text><rect x="60" y="78" width="54" height="66" rx="6" fill="#09090b" fill-opacity="0.94" stroke="#38bdf8" stroke-width="1.5"/><text x="87" y="114" text-anchor="middle" fill="#e4e4e7" font-family="sans-serif" font-size="8" font-weight="700">PII MASK</text><rect x="126" y="82" width="134" height="58" rx="6" fill="#09090b" fill-opacity="0.94" stroke="#38bdf8" stroke-width="1.5"/><text x="193" y="114" text-anchor="middle" fill="#e4e4e7" font-family="sans-serif" font-size="9" font-weight="700">REDACTED ID</text><rect x="126" y="148" width="84" height="10" rx="3" fill="#cbd5e1"/></svg>`,
);

const WALLET_SVG = svgDataUrl(
  `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="300" viewBox="0 0 320 220"><rect width="320" height="220" fill="#09090b"/><rect x="65" y="46" width="190" height="118" rx="14" fill="#78350f" stroke="#b45309" stroke-width="3"/><line x1="75" y1="56" x2="245" y2="56" stroke="#d97706" stroke-width="1.5" stroke-dasharray="4 3"/><rect x="176" y="88" width="82" height="36" rx="8" fill="#1e1b4b" fill-opacity="0.92" stroke="#818cf8" stroke-width="1.5"/><text x="217" y="109" text-anchor="middle" fill="#e4e4e7" font-family="sans-serif" font-size="8" font-weight="700">MASKED</text><text x="160" y="192" text-anchor="middle" fill="#e4e4e7" font-family="sans-serif" font-size="12" font-weight="600">Brown Leather Bi-Fold Wallet</text></svg>`,
);

const CALC_SVG = svgDataUrl(
  `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="300" viewBox="0 0 320 220"><rect width="320" height="220" fill="#09090b"/><rect x="105" y="24" width="110" height="162" rx="10" fill="#27272a" stroke="#52525b" stroke-width="2.5"/><rect x="120" y="40" width="80" height="34" rx="4" fill="#a7f3d0"/><rect x="120" y="86" width="80" height="58" rx="4" fill="#3f3f46"/><rect x="120" y="150" width="80" height="24" rx="5" fill="#1e1b4b" fill-opacity="0.94" stroke="#818cf8" stroke-width="1.5"/><text x="160" y="165" text-anchor="middle" fill="#e4e4e7" font-family="sans-serif" font-size="7" font-weight="700">CLUE MASKED</text><text x="160" y="206" text-anchor="middle" fill="#e4e4e7" font-family="sans-serif" font-size="11" font-weight="600">Casio Scientific Calculator</text></svg>`,
);

const BOTTLE_SVG = svgDataUrl(
  `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="300" viewBox="0 0 320 220"><rect width="320" height="220" fill="#09090b"/><rect x="135" y="24" width="50" height="18" rx="5" fill="#27272a"/><rect x="125" y="42" width="70" height="134" rx="14" fill="#0284c7" stroke="#38bdf8" stroke-width="2.5"/><rect x="132" y="132" width="56" height="32" rx="6" fill="#1e1b4b" fill-opacity="0.94" stroke="#818cf8" stroke-width="1.5"/><text x="160" y="151" text-anchor="middle" fill="#e4e4e7" font-family="sans-serif" font-size="7" font-weight="700">STICKER</text><text x="160" y="202" text-anchor="middle" fill="#e4e4e7" font-family="sans-serif" font-size="12" font-weight="600">Blue Insulated Flask</text></svg>`,
);

const KEYS_SVG = svgDataUrl(
  `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="300" viewBox="0 0 320 220"><rect width="320" height="220" fill="#09090b"/><circle cx="120" cy="105" r="28" fill="none" stroke="#f59e0b" stroke-width="5"/><rect x="145" y="99" width="78" height="12" rx="4" fill="#d4d4d8"/><rect x="195" y="111" width="10" height="14" fill="#d4d4d8"/><rect x="210" y="111" width="10" height="18" fill="#d4d4d8"/><rect x="88" y="124" width="54" height="24" rx="6" fill="#1e1b4b" fill-opacity="0.94" stroke="#818cf8" stroke-width="1.5"/><text x="115" y="139" text-anchor="middle" fill="#e4e4e7" font-family="sans-serif" font-size="7" font-weight="700">TAG MASK</text><text x="160" y="195" text-anchor="middle" fill="#e4e4e7" font-family="sans-serif" font-size="12" font-weight="600">Hostel Keychain Set</text></svg>`,
);

/**
 * 25-line realistic messy campus WhatsApp hostel group export mixing banter/memes
 * with 3 genuine Hinglish & English Lost/Found reports.
 */
export const SAMPLE_WHATSAPP_CHAT = `[08:14] Kabir (Hostel A): Good morning legends, mess aloo paratha review today?
[08:15] Rhea: 6/10, chutney carried again lol
[08:16] Dev: anyone got yesterday's DBMS lecture notes PDF?
[08:17] Arjun: check drive link pinned in bio bro
[08:19] Rohan: bhai black casio fx-991ex lab 2 mein chhoot gaya pls help, back cover pe small scratch hai
[08:21] Kabir: F in chat for Rohan's calculator before quiz
[08:22] Sneha: haha memes mat bhejo exam hall jaana hai
[08:24] Mess Volunteer: found blue hydroflask near mess counter, has a green mountain sticker at bottom
[08:25] Dev: nice!! hope the owner sees this
[08:27] Tanvi: guys today's robotics club meeting shifted to 6 PM SAC
[08:28] Aarav: ok thanks for update
[08:30] Vikram: yaar koi batao library 2nd floor khula hai kya?
[08:31] Meera: haan open hai, silent zone full hai par
[08:33] Guard Desk: Lost brown leather wallet reported near Main Gate Security, contains transit card
[08:35] Kabir: lmao who keeps dropping stuff before 9am class
[08:36] Rhea: seriously attach airtags to everything
[08:38] Sneha: anyone selling old physics textbook?
[08:40] Arjun: check hostel B notice board
[08:42] Dev: coffee machine at SAC is working again!!
[08:43] Tanvi: finally some good news today
[08:45] Vikram: cricket match 5pm ground pe aaj?
[08:46] Kabir: in! bring extra tennis balls
[08:48] Meera: don't forget lab coats for 2pm session
[08:50] Rhea: someone dropped a meme sticker pack in general group lol
[08:52] Guard Desk: Reminder - deposit found ID cards at Academic Guard Desk.`;

export interface SeedPayload {
  publicItems: PublicItem[];
  privateEvidence: PrivateItemEvidence[];
  matches: MatchCandidate[];
  notifications: NotificationRecord[];
  campusDirectory: CampusDirectoryEntry[];
  verifications: VerificationSession[];
  agentTraces: AgentTraceEvent[];
}

function makeItem(
  publicItem: PublicItem,
  microDefects: string[],
  distinctiveMarkers: string[],
  contentsVisible: string[],
  embeddingCorpus: string,
  extractedIdentity: PrivateItemEvidence["extracted_identity"] = {
    has_identity: false,
    full_name: null,
    roll_or_id_number: null,
    department_hint: null,
  },
): { pub: PublicItem; priv: PrivateItemEvidence } {
  return {
    pub: publicItem,
    priv: {
      item_id: publicItem.id,
      hidden_fingerprint: {
        micro_defects: microDefects,
        distinctive_markers: distinctiveMarkers,
        contents_visible: contentsVisible,
      },
      extracted_identity: extractedIdentity,
      embedding: computeDeterministicDemoEmbedding(embeddingCorpus),
      raw_image_data_url: publicItem.image_data_url,
    },
  };
}

/**
 * Generates 15 lightweight campus Lost & Found records, Lookalike Earbuds Trio,
 * Aarav Sharma OCR Smart ID, Critical Lost Wallet, Gray-Zone Escalation (68%),
 * 8-day aging Casio calculator, and initial traces.
 */
export function buildDemoSeed(): SeedPayload {
  const now = new Date("2026-12-07T09:30:00.000Z").toISOString();
  const earlier = new Date("2026-12-07T08:15:00.000Z").toISOString();
  const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();

  const records = [
    // 1. Anchor Matched Earbuds (keeps existing test compatibility)
    makeItem(
      {
        id: "item-found-earbuds-01",
        report_type: "FOUND",
        status: "MATCHED",
        zone_id: "ACADEMIC_GUARD_DESK",
        event_timestamp: now,
        created_at: now,
        reporter_uid: "guard-desk-staff",
        public_summary: {
          title: "Matte Black Wireless Earbuds Case",
          category: "ELECTRONICS",
          primary_color: "Black",
          brand_hint: "Sony WF series",
          zone_normalized: "ACADEMIC_GUARD_DESK",
          clean_description:
            "Matte black wireless charging case turned in at the Academic Guard Desk after morning lectures.",
        },
        pii_bounding_boxes: [],
        secret_detail_bounding_boxes: [
          { label: "Masked Verification Clue", ymin: 460, xmin: 640, ymax: 660, xmax: 810 },
        ],
        pii_redacted_count: 1,
        urgency: {
          level: "STANDARD",
          reason: "Personal electronics without exposed financial credentials.",
          panic_checklist: [
            "Verify Find My / Bluetooth last-seen ping timestamp.",
            "Prepare to describe unique case markings or accessories.",
          ],
        },
        image_data_url: EARBUDS_BLACK_SVG,
        has_identity_signal: false,
      },
      [
        "Diagonal hairline scratch near the bottom USB-C charging port",
        "Tiny chip on the rear hinge corner",
      ],
      [
        "Neon lime-green silicone lanyard loop attached on the right side",
        "Faint initials 'VK' scratched inside the upper lid",
      ],
      ["Both left and right earbuds seated inside", "Green LED charge indicator"],
      "ELECTRONICS Black Sony WF matte black wireless earbuds charging case diagonal scratch lime green lanyard",
    ),
    // 2. Matching Lost Earbuds
    makeItem(
      {
        id: "item-lost-earbuds-01",
        report_type: "LOST",
        status: "MATCHED",
        zone_id: "LECTURE_HALL_1",
        event_timestamp: earlier,
        created_at: earlier,
        reporter_uid: "demo-student-01",
        public_summary: {
          title: "Black Sony Wireless Earbuds Case",
          category: "ELECTRONICS",
          primary_color: "Black",
          brand_hint: "Sony",
          zone_normalized: "LECTURE_HALL_1",
          clean_description:
            "Misplaced matte black wireless earbuds charging case near the front row of Lecture Hall 1.",
        },
        pii_bounding_boxes: [],
        secret_detail_bounding_boxes: [
          { label: "Masked Verification Clue", ymin: 460, xmin: 640, ymax: 660, xmax: 810 },
        ],
        pii_redacted_count: 1,
        urgency: {
          level: "STANDARD",
          reason: "High-value audio accessory misplaced during class transition.",
          panic_checklist: [
            "Check Lecture Hall 1 front benches and Academic Guard Desk.",
            "Keep serial number or purchase receipt ready for blind verification.",
          ],
        },
        image_data_url: null,
        has_identity_signal: false,
      },
      ["Scratch near USB-C port"],
      ["Lime green lanyard loop", "VK initials inside lid"],
      ["Both earbuds inside"],
      "ELECTRONICS Black Sony matte black wireless earbuds charging case lecture hall",
    ),
    // 3. Labeled Student ID Card (Ananya Sharma — preserved for existing privacy tests)
    makeItem(
      {
        id: "item-found-id-02",
        report_type: "FOUND",
        status: "OPEN",
        zone_id: "CENTRAL_LIBRARY",
        event_timestamp: now,
        created_at: now,
        reporter_uid: "library-volunteer",
        public_summary: {
          title: "Campus Smart ID Card (PII Redacted)",
          category: "ID_CARD",
          primary_color: "Blue & White",
          brand_hint: "University RFID Badge",
          zone_normalized: "CENTRAL_LIBRARY",
          clean_description:
            "Student smart ID card found near the second-floor silent study printers. Name and ID number automatically masked for privacy.",
        },
        pii_bounding_boxes: [
          { label: "Full Name & Student ID", ymin: 360, xmin: 390, ymax: 710, xmax: 830 },
          { label: "Portrait Photo", ymin: 360, xmin: 190, ymax: 680, xmax: 375 },
        ],
        pii_redacted_count: 2,
        urgency: {
          level: "CRITICAL",
          reason: "Official campus RFID access badge & personal identity credential.",
          panic_checklist: [
            "Notify campus security to temporarily pause RFID door access.",
            "Verify full student ID number and department during blind check.",
          ],
        },
        image_data_url: ID_CARD_SVG,
        has_identity_signal: true,
      },
      ["Slight bend in bottom-left lamination corner"],
      ["Red library barcode sticker on reverse side"],
      ["Blue university header", "RFID chip imprint"],
      "ID_CARD Blue White Campus Smart ID University RFID badge library",
      {
        has_identity: true,
        full_name: "Ananya Sharma",
        roll_or_id_number: "24CS1084",
        department_hint: "Computer Science & Engineering",
      },
    ),
    // 4. Critical Lost Leather Wallet (preserved for matching test + Panic Mode demo)
    makeItem(
      {
        id: "item-lost-wallet-03",
        report_type: "LOST",
        status: "OPEN",
        zone_id: "MESS_CANTEEN",
        event_timestamp: earlier,
        created_at: earlier,
        reporter_uid: "demo-student-02",
        public_summary: {
          title: "Stitched Brown Leather Bi-Fold Wallet",
          category: "WALLET",
          primary_color: "Brown",
          brand_hint: "Woodland",
          zone_normalized: "MESS_CANTEEN",
          clean_description:
            "Brown leather bi-fold wallet dropped near the Mess & Canteen beverage counter during breakfast.",
        },
        pii_bounding_boxes: [],
        secret_detail_bounding_boxes: [
          { label: "Masked Verification Clue", ymin: 460, xmin: 640, ymax: 660, xmax: 810 },
        ],
        pii_redacted_count: 1,
        urgency: {
          level: "CRITICAL",
          reason: "Wallet likely contains payment cards and personal identification.",
          panic_checklist: [
            "Temporarily freeze debit/credit cards and UPI PIN.",
            "Check Main Gate Security and Mess Counter.",
            "Submit Campus CCTV Request Slip for Mess & Canteen.",
          ],
        },
        image_data_url: WALLET_SVG,
        has_identity_signal: false,
      },
      ["Frayed corner stitching on spine"],
      ["Brass snap button", "2024 Robotics Club sticker inside flap"],
      ["Metro transit card", "Two library receipts"],
      "WALLET Brown Woodland leather bi-fold wallet frayed corner stitching brass snap button 2024 Robotics Club sticker mess canteen",
    ),
    // 5. Lookalike Earbuds Trio #1 — Yellow LED scuff (Central Library)
    makeItem(
      {
        id: "item-found-white-buds-04",
        report_type: "FOUND",
        status: "OPEN",
        zone_id: "CENTRAL_LIBRARY",
        event_timestamp: now,
        created_at: now,
        reporter_uid: "library-volunteer",
        public_summary: {
          title: "White Wireless Earbuds Case (Library)",
          category: "ELECTRONICS",
          primary_color: "White",
          brand_hint: "Apple AirPods",
          zone_normalized: "CENTRAL_LIBRARY",
          clean_description:
            "Glossy white wireless earbuds charging case found on the 3rd floor reading table at Central Library.",
        },
        pii_bounding_boxes: [],
        secret_detail_bounding_boxes: [
          { label: "Masked Verification Clue", ymin: 460, xmin: 640, ymax: 660, xmax: 810 },
        ],
        pii_redacted_count: 1,
        urgency: {
          level: "STANDARD",
          reason: "Personal audio device awaiting blind micro-defect verification.",
          panic_checklist: ["Check Bluetooth pairing history.", "Submit serial proof if needed."],
        },
        image_data_url: EARBUDS_WHITE_SVG,
        has_identity_signal: false,
      },
      ["Yellow highlighter scuff beside the front LED indicator"],
      ["Tiny hairline crack on magnetic lid rim"],
      ["Both white earbuds present"],
      "ELECTRONICS White Apple AirPods glossy wireless earbuds case yellow LED scuff library",
    ),
    // 6. Lookalike Earbuds Trio #2 — Faded blue star sticker inside lid (Lecture Hall 2)
    makeItem(
      {
        id: "item-found-white-buds-05",
        report_type: "FOUND",
        status: "OPEN",
        zone_id: "LECTURE_HALL_2",
        event_timestamp: now,
        created_at: now,
        reporter_uid: "lh2-ta",
        public_summary: {
          title: "White Wireless Earbuds Case (LH-2)",
          category: "ELECTRONICS",
          primary_color: "White",
          brand_hint: "Apple AirPods",
          zone_normalized: "LECTURE_HALL_2",
          clean_description:
            "White compact wireless earbuds charging case picked up near row C in Lecture Hall 2.",
        },
        pii_bounding_boxes: [],
        secret_detail_bounding_boxes: [
          { label: "Masked Verification Clue", ymin: 460, xmin: 640, ymax: 660, xmax: 810 },
        ],
        pii_redacted_count: 1,
        urgency: {
          level: "STANDARD",
          reason: "Personal audio device awaiting blind micro-defect verification.",
          panic_checklist: ["Keep original box serial ready."],
        },
        image_data_url: EARBUDS_WHITE_SVG,
        has_identity_signal: false,
      },
      ["Light abrasion on base hinge"],
      ["Faded blue star sticker affixed inside the upper lid"],
      ["Right earbud seated, left slightly loose"],
      "ELECTRONICS White Apple AirPods wireless earbuds case faded blue star sticker inside lid lecture hall 2",
    ),
    // 7. Lookalike Earbuds Trio #3 — Missing left silicone tip (Academic Guard Desk)
    makeItem(
      {
        id: "item-found-white-buds-06",
        report_type: "FOUND",
        status: "OPEN",
        zone_id: "ACADEMIC_GUARD_DESK",
        event_timestamp: now,
        created_at: now,
        reporter_uid: "guard-desk-staff",
        public_summary: {
          title: "White Wireless Earbuds Case (Guard Desk)",
          category: "ELECTRONICS",
          primary_color: "White",
          brand_hint: "Apple AirPods Pro",
          zone_normalized: "ACADEMIC_GUARD_DESK",
          clean_description:
            "White wireless noise-canceling earbuds case handed in at Academic Guard Desk.",
        },
        pii_bounding_boxes: [],
        secret_detail_bounding_boxes: [
          { label: "Masked Verification Clue", ymin: 460, xmin: 640, ymax: 660, xmax: 810 },
        ],
        pii_redacted_count: 1,
        urgency: {
          level: "STANDARD",
          reason: "Personal audio device awaiting blind micro-defect verification.",
          panic_checklist: ["Describe missing ear tip or case blemish."],
        },
        image_data_url: EARBUDS_WHITE_SVG,
        has_identity_signal: false,
      },
      ["Slight matte rub mark on rear pairing button"],
      ["Missing left silicone ear tip"],
      ["Left earbud without silicone tip, right earbud intact"],
      "ELECTRONICS White Apple AirPods Pro wireless earbuds case missing left silicone tip academic guard desk",
    ),
    // 8. Labeled Student ID Card (Aarav Sharma, 2024CS042)
    makeItem(
      {
        id: "item-found-id-aarav-07",
        report_type: "FOUND",
        status: "VERIFIED",
        zone_id: "MAIN_GATE_SECURITY",
        event_timestamp: now,
        created_at: now,
        reporter_uid: "main-gate-guard",
        public_summary: {
          title: "University Smart ID Card (OCR Auto-Matched)",
          category: "ID_CARD",
          primary_color: "Blue & White",
          brand_hint: "Campus RFID",
          zone_normalized: "MAIN_GATE_SECURITY",
          clean_description:
            "Smart ID badge turned in at Main Gate Security. PII bounding boxes automatically masked and owner alerted proactively.",
        },
        pii_bounding_boxes: [
          { label: "Student Name & Roll Number", ymin: 360, xmin: 380, ymax: 710, xmax: 830 },
          { label: "Student Photo", ymin: 360, xmin: 185, ymax: 685, xmax: 375 },
        ],
        pii_redacted_count: 2,
        urgency: {
          level: "CRITICAL",
          reason: "Proactive OCR matched campus_directory for immediate owner recovery.",
          panic_checklist: ["Proceed directly to Main Gate Security with backup verification."],
        },
        image_data_url: ID_CARD_SVG,
        has_identity_signal: true,
      },
      ["Minor scuff over magnetic stripe"],
      ["Blue nylon lanyard clip"],
      ["RFID chip", "Department barcode"],
      "ID_CARD Blue White University Smart ID Card Main Gate Security",
      {
        has_identity: true,
        full_name: "Aarav Sharma",
        roll_or_id_number: "2024CS042",
        department_hint: "Computer Science",
      },
    ),
    // 9. 8-Day Aging Casio Calculator (for /admin Aging Lockers & Simulate +7 Days)
    makeItem(
      {
        id: "item-found-casio-aging-08",
        report_type: "FOUND",
        status: "OPEN",
        zone_id: "LECTURE_HALL_2",
        event_timestamp: eightDaysAgo,
        created_at: eightDaysAgo,
        reporter_uid: "lh2-janitor",
        public_summary: {
          title: "Black Casio fx-991EX Scientific Calculator",
          category: "ELECTRONICS",
          primary_color: "Black",
          brand_hint: "Casio",
          zone_normalized: "LECTURE_HALL_2",
          clean_description:
            "Black scientific calculator found under desk 14 in Lecture Hall 2 over 8 days ago.",
        },
        pii_bounding_boxes: [],
        secret_detail_bounding_boxes: [
          { label: "Masked Verification Clue", ymin: 460, xmin: 640, ymax: 660, xmax: 810 },
        ],
        pii_redacted_count: 1,
        urgency: {
          level: "STANDARD",
          reason: "Unclaimed academic electronics eligible for 7-day hostel digest escalation.",
          panic_checklist: ["Check Academic Guard Desk unclaimed drawer."],
        },
        image_data_url: CALC_SVG,
        has_identity_signal: false,
      },
      ["Diagonal scratch on the sliding protective back cover"],
      ["Faded silver sharpie dot on battery door"],
      ["Solar panel intact", "Slide cover included"],
      "ELECTRONICS Black Casio fx-991EX scientific calculator scratch back cover lecture hall 2",
    ),
    // 10. Blue HydroFlask (Mess & Canteen)
    makeItem(
      {
        id: "item-found-flask-09",
        report_type: "FOUND",
        status: "OPEN",
        zone_id: "MESS_CANTEEN",
        event_timestamp: now,
        created_at: now,
        reporter_uid: "mess-staff",
        public_summary: {
          title: "Blue Insulated Water Flask",
          category: "ACCESSORIES",
          primary_color: "Blue",
          brand_hint: "HydroFlask",
          zone_normalized: "MESS_CANTEEN",
          clean_description:
            "Blue stainless insulated water bottle left near Mess & Canteen counter.",
        },
        pii_bounding_boxes: [],
        secret_detail_bounding_boxes: [
          { label: "Masked Verification Clue", ymin: 460, xmin: 640, ymax: 660, xmax: 810 },
        ],
        pii_redacted_count: 1,
        urgency: {
          level: "STANDARD",
          reason: "Everyday personal accessory.",
          panic_checklist: ["Describe stickers or lid damage."],
        },
        image_data_url: BOTTLE_SVG,
        has_identity_signal: false,
      },
      ["Small dent along bottom rim"],
      ["Green mountain sticker near base"],
      ["Black wide-mouth loop cap"],
      "ACCESSORIES Blue HydroFlask water bottle flask green mountain sticker mess canteen",
    ),
    // 11. Hostel Block A Keys
    makeItem(
      {
        id: "item-found-keys-10",
        report_type: "FOUND",
        status: "OPEN",
        zone_id: "HOSTEL_BLOCK_A",
        event_timestamp: now,
        created_at: now,
        reporter_uid: "hostel-warden",
        public_summary: {
          title: "Brass Keychain with Two Silver Keys",
          category: "KEYS",
          primary_color: "Silver",
          brand_hint: "Godrej",
          zone_normalized: "HOSTEL_BLOCK_A",
          clean_description:
            "Keyring with two silver door keys found on Hostel Block A ground floor staircase.",
        },
        pii_bounding_boxes: [],
        secret_detail_bounding_boxes: [
          { label: "Masked Verification Clue", ymin: 460, xmin: 640, ymax: 660, xmax: 810 },
        ],
        pii_redacted_count: 1,
        urgency: {
          level: "CRITICAL",
          reason: "Dormitory room keys carry immediate housing access risk.",
          panic_checklist: ["Verify room key tag with Hostel Block A warden desk."],
        },
        image_data_url: KEYS_SVG,
        has_identity_signal: false,
      },
      ["Bent split ring on larger key"],
      ["Orange paracord knot fob"],
      ["2 silver keys", "1 brass locker key"],
      "KEYS Silver Godrej hostel keys orange paracord hostel block A",
    ),
    // 12. Lost Dell USB-C Laptop Charger
    makeItem(
      {
        id: "item-lost-charger-11",
        report_type: "LOST",
        status: "OPEN",
        zone_id: "STUDENT_ACTIVITY_CENTER",
        event_timestamp: earlier,
        created_at: earlier,
        reporter_uid: "demo-student-03",
        public_summary: {
          title: "Black 65W USB-C Laptop Adapter",
          category: "ELECTRONICS",
          primary_color: "Black",
          brand_hint: "Dell",
          zone_normalized: "STUDENT_ACTIVITY_CENTER",
          clean_description: "Left 65W USB-C power brick plugged near SAC co-working table.",
        },
        pii_bounding_boxes: [],
        secret_detail_bounding_boxes: [
          { label: "Masked Verification Clue", ymin: 460, xmin: 640, ymax: 660, xmax: 810 },
        ],
        pii_redacted_count: 1,
        urgency: {
          level: "STANDARD",
          reason: "Academic laptop power accessory.",
          panic_checklist: ["Check SAC reception desk and Main Gate Security."],
        },
        image_data_url: null,
        has_identity_signal: false,
      },
      ["White electrical tape wrapped near Type-C plug"],
      ["Blue cable velcro tie"],
      ["3-pin India power cord"],
      "ELECTRONICS Black Dell 65W USB-C laptop charger white tape student activity center",
    ),
    // 13. Found Annotated Engineering Textbook
    makeItem(
      {
        id: "item-found-book-12",
        report_type: "FOUND",
        status: "OPEN",
        zone_id: "CENTRAL_LIBRARY",
        event_timestamp: now,
        created_at: now,
        reporter_uid: "library-volunteer",
        public_summary: {
          title: "Hardcover Algorithms Textbook",
          category: "BOOKS",
          primary_color: "White",
          brand_hint: "MIT Press",
          zone_normalized: "CENTRAL_LIBRARY",
          clean_description:
            "Hardcover algorithms textbook left near Central Library reference shelves.",
        },
        pii_bounding_boxes: [],
        secret_detail_bounding_boxes: [
          { label: "Masked Verification Clue", ymin: 460, xmin: 640, ymax: 660, xmax: 810 },
        ],
        pii_redacted_count: 1,
        urgency: {
          level: "STANDARD",
          reason: "Course textbook.",
          panic_checklist: ["Describe handwritten margin notes or bookmark."],
        },
        image_data_url: null,
        has_identity_signal: false,
      },
      ["Folded corner on chapter 16 page"],
      ["Yellow sticky note tab on Dynamic Programming section"],
      ["Handwritten pencil annotations"],
      "BOOKS White MIT Press algorithms textbook yellow sticky note library",
    ),
    // 14. Lost Rimless Prescription Glasses
    makeItem(
      {
        id: "item-lost-glasses-13",
        report_type: "LOST",
        status: "OPEN",
        zone_id: "LECTURE_HALL_1",
        event_timestamp: earlier,
        created_at: earlier,
        reporter_uid: "demo-student-04",
        public_summary: {
          title: "Grey Hard-Shell Spectacles Case",
          category: "ACCESSORIES",
          primary_color: "Grey",
          brand_hint: "Lenskart",
          zone_normalized: "LECTURE_HALL_1",
          clean_description: "Grey fabric glasses case misplaced after morning seminar in LH-1.",
        },
        pii_bounding_boxes: [],
        secret_detail_bounding_boxes: [
          { label: "Masked Verification Clue", ymin: 460, xmin: 640, ymax: 660, xmax: 810 },
        ],
        pii_redacted_count: 1,
        urgency: {
          level: "STANDARD",
          reason: "Daily vision eyewear.",
          panic_checklist: ["Check LH-1 podium and Academic Guard Desk."],
        },
        image_data_url: null,
        has_identity_signal: false,
      },
      ["Small ink smudge inside felt lining"],
      ["Teal microfiber cleaning cloth inside"],
      ["Thin titanium-frame eyeglasses"],
      "ACCESSORIES Grey Lenskart glasses spectacles case teal cloth lecture hall 1",
    ),
    // 15. Found Navy Canvas Backpack (Main Gate Security)
    makeItem(
      {
        id: "item-found-bag-14",
        report_type: "FOUND",
        status: "OPEN",
        zone_id: "MAIN_GATE_SECURITY",
        event_timestamp: now,
        created_at: now,
        reporter_uid: "main-gate-guard",
        public_summary: {
          title: "Navy Blue Laptop Backpack",
          category: "ACCESSORIES",
          primary_color: "Navy",
          brand_hint: "Wildcraft",
          zone_normalized: "MAIN_GATE_SECURITY",
          clean_description: "Navy blue backpack turned in at Main Gate Security shuttle bay.",
        },
        pii_bounding_boxes: [],
        secret_detail_bounding_boxes: [
          { label: "Masked Verification Clue", ymin: 460, xmin: 640, ymax: 660, xmax: 810 },
        ],
        pii_redacted_count: 1,
        urgency: {
          level: "CRITICAL",
          reason: "Backpack may contain laptop, notebooks, or personal documents.",
          panic_checklist: ["Present ID and describe interior items at Main Gate Security."],
        },
        image_data_url: null,
        has_identity_signal: false,
      },
      ["Broken tooth on small front mesh pocket zipper"],
      ["Enamel astronaut pin on left shoulder strap"],
      ["Graph-paper lab notebook", "Black umbrella"],
      "ACCESSORIES Navy Wildcraft laptop backpack astronaut pin main gate security",
    ),
  ];

  const publicItems = records.map((r) => r.pub);
  const privateEvidence = records.map((r) => r.priv);

  const foundEarbuds = publicItems[0]!;
  const lostEarbuds = publicItems[1]!;
  const foundAaravId = publicItems[7]!;

  const drift = computeDriftScore(lostEarbuds.zone_id, foundEarbuds.zone_id);
  const initialMatch: MatchCandidate = {
    id: "match-demo-01",
    lost_item_id: lostEarbuds.id,
    found_item_id: foundEarbuds.id,
    lost_item: lostEarbuds,
    found_item: foundEarbuds,
    overall_score: 0.91,
    embedding_similarity: 0.87,
    drift_score: drift.score,
    attribute_score: 0.95,
    breakdown: {
      visual_similarity: 0.94,
      semantic_similarity: 0.87,
      drift_score: drift.score,
      time_compatibility: 0.99,
    },
    reasoning: `High micro-defect alignment with ${drift.reason} (91% overall confidence).`,
    drift_path: drift.path,
    drift_reason: drift.reason,
    match_reasons: [
      "Category & color match: ELECTRONICS (Black, Sony)",
      `Spatial campus drift plausibility: ${drift.reason}`,
      "High multimodal semantic alignment",
    ],
    created_at: now,
  };

  // Pre-populated Gray-Zone Escalated Claim (score 68%) for /admin
  const escalatedClaim: VerificationSession = {
    id: "verify-gray-zone-68",
    found_item_id: "item-found-white-buds-04",
    lost_item_id: null,
    claimant_uid: "student-gray-01",
    status: "ESCALATED_ADMIN",
    confidence_score: 0.68,
    points_score: 68,
    rubric_scores: {
      hidden_visual_details: 28,
      contents_or_accessories: 15,
      time_and_zone_plausibility: 15,
      secondary_proof: 10,
    },
    admin_comparison:
      "Score 68/100: Claimant accurately placed loss at Central Library 3rd floor and provided AppleCare receipt snippet, but described 'blue pen mark' instead of sealed 'yellow highlighter scuff beside LED'. Recommended quick physical pairing test at Guard Desk.",
    turns_count: 1,
    questions_asked: [
      "Describe any subtle scuffs or marks near the charging LED.",
      "What accessories or distinctive flaws are present?",
    ],
    messages: [
      {
        id: "msg-gz-1",
        role: "detective",
        content: "1. Describe any subtle scuffs or marks near the charging LED.",
        timestamp: earlier,
      },
      {
        id: "msg-gz-2",
        role: "claimant",
        content: "Left on 3rd floor Central Library table; has a mark near LED and I have receipt.",
        timestamp: now,
      },
      {
        id: "msg-gz-3",
        role: "detective",
        content: "Partial match (68/100). Escalated to Security Admin for side-by-side review.",
        timestamp: now,
      },
    ],
    created_at: earlier,
    updated_at: now,
  };

  const initialNotifications: NotificationRecord[] = [
    {
      id: "notif-demo-01",
      recipient_uid: "demo-student-01",
      type: "MATCH_FOUND",
      title: "High-Confidence Match Detected (91%)",
      message:
        "A Matte Black Wireless Earbuds Case turned in at Academic Guard Desk matches your Lecture Hall 1 report. Complete blind verification to unlock pickup.",
      related_item_id: foundEarbuds.id,
      match_score: 0.91,
      read: false,
      created_at: now,
    },
    {
      id: "notif-ocr-aarav-02",
      recipient_uid: "student-aarav-2024cs042",
      type: "PROACTIVE_OCR_ALERT",
      title: "Proactive OCR Match: Aarav Sharma (2024CS042)",
      message:
        "Campus directory matched Smart ID 2024CS042 at Main Gate Security without waiting for a Lost report. Pre-verified ticket ready.",
      related_item_id: foundAaravId.id,
      match_score: 0.99,
      read: false,
      created_at: now,
    },
  ];

  const campusDirectory: CampusDirectoryEntry[] = [
    {
      uid: "student-aarav-2024cs042",
      full_name: "Aarav Sharma",
      roll_or_id_number: "2024CS042",
      department: "Computer Science & Engineering",
      email: "aarav.sharma@campus.edu",
    },
    {
      uid: "student-ananya-24cs1084",
      full_name: "Ananya Sharma",
      roll_or_id_number: "24CS1084",
      department: "Computer Science & Engineering",
      email: "ananya.sharma@campus.edu",
    },
    {
      uid: "demo-student-01",
      full_name: "Vishal Kumar",
      roll_or_id_number: "24EC1042",
      department: "Electronics & Communication",
      email: "vishal.k@campus.edu",
    },
    {
      uid: "demo-student-02",
      full_name: "Rohan Verma",
      roll_or_id_number: "24ME1019",
      department: "Mechanical Engineering",
      email: "rohan.v@campus.edu",
    },
  ];

  const agentTraces: AgentTraceEvent[] = [
    {
      id: "trace-seed-01",
      correlation_id: "corr-seed-01",
      agent_name: "ForensicIntakeAgent",
      action: "UNIFIED_VISION_AND_PII_REDACTION",
      summary:
        "Analyzed Aarav Sharma ID Card (2024CS042); masked 2 PII bounding boxes and computed 768-d embedding.",
      duration_ms: 412,
      status: "COMPLETED",
      timestamp: now,
    },
    {
      id: "trace-seed-02",
      correlation_id: "corr-seed-01",
      agent_name: "TriageNotifierAgent",
      action: "PROACTIVE_OCR_DIRECTORY_MATCH",
      summary:
        "Matched 2024CS042 in campus_directory; dispatched PROACTIVE_OCR_ALERT bypassing lost report.",
      duration_ms: 19,
      status: "COMPLETED",
      timestamp: now,
    },
    {
      id: "trace-seed-03",
      correlation_id: "corr-seed-02",
      agent_name: "BlindVerifierAgent",
      action: "GRAY_ZONE_ESCALATION",
      summary:
        "Scored Central Library White Earbuds claim at 68/100; routed to Security Admin queue.",
      duration_ms: 285,
      status: "FLAGGED",
      timestamp: now,
    },
  ];

  return {
    publicItems,
    privateEvidence,
    matches: [initialMatch],
    notifications: initialNotifications,
    campusDirectory,
    verifications: [escalatedClaim],
    agentTraces,
  };
}
