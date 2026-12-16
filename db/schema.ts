import { sql } from "drizzle-orm";
import { boolean, check, integer, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

export const draws = pgTable("raffle_draws", {
  preview: boolean().primaryKey(),
  winner: integer(),
}, (draw) => [check("raffle_winner_range", sql`${draw.winner} between 1 and 25`)]);

export const entries = pgTable("raffle_entries", {
  reference: text().primaryKey(),
  preview: boolean().notNull().references(() => draws.preview),
  name: text().notNull(),
  handle: text().notNull(),
  slot: integer(),
  transfer: text(),
  cancelled: boolean().notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (entry) => [
  uniqueIndex("raffle_unique_slot").on(entry.preview, entry.slot),
  uniqueIndex("raffle_unique_transfer").on(entry.preview, entry.transfer),
  uniqueIndex("raffle_one_active_entry").on(entry.preview, entry.handle).where(sql`not ${entry.cancelled}`),
  check("raffle_slot_range", sql`${entry.slot} between 1 and 25`),
  check("raffle_approval_requires_transfer", sql`(${entry.slot} is null) = (${entry.transfer} is null) and (not ${entry.cancelled} or ${entry.slot} is null)`),
]);
