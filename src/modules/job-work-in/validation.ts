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
    partyId: z.string().uuid("Choose the party whose material this is."),
    description: z
      .string()
      .trim()
      .min(1, "Say what arrived — their material has no item code to fall back on.")
      .max(300),
    /**
     * MANY PROCESSES, NOT ONE (0062).
     *
     * Utkarsh, 22 Dec 2026: "multiple processes can also be done for job work."
     * A party sends printed board for lamination AND die-cutting AND pasting,
     * and a single stage_code could name only the first.
     *
     * At least one is required, because a consignment with no process does not
     * say what we are meant to do with their material. Duplicates are stripped
     * here rather than refused: the form is a multi-select and a double click
     * is not a mistake worth a red sentence.
     */
    /*
     * ONE ENTRY PER PROCESS, each carrying its own kind (0073).
     *
     * The form sends "optionId|valueId" as a single token rather than two
     * parallel arrays, because parallel arrays desync the moment one entry is
     * dropped or reordered — and the failure is silent: the wrong kind recorded
     * against the wrong process. A pair that travels together cannot.
     *
     * The value may be blank: Paper Cutting and the manual pastings have no
     * kinds to choose between. Whether a kind was REQUIRED is decided against
     * the database, in the action, because only the database knows which
     * options have values.
     */
    processes: z
      .array(
        z.object({
          optionId: z.uuid("Choose a process from the list."),
          valueId: z.union([z.uuid(), z.literal("")]),
        }),
      )
      .min(1, "Choose at least one process.")
      /* By option: the same service cannot be asked for twice, but two
         different laminations at the same stage are legitimate. */
      .transform((v) => {
        const seen = new Set<string>();
        return v.filter((p) => (seen.has(p.optionId) ? false : (seen.add(p.optionId), true)));
      }),
    receivedAt: isoDateTime,
    // The module's own helper, which strips the commas somebody types into a
    // quantity. Replacing it with plain z.coerce.number(), which the first
    // draft of this did, refuses "8,000" — and the register's own test fixture
    // is written that way precisely because that is what people type.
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
        message: "We cannot promise their material back before it arrived.",
      });
    }
  });

export type ReceiveInInput = z.infer<typeof receiveInSchema>;

export function parseReceiveIn(formData: FormData) {
  return receiveInSchema.safeParse({
    partyId: formData.get("partyId") ?? "",
    description: formData.get("description") ?? "",
    // getAll: the process picker is a multi-select, so one name carries many
    // values. formData.get() would silently keep the first and drop the rest,
    // which is the kind of bug that only shows up on the second process.
    processes: formData
      .getAll("processes")
      .map(String)
      .filter((v) => v.length > 0)
      .map((token) => {
        const [optionId = "", valueId = ""] = token.split("|");
        return { optionId, valueId };
      }),
    receivedAt: formData.get("receivedAt") ?? "",
    receivedQty: String(formData.get("receivedQty") ?? "").replace(QTY_NOISE, ""),
    unit: formData.get("unit") ?? "Sheet",
    promisedBack: formData.get("promisedBack") ?? "",
    theirChallanNo: formData.get("theirChallanNo") ?? "",
  });
}

export const returnOutSchema = z.object({
  jobWorkInId: z.string().uuid(),
  returnedAt: isoDateTime,
  returnedQty: qty("how many went back"),
  /* ourChallanNo left this form in 0071 — the register numbers it now. */
  remarks: optionalText(300),
});

export function parseReturnOut(formData: FormData) {
  return returnOutSchema.safeParse({
    jobWorkInId: formData.get("jobWorkInId"),
    returnedAt: formData.get("returnedAt"),
    returnedQty: formData.get("returnedQty"),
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
    partyId: z.string().uuid(),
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
    partyId: formData.get("partyId"),
    chasedAt: formData.get("chasedAt"),
    note: formData.get("note"),
    promisedPayBy: formData.get("promisedPayBy") ?? undefined,
  });
}

/** Flagging a party as one that sends material for job work. */
/**
 * A job-work party (0062), replacing the flag that used to sit on `client`.
 *
 * `code` is typed and uniqueness-checked in the action, exactly like
 * client.code — the office already names parties the way it names clients.
 *
 * Payment terms matter more here than anywhere else in this module: the due
 * date is billed_on + this number, which is what lets the dues screen say
 * "24 days past terms" without the system holding a rupee figure.
 */
export const partySchema = z.object({
  code: z.string().trim().min(1, "Give the party a code").max(30),
  name: z.string().trim().min(1, "Give the party a name").max(200),
  gstin: z.string().trim().max(20).optional().nullable(),
  addressLine1: z.string().trim().max(200).optional().nullable(),
  addressLine2: z.string().trim().max(200).optional().nullable(),
  city: z.string().trim().max(100).optional().nullable(),
  state: z.string().trim().max(100).optional().nullable(),
  pincode: z.string().trim().max(10).optional().nullable(),
  contactName: z.string().trim().max(120).optional().nullable(),
  contactPhone: z.string().trim().max(40).optional().nullable(),
  contactEmail: z.string().trim().max(200).optional().nullable(),
  paymentTermsDays: z.coerce
    .number({ message: "How many days do they get to pay?" })
    .int()
    .min(0, "Nobody pays in negative days")
    .max(365, "More than a year is not a payment term"),
  notes: z.string().trim().max(1000).optional().nullable(),
});

export type PartyInput = z.infer<typeof partySchema>;

function blankToNull(v: FormDataEntryValue | null): string | null {
  const s = String(v ?? "").trim();
  return s.length > 0 ? s : null;
}

export function parseParty(formData: FormData) {
  return partySchema.safeParse({
    code: formData.get("code") ?? "",
    name: formData.get("name") ?? "",
    gstin: blankToNull(formData.get("gstin")),
    addressLine1: blankToNull(formData.get("addressLine1")),
    addressLine2: blankToNull(formData.get("addressLine2")),
    city: blankToNull(formData.get("city")),
    state: blankToNull(formData.get("state")),
    pincode: blankToNull(formData.get("pincode")),
    contactName: blankToNull(formData.get("contactName")),
    contactPhone: blankToNull(formData.get("contactPhone")),
    contactEmail: blankToNull(formData.get("contactEmail")),
    paymentTermsDays: formData.get("paymentTermsDays") ?? "30",
    notes: blankToNull(formData.get("notes")),
  });
}

/**
 * Adding or removing one process on a consignment that already exists.
 *
 * Separate from receiveInSchema because the floor discovers a fourth process
 * halfway through — "they also want it pasted" — and re-entering the whole
 * consignment to record that would be absurd.
 */
export const processSchema = z.object({
  jobWorkInId: z.string().uuid(),
  stageCode: z.string().trim().min(1, "Which process?"),
  /* Which KIND (0073). The option is required here because this form is now
     driven by the service list; the stage rides along from the chosen option
     rather than being picked separately, which is how "stage LAMINATION, kind
     Binding" would otherwise get recorded. */
  fabricationOptionId: z.uuid("Choose a process from the list."),
  fabricationValueId: z.union([z.uuid(), z.literal("")]).optional(),
  seq: z.coerce.number().int().positive().optional().nullable(),
});

export function parseProcess(formData: FormData) {
  const rawSeq = String(formData.get("seq") ?? "").trim();
  return processSchema.safeParse({
    jobWorkInId: formData.get("jobWorkInId") ?? "",
    stageCode: formData.get("stageCode") ?? "",
    fabricationOptionId: formData.get("fabricationOptionId") ?? "",
    fabricationValueId: formData.get("fabricationValueId") ?? "",
    seq: rawSeq.length > 0 ? rawSeq : null,
  });
}

/** Putting a consignment onto a job card, or taking it off again (0062). */
export const cardLinkSchema = z.object({
  jobWorkInId: z.string().uuid(),
  jobCardId: z.string().uuid("Choose a job card"),
});

export function parseCardLink(formData: FormData) {
  return cardLinkSchema.safeParse({
    jobWorkInId: formData.get("jobWorkInId") ?? "",
    jobCardId: formData.get("jobCardId") ?? "",
  });
}

/**
 * Raising a job card FOR a consignment, rather than putting it on somebody
 * else's (24 Dec 2026).
 *
 * The planned date is optional and is the only thing asked for. Utkarsh: the
 * card is "just for record and for the floor" — so there is no machine, no
 * paper spec and no plate, because none of those are true of a card that never
 * reaches a press schedule. A date is kept because a sheet saying "by Thursday"
 * is worth having, and because the JWC number's financial year is taken from
 * the card's own date exactly as JC's is (F10).
 */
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
