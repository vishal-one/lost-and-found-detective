import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "The Lost & Found Detective | PromptWars × NIAT_KKH",
  description:
    "Multi-agent campus Lost & Found recovery platform powered by @google/genai, Firebase, PII auto-redaction, spatial drift matching, and blind verification.",
};

/**
 * Root App Router layout with WCAG 2.1 AA dark-slate investigative palette
 * and keyboard-accessible skip-to-content link.
 */
export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased bg-slate-950 text-slate-100">
        <a href="#main-content" className="skip-link">
          Skip to main content
        </a>
        {children}
      </body>
    </html>
  );
}
