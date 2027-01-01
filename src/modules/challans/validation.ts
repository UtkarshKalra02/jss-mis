import { z } from "zod";

import { CHALLAN_KINDS, CHALLAN_ORIGINS } from "./constants";

/**
 * A challan, as typed.
 *
 * Utkarsh, 31 Dec 2026: *"I need all challans which are made to be made here as
 * well. Or if made on paper type the details in the system. So no challan is
 * lost."*
 */

const QTY_NOISE = /[,\s]/g;

/**
 * UNVERIFIED. Ten million of anything on one line, to catch a stray keypress
 * rather than express a rule anybody stated. The same guess as the quotation's,
 * and it should be replaced by a real figure the first time somebody hits it.
 */
const MAX_QTY = 10_000_000;

function blankToUndefined(v: unknown) {
  if (typeof v !== "string") return v ?? undefined;
  const t = v.trim();
  return t === "" ? undefined : t;
}

const optional = (max: number) =>
  z.preprocess(blankToUndefined, z.string().trim().max(max).optional());

export const challanItemSchema = z.object({
  lineNo: z.number().int().positive(),
  description: z
    .string()
    .trim()
    .min(1, "Say what is going out on each line.")
    .max(500, "Keep each line short — the detail belongs in remarks."),
  qty: z.preprocess(
    (v) => (typeof v === "string" ? Number(v.replace(QTY_NOISE, "")) : v),
    z
      .number({ message: "How many?" })
      .positive("A quantity has to be more than nothing.")
      .max(MAX_QTY, "That quantity looks like a slipped key. Check it.")
      /* Quarters, like paper since 0068 — half a ream really does go out. */
      .refine((n) => Number.isInteger(n * 4), {
        message: "Quantity goes in whole units or quarters — 2, 2.25, 2.5, 2.75.",
      }),
  ),
  unit: z.string().trim().min(1, "Which unit?").max(20),
  remarks: optional(200),
});

export const challanSchema = z.object({
  challanDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Which date?"),
  kind: z.enum(CHALLAN_KINDS, { message: "What is this challan for?" }),
  origin: z.enum(CHALLAN_ORIGINS, { message: "Was this issued here or on paper?" }),

  partyName: z
    .string()
    .trim()
    .min(1, "Who is this going to?")
    .max(200, "Keep the name short — the address has its own box."),
  partyAddress: optional(400),
  partyGstin: optional(20),
  shipTo: optional(400),

  vehicleNo: optional(30),
  transporter: optional(120),
  /*
   * RECORDED, NOT COMPUTED. Rule 5: this system holds references and dates, and
   * an e-way bill is raised on the government portal, not here. The number goes
   * on the transporter's copy so a checkpost can match the two.
   */
  ewayBillNo: optional(30),

  remarks: optional(500),

  items: z
    .array(challanItemSchema)
    .min(1, "A challan with nothing on it is not a challan.")
    .max(40, "Forty lines is the most one challan takes.")
    .refine(
      (rows) => new Set(rows.map((r) => r.lineNo)).size === rows.length,
      { message: "Two lines have the same number." },
    ),
});

export type ChallanInput = z.infer<typeof challanSchema>;

/**
 * Reads the flat form back into lines.
 *
 * DRIVEN BY DECLARED LINE NUMBERS, not by counting from zero — the same rule as
 * the quotation form, and for the same reason: deleting line 2 of 3 must leave
 * a gap rather than shifting line 3's description onto line 2's row. On a
 * document that travels with goods, that would send the wrong description out
 * of the gate.
 */
export function readChallanForm(formData: FormData) {
  const declared = String(formData.get("itemLines") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s !== "")
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0);

  const items = declared.map((lineNo) => ({
    lineNo,
    description: formData.get(`item.${lineNo}.description`) ?? "",
    qty: formData.get(`item.${lineNo}.qty`) ?? "",
    unit: formData.get(`item.${lineNo}.unit`) ?? "",
    remarks: formData.get(`item.${lineNo}.remarks`) ?? undefined,
  }));

  return {
    challanDate: formData.get("challanDate") ?? "",
    kind: formData.get("kind") ?? "",
    origin: formData.get("origin") ?? "Issued here",
    partyName: formData.get("partyName") ?? "",
    partyAddress: formData.get("partyAddress") ?? undefined,
    partyGstin: formData.get("partyGstin") ?? undefined,
    shipTo: formData.get("shipTo") ?? undefined,
    vehicleNo: formData.get("vehicleNo") ?? undefined,
    transporter: formData.get("transporter") ?? undefined,
    ewayBillNo: formData.get("ewayBillNo") ?? undefined,
    remarks: formData.get("remarks") ?? undefined,
    items,
  };
}
