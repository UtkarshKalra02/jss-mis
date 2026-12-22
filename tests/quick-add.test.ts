import { describe, expect, it } from "vitest";

import { quickMaterialSchema } from "@/modules/materials/validation";
import { vendorSchema } from "@/modules/job-work-out/validation";

const UUID = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

/**
 * MAKE THE MASTER FROM THE FIELD THAT NEEDS IT (23 Dec 2026).
 *
 * Utkarsh: "Apply the + New treatment to the other masters too." These pin what
 * a quick-add will and will not accept, because the whole value of the pattern
 * is that it writes a REAL master row — one the master screen would also have
 * accepted — rather than a shortcut record that has to be cleaned up later.
 */
describe("adding a material from the goods receipt", () => {
  const ok = { name: "Art Card 300 gsm", categoryId: UUID, typeId: OTHER, unit: "Sheet" };

  it("takes the four things a material cannot exist without", () => {
    const r = quickMaterialSchema.safeParse(ok);
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.name).toBe("Art Card 300 gsm");
  });

  it("trims the name, so a stray space is not a different material", () => {
    const r = quickMaterialSchema.safeParse({ ...ok, name: "  Maplitho 90  " });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.name).toBe("Maplitho 90");
  });

  it("refuses a nameless material", () => {
    const r = quickMaterialSchema.safeParse({ ...ok, name: "   " });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]!.message).toMatch(/name/i);
  });

  /*
   * The SKU is built from the category and type codes, so neither can be
   * defaulted or guessed — an empty string is not a category.
   */
  it("refuses a material with no category or no type", () => {
    expect(quickMaterialSchema.safeParse({ ...ok, categoryId: "" }).success).toBe(false);
    expect(quickMaterialSchema.safeParse({ ...ok, typeId: "" }).success).toBe(false);
  });

  /*
   * THE ONE THAT MATTERS MOST. A wrong unit does not fail — it silently records
   * 500 kilos as 500 sheets, and every later quantity inherits the lie. So it
   * is asked for, never defaulted, and only the real units are accepted.
   */
  it("refuses a unit that is not one of the real ones", () => {
    for (const unit of ["", "sheet", "Sheets", "Box", "Ream"]) {
      expect(quickMaterialSchema.safeParse({ ...ok, unit }).success).toBe(false);
    }
  });

  it("takes every unit the store actually counts in", () => {
    for (const unit of ["Sheet", "Kg", "Ltr", "Pc", "Pkt"]) {
      expect(quickMaterialSchema.safeParse({ ...ok, unit }).success).toBe(true);
    }
  });
});

/**
 * The vendor quick-add reuses addVendorAction rather than adding a second write
 * path, so what it accepts is exactly what the vendor master accepts. These pin
 * that, so a later loosening of one is a failure in both.
 */
describe("adding a job-work vendor from the consignment form", () => {
  it("takes a name alone", () => {
    expect(vendorSchema.safeParse({ name: "Shree Lamination" }).success).toBe(true);
  });

  it("refuses a name too short to recognise in a list", () => {
    expect(vendorSchema.safeParse({ name: "S" }).success).toBe(false);
    expect(vendorSchema.safeParse({ name: "  " }).success).toBe(false);
  });

  it("keeps the phone, which is the point of a register you chase", () => {
    const r = vendorSchema.safeParse({ name: "Shree Lamination", phone: "98110 00000" });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.phone).toBe("98110 00000");
  });
});
