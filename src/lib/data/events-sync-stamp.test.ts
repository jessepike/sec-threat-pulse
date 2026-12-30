import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/lib/ingest/testdb";
import { recordEventsSync } from "@/lib/ingest/health";
import * as schema from "@/lib/db/schema";
import type { Db } from "@/lib/ingest/db";

let db: Db;
vi.mock("@/lib/db/client", async (orig) => ({ ...(await orig<typeof import("@/lib/db/client")>()), getDb: () => db }));

afterEach(() => vi.clearAllMocks());

describe("events sync time on home and status reads", () => {
  it("is the last success, not source activity, and null while the latest run failed", async () => {
    const { dbHomeEvents, dbStatus } = await import("./db");
    db = await createTestDb();
    await db.insert(schema.sources).values({ id: "s", name: "S", category: "kev", homepage: "https://example.com", intervalMinutes: 30, lastSuccessAt: new Date("2026-12-20T12:00:00Z") });
    expect((await dbHomeEvents()).syncedAt).toBeNull();

    await recordEventsSync(db, true, undefined, new Date("2026-12-20T09:00:00Z"));
    expect((await dbHomeEvents()).syncedAt).toBe("2026-12-20T09:00:00.000Z");
    expect((await dbStatus()).eventsSyncAt).toBe("2026-12-20T09:00:00.000Z");

    await recordEventsSync(db, false, "boom", new Date("2026-12-20T09:30:00Z"));
    expect((await dbHomeEvents()).syncedAt).toBeNull();
    expect((await dbStatus()).eventsSyncAt).toBeNull();
  });
});
