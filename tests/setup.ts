import "@testing-library/jest-dom/vitest";

// Force deterministic offline demo mode across all unit and integration tests
delete process.env.GEMINI_API_KEY;
delete process.env.FIREBASE_PROJECT_ID;
delete process.env.FIREBASE_CLIENT_EMAIL;
delete process.env.FIREBASE_PRIVATE_KEY;
process.env.DEMO_MODE = "true";
