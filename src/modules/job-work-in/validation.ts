import { z } from "zod";

import { materialUnitEnum } from "@/db/schema/enums";

/**
 * Input validation for job work coming in (section P19).
 *
 * The rules that carry weight are each said twice — once here where the person
 * can still fix it, and once in the database where it cannot be bypassed:
 *
 *   1. A quantity is a positive whole number. `Number("")` is 0, which would
 *      otherwise be a silent zero-quantity consignment.
 *   2. Material cannot go back before it arrived (a trigger; this names the box).
 *   3. A date we promised them cannot fall before their goods arrived.
 *   4. A bill date and a bill reference arrive together or not at all.
 *   5. Payment cannot be recorded against a job that was never billed.
 *
 * THERE IS NO AMOUNT ANYWHERE IN THIS FILE and that is deliberate, not an
 * omission. Utkarsh chose dates and references only (22 Dec 2026), so rule 5 of
 * the brief holds: Busy is the book of record for money.
 */

export const materialUnits = materialUnitEnum.enumValues;
export type MaterialUnit = (typeof materialUnits)[number];

export const QTY_NOISE = /[,\s]/g;

/**
 * UNVERIFIED, and copied from the outward register on purpose: a guard against
 * a slipped key, not a measured ceiling. CC11 is why the caution exists — a cap
 * invented as a typo guard refused real money for weeks.
 */
export const MAX_QTY = 10_000_000;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-22.");
const isoDateTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/, "Use a date and time.");

const qty = (what: string) =>
  z.preprocess(
    (v) => (typeof v === "string" ? v.replace(QTY_NOISE, "") : v),
    z
      .string()
      .regex(/^\d+$/, `Enter ${what} as a whole number, like 8000.`)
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

const optionalDate = z
  .union([isoDate, z.literal("")])
  .optional()
  .transform((v) => (v ? v : null));

/** Material arriving from a party. */
export const receiveInSchema = z
  .object({
    clientId: z.string().uuid("Choose which party sent it."),
    description: z
      .string()
      .trim()
      .min(1, "Say what arrived — their material has no item code here.")
      .max(300),
    stageCode: z.string().trim().min(1, "Choose what is being done to it."),
    receivedAt: isoDateTime,
    receivedQty: qty("the quantity"),
    unit: z.enum(materialUnits),
    promisedBack: optionalDate,
    theirChallanNo: optionalText(60),
    remarks: optionalText(300),
  })
  .superRefine((v, ctx) => {
    if (v.promisedBack && v.promisedBack < v.receivedAt.slice(0, 10)) {
      ctx.addIssue({
        code: "custom",
        path: ["promisedBack"],
        message: "It cannot be promised back before it arrived.",
      });
    }
  });

export type ReceiveInInput = z.infer<typeof receiveInSchema>;

export function parseReceiveIn(formData: FormData) {
  return receiveInSchema.safeParse({
    clientId: formData.get("clientId"),
    description: formData.get("description"),
    stageCode: formData.get("stageCode"),
    receivedAt: formData.get("receivedAt"),
    receivedQty: formData.get("receivedQty"),
    unit: formData.get("unit"),
    promisedBack: formData.get("promisedBack") ?? undefined,
    theirChallanNo: formData.get("theirChallanNo") ?? undefined,
    remarks: formData.get("remarks") ?? undefined,
  });
}

/** Material going back to them. */
export const returnOutSchema = z.object({
  jobWorkInId: z.string().uuid(),
  returnedAt: isoDateTime,
  returnedQty: qty("how many went back"),
  ourChallanNo: optionalText(60),
  remarks: optionalText(300),
});

export function parseReturnOut(formData: FormData) {
  return returnOutSchema.safeParse({
    jobWorkInId: formData.get("jobWorkInId"),
    returnedAt: formData.get("returnedAt"),
    returnedQty: formData.get("returnedQty"),
    ourChallanNo: formData.get("ourChallanNo") ?? undefined,
    remarks: formData.get("remarks") ?? undefined,
  });
}

/**
 * Recording that a bill was raised, or that it was paid.
 *
 * ONE SCHEMA FOR BOTH, because the two are the same act at different stages and
 * the pairing rules only make sense together: a reference with no date is half
 * a record, and a payment against no bill is money this register has no
 * business knowing about.
 */
export const billingSchema = z
  .object({
    jobWorkInId: z.string().uuid(),
    billedOn: optionalDate,
    billRef: optionalText(60),
    paidOn: optionalDate,
    paymentRef: optionalText(60),
  })
  .superRefine((v, ctx) => {
    if (!!v.billedOn !== !!v.billRef) {
      ctx.addIssue({
        code: "custom",
        path: v.billedOn ? ["billRef"] : ["billedOn"],
        message: "A bill needs both the date and the number from Busy.",
      });
    }
    if (!!v.paidOn !== !!v.paymentRef) {
      ctx.addIssue({
        code: "custom",
        path: v.paidOn ? ["paymentRef"] : ["paidOn"],
        message: "A payment needs both the date and its reference.",
      });
    }
    if (v.paidOn && !v.billedOn) {
      ctx.addIssue({
        code: "custom",
        path: ["paidOn"],
        message: "Record the bill before the payment — nothing is owed until a bill exists.",
      });
    }
    if (v.paidOn && v.billedOn && v.paidOn < v.billedOn) {
      ctx.addIssue({
        code: "custom",
        path: ["paidOn"],
        message: "It cannot have been paid before it was billed.",
      });
    }
  });

export function parseBilling(formData: FormData) {
  return billingSchema.safeParse({
    jobWorkInId: formData.get("jobWorkInId"),
    billedOn: formData.get("billedOn") ?? undefined,
    billRef: formData.get("billRef") ?? undefined,
    paidOn: formData.get("paidOn") ?? undefined,
    paymentRef: formData.get("paymentRef") ?? undefined,
  });
}

/** One payment chase against a party. */
export const paymentFollowUpSchema = z
  .object({
    clientId: z.string().uuid(),
    chasedAt: isoDateTime,
    note: z
      .string()
      .trim()
      .min(1, "Say what they told you — a follow-up with nothing in it reads as no follow-up.")
      .max(500),
    promisedPayBy: optionalDate,
  })
  .superRefine((v, ctx) => {
    if (v.promisedPayBy && v.promisedPayBy < v.chasedAt.slice(0, 10)) {
      ctx.addIssue({
        code: "custom",
        path: ["promisedPayBy"],
        message: "They cannot have promised a day that had already gone.",
      });
    }
  });

export function parsePaymentFollowUp(formData: FormData) {
  return paymentFollowUpSchema.safeParse({
    clientId: formData.get("clientId"),
    chasedAt: formData.get("chasedAt"),
    note: formData.get("note"),
    promisedPayBy: formData.get("promisedPayBy") ?? undefined,
  });
}

/** Flagging a party as one that sends material for job work. */
export const partyFlagSchema = z.object({
  clientId: z.string().uuid(),
  doesJobWork: z
    .union([z.literal("on"), z.literal("true"), z.literal("false"), z.literal("")])
    .optional()
    .transform((v) => v === "on" || v === "true"),
});

export function parsePartyFlag(formData: FormData) {
  return partyFlagSchema.safeParse({
    clientId: formData.get("clientId"),
    doesJobWork: formData.get("doesJobWork") ?? undefined,
  });
}

export const idSchema = z.object({ id: z.string().uuid() });

export function parseId(formData: FormData) {
  return idSchema.safeParse({ id: formData.get("id") });
}

/**
 * The payment chase interval, in days.
 *
 * SEPARATE FROM the outward chase window on purpose: how long you leave a
 * laminator alone and how long you leave an accounts department alone are
 * different judgements, and one setting serving both would mean neither could
 * be tuned honestly. Both are UNVERIFIED estimates and both are tunable.
 */
export const paymentChaseWindowSchema = z.coerce
  .number()
  .int("Must be a whole number of days.")
  .min(0, "Cannot be negative.")
  .max(90, "Beyond 90 days a bill is a bad debt, not a follow-up.");
