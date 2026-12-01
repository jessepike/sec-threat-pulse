import { describe, expect, it } from "vitest";
import { clockView } from "./db";

describe("clockView", () => {
  it("explains a KEV listing that came before the CVE record", () => {
    const v = clockView({
      disclosed: { date: "2026-11-30", label: "CVE-2026-1 published" },
      kevListed: { date: "2026-11-27", label: "CISA KEV listing" },
      daysToKev: -3,
    });
    expect(v?.note).toBe("CISA listed it 3 days before the CVE record was published.");
  });

  it("keeps the after-disclosure sentence", () => {
    const v = clockView({
      disclosed: { date: "2026-11-01", label: "CVE-2026-1 published" },
      kevListed: { date: "2026-11-02", label: "CISA KEV listing" },
      daysToKev: 1,
    });
    expect(v?.note).toBe("CISA listed it 1 day after disclosure.");
  });
});
