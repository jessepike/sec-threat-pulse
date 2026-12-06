import { describe, expect, it } from "vitest";
import { USER_AGENT, format, parseArgs, requestPath, run } from "../../cli/stp.mjs";

describe("stp CLI", () => {
  it("maps commands to API paths", () => {
    const p = (argv: string[]) => {
      const { cmd, args, flags } = parseArgs(argv);
      return requestPath(cmd, args, flags);
    };
    expect(p(["brief"])).toBe("/api/v1/brief");
    expect(p(["events", "--verdict", "act_now", "--page=2"])).toBe("/api/v1/events?verdict=act_now&page=2");
    expect(p(["check", "Fortinet", "PAN-OS"])).toBe("/api/v1/check-stack?products=Fortinet%2CPAN-OS");
    expect(p(["event", "kev-x"])).toBe("/api/v1/events/kev-x");
    expect(p(["help"])).toBeNull();
    expect(() => p(["event"])).toThrow(/event id/);
    expect(() => p(["nope"])).toThrow(/Unknown command/);
  });
  it("sends the project User-Agent", async () => {
    let ua = "";
    const f = async (_u: unknown, init?: RequestInit) => {
      ua = (init?.headers as Record<string, string>)["user-agent"];
      return new Response(JSON.stringify({ state: "ok" }));
    };
    await run(["health"], { fetchImpl: f, out: () => {}, err: () => {}, env: {} as NodeJS.ProcessEnv });
    expect(ua).toBe(USER_AGENT);
    expect(ua.startsWith("SecurityThreatPulse/0.1 (+https://securitythreatpulse.com)")).toBe(true);
  });
  it("prints the brief as text, and problem details on an error", async () => {
    const outs: string[] = [];
    const errs: string[] = [];
    const ok = async () => new Response(JSON.stringify({ weekOf: "Dec 1", weekLine: "One line.", top: [{ rank: 1, verdict: "act_now", title: "T", url: "u", doThis: "Patch." }] }));
    expect(await run(["brief"], { fetchImpl: ok, out: (s: string) => outs.push(s), err: (s: string) => errs.push(s), env: {} as NodeJS.ProcessEnv })).toBe(0);
    expect(outs[0]).toContain("1. ACT NOW");
    const bad = async () => new Response(JSON.stringify({ code: "invalid_parameter", detail: "verdict must be act_now, watch or low", hint: "Fix it." }), { status: 400 });
    expect(await run(["events", "--verdict", "x"], { fetchImpl: bad, out: () => {}, err: (s: string) => errs.push(s), env: {} as NodeJS.ProcessEnv })).toBe(1);
    expect(errs.at(-1)).toContain("invalid_parameter");
    expect(format("health", { state: "ok", lastCompleteAt: "t" })).toContain("State: ok");
  });
  it("warns when the answer is the snapshot, and labels untracked rungs", () => {
    expect(format("brief", { weekOf: "Dec 1", top: [], snapshotAt: "2026-12-04T06:09:00Z" })).toMatch(/^WARNING: .*2026-12-04T06:09:00Z/);
    expect(format("brief", { weekOf: "Dec 1", top: [] })).not.toContain("WARNING");
    const ev = { verdict: "watch", title: "T", url: "u", ladder: { talk: "confirmed", exposure: "none", attempts: "none", exploited: "none", damage: "none" }, untrackedRungs: ["exposure", "damage"], snapshotAt: "s" };
    const out = format("event", { event: ev });
    expect(out).toContain("WARNING");
    expect(out).toMatch(/exposure\s+not tracked yet/);
    expect(out).toMatch(/attempts\s+none/);
  });
});

describe("stp CLI entry point", () => {
  it("runs when started through a link, as npx and global installs do", async () => {
    const { mkdtempSync, symlinkSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join, resolve } = await import("node:path");
    const { spawnSync } = await import("node:child_process");
    const dir = mkdtempSync(join(tmpdir(), "stp-bin-"));
    const link = join(dir, "stp");
    symlinkSync(resolve("cli/stp.mjs"), link);
    const r = spawnSync(process.execPath, [link, "help"], { encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("Usage:");
  });
});
