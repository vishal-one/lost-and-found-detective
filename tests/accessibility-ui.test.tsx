import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SecurityAdminPage from "@/app/admin/page";
import ExplorePage from "@/app/explore/page";
import HomePage from "@/app/page";
import { buildDemoSeed } from "@/data/demoSeed";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ id: "item-found-earbuds-01" }),
}));

describe("WCAG 2.1 AA Accessibility & Landmark Structure", () => {
  beforeEach(() => {
    const seed = buildDemoSeed();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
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
      }),
    );
  });

  it("renders semantic landmarks, strict heading hierarchy, labeled controls, and aria-live regions on HomePage", async () => {
    const { container } = render(<HomePage />);

    expect(screen.getByRole("banner")).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Primary" })).toBeInTheDocument();
    expect(screen.getByRole("main")).toBeInTheDocument();
    expect(screen.getByRole("contentinfo")).toBeInTheDocument();

    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1).toHaveTextContent("The Lost & Found Detective");

    const h2s = screen.getAllByRole("heading", { level: 2 });
    expect(h2s.length).toBeGreaterThanOrEqual(4);

    expect(screen.getByLabelText("Campus Zone")).toBeInTheDocument();
    expect(screen.getByLabelText(/Description & Identifying Clues/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Item Photo/i)).toBeInTheDocument();

    const politeRegions = container.querySelectorAll('[aria-live="polite"]');
    expect(politeRegions.length).toBeGreaterThanOrEqual(2);

    await waitFor(() => {
      expect(screen.getByText("Matte Black Wireless Earbuds Case")).toBeInTheDocument();
    });
    expect(container.textContent).not.toContain("Ananya Sharma");
    expect(container.textContent).not.toContain("24CS1084");
    expect(container.textContent).not.toContain("yellow highlighter scuff");
  });

  it("renders ExplorePage with semantic search label and spoiler-free cards", async () => {
    const { container } = render(<ExplorePage />);
    expect(screen.getByLabelText(/Semantic Query/i)).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText("White Wireless Earbuds Case (Library)")).toBeInTheDocument();
    });
    expect(container.textContent).not.toContain("faded blue star sticker");
  });

  it("renders SecurityAdminPage with pre-populated Gray-Zone Escalation", async () => {
    render(<SecurityAdminPage />);
    await waitFor(() => {
      expect(screen.getByText(/68\/100 Score/i)).toBeInTheDocument();
    });
  });
});
