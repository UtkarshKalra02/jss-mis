/**
 * The three copies a challan prints in.
 *
 * Utkarsh, 31 Dec 2026: *"challan should have 3 copies when printed."* Asked
 * which wording, he chose plain words over Original / Duplicate / Triplicate —
 * so these say who each copy is for rather than naming a rank a new clerk has
 * to learn.
 *
 * THE ORDER IS THE ORDER THEY ARE HANDED OVER: the consignee's copy travels
 * with the goods and is the one signed for, the transporter keeps the second,
 * and the third stays in the file. Printed in that order so the top sheet is
 * the one that leaves.
 */
export const CHALLAN_COPIES = [
  "Consignee copy",
  "Transporter copy",
  "Our copy",
] as const;

export const CHALLAN_KINDS = [
  "Material out for a process",
  "Party's material returned",
  "Other",
] as const;

export const CHALLAN_ORIGINS = ["Issued here", "Written on paper"] as const;

export type ChallanKind = (typeof CHALLAN_KINDS)[number];
export type ChallanOrigin = (typeof CHALLAN_ORIGINS)[number];
