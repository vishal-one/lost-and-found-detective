"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { BrainCircuit, Menu, UserCheck, X } from "lucide-react";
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
}

interface UserSessionContextValue {
  user: ActiveUserProfile;
  firebaseWebEnabled: boolean;
}

const UserSessionContext = createContext<UserSessionContextValue>({
  user: DEMO_USER_PROFILE,
  firebaseWebEnabled: false,
});

/**
 * Returns the active signed-in Firebase user (or deterministic Demo Campus User when unauthenticated).
 */
export function useActiveUser(): UserSessionContextValue {
  return useContext(UserSessionContext);
}

interface AppShellProps {
  children: ReactNode;
  externalTraces?: AgentTraceEvent[];
}

const NAV_LINKS = [
  { href: "/", label: "Report" },
  { href: "/matches", label: "Matches" },
  { href: "/explore", label: "Explore" },
  { href: "/quick-log", label: "Guard Desk" },
  { href: "/admin", label: "Admin" },
] as const;

function TraceBackMark() {
  return (
    <svg
      width="28"
      height="28"
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect width="28" height="28" rx="8" fill="#4F46E5" />
      <path
        d="M8 9.5H20M14 9.5V19.5M10.5 16L14 19.5L17.5 16"
        stroke="#FFFFFF"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Single-row sticky shell (`h-16`) for TraceBack.
 * Fetches `/api/traces` lazily only when the Agent Brain Drawer is opened or Refresh is clicked.
 */
export function AppShell({ children, externalTraces }: AppShellProps) {
  const pathname = usePathname();
  const [user, setUser] = useState<ActiveUserProfile>(DEMO_USER_PROFILE);
  const [firebaseWebEnabled, setFirebaseWebEnabled] = useState<boolean>(false);
  const [health, setHealth] = useState<HealthPayload | null>(null);
  const [traces, setTraces] = useState<AgentTraceEvent[]>([]);
  const [loadingTraces, setLoadingTraces] = useState<boolean>(false);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string>("");

  const loadHealthOnce = useCallback(async () => {
    try {
      const hRes = await fetch("/api/health", { cache: "no-store" });
      if (hRes.ok) {
        setHealth((await hRes.json()) as HealthPayload);
      }
    } catch {
      // Safe fallback in offline test runs
    }
  }, []);

  const fetchTracesOnDemand = useCallback(async () => {
    setLoadingTraces(true);
    try {
      const tRes = await fetch("/api/traces", { cache: "no-store" });
      if (tRes.ok) {
        const tData = await tRes.json();
        setTraces((tData.traces ?? []) as AgentTraceEvent[]);
      }
    } catch {
      // Ignore transient network errors
    } finally {
      setLoadingTraces(false);
    }
  }, []);

  useEffect(() => {
    setFirebaseWebEnabled(isFirebaseWebConfigured());
    const unsub = subscribeToUserSession(setUser);
    void loadHealthOnce();

    const handleOpenBrain = () => {
      setDrawerOpen(true);
      void fetchTracesOnDemand();
    };
    window.addEventListener("traceback:open-agent-brain", handleOpenBrain);

    return () => {
      unsub();
      window.removeEventListener("traceback:open-agent-brain", handleOpenBrain);
    };
  }, [fetchTracesOnDemand, loadHealthOnce]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileMenuOpen]);

  async function handleSignIn() {
    setAuthError("");
    try {
      const profile = await signInWithCampusGoogle();
      setUser(profile);
      setMobileMenuOpen(false);
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : "Google Sign-In was cancelled or blocked.",
      );
    }
  }

  async function handleSignOut() {
    setAuthError("");
    try {
      await signOutCampusSession();
      setMobileMenuOpen(false);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Could not sign out.");
    }
  }

  const mergedTraces =
    externalTraces && externalTraces.length > 0
      ? [...externalTraces, ...traces.filter((t) => !externalTraces.some((e) => e.id === t.id))]
      : traces;

  const statusTooltip = health
    ? `${health.services.gemini ? "Gemini Live" : "Demo AI"} · ${
        health.mode === "firebase" ? "Firebase Firestore" : "Instant Demo Store"
      }`
    : "Checking backend health";

  return (
    <UserSessionContext.Provider value={{ user, firebaseWebEnabled }}>
      <div className="min-h-screen flex flex-col bg-[#09090B] text-zinc-100">
        <header className="no-print sticky top-0 z-40 h-16 bg-[#09090B]/90 backdrop-blur-md border-b border-white/10">
          <div className="max-w-7xl mx-auto h-full px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-4">
            {/* Left: Brand Mark */}
            <Link
              href="/"
              className="inline-flex items-center gap-2 shrink-0 focus-visible:ring-2 focus-visible:ring-indigo-400 rounded-lg"
            >
              <TraceBackMark />
              <span className="text-base font-bold tracking-tight text-white">TraceBack</span>
            </Link>

            {/* Center: Single-row segmented pill navigation */}
            <nav
              aria-label="Primary"
              className="hidden lg:flex items-center gap-1 p-1 rounded-full bg-[#111114] border border-white/10"
            >
              {NAV_LINKS.map((link) => {
                const active =
                  link.href === "/" ? pathname === "/" : pathname?.startsWith(link.href);
                return (
                  <Link
                    key={link.href}
                    href={link.href}
                    aria-current={active ? "page" : undefined}
                    className={`px-3.5 py-1.5 rounded-full text-sm font-medium whitespace-nowrap transition focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                      active
                        ? "bg-indigo-600 text-white shadow-sm"
                        : "text-zinc-300 hover:text-white hover:bg-white/5"
                    }`}
                  >
                    {link.label}
                  </Link>
                );
              })}
            </nav>

            {/* Right: Compact Agent Brain + Live Status Dot + Profile + Mobile Menu */}
            <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
              <span
                title={statusTooltip}
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#111114] border border-white/10 text-xs font-medium text-zinc-300"
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    health
                      ? health.services.gemini
                        ? "bg-emerald-400"
                        : "bg-indigo-400"
                      : "bg-zinc-500"
                  }`}
                  aria-hidden="true"
                />
                <span className="sr-only">Backend status: {statusTooltip} — </span>
                <span>{health ? (health.services.gemini ? "Live" : "Demo") : "Ready"}</span>
              </span>

              <button
                type="button"
                aria-expanded={drawerOpen}
                aria-controls="agent-brain-drawer"
                onClick={() => {
                  const next = !drawerOpen;
                  setDrawerOpen(next);
                  if (next) {
                    void fetchTracesOnDemand();
                  }
                }}
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 min-h-[38px] sm:min-h-0 rounded-lg bg-[#111114] hover:bg-white/10 text-zinc-100 text-xs font-semibold border border-white/10 whitespace-nowrap transition focus-visible:ring-2 focus-visible:ring-indigo-400"
              >
                <span className="relative flex h-2 w-2" aria-hidden="true">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-400" />
                </span>
                <BrainCircuit
                  className="w-3.5 h-3.5 text-indigo-400 hidden sm:block"
                  aria-hidden="true"
                />
                <span>Agent Brain</span>
                {mergedTraces.length > 0 ? (
                  <span className="hidden sm:inline font-mono text-[11px] px-1.5 rounded bg-white/10 text-zinc-200 tabular-nums">
                    {mergedTraces.length}
                  </span>
                ) : null}
              </button>

              {firebaseWebEnabled ? (
                user.mode === "firebase" ? (
                  <button
                    type="button"
                    onClick={() => void handleSignOut()}
                    title={`Signed in as ${user.displayName}`}
                    className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-zinc-200 border border-white/10 text-xs font-medium transition focus-visible:ring-2 focus-visible:ring-indigo-400"
                  >
                    <UserCheck className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                    <span>Sign out</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleSignIn()}
                    className="hidden sm:inline-flex px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition focus-visible:ring-2 focus-visible:ring-indigo-400"
                  >
                    Sign In
                  </button>
                )
              ) : (
                <span className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 text-xs font-medium text-zinc-200">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                  {user.displayName}
                </span>
              )}

              <button
                type="button"
                aria-expanded={mobileMenuOpen}
                aria-controls="mobile-nav-drawer"
                aria-label={mobileMenuOpen ? "Close navigation menu" : "Open navigation menu"}
                onClick={() => setMobileMenuOpen((p) => !p)}
                className="lg:hidden p-2.5 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg bg-[#111114] border border-white/10 text-zinc-200 hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-indigo-400"
              >
                {mobileMenuOpen ? (
                  <X className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Menu className="w-4 h-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          {/* Mobile / Tablet Drawer Navigation */}
          {mobileMenuOpen ? (
            <nav
              id="mobile-nav-drawer"
              aria-label="Mobile navigation"
              className="lg:hidden bg-[#111114] border-b border-white/10 px-4 py-3 flex flex-col gap-2 shadow-xl"
            >
              {NAV_LINKS.map((link) => {
                const active =
                  link.href === "/" ? pathname === "/" : pathname?.startsWith(link.href);
                return (
                  <Link
                    key={link.href}
                    href={link.href}
                    onClick={() => setMobileMenuOpen(false)}
                    aria-current={active ? "page" : undefined}
                    className={`px-3 py-2.5 rounded-lg text-sm font-medium ${
                      active ? "bg-indigo-600 text-white" : "text-zinc-200 hover:bg-white/5"
                    }`}
                  >
                    {link.label}
                  </Link>
                );
              })}

              <div className="pt-2 mt-1 border-t border-white/10 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs text-zinc-300">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      health?.services.gemini ? "bg-emerald-400" : "bg-indigo-400"
                    }`}
                    aria-hidden="true"
                  />
                  <span>{statusTooltip}</span>
                </span>

                {firebaseWebEnabled ? (
                  user.mode === "firebase" ? (
                    <button
                      type="button"
                      onClick={() => void handleSignOut()}
                      className="px-3 py-2 rounded-lg bg-white/5 text-zinc-200 border border-white/10 text-xs font-medium"
                    >
                      Sign out ({user.displayName})
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleSignIn()}
                      className="px-3 py-2 rounded-lg bg-indigo-600 text-white text-xs font-semibold"
                    >
                      Sign In
                    </button>
                  )
                ) : (
                  <span className="text-xs text-zinc-300">{user.displayName}</span>
                )}
              </div>
            </nav>
          ) : null}
        </header>

        {authError ? (
          <div className="no-print max-w-7xl mx-auto w-full px-4 sm:px-6 pt-3">
            <p
              role="alert"
              className="rounded-xl bg-rose-500/15 border border-rose-500/30 px-4 py-2 text-xs text-rose-200 flex items-center justify-between gap-2"
            >
              <span>{authError}</span>
              <button
                type="button"
                onClick={() => setAuthError("")}
                className="text-rose-100 underline font-medium"
              >
                Dismiss
              </button>
            </p>
          </div>
        ) : null}

        <main id="main-content" className="flex-1 obsidian-spotlight">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8">{children}</div>
        </main>

        <footer className="no-print bg-[#09090B] border-t border-white/10 text-zinc-400 py-6 px-4 sm:px-6 mt-10">
          <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs">
            <p className="font-medium text-zinc-300">TraceBack · Intelligent Campus Recovery</p>
            <p>
              Privacy-Shielded Vision Intake · Autonomous Spatial Matching · Blind Ownership
              Verification
            </p>
          </div>
        </footer>

        <LiveAgentTrace
          open={drawerOpen}
          traces={mergedTraces}
          loading={loadingTraces}
          onClose={() => setDrawerOpen(false)}
          onRefresh={() => void fetchTracesOnDemand()}
        />
      </div>
    </UserSessionContext.Provider>
  );
}
