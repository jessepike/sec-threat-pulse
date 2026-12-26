import type { Db } from "@/lib/admin/db";

/**
 * Runs the queries `build` returns, in order, inside one transaction: all of them land or none do.
 * Build every query from `tx`, not from the outer `db`, or it runs outside the transaction.
 * Drizzle queries are lazy, so building the list runs nothing until each one is awaited here.
 */
export async function inTransaction(db: Db, build: (tx: Db) => PromiseLike<unknown>[]): Promise<void> {
  await db.transaction(async (tx) => {
    for (const q of build(tx as unknown as Db)) await q;
  });
}
