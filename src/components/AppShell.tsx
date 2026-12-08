"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { BrainCircuit, ShieldCheck, Sparkles, UserCheck } from "lucide-react";
import { LiveAgentTrace } from "@/components/LiveAgentTrace";
import {
  DEMO_USER_PROFILE,
  isFirebaseWebConfigured,
  signInWithCampusGoogle,
  signOutCampusSession,
  subscribeToUserSession,
  type ActiveUserProfile,
} from "@/lib/firebase/client";
import type { AgentTraceEvent } from "@/schemas/detective";

interface HealthPayload {
  mode: "firebase" | "demo";
  services: { gemini: boolean; firebase: boolean };
  gemini_model?: string;
}

interface AppShellProps {
  children: ReactNode;
  externalTraces?: AgentTraceEvent[];
}

const NAV_LINKS = [
  { href: "/", label: "Intake Hub" },
  { href: "/explore", label: "Explore & Map" },
  { href: "/quick-log", label: "Guard QR Desk" },
  { href: "/admin", label: "Security Admin" },
] as const;

/**
 * Shared WCAG 2.1 AA application shell providing `<header>`, `<nav aria-label="Primary">`,
 * Live Agent Brain drawer toggle, `<main id="main-content">`, and `<footer>`.
 */
export function AppShell({ children, externalTraces }: AppShellProps) {
  const pathname = usePathname();
  const [user, setUser] = useState<ActiveUserProfile>(DEMO_USER_PROFILE);
  const [firebaseWebEnabled, setFirebaseWebEnabled] = useState<boolean>(false);
  const [health, setHealth] = useState<HealthPayload | null>(null);
  const [traces, setTraces] = useState<AgentTraceEvent[]>([]);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);

  const loadHeaderMeta = useCallback(async () => {
    try {
      const [hRes, tRes] = await Promise.all([fetch("/api/health"), fetch("/api/traces")]);
      if (hRes.ok) {
        setHealth((await hRes.json()) as HealthPayload);
      }
      if (tRes.ok) {
        const tData = await tRes.json();
        setTraces((tData.traces ?? []) as AgentTraceEvent[]);
      }
    } catch {
      // Keep UI responsive in offline test renders
    }
  }, []);

  useEffect(() => {
    setFirebaseWebEnabled(isFirebaseWebConfigured());
    const unsub = subscribeToUserSession(setUser);
    void loadHeaderMeta();
    return () => unsub();
  }, [loadHeaderMeta]);

  const mergedTraces =
    externalTraces && externalTraces.length > 0
      ? [...externalTraces, ...traces.filter((t) => !externalTraces.some((e) => e.id === t.id))]
      : traces;

  return (
    <div className="min-h-screen flex flex-col bg-slate-950 text-slate-100">
      <header className="bg-slate-900 border-b border-slate-800 sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3.5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-amber-400 text-slate-950" aria-hidden="true">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-amber-300">
                PromptWars × NIAT_KKH • PS 01
              </p>
              <h1 className="text-lg sm:text-xl font-extrabold text-white">
                The Lost &amp; Found Detective
              </h1>
            </div>
          </div>

          <nav aria-label="Primary" className="flex flex-wrap items-center gap-2">
            {NAV_LINKS.map((link) => {
              const active = link.href === "/" ? pathname === "/" : pathname?.startsWith(link.href);
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  aria-current={active ? "page" : undefined}
                  className={`px-3 py-1.5 rounded-lg text-sm font-semibold border transition focus-visible:ring-2 focus-visible:ring-amber-400 ${
                    active
                      ? "bg-amber-400 text-slate-950 border-amber-300"
                      : "bg-slate-800 text-slate-100 border-slate-700 hover:bg-slate-700"
                  }`}
                >
                  {link.label}
                </Link>
              );
            })}

            <button
              type="button"
              aria-expanded={drawerOpen}
              aria-controls="agent-brain-drawer"
              onClick={() => {
                setDrawerOpen((prev) => !prev);
                void loadHeaderMeta();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-sm font-bold border border-emerald-500 focus-visible:ring-2 focus-visible:ring-amber-400"
            >
              <BrainCircuit className="w-4 h-4" aria-hidden="true" />
              <span>Agent Brain ({mergedTraces.length})</span>
            </button>
          </nav>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-800 text-slate-100 border border-slate-700 font-semibold">
              <Sparkles className="w-3.5 h-3.5 text-amber-300" aria-hidden="true" />
              {health?.services.gemini ? "Gemini Live" : "Demo AI Fallback"}
            </span>
            <span className="px-2.5 py-1 rounded-full bg-slate-800 text-slate-100 border border-slate-700 font-semibold">
              {health?.mode === "firebase" ? "Firebase Live" : "Instant Demo Store"}
            </span>

            {firebaseWebEnabled ? (
              user.mode === "firebase" ? (
                <button
                  type="button"
                  onClick={() => void signOutCampusSession()}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white border border-slate-600 font-semibold focus-visible:ring-2 focus-visible:ring-amber-400"
                >
                  <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Sign out</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void signInWithCampusGoogle().then(setUser)}
                  className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white font-bold focus-visible:ring-2 focus-visible:ring-amber-400"
                >
                  Google Sign-In
                </button>
              )
            ) : (
              <span className="px-2.5 py-1 rounded-full bg-emerald-900 text-emerald-100 border border-emerald-700 font-semibold">
                {user.displayName}
              </span>
            )}
          </div>
        </div>
      </header>

      <main id="main-content" className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6">
        {children}
      </main>

      <footer className="bg-slate-900 border-t border-slate-800 text-slate-300 py-5 px-4 sm:px-6 mt-8">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs">
          <p className="font-semibold text-slate-100">
            The Lost &amp; Found Detective (PS 01) • Multi-Agent Gemini + Firebase Architecture
          </p>
          <p>WCAG 2.1 AA Accessible • &lt;600 KB Client WebP • Spoiler-Free Blind Verification</p>
        </div>
      </footer>

      <LiveAgentTrace
        open={drawerOpen}
        traces={mergedTraces}
        onClose={() => setDrawerOpen(false)}
        onRefresh={() => void loadHeaderMeta()}
      />
    </div>
  );
}
