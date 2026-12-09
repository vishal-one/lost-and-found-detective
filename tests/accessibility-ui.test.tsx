import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SecurityAdminPage from "@/app/admin/page";
import ExplorePage from "@/app/explore/page";
import MatchesBoardPage from "@/app/matches/page";
import HomePage from "@/app/page";
import { buildDemoSeed } from "@/data/demoSeed";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ id: "item-found-earbuds-01" }),
  useRouter: () => ({ push: vi.fn() }),
}));

describe("WCAG 2.1 AA Accessibility, TraceBack Branding & Zero-Lag Loading", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    const seed = buildDemoSeed();
    fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/health")) {
        return new Response(
          JSON.stringify({
            status: "ok",
            mode: "demo",
            services: { gemini: false, firebase: false },
          }),
          { status: 200 },
        );
      }
      if (url.includes("/api/items")) {
        return new Response(JSON.stringify({ items: seed.publicItems }), { status: 200 });
      }
      if (url.includes("/api/matches")) {
        return new Response(JSON.stringify({ matches: seed.matches }), { status: 200 });
      }
      if (url.includes("/api/notifications")) {
        return new Response(
          JSON.stringify({ notifications: seed.notifications, unread_count: 2 }),
          { status: 200 },
        );
      }
      if (url.includes("/api/traces")) {
        return new Response(JSON.stringify({ traces: seed.agentTraces }), { status: 200 });
      }
      if (url.includes("/api/admin/escalations")) {
        return new Response(
          JSON.stringify({
            escalations: seed.verifications,
            flagged_accounts: [],
            aging_items: seed.publicItems.filter((i) => i.id.includes("aging")),
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  it("renders TraceBack brand, semantic landmarks, clean enum labels, and defers /api/traces until drawer opens", async () => {
    const { container } = render(<HomePage />);

    expect(screen.getByRole("banner")).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Primary" })).toBeInTheDocument();
    expect(screen.getByRole("main")).toBeInTheDocument();
    expect(screen.getByRole("contentinfo")).toBeInTheDocument();

    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1).toHaveTextContent("Lost something on campus? Let AI trace it back.");

    const h2s = screen.getAllByRole("heading", { level: 2 });
    expect(h2s.length).toBeGreaterThanOrEqual(4);

    expect(screen.getByLabelText("Campus Zone")).toBeInTheDocument();
    expect(screen.getByLabelText(/Description & Identifying Clues/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Item Photo/i)).toBeInTheDocument();

    const politeRegions = container.querySelectorAll('[aria-live="polite"]');
    expect(politeRegions.length).toBeGreaterThanOrEqual(1);

    await waitFor(() => {
      expect(screen.getByText("Matte Black Wireless Earbuds Case")).toBeInTheDocument();
    });

    // Rebranding checks: no legacy hackathon branding in visible UI
    expect(container.textContent).toContain("TraceBack");
    expect(container.textContent).not.toContain("PromptWars");
    expect(container.textContent).not.toContain("NIAT_KKH");
    expect(container.textContent).not.toContain("The Lost & Found Detective");

    // Clean formatted zone & category labels (no raw SNAKE_CASE enums in visible text)
    expect(container.textContent).toContain("Academic Guard Desk");
    expect(container.textContent).not.toContain("ACADEMIC_GUARD_DESK");
    expect(container.textContent).not.toContain("ID_CARD");

    // Privacy isolation
    expect(container.textContent).not.toContain("Ananya Sharma");
    expect(container.textContent).not.toContain("24CS1084");
    expect(container.textContent).not.toContain("yellow highlighter scuff");

    // Zero eager /api/traces calls on initial load
    const traceCalls = fetchMock.mock.calls.filter(([u]) => String(u).includes("/api/traces"));
    expect(traceCalls.length).toBe(0);

    // Navbar link order: Report | Matches | Explore | Guard Desk | Admin
    const navLinks = screen
      .getByRole("navigation", { name: "Primary" })
      .querySelectorAll("a")
      .values();
    expect(Array.from(navLinks).map((a) => a.textContent?.trim())).toEqual([
      "Report",
      "Matches",
      "Explore",
      "Guard Desk",
      "Admin",
    ]);
  });

  it("renders ExplorePage with semantic search label and spoiler-free cards", async () => {
    const { container } = render(<ExplorePage />);
    expect(screen.getByLabelText(/Semantic Query/i)).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText("White Wireless Earbuds Case (Library)")).toBeInTheDocument();
    });
    expect(container.textContent).not.toContain("faded blue star sticker");
    expect(container.textContent).not.toContain("CENTRAL_LIBRARY");
  });

  it("renders SecurityAdminPage with pre-populated Gray-Zone Escalation", async () => {
    render(<SecurityAdminPage />);
    await waitFor(() => {
      expect(screen.getByText(/68\/100 Score/i)).toBeInTheDocument();
    });
  });

  it("renders MatchesBoardPage with ranked pairs, reporter names, and filter tabs without leaking private clues", async () => {
    fetchMock.mockImplementationOnce(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/health")) {
        return new Response(
          JSON.stringify({
            status: "ok",
            mode: "demo",
            services: { gemini: false, firebase: false },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ matches: [] }), { status: 200 });
    });

    const originalFetch = fetchMock.getMockImplementation();
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/matches")) {
        return new Response(
          JSON.stringify({
            matches: [
              {
                id: "match-ui-01",
                total_score: 91,
                status: "PENDING",
                reasoning:
                  "High micro-defect alignment with downhill drift to Academic Guard Desk.",
                breakdown: { visual: 94, semantic: 87, spatial: 89, temporal: 99 },
                created_at: new Date().toISOString(),
                lost_item: {
                  id: "item-lost-earbuds-01",
                  title: "Black Sony Wireless Earbuds Case",
                  category: "ELECTRONICS",
                  formatted_category: "Electronics",
                  primary_color: "Black",
                  zone_id: "LECTURE_HALL_1",
                  formatted_zone: "Lecture Hall 1",
                  clean_description: "Misplaced black charging case in Lecture Hall 1.",
                  public_redacted_image_url: null,
                  event_timestamp: new Date().toISOString(),
                  reported_by_name: "Vishal Kumar",
                  reporter_role: "STUDENT",
                },
                found_item: {
                  id: "item-found-earbuds-01",
                  title: "Matte Black Wireless Earbuds Case",
                  category: "ELECTRONICS",
                  formatted_category: "Electronics",
                  primary_color: "Black",
                  zone_id: "ACADEMIC_GUARD_DESK",
                  formatted_zone: "Academic Guard Desk",
                  clean_description: "Turned in at Academic Guard Desk.",
                  public_redacted_image_url: null,
                  event_timestamp: new Date().toISOString(),
                  reported_by_name: "Guard Desk (Academic Guard Desk)",
                  reporter_role: "GUARD_DESK",
                  pickup_checkpoint: "Academic Guard Desk",
                },
                verification_id: null,
                recovery_ticket: null,
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (originalFetch) return originalFetch(input);
      return new Response(JSON.stringify({}), { status: 200 });
    });

    const { container } = render(<MatchesBoardPage />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("AI Detective Matches");
    await waitFor(() => {
      expect(screen.getByText("91% Match")).toBeInTheDocument();
      expect(screen.getByText("Vishal Kumar")).toBeInTheDocument();
      expect(screen.getByText("Guard Desk (Academic Guard Desk)")).toBeInTheDocument();
    });
    expect(container.textContent).not.toContain("ACADEMIC_GUARD_DESK");
    expect(container.textContent).not.toContain("Ananya Sharma");
  });
});
