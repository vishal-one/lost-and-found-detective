import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono, Plus_Jakarta_Sans } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-jakarta",
  display: "swap",
});

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "TraceBack — Intelligent Campus Recovery",
  description:
    "Intelligent Campus Recovery powered by multimodal AI vision intake, automatic PII redaction, spatial drift matching, and spoiler-free blind verification.",
};

export const viewport: Viewport = {
  themeColor: "#09090B",
};

/**
 * Root App Router layout loading Plus Jakarta Sans, Inter, and JetBrains Mono
 * over a deep obsidian canvas with dark color-scheme and a skip-to-content link.
 */
export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html
      lang="en"
      style={{ colorScheme: "dark" }}
      className={`${jakarta.variable} ${inter.variable} ${jetbrainsMono.variable}`}
    >
      <body className="min-h-screen antialiased bg-[#09090B] text-zinc-50 overflow-x-hidden">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:px-4 focus:py-2.5 focus:rounded-lg focus:bg-indigo-600 focus:text-white focus:font-semibold"
        >
          Skip to main content
        </a>
        {children}
      </body>
    </html>
  );
}
