import { randomBytes, randomInt } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import type { PgAsyncDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema.ts";

const { draws, entries } = schema;
const capacity = 25;
type Database = PgAsyncDatabase<PgQueryResultHKT, typeof schema>;
type Entry = typeof entries.$inferSelect;

export class RaffleError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const newReference = () => `NZ-${randomBytes(8).toString("hex").toUpperCase()}`;
const summary = (active: Entry[]) => {
  const confirmed = active.filter((entry) => entry.slot !== null).length;
  return { confirmed, pending: active.length - confirmed, total: capacity };
};
const entryStatus = (entry: Entry) => ({
  reference: entry.reference,
  slot: entry.slot,
  status: entry.cancelled ? "cancelled" : entry.slot === null ? "pending" : "confirmed",
});

export function raffle(database: Database, preview: boolean) {
  const drawFilter = eq(draws.preview, preview);
  const entryFilter = eq(entries.preview, preview);
  const activeFilter = and(entryFilter, eq(entries.cancelled, false));
  type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

  const withLock = <Result>(action: (data: {
    transaction: Transaction;
    winner: number | null;
    active: Entry[];
  }) => Promise<Result>) => database.transaction(async (transaction) => {
    await transaction.insert(draws).values({ preview }).onConflictDoNothing();
    const [draw] = await transaction.select().from(draws).where(drawFilter).for("update");
    const active = await transaction.select().from(entries).where(activeFilter);
    return action({ transaction, winner: draw.winner, active });
  });

  return {
    async state() {
      const [draw] = await database.select().from(draws).where(drawFilter);
      const active = await database.select().from(entries).where(activeFilter);
      return { ...summary(active), winner: draw?.winner ?? null };
    },
    async hostEntries() {
      const active = await database.select().from(entries).where(activeFilter).orderBy(asc(entries.createdAt));
      return active.map(({ reference, name, handle, slot }) => ({ reference, name, handle, slot }));
    },
    reserve(name: string, handle: string) {
      return withLock(async ({ transaction, winner, active }) => {
        if (winner || active.length >= capacity) throw new RaffleError(409, "No spots are available. Do not send a payment.");
        if (active.some((entry) => entry.handle === handle)) throw new RaffleError(409, "This handle already has an entry. Use your entry reference to check its status.");
        const [entry] = await transaction.insert(entries).values({ name, handle, preview, reference: newReference() }).returning();
        return entryStatus(entry);
      });
    },
    async lookup(reference: string) {
      const [entry] = await database.select().from(entries).where(and(entryFilter, eq(entries.reference, reference)));
      if (!entry) throw new RaffleError(404, "That entry reference was not found.");
      return entryStatus(entry);
    },
    approve(reference: string, transfer: string) {
      return withLock(async ({ transaction, winner, active }) => {
        const entry = active.find((candidate) => candidate.reference === reference);
        if (!entry) throw new RaffleError(404, "There is no active entry for that reference.");
        if (entry.slot !== null && entry.transfer === transfer) return entryStatus(entry);
        const { confirmed } = summary(active);
        if (winner || entry.slot !== null || confirmed >= capacity) throw new RaffleError(409, "This entry can no longer be confirmed.");
        if (active.some((candidate) => candidate.transfer === transfer)) throw new RaffleError(409, "That transfer reference has already been used.");
        const [updated] = await transaction.update(entries).set({ slot: confirmed + 1, transfer }).where(eq(entries.reference, reference)).returning();
        return entryStatus(updated);
      });
    },
    cancel(reference: string) {
      return withLock(async ({ transaction, active }) => {
        const entry = active.find((candidate) => candidate.reference === reference);
        if (!entry || entry.slot !== null) throw new RaffleError(409, "Only pending, unpaid reservations can be cancelled.");
        await transaction.update(entries).set({ cancelled: true }).where(eq(entries.reference, reference));
        return { cancelled: true };
      });
    },
    spin() {
      return withLock(async ({ transaction, winner, active }) => {
        if (winner !== null) return { winner };
        if (summary(active).confirmed !== capacity) throw new RaffleError(409, "Confirm all 25 payments before spinning.");
        const selected = randomInt(1, capacity + 1);
        await transaction.update(draws).set({ winner: selected }).where(drawFilter);
        return { winner: selected };
      });
    },
    fillPreview() {
      return withLock(async ({ transaction, active, winner }) => {
        const toAdd = capacity - active.length;
        if (!winner && toAdd > 0) {
          const { confirmed } = summary(active);
          await transaction.insert(entries).values(Array.from({ length: toAdd }, (_, index) => {
            const slot = confirmed + index + 1;
            const reference = newReference();
            return { preview, reference, name: `Sample buyer ${slot}`, handle: `demo-${reference.toLowerCase()}`, slot, transfer: `demo-${reference}` };
          }));
        }
        return { added: winner ? 0 : toAdd };
      });
    },
    resetRaffle() {
      return withLock(async ({ transaction }) => {
        await transaction.delete(entries).where(entryFilter);
        await transaction.update(draws).set({ winner: null }).where(drawFilter);
        return { reset: true };
      });
    },
  };
}
