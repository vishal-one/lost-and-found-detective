import { describe, expect, it } from "vitest";
import {
  formatAgentName,
  formatCategory,
  formatReportType,
  formatStatus,
  formatZoneName,
} from "@/lib/formatters";

describe("Unit: UI Formatters", () => {
  it("maps raw campus zone IDs and categories to clean human labels", () => {
    expect(formatZoneName("ACADEMIC_GUARD_DESK")).toBe("Academic Guard Desk");
    expect(formatZoneName("CENTRAL_LIBRARY")).toBe("Central Library");
    expect(formatZoneName("LECTURE_HALL_2")).toBe("Lecture Hall 2");
    expect(formatZoneName("MAIN_GATE_SECURITY")).toBe("Main Gate Security");

    expect(formatCategory("ID_CARD")).toBe("ID Card");
    expect(formatCategory("ELECTRONICS")).toBe("Electronics");
    expect(formatStatus("ESCALATED_ADMIN")).toBe("Admin Review");
    expect(formatReportType("FOUND")).toBe("Found");
    expect(formatAgentName("ForensicIntakeAgent")).toBe("Forensic Intake");
  });
});
