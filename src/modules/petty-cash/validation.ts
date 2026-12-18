import { z } from "zod";

import { pettyCashDirectionEnum } from "@/db/schema/enums";

/**
 * Petty cash input validation.
 *
 * Two rules carry the weight here, and both exist because a cash book that
 * accepts a plausible-looking wrong figure is worse than one that refuses it:
 *
 *   1. A head is required on the way OUT and refused on the way IN. The
 *      database says the same thing in a CHECK; this says it where the person
 *      can still fix it.
 *   2. The amount is parsed, not coerced. `Number("1,250")` is NaN and
 *      `Number("")` is 0 — one of those is a refusal and the other is a silent
 *      zero-rupee entry, so neither is left to chance.
 *
 * There is deliberately NO schema for editing an entry. CC2: an entry is added
 * or voided, never changed.
 */

/** Read off the pgEnum, so a third direction cannot appear here only (NN5). */
export const pettyCashDirections = pettyCashDirectionEnum.enumValues;
export type PettyCashDirection = (typeof pettyCashDirections)[number];

const isoDate = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a real date.");

/**
 * A field the form may not have rendered at all.
 *
 * `FormData.get()` returns **null** for an absent field and zod's `.optional()`
 * permits `undefined`, not null. The head box is hidden entirely for a top-up,
 * so it is routinely absent — the exact shape of the bug that refused every
 * delegation status change, documented in that module's validation.ts.
 */
function absentOrBlank<T extends z.ZodType>(inner: T) {
  return z.preprocess((v) => (v === null || v === "" ? undefined : v), inner.optional());
}

/**
 * How large an entry may be — WARN, DON'T BLOCK (CC11).
 *
 * THE ONE LAKH CAP WAS WRONG AND IT BLOCKED REAL WORK. Until 15 Dec 2026 this
 * file refused anything over ₹1,00,000 outright, on the reasoning that "a
 * genuine large payment is not petty cash and belongs in Busy". The figure was
 * invented here, never measured against what the tin actually sees, and the
 * factory does hand over floats and pay loading bills above it. Utkarsh, 15 Dec
 * 2026: "Can't enter cash more than 1L, and it is showing some money in tin but
 * not getting subtracted or added." The second half is the first half: the
 * entry was refused, so the balance never moved, and from the screen that looks
 * like the tin ignoring you rather than like a rule.
 *
 * A refusal is the wrong shape for this. It is the same question the overdrawn
 * tin already answered in migration 0052 — and `client.credit_limit` before it
 * — and both chose to SAY something rather than to stop the person: the system
 * does not know enough about the factory's day to be the one that says no.
 *
 * So there are two numbers now and they do different jobs:
 *
 *   LARGE  a figure worth a second look. Above it the form asks "is that
 *          right?" and takes yes for an answer. It catches the stray keypress,
 *          which is all the old cap was ever really for.
 *
 *   MAX    an absolute ceiling, far above anything a tin does, to stop a
 *          genuinely nonsensical figure reaching a numeric(14,2) column.
 *
 * LARGE IS MEASURED, NOT GUESSED — and it is the second figure here to be set
 * by looking rather than by estimating, because the first one was wrong.
 * 18 Dec 2026, read off the live tin: 65 entries, and SALARY RUNS THROUGH IT.
 * ₹40,000 on the 14th, ₹2,00,000 on the 12th. The day-to-day is ₹120 nasta and
 * ₹200 diesel, but the large handovers are routine and they are the reason an
 * ask set at ₹25,000 would have fired on ordinary work — and a dialog that
 * appears during ordinary work is one people learn to click through without
 * reading, which is how the real one gets missed.
 *
 * ₹2,50,000 sits just above the largest handover the tin has actually seen, so
 * salary passes without comment and only something genuinely unusual is
 * questioned. Utkarsh chose it from those figures on 18 Dec 2026.
 *
 * NOTE FOR WHOEVER READS CC NEXT: its claim that "a genuine large payment is
 * not petty cash and belongs in Busy" is not how the factory works. That was my
 * assumption and the tin does not share it.
 *
 * MAX IS STILL UNVERIFIED — an order-of-magnitude guard, not an observation.
 */
export const LARGE_ENTRY_AMOUNT = 250_000;
export const MAX_ENTRY_AMOUNT = 1_000_000;

/**
 * Rupees as typed by a person: "350", "1,250.50", " 90 ", "₹1,500".
 *
 * Commas, spaces and a leading ₹ are stripped because people type them —
 * copying a figure off a bill brings the sign with it — and refusing them
 * teaches nothing. Everything else is refused rather than guessed: two decimal
 * places at most, because paise are what the column holds and a third digit is
 * a figure somebody will later swear they did not enter.
 *
 * `AMOUNT_NOISE` is exported so the form can read what was typed exactly the
 * way the server will. The two were separately written until CC11 and could
 * have drifted into disagreeing about whether a figure was large.
 */
export const AMOUNT_NOISE = /[,\s₹]/g;

const amount = z.preprocess(
  (v) => (typeof v === "string" ? v.replace(AMOUNT_NOISE, "") : v),
  z
    .string()
    .regex(/^\d+(\.\d{1,2})?$/, "Enter an amount in rupees, like 350 or 1250.50.")
    .refine((s) => Number(s) > 0, "An amount of zero is not a cash movement.")
    .refine(
      (s) => Number(s) <= MAX_ENTRY_AMOUNT,
      `₹${MAX_ENTRY_AMOUNT.toLocaleString("en-IN")} is the most a single petty cash entry can be. Check the figure — if it is really that large, it is not tin money and belongs in Busy.`,
    ),
);

export const addEntrySchema = z
  .object({
    entryDate: isoDate,
    direction: z.enum(pettyCashDirections),
    amount,
    /** Absent for a top-up; see the superRefine below. */
    headId: absentOrBlank(z.string().uuid("Choose what it was spent on.")),
    party: absentOrBlank(z.string().trim().max(120)),
    purpose: z
      .string()
      .trim()
      .min(3, "Say what the money was for.")
      .max(300, "Keep it short — this is one line in a cash book."),
  })
  .superRefine((v, ctx) => {
    // The same rule as the petty_cash_head_out_only CHECK, said twice on
    // purpose: here it names the box to fix, there it cannot be bypassed.
    if (v.direction === "Out" && !v.headId) {
      ctx.addIssue({
        code: "custom",
        path: ["headId"],
        message: "Choose what it was spent on.",
      });
    }
    if (v.direction === "In" && v.headId) {
      ctx.addIssue({
        code: "custom",
        path: ["headId"],
        message: "Money coming in has no head — it is a top-up, not a spend.",
      });
    }
  });

export type AddEntryInput = z.infer<typeof addEntrySchema>;

/**
 * Reads an entry out of a posted form.
 *
 * Lives here rather than in the action so the FormData contract itself is
 * testable with a real FormData — the only way the null-versus-undefined trap
 * above is ever caught, because a hand-written object is what the author
 * already believes the form posts.
 */
export function parseAddEntry(formData: FormData) {
  return addEntrySchema.safeParse({
    entryDate: formData.get("entryDate"),
    direction: formData.get("direction"),
    amount: formData.get("amount"),
    headId: formData.get("headId"),
    party: formData.get("party"),
    purpose: formData.get("purpose"),
  });
}

export const entryIdSchema = z.object({ id: z.string().uuid() });

export function parseEntryId(formData: FormData) {
  return entryIdSchema.safeParse({ id: formData.get("id") });
}

/** The sheet's date, from the query string. Falls back to today at the caller. */
export const sheetDateSchema = isoDate;
