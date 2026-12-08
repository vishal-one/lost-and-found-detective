# The Lost & Found Detective (PS 01)

**PromptWars × NIAT_KKH** — A multi-agent multimodal AI campus Lost & Found recovery system built with **Next.js App Router**, **TypeScript (`strict: true`)**, **`@google/genai`**, and **Firebase**.

---

## Problem Statement Alignment (PS 01: The Lost & Found Detective)

- **Frictionless Multimodal Intake (`/`, `/quick-log`)**: Supports photo drag-and-drop (client-side `< 600 KB` WebP compression), Web Speech API voice dictation, English/Hinglish/regional text, and 1-click **WhatsApp Chaos Import**.
- **Autonomous Spatial & Semantic Matching (`/explore`)**: Correlates `LOST` and `FOUND` reports across campus walking graphs (`src/services/campusGraph.ts`), hard causality bounds, intake embeddings, and pairwise micro-defect comparisons.
- **Spoiler-Free Blind Ownership Verification (`/verify/[id]`)**: Shields `hidden_fingerprint` micro-defects and OCR identities in `items_private`, questioning claimants through a 100-point adaptive rubric with a Secondary Proof escape hatch and anti-scam guard.
- **Proactive Notifications & Triage**: Triggers zero-report **Proactive OCR Alerts** via `campus_directory`, generates **Campus CCTV Request Slips** (`PanicModeDrawer`) for `CRITICAL` losses, and emits copyable **WhatsApp Match Cards**.
- **Coordinated Recovery Handoff (`/verify/[id]`, `/admin`)**: Issues QR passes + SHA-256-hashed 4-digit OTPs at mutual safe checkpoints, awards `+50 Campus Karma` on handover, and runs 7-day aging escalations.

---

## 5-Agent Architecture Diagram & Workflow

```mermaid
flowchart LR
    U["User / Guard Photo + Text"] --> C["Client WebP Compressor (< 600 KB)"]
    C --> A1["Agent 1: ForensicIntakeAgent<br/>(1 Unified Gemini Vision Call + sharp PII Mask + 768-d Embedding)"]
    A1 -->|"Public Summary + Masked Image"| PUB[("items (Public)")]
    A1 -->|"Hidden Micro-Defects + OCR + Raw"| PRIV[("items_private (Sealed)")]
    A1 --> A2["Agent 2: SpatioTemporalMatcherAgent<br/>(Causality Filter + 40/25/20/15 Score + Top-5 Micro-Defect Check)"]
    A2 --> A4["Agent 4: TriageNotifierAgent<br/>(OCR Directory Alert + CCTV Slip + Match Cards)"]
    A4 -->|"Claimant Enters"| A3["Agent 3: BlindVerifierAgent<br/>(Open-Ended Questions + 100-pt Rubric + Anti-Scam Guard)"]
    A3 -->|"55-79 pts / Flagged"| ADM["Security Admin Center (/admin)"]
    A3 -->|"80-100 pts VERIFIED"| A5["Agent 5: RecoveryCoordinatorAgent<br/>(Safe Checkpoint + SHA-256 OTP + QR + +50 Karma)"]
    A1 & A2 & A3 & A4 & A5 --> TR[("agent_traces -> Live Agent Brain Drawer")]
```

---

## Google Services Used

- **`@google/genai`**:
  - **Structured Vision Intake & Agent Reasoning**: `gemini-4-hydrogen` via `client.interactions.create()` (`response_format` JSON Schema + Zod validation). One unified Vision pass per intake extracts `public_summary`, `hidden_fingerprint`, `extracted_identity`, `pii_bounding_boxes`, and `urgency`.
  - **Multimodal Embeddings**: `gemini-embedding-2` via `client.models.embedContent()` (`outputDimensionality: 768`), computed once at intake and reused for semantic search (`GET /api/items?q=...`) and matching.
- **Firebase (Spark Free Tier)**:
  - **Firebase Auth (`src/lib/firebase/client.ts`)**: Optional Google Sign-In with seamless Instant Demo Session fallback.
  - **Cloud Firestore & Storage (`src/services/store.ts`)**: Isolates `items` from `items_private`, `verifications`, `handoffs`, `notifications`, `campus_directory`, and `agent_traces`, falling back automatically to a deterministic seeded in-memory store (`DEMO_MODE=true`) when credentials are omitted.

---

## Security & Privacy Controls

- **Auto-PII Redaction Shield (`src/services/piiRedactor.ts`)**: Clamps normalized `0..1000` Gemini bounding boxes (`clampBoundingBox`) and composites dark-slate frosted redaction bars via `sharp` (`redactImagePii`) before saving public thumbnails.
- **Strict Public/Private Separation**: Public APIs (`GET /api/items`, `GET /api/items/[id]`, `GET /api/matches`) strip all `hidden_fingerprint`, `extracted_identity`, and vector fields.
- **Zod Validation (`src/schemas/detective.ts`)**: Validates every payload, MIME allowlist (`image/jpeg`, `image/png`, `image/webp`), max decoded size (`4 MB`), chat length (`<= 25,000` chars), and 4-digit OTPs (`/^\d{4}$/`).
- **Server-Only Secrets & Rate Limiting (`src/services/rateLimit.ts`)**: `GEMINI_API_KEY` and Firebase Admin credentials never use `NEXT_PUBLIC_`. Sliding-window IP/session rate limiting protects AI routes with HTTP `429` + `Retry-After`.

---

## Accessibility Highlights (WCAG 2.1 AA)

- Keyboard-accessible **"Skip to main content"** link (`<a href="#main-content">`) in `src/app/layout.tsx`.
- Semantic HTML5 landmarks (`<header>`, `<nav aria-label="Primary">`, `<main id="main-content">`, `<section>`, `<footer>`) and strict `h1 -> h2 -> h3` heading hierarchy.
- Native `<button>` and `<Link>` controls only, `focus-visible:ring-2 focus-visible:ring-amber-400` focus indicators, explicit `<label htmlFor>` associations, `aria-live="polite"` regions for dynamic traces/chat/alerts, and `>= 4.5:1` dark-slate/amber/emerald contrast.

---

## Local Setup, Environment Variables & Running Tests

### 1. Configure Environment

```bash
cp .env.example .env.local
```

Key variables in `.env.example`:

- **Server-only**: `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_EMBEDDING_MODEL`, `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `FIREBASE_STORAGE_BUCKET`, `DEMO_MODE=true`, `AI_RATE_LIMIT_MAX`, `AI_RATE_LIMIT_WINDOW_MS`.
- **Public client (optional Firebase Web Auth)**: `NEXT_PUBLIC_FIREBASE_API_KEY`, `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`, `NEXT_PUBLIC_FIREBASE_PROJECT_ID`, `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET`, `NEXT_PUBLIC_FIREBASE_APP_ID`.

### 2. Install & Run

```bash
npm install
npm run dev
```

### 3. Run Tests & Compliance Checks

```bash
npm test            # Vitest deterministic unit & integration suite (offline, mocked Gemini/Firebase)
npm run lint        # ESLint check
npm run typecheck   # Strict TypeScript (tsc --noEmit)
npm run format:check
npm run build       # Next.js production build
```
