import { z } from "zod";

/**
 * Stage configuration validation.
 *
 * `code` is deliberately absent. Stage codes are immutable (decision C2):
 * stage_event references them by value, so changing one would rewrite the
 * history of every item that ever passed through it.
 */
export const stageRowSchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1, "Stage name is required.").max(60),
  /**
   * Blank is the normal state (L3): it means "not translated yet", and every
   * reader falls back to the English name. Stored as null, not "", so the
   * fallback is one null check rather than a trim.
   */
  nameHi: z.string().trim().max(60),
  sequence: z.coerce
    .number()
    .int("Sequence must be a whole number.")
    .min(0)
    .max(9999),
  isOptional: z.boolean(),
  /**
   * Whether a job physically passes through this stage (F18). Filters the
   * design route editor; Stage Update ignores it and offers everything.
   */
  isProcess: z.boolean(),
  appliesTo: z.enum(["All", "New", "Repeat"]),
  /** Blank means "no target", which is different from a target of zero. */
  targetHours: z.union([
    z.coerce.number().min(0, "Target hours cannot be negative.").max(9999),
    z.literal(""),
  ]),
  targetHoursVerified: z.boolean(),
  colour: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/, "Colour must be a 6-digit hex value like #2563eb."),
  isActive: z.boolean(),
});

export type StageRowInput = z.infer<typeof stageRowSchema>;

export const atRiskWindowSchema = z.coerce
  .number()
  .int("Must be a whole number of days.")
  .min(0, "Cannot be negative.")
  .max(60, "More than 60 days would flag almost everything as at risk.");

/**
 * The residual below which a part-delivered item closes itself once its
 * committed month has passed (T1).
 *
 * ZERO IS MEANINGFUL and deliberately allowed: it switches the rule off, because
 * no pending quantity is ever below zero. That is the escape hatch if the rule
 * turns out to be retiring work the floor still intends to run.
 *
 * The ceiling is a guess about the factory rather than a technical limit —
 * a threshold in the hundreds of thousands would close nearly every residual
 * silently, which is the failure this number exists to bound.
 */
export const autoCloseBelowSchema = z.coerce
  .number()
  .int("Must be a whole number of pieces.")
  .min(0, "Cannot be negative. Zero switches the rule off.")
  .max(100000, "That would close almost every part-delivered order. Keep it to a residual.");

/**
 * The share of the order below which a residual retires itself (0065).
 *
 * Capped at 100 rather than at some judgement about what is "too much": 100
 * means the share test never refuses anything and the piece threshold decides
 * alone, which is a coherent setting. Above 100 is not a percentage.
 */
export const autoClosePctSchema = z.coerce
  .number()
  .int("Must be a whole number of per cent.")
  .min(0, "Cannot be negative. Zero switches the rule off.")
  .max(100, "A share cannot be over 100%. Use 100 to let the piece threshold decide alone.");
