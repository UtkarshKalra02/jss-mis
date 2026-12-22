import { z } from "zod";

import { materialUnitEnum } from "@/db/schema/enums";

/**
 * Input validation for work sent outside (section P17).
 *
 * Three rules carry the weight, and each is said twice — once here where the
 * person can still fix it, and once in the database where it cannot be
 * bypassed:
 *
 *   1. A quantity is a positive whole number of things. There is no half a
 *      sheet, and `Number("")` is 0, which would be a silent zero-quantity
 *      consignment.
 *   2. A receipt cannot predate the sending. The trigger refuses it; this
 *      names the box.
 *   3. A promised return date cannot fall before the material left.
 *
 * THERE IS NO SCHEMA FOR EDITING A RECEIPT, deliberately, and for the same
 * reason petty cash has none: a receipt is recorded or voided, never altered.
 * A quantity typed wrong is corrected by voiding the row — which stays visible,
 * struck through — and recording the real one.
 */

/** Read off the pgEnum so a new unit cannot appear in one place only (NN5). */
export const materialUnits = materialUnitEnum.enumValues;
export type MaterialUnit = (typeof materialUnits)[number];

const isoDate = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a real date.");

/**
 * A local date-and-time, as <input type="datetime-local"> hands it over.
 *
 * SECONDS ARE OPTIONAL because browsers disagree about sending them: Chrome
 * omits them, Firefox has sent them when a step attribute is present. Refusing
 * one of those would make the form work on one machine and not the next.
 */
const isoDateTime = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/, "Use a real date and time.");

/**
 * Commas and spaces stripped because people type them — "10,000" off a challan
 * is the normal way to write ten thousand sheets. Everything else is refused
 * rather than guessed: no decimals, because the column is an integer and a
 * quantity of 9,900.5 sheets is a figure somebody will later swear they never
 * entered.
 */
export const QTY_NOISE = /[,\s]/g;

/**
 * Ten million is a GUARD AGAINST A SLIPPED KEY, not a measured ceiling, and it
 * is deliberately far above anything this factory sends anywhere. CC11 is the
 * lesson behind that: a cap invented as a typo guard refused real money for
 * weeks and bent the record around itself. UNVERIFIED.
 */
export const MAX_QTY = 10_000_000;

const qty = (what: string) =>
  z.preprocess(
    (v) => (typeof v === "string" ? v.replace(QTY_NOISE, "") : v),
    z
      .string()
      .regex(/^\d+$/, `Enter ${what} as a whole number, like 10000.`)
      .refine((s) => Number(s) > 0, "A quantity of zero is not a consignment.")
      .refine(
        (s) => Number(s) <= MAX_QTY,
        `${MAX_QTY.toLocaleString("en-IN")} is more than this register expects — check the figure.`,
      ),
  );

const optionalText = (max: number) =>
  z
    .union([z.string().trim().max(max), z.literal("")])
    .optional()
    .transform((v) => (v ? v : null));

export const sendOutSchema = z
  .object({
    poItemId: z.string().uuid("Choose which item is going out."),
    jobCardId: z
      .union([z.string().uuid(), z.literal("")])
      .optional()
      .transform((v) => (v ? v : null)),
    stageCode: z.string().trim().min(1, "Choose what is being done to it."),
    vendorId: z.string().uuid("Choose who it is going to."),
    sentAt: isoDateTime,
    sentQty: qty("the quantity"),
    unit: z.enum(materialUnits),
    expectedBack: z
      .union([isoDate, z.literal("")])
      .optional()
      .transform((v) => (v ? v : null)),
    vendorChallanNo: optionalText(60),
    remarks: optionalText(300),
  })
  .superRefine((v, ctx) => {
    // The same rule as the job_work_out_expected_after_sent CHECK. Said here so
    // the message names the box; said there so it cannot be bypassed.
    if (v.expectedBack && v.expectedBack < v.sentAt.slice(0, 10)) {
      ctx.addIssue({
        code: "custom",
        path: ["expectedBack"],
        message: "It cannot be promised back before it went out.",
      });
    }
  });

export type SendOutInput = z.infer<typeof sendOutSchema>;

export function parseSendOut(formData: FormData) {
  return sendOutSchema.safeParse({
    poItemId: formData.get("poItemId"),
    jobCardId: formData.get("jobCardId") ?? undefined,
    stageCode: formData.get("stageCode"),
    vendorId: formData.get("vendorId"),
    sentAt: formData.get("sentAt"),
    sentQty: formData.get("sentQty"),
    unit: formData.get("unit"),
    expectedBack: formData.get("expectedBack") ?? undefined,
    vendorChallanNo: formData.get("vendorChallanNo") ?? undefined,
    remarks: formData.get("remarks") ?? undefined,
  });
}

export const receiveSchema = z.object({
  jobWorkOutId: z.string().uuid(),
  receivedAt: isoDateTime,
  receivedQty: qty("how many came back"),
  remarks: optionalText(300),
});

export type ReceiveInput = z.infer<typeof receiveSchema>;

export function parseReceive(formData: FormData) {
  return receiveSchema.safeParse({
    jobWorkOutId: formData.get("jobWorkOutId"),
    receivedAt: formData.get("receivedAt"),
    receivedQty: formData.get("receivedQty"),
    remarks: formData.get("remarks") ?? undefined,
  });
}

/**
 * A follow-up: one chase, recorded (section P18).
 *
 * THE NOTE IS REQUIRED and the promised date is not, which is the right way
 * round. A chase with no note cannot be told apart from no chase at all, and
 * telling those two apart is the whole point. A chase with no date is the
 * commonest kind there is — the vendor did not pick up.
 *
 * The date rule is the mirror of job_work_followup_promise_not_past: a vendor
 * cannot promise a day that has already gone. It is checked against the moment
 * of the call, not against today, because a call recorded two days late may
 * legitimately carry a promise that has since passed.
 */
export const followUpSchema = z
  .object({
    jobWorkOutId: z.string().uuid(),
    chasedAt: isoDateTime,
    note: z
      .string()
      .trim()
      .min(1, "Say what they told you \u2014 a follow-up with nothing in it reads as no follow-up.")
      .max(500),
    promisedBack: z
      .union([isoDate, z.literal("")])
      .optional()
      .transform((v) => (v ? v : null)),
  })
  .superRefine((v, ctx) => {
    if (v.promisedBack && v.promisedBack < v.chasedAt.slice(0, 10)) {
      ctx.addIssue({
        code: "custom",
        path: ["promisedBack"],
        message: "They cannot have promised a day that had already gone.",
      });
    }
  });

export type FollowUpInput = z.infer<typeof followUpSchema>;

export function parseFollowUp(formData: FormData) {
  return followUpSchema.safeParse({
    jobWorkOutId: formData.get("jobWorkOutId"),
    chasedAt: formData.get("chasedAt"),
    note: formData.get("note"),
    promisedBack: formData.get("promisedBack") ?? undefined,
  });
}

export const vendorSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "A vendor needs a name.")
    .max(120, "Keep the name short enough to read in a list."),
  phone: optionalText(40),
  contact: optionalText(120),
  remarks: optionalText(300),
});

export function parseVendor(formData: FormData) {
  return vendorSchema.safeParse({
    name: formData.get("name"),
    phone: formData.get("phone") ?? undefined,
    contact: formData.get("contact") ?? undefined,
    remarks: formData.get("remarks") ?? undefined,
  });
}

/**
 * The chase window, in days (section P18).
 *
 * ZERO IS MEANINGFUL and allowed: it makes every open consignment with no
 * promised date due a chase from the day it leaves, which is the setting
 * somebody would pick if they wanted the register to nag about everything. The
 * ceiling is a judgement about the factory rather than a technical limit —
 * beyond 90 days nothing would ever be chased before the GST input clock
 * recorded in DECISIONS becomes the larger problem.
 */
export const chaseWindowSchema = z.coerce
  .number()
  .int("Must be a whole number of days.")
  .min(0, "Cannot be negative.")
  .max(90, "Beyond 90 days nothing would be chased in time to matter.");

export const idSchema = z.object({ id: z.string().uuid() });

export function parseId(formData: FormData) {
  return idSchema.safeParse({ id: formData.get("id") });
}
