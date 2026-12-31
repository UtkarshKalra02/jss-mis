import { describe, expect, it } from "vitest";

import {
  applyRateOverrides,
  PREFILLED_RATES,
  RATE_DEVIATION,
  RATE_LABELS,
  RATE_SETTING_KEYS,
  rateDeviations,
  RULEBOOK_RATES,
} from "@/modules/costing/rates";
import {
  parseCostingRates,
  parseCostingSheet,
  toRateEntries,
  RATE_FIELDS,
} from "@/modules/costing/validation";

/**
 * The costing form's contract with the browser — section DD.
 *
 * THE WHOLE FILE IS ABOUT ONE DISTINCTION: a blank box means NOBODY HAS SAID,
 * and it must never arrive as 0. The engine prices those two differently on
 * purpose — a job with no die charge and a job whose die nobody has priced are
 * not the same job — so if `undefined` ever collapses to `0` here, every
 * unanswered question silently becomes a confirmed zero and the quotation goes
 * out too cheap with nothing on screen to say so.
 *
 * IT USES A REAL FormData, never a hand-written object. `FormData.get()`
 * returns **null** for a field the form did not render and zod's `.optional()`
 * permits `undefined`, not null — the trap that once refused every delegation
 * status change. A hand-written object is what the author already believes the
 * form posts, which is exactly the belief that is wrong.
 */

/** The minimum a costing needs: a job and a sheet. */
function form(extra: Record<string, string> = {}): FormData {
  const fd = new FormData();
  fd.set("jobName", "Mono carton");
  fd.set("sheetLengthIn", "25");
  fd.set("sheetWidthIn", "36");
  fd.set("gsm", "300");
  fd.set("actualSheets", "5000");
  for (const [k, v] of Object.entries(extra)) fd.set(k, v);
  return fd;
}

describe("a blank box is a question, not a zero", () => {
  it("leaves every optional number undefined when the form omits it", () => {
    const parsed = parseCostingSheet(form());
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;

    const v = parsed.data;
    // Each of these is a head the rulebook says to ASK about. A 0 here would
    // be the engine being told there is nothing to charge.
    expect(v.paperRate).toBeUndefined();
    expect(v.dieCharge).toBeUndefined();
    expect(v.foilBlockCharge).toBeUndefined();
    expect(v.manualPastingCharge).toBeUndefined();
    expect(v.labour).toBeUndefined();
    expect(v.freight).toBeUndefined();
    expect(v.pvc).toBeUndefined();
    expect(v.hslCoating).toBeUndefined();
    expect(v.primer).toBeUndefined();
    expect(v.ups).toBeUndefined();
    expect(v.quotedQty).toBeUndefined();
    expect(v.marginPct).toBeUndefined();
  });

  it("leaves them undefined when the box is rendered but left empty", () => {
    // Not the same case: an empty string reaches the server, and Number("") is
    // 0. This is the path that actually happens on a submitted form.
    const parsed = parseCostingSheet(
      form({
        paperRate: "",
        dieCharge: "",
        labour: "",
        ups: "",
        marginPct: "",
        hslCoating: "",
        primer: "",
      }),
    );
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;

    expect(parsed.data.paperRate).toBeUndefined();
    expect(parsed.data.dieCharge).toBeUndefined();
    expect(parsed.data.labour).toBeUndefined();
    expect(parsed.data.ups).toBeUndefined();
    expect(parsed.data.marginPct).toBeUndefined();
    /*
     * 31 Dec 2026. These two matter more than most here: they are always
     * rendered, with no tick box in front of them, so EVERY costing submits
     * them empty. If "" became 0, every quotation would carry "HSL coating —
     * Confirmed as nil" for a coating nobody was ever asked about.
     */
    expect(parsed.data.hslCoating).toBeUndefined();
    expect(parsed.data.primer).toBeUndefined();
  });

  it("keeps a typed zero as a confirmed zero — an existing die costs nothing", () => {
    const parsed = parseCostingSheet(form({ dieCharge: "0", freight: "0" }));
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;

    expect(parsed.data.dieCharge).toBe(0);
    expect(parsed.data.freight).toBe(0);
  });
});

describe("the spot UV frame has three answers", () => {
  it("reads an unanswered select as undefined, not as no", () => {
    const parsed = parseCostingSheet(form({ spotUv: "on", spotUvFrame: "" }));
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.spotUvFrame).toBeUndefined();
  });

  it("reads yes and no as themselves", () => {
    const yes = parseCostingSheet(form({ spotUvFrame: "yes" }));
    const no = parseCostingSheet(form({ spotUvFrame: "no" }));
    expect(yes.success && yes.data.spotUvFrame).toBe(true);
    expect(no.success && no.data.spotUvFrame).toBe(false);
  });
});

describe("checkboxes", () => {
  it("reads an absent checkbox as false, not as undefined", () => {
    // These are genuine yes-or-no questions, unlike the frame: a job either
    // has die cutting or it does not, and the form always shows the box.
    const parsed = parseCostingSheet(form());
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.varnish).toBe(false);
    expect(parsed.data.dieCutting).toBe(false);
    expect(parsed.data.foiling).toBe(false);
  });

  it('reads "on" as true', () => {
    const parsed = parseCostingSheet(form({ dieCutting: "on", foiling: "on" }));
    expect(parsed.success && parsed.data.dieCutting).toBe(true);
    expect(parsed.success && parsed.data.foiling).toBe(true);
  });
});

describe("what the form refuses", () => {
  it("refuses varnish together with lamination, naming the box", () => {
    const parsed = parseCostingSheet(form({ varnish: "on", lamination: "Matte" }));
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(parsed.error.issues[0]!.path).toEqual(["varnish"]);
    expect(parsed.error.issues[0]!.message).toContain("alternatives");
  });

  it("refuses lock pasting without ups", () => {
    const bad = parseCostingSheet(form({ pasting: "Lock" }));
    expect(bad.success).toBe(false);
    if (!bad.success) expect(bad.error.issues[0]!.message).toContain("ups");

    const good = parseCostingSheet(form({ pasting: "Lock", ups: "4" }));
    expect(good.success).toBe(true);
  });

  it("refuses a gross margin of 100% and allows a markup of 150%", () => {
    const bad = parseCostingSheet(form({ marginPct: "100", marginMode: "gross_margin" }));
    expect(bad.success).toBe(false);

    const good = parseCostingSheet(form({ marginPct: "150", marginMode: "markup" }));
    expect(good.success).toBe(true);
  });

  it("refuses both a client id and a typed client name", () => {
    const parsed = parseCostingSheet(
      form({
        clientId: "11111111-1111-4111-8111-111111111111",
        clientName: "Somebody Else Ltd",
      }),
    );
    expect(parsed.success).toBe(false);
  });

  it("takes a comma in a figure and refuses letters", () => {
    const ok = parseCostingSheet(form({ actualSheets: "5,000", paperRate: "1,250.50" }));
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.actualSheets).toBe(5000);
      expect(ok.data.paperRate).toBe(1250.5);
    }

    expect(parseCostingSheet(form({ paperRate: "eighty five" })).success).toBe(false);
  });

  it("refuses a sheet with no job name", () => {
    const fd = form();
    fd.set("jobName", " ");
    expect(parseCostingSheet(fd).success).toBe(false);
  });
});

describe("colour counts", () => {
  it("default to zero, because zero IS the answer for an absent plate type", () => {
    const parsed = parseCostingSheet(form());
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.coloursNormal).toBe(0);
    expect(parsed.data.coloursMetallicUv).toBe(0);
  });

  /* Two boxes, not three, since DD12: "Metallic/UV/LED is the same thing." */
  it("have no separate UV box left to fill in", () => {
    const fd = form();
    fd.set("coloursUv", "4");
    const parsed = parseCostingSheet(fd);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.coloursMetallicUv).toBe(0);
    expect("coloursUv" in parsed.data).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/* The job size (DD12)                                                         */
/* -------------------------------------------------------------------------- */

describe("the three sizes", () => {
  it("leaves part and carton optional — a job with no coating needs neither", () => {
    const parsed = parseCostingSheet(form());
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.partLengthIn).toBeUndefined();
    expect(parsed.data.partWidthIn).toBeUndefined();
    expect(parsed.data.jobLengthIn).toBeUndefined();
    expect(parsed.data.jobWidthIn).toBeUndefined();
  });

  /* ONE, not zero and not undefined. Zero parts would make every per-part head
   * free and leave a total that still looks like a number. */
  it("defaults parts per sheet to one, the identity", () => {
    const parsed = parseCostingSheet(form());
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.partsPerSheet).toBe(1);
  });

  it("refuses zero parts to a sheet", () => {
    const fd = form();
    fd.set("partsPerSheet", "0");
    expect(parseCostingSheet(fd).success).toBe(false);
  });

  it("takes inches with a decimal, like a 12.5″ part", () => {
    const fd = form();
    fd.set("partLengthIn", "18");
    fd.set("partWidthIn", "12.5");
    fd.set("jobLengthIn", "9.5");
    fd.set("jobWidthIn", "8");
    fd.set("partsPerSheet", "4");
    const parsed = parseCostingSheet(fd);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.partLengthIn).toBe(18);
    expect(parsed.data.partWidthIn).toBe(12.5);
    expect(parsed.data.jobLengthIn).toBe(9.5);
    expect(parsed.data.partsPerSheet).toBe(4);
  });

  /*
   * BOTH OR NEITHER, and this is the test that earns its keep. One dimension
   * typed reads to the engine as no size at all, so every coating would go
   * uncosted while the box that IS filled in makes the screen look answered.
   * Refused here, where the empty box can be pointed at.
   */
  it("refuses one dimension on its own, and says which box is empty", () => {
    for (const [given, wanted] of [
      ["jobLengthIn", "jobWidthIn"],
      ["jobWidthIn", "jobLengthIn"],
      ["partLengthIn", "partWidthIn"],
      ["partWidthIn", "partLengthIn"],
    ]) {
      const fd = form();
      fd.set(given, "10");
      const parsed = parseCostingSheet(fd);
      expect(parsed.success, given).toBe(false);
      if (parsed.success) continue;
      const paths = parsed.error.issues.map((i) => i.path.join("."));
      expect(paths, given).toContain(wanted);
    }
  });

  it("refuses a carton of zero inches, which is not a size", () => {
    const fd = form();
    fd.set("jobLengthIn", "0");
    fd.set("jobWidthIn", "8");
    expect(parseCostingSheet(fd).success).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/* The rate overlay                                                            */
/* -------------------------------------------------------------------------- */

describe("applyRateOverrides", () => {
  it("returns the defaults when nothing is stored", () => {
    const { rates, overridden, rejected } = applyRateOverrides({});
    expect(rates).toEqual(RULEBOOK_RATES);
    expect(overridden).toEqual([]);
    expect(rejected).toEqual([]);
  });

  it("takes a stored value over the default and says which", () => {
    const key = RATE_SETTING_KEYS.printingNormalPer1000;
    const { rates, overridden } = applyRateOverrides({ [key]: "1200" });
    expect(rates.printingNormalPer1000).toBe(1200);
    expect(overridden).toEqual([key]);
  });

  it("carries the three decimal rates exactly", () => {
    // app_setting stores text, which is the only reason ₹1.25 a sheet and the
    // 2.5 area factor survive at all — app_setting_int could not hold them.
    const { rates } = applyRateOverrides({
      [RATE_SETTING_KEYS.spotUvPerSheet]: "1.25",
      [RATE_SETTING_KEYS.foilingAreaFactor]: "2.5",
      [RATE_SETTING_KEYS.foilingRunningPerSheet]: "1.5",
    });
    expect(rates.spotUvPerSheet).toBe(1.25);
    expect(rates.foilingAreaFactor).toBe(2.5);
    expect(rates.foilingRunningPerSheet).toBe(1.5);
  });

  it("ignores a value that does not parse and names it, rather than printing NaN", () => {
    const key = RATE_SETTING_KEYS.varnishDivisor;
    for (const bad of ["", "abc", "0", "-5"]) {
      const { rates, rejected } = applyRateOverrides({ [key]: bad });
      expect(rates.varnishDivisor, bad).toBe(RULEBOOK_RATES.varnishDivisor);
      expect(rejected, bad).toEqual([key]);
    }
  });

  it("does not report a stored value equal to the default as an override", () => {
    const key = RATE_SETTING_KEYS.platingNormal;
    const { overridden } = applyRateOverrides({ [key]: String(RULEBOOK_RATES.platingNormal) });
    expect(overridden).toEqual([]);
  });

  it("has a key for every rate the engine reads", () => {
    // `satisfies` already pins this at compile time; this catches the reverse —
    // a key left behind after a rate is renamed.
    expect(Object.keys(RATE_SETTING_KEYS).sort()).toEqual(Object.keys(RULEBOOK_RATES).sort());
  });
});

/* -------------------------------------------------------------------------- */
/* The rate boxes (DD10)                                                      */
/* -------------------------------------------------------------------------- */

/**
 * *Utkarsh, 5 Dec 2026: "for final calculation rates should be entered manually
 * for now, we can change it afterwards."*
 *
 * The rates are posted by the same form as the job, under `rate_<field>` names.
 * What these tests pin is that an untyped rate does not reach the snapshot at
 * all — not as 0, not as null, not as the rulebook's figure. A key present with
 * a falsy value would be worse than useless: `readRate` refuses it, so the head
 * would be uncosted AND the sheet would claim to have recorded a rate.
 */
function rateForm(entries: Record<string, string> = {}): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(entries)) fd.set(`rate_${k}`, v);
  return fd;
}

describe("the rate boxes", () => {
  it("has a box for every rate the engine can read", () => {
    expect([...RATE_FIELDS].sort()).toEqual(Object.keys(RULEBOOK_RATES).sort());
  });

  it("keeps out of the snapshot entirely what nobody typed", () => {
    const parsed = parseCostingRates(rateForm({ printingNormalPer1000: "1000" }));
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;

    const entries = toRateEntries(parsed.data);
    expect(entries).toEqual({ printingNormalPer1000: 1000 });

    // Not a key with a falsy value — no key at all.
    expect("platingNormal" in entries).toBe(false);
    expect(Object.keys(entries)).toHaveLength(1);
  });

  it("reads a blank box and an absent box the same way", () => {
    const blank = parseCostingRates(rateForm({ platingNormal: "", varnishDivisor: "   " }));
    expect(blank.success).toBe(true);
    if (blank.success) expect(toRateEntries(blank.data)).toEqual({});

    const absent = parseCostingRates(rateForm());
    expect(absent.success).toBe(true);
    if (absent.success) expect(toRateEntries(absent.data)).toEqual({});
  });

  it("refuses a rate of zero and says to leave it blank instead", () => {
    const parsed = parseCostingRates(rateForm({ platingNormal: "0" }));
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues[0]!.message).toContain("a rate of zero is not a rate");
    }
  });

  it("takes a comma, a rupee sign and up to four decimals", () => {
    const parsed = parseCostingRates(
      rateForm({
        platingNormal: "₹1,250",
        spotUvPerSheet: "1.25",
        foilingAreaFactor: "2.5",
        laminationSilverDivisor: "175.1234",
      }),
    );
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;

    const entries = toRateEntries(parsed.data);
    expect(entries.platingNormal).toBe(1250);
    expect(entries.spotUvPerSheet).toBe(1.25);
    expect(entries.foilingAreaFactor).toBe(2.5);
    expect(entries.laminationSilverDivisor).toBe(175.1234);
  });

  it("refuses letters, naming the rate in the words the form uses", () => {
    const parsed = parseCostingRates(rateForm({ lockPastingPer1000Pieces: "two fifty" }));
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues[0]!.message).toContain("Lock pasting rate");
      // The unit is in the label, because "250" is ambiguous by a factor of a
      // thousand between per piece and per 1,000 pieces.
      expect(parsed.error.issues[0]!.message).toContain("1,000 FINISHED PIECES");
    }
  });
});

/**
 * Which rates arrive filled in.
 *
 * *Utkarsh, 5 Dec 2026: "No, the fixed divisors should be pre entered unless
 * changed."*
 *
 * The split is the point, and it is a split by KIND and not by convenience: a
 * divisor is how the process turns a sheet's area into money and does not move;
 * a rupee rate is what the factory charges this month and is the figure that
 * drifts. Prices stay blank so that typing one is the act of confirming it,
 * which is the whole of DD10 and is what these tests protect.
 *
 * The prefilling itself happens in the form component and cannot be asserted
 * here — there are no component tests in this project (see BACKLOG.md). What
 * CAN be pinned, and is what would actually go wrong, is the membership of the
 * set: one price slipping into it would put an unverified figure into a box
 * where it gets accepted without being read.
 */
describe("the prefilled set", () => {
  it("is exactly the divisors, and nothing that carries a rupee rate", () => {
    const prefilled = [...PREFILLED_RATES].sort();

    expect(prefilled).toEqual(
      [
        "fullUvDivisor",
        "hybridUvDivisor",
        "laminationGlossDivisor",
        "laminationMatteDivisor",
        "laminationSilverDivisor",
        "laminationThermalDivisor",
        "varnishDivisor",
      ].sort(),
    );

    // Said the other way round too, because the list above is what a future
    // addition would be appended to without thinking: every member must be a
    // divisor by name.
    for (const key of prefilled) {
      expect(key, key).toMatch(/Divisor$/);
    }
  });

  it("leaves every price out, by name", () => {
    for (const key of RATE_FIELDS) {
      if (/Divisor$/.test(key)) continue;
      expect(PREFILLED_RATES.has(key), key).toBe(false);
    }
  });

  it("leaves out the foiling area factor, which reads like a divisor's twin", () => {
    // Foiled L × W × 2.5 is dimensionally the same shape as a divisor, so this
    // is the one a reader would expect to find in the set. It is out because
    // the rulebook says its basis is confirmed per job.
    expect(PREFILLED_RATES.has("foilingAreaFactor")).toBe(false);
  });

  it("has a stored figure to prefill from, for every rate it prefills", () => {
    // A prefilled box with nothing to put in it is just a blank box wearing the
    // wrong hint: "standard for this process" over an empty field.
    for (const key of PREFILLED_RATES) {
      expect(RULEBOOK_RATES[key], key).toBeGreaterThan(0);
      expect(RATE_SETTING_KEYS[key], key).toBeTruthy();
    }
  });
});

/* -------------------------------------------------------------------------- */
/* Rates typed away from the standard                                         */
/* -------------------------------------------------------------------------- */

/**
 * THE GUARD THAT WOULD HAVE CAUGHT THE FIRST REAL COSTING.
 *
 * On 5 Dec 2026 the first costing anybody looked at had printing typed at
 * ₹2,000 per 1,000 against a master figure of ₹1,000, and die cutting at ₹600
 * against ₹300. Both exactly double, both used faithfully, ₹3,300 of a ₹30,000
 * costing turning on them — and the box had said "The rulebook says 1,000"
 * directly underneath. Typing a rate is still the act of confirming it (DD10);
 * what was missing is that afterwards a confirmed figure and a slipped finger
 * looked identical on every screen.
 *
 * IT WARNS AND NEVER BLOCKS, at Utkarsh's instruction. There is no test here
 * that a deviation makes a costing not final, because it must not: a job really
 * can be priced at double, and the person pricing it does not need permission.
 */
describe("rates typed away from the standard", () => {
  it("names a rate typed at double, with its own label", () => {
    const found = rateDeviations(
      { printingNormalPer1000: 2000, dieCuttingPer1000: 600 },
      RULEBOOK_RATES,
    );
    expect(found.map((d) => d.field).sort()).toEqual(["dieCuttingPer1000", "printingNormalPer1000"]);
    expect(found.find((d) => d.field === "printingNormalPer1000")).toMatchObject({
      typed: 2000,
      master: 1000,
      ratio: 1,
      label: RATE_LABELS.printingNormalPer1000,
    });
  });

  it("catches a halving and a dropped zero, in both directions", () => {
    expect(rateDeviations({ platingNormal: 125 }, RULEBOOK_RATES)[0]?.ratio).toBe(-0.5);
    expect(rateDeviations({ platingNormal: 25 }, RULEBOOK_RATES)).toHaveLength(1);
    expect(rateDeviations({ platingNormal: 2500 }, RULEBOOK_RATES)).toHaveLength(1);
  });

  it("says nothing about a job that is merely priced a little differently", () => {
    // ₹1,200 where the standard is ₹1,000 is a real job, not a typo.
    expect(rateDeviations({ printingNormalPer1000: 1200 }, RULEBOOK_RATES)).toEqual([]);
    // And the threshold itself is not a deviation.
    const edge = RULEBOOK_RATES.printingNormalPer1000 * (1 + RATE_DEVIATION);
    expect(rateDeviations({ printingNormalPer1000: edge }, RULEBOOK_RATES)).toEqual([]);
  });

  it("says nothing about a rate nobody typed, which is a different complaint", () => {
    // An absent rate is already reported by the engine as wanted. Calling it a
    // deviation as well would put the same problem on the screen twice.
    expect(rateDeviations({}, RULEBOOK_RATES)).toEqual([]);
    expect(rateDeviations({ printingNormalPer1000: 0 }, RULEBOOK_RATES)).toEqual([]);
  });

  it("compares against the master AS IT IS, not against the rulebook", () => {
    // The whole point: the standard moves when the settings move, and the
    // question is "is this the figure we use now".
    const master = { ...RULEBOOK_RATES, printingNormalPer1000: 2000 };
    expect(rateDeviations({ printingNormalPer1000: 2000 }, master)).toEqual([]);
    expect(rateDeviations({ printingNormalPer1000: 1000 }, master)).toHaveLength(1);
  });

  it("covers every rate there is, so a new one is guarded the day it is added", () => {
    const doubled = Object.fromEntries(
      Object.entries(RULEBOOK_RATES).map(([k, v]) => [k, v * 2]),
    ) as typeof RULEBOOK_RATES;
    expect(rateDeviations(doubled, RULEBOOK_RATES)).toHaveLength(
      Object.keys(RULEBOOK_RATES).length,
    );
  });
});
