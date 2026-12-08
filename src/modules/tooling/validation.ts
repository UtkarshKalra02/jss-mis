import { z } from "zod";

import { toolConditionEnum, toolStatusEnum, toolTypeEnum } from "@/db/schema/enums";

/**
 * Job Kitting register validation.
 *
 * The lists come from the enums rather than being retyped here, so
 * non-negotiable 5 holds: adding a tool type is a schema change and every
 * dropdown follows it.
 *
 * ONLY `name` IS REQUIRED now. `location` was the other one until 0058 took
 * the column (P15). Everything else is genuinely optional, on the same
 * reasoning as E13 for clients: a die exists on a shelf whether or not
 * anybody knows what it cost, and a form that refuses to save without the
 * cost gets fed a zero, which is worse than a blank.
 */

const isoDate = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a real date.");

/**
 * Absent and blank both mean "not given".
 *
 * `FormData.get()` returns null for a field the form did not render, and zod's
 * `.optional()` permits undefined rather than null — the mismatch that silently
 * broke every save on the delegation status form (G10). Everything optional
 * read out of a FormData goes through here.
 */
function absentOrBlank<T extends z.ZodType>(inner: T) {
  return z.preprocess((v) => (v === null || v === "" ? undefined : v), inner.optional());
}

export const toolTypes = toolTypeEnum.enumValues;
export const toolConditions = toolConditionEnum.enumValues;
export const toolStatuses = toolStatusEnum.enumValues;

/** Human labels. The enum values are shouty because they are identifiers. */
export const TOOL_TYPE_LABELS: Record<(typeof toolTypes)[number], string> = {
  PLATE: "Plate",
  FOIL_BLOCK: "Foil block",
  DIE: "Die",
  EMBOSS_BLOCK: "Emboss block",
};

/** Which prefix each type draws its number from (I2). */
export const TOOL_TYPE_PREFIX = {
  PLATE: "PLT",
  FOIL_BLOCK: "FBL",
  DIE: "DIE",
  EMBOSS_BLOCK: "EMB",
} as const;

export const toolingSchema = z.object({
  toolType: z.enum(toolTypes),

  name: z
    .string()
    .trim()
    .min(2, "Say what this tool is — the name is how anybody finds it.")
    .max(200),

  /**
   * When it was ordered, and when it turned up (P15).
   *
   * Both optional. An old die already in the racks was never ordered through
   * anything, and a tool on order has not arrived — neither is missing data.
   * The one rule worth enforcing is arithmetic, in the refine below.
   */
  orderedDate: absentOrBlank(isoDate),
  receivedDate: absentOrBlank(isoDate),

  condition: z.enum(toolConditions),
  status: z.enum(toolStatuses),

  designId: absentOrBlank(z.string().uuid()),
  /** Ignored when a design is linked — the trigger derives it (I3). */
  clientId: absentOrBlank(z.string().uuid()),

  madeDate: absentOrBlank(isoDate),
  vendor: absentOrBlank(z.string().trim().max(160)),

  cost: absentOrBlank(
    z.coerce.number().min(0, "Cost cannot be negative.").max(99_999_999),
  ),

  impressionsUsed: absentOrBlank(
    z.coerce
      .number()
      .int("Impressions must be a whole number.")
      .min(0, "Impressions cannot be negative."),
  ),

  lastUsedDate: absentOrBlank(isoDate),
  remarks: absentOrBlank(z.string().trim().max(1000)),
})
  /**
   * A tool cannot arrive before it was ordered.
   *
   * Mirrors `tooling_received_after_ordered`, which is the constraint that
   * actually holds — for a psql session and an import script too (F11). This
   * exists to turn the refusal into a sentence naming the field rather than a
   * constraint name.
   *
   * NOTHING TIES EITHER DATE TO `status`. The obvious rule — a received tool
   * is not Ordered — is wrong the moment somebody fills the arrival date
   * before changing the dropdown, which is the normal order of events when
   * both sit on one form (I6). The register would start refusing the save
   * that records good news.
   */
  .refine(
    (v) => !v.orderedDate || !v.receivedDate || v.receivedDate >= v.orderedDate,
    {
      message: "It cannot have arrived before it was ordered. Check the two dates.",
      path: ["receivedDate"],
    },
  );

export type ToolingInput = z.infer<typeof toolingSchema>;

/**
 * Reads a tooling form.
 *
 * Lives here rather than in the action so the form contract can be tested with
 * a real FormData — the only way the null-versus-undefined class of bug is
 * catchable (G10).
 */
export function parseToolingForm(formData: FormData) {
  return toolingSchema.safeParse({
    toolType: formData.get("toolType"),
    name: formData.get("name"),
    orderedDate: formData.get("orderedDate"),
    receivedDate: formData.get("receivedDate"),
    condition: formData.get("condition"),
    status: formData.get("status"),
    designId: formData.get("designId"),
    clientId: formData.get("clientId"),
    madeDate: formData.get("madeDate"),
    vendor: formData.get("vendor"),
    cost: formData.get("cost"),
    impressionsUsed: formData.get("impressionsUsed"),
    lastUsedDate: formData.get("lastUsedDate"),
    remarks: formData.get("remarks"),
  });
}
