"use client";

import { useState } from "react";
import { useActionState } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  createCostingAction,
  updateCostingAction,
  type FormState,
} from "@/modules/costing/actions";
import type { CostingSheetRow } from "@/modules/costing/queries";
import {
  PREFILLED_RATES,
  RATE_DEVIATION,
  RATE_LABELS,
  type CostingRateEntries,
  type CostingRates,
} from "@/modules/costing/rates";
import { marginModes, pastings, printingTypes, surfaces } from "@/modules/costing/validation";

const initialState: FormState = { ok: false, error: null };

const selectClass =
  "border-input bg-background h-9 w-full rounded-md border px-3 text-[13px] focus-visible:ring-ring/50 focus-visible:ring-[3px] focus-visible:outline-none";

function Submit({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending}>
      {pending ? "Saving…" : label}
    </Button>
  );
}

/** "25.00" reads as noise in an inches box; "25" is what somebody typed. */
function trim(value: string | null): string {
  if (value === null) return "";
  return value.replace(/\.0+$/, "").replace(/(\.\d*[1-9])0+$/, "$1");
}

function Field({
  name,
  label,
  hint,
  defaultValue,
  placeholder,
  required,
  inputMode = "decimal",
  onChange,
}: {
  name: string;
  label: string;
  hint?: string;
  defaultValue?: string;
  placeholder?: string;
  required?: boolean;
  inputMode?: "decimal" | "numeric" | "text";
  /** For a box whose value decides whether another box is shown. */
  onChange?: (value: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={name}>{label}</Label>
      <Input
        id={name}
        name={name}
        inputMode={inputMode}
        required={required}
        placeholder={placeholder}
        defaultValue={defaultValue}
        autoComplete="off"
        onChange={(e) => onChange?.(e.currentTarget.value)}
      />
      {hint ? <p className="text-muted-foreground text-xs">{hint}</p> : null}
    </div>
  );
}

function Check({
  name,
  label,
  hint,
  defaultChecked,
  onChange,
}: {
  name: string;
  label: string;
  hint?: string;
  defaultChecked?: boolean;
  /** So the rate for this process can appear the moment it is ticked. */
  onChange?: (checked: boolean) => void;
}) {
  return (
    <label className="flex items-start gap-2.5 text-[13px]">
      <input
        type="checkbox"
        name={name}
        defaultChecked={defaultChecked}
        onChange={(e) => onChange?.(e.currentTarget.checked)}
        className="border-input accent-foreground mt-0.5 size-4 rounded"
      />
      <span>
        <span className="font-medium">{label}</span>
        {hint ? <span className="text-muted-foreground block text-xs">{hint}</span> : null}
      </span>
    </label>
  );
}

/**
 * A rate box (DD10), which behaves one of two ways.
 *
 * A DIVISOR ARRIVES FILLED IN; A PRICE ARRIVES BLANK. `PREFILLED_RATES` is the
 * list and the reasoning is written out beside it: a divisor is how the process
 * turns a sheet's area into money and does not move, while a rupee rate is what
 * the factory charges this month and is exactly the figure that drifts. Typing
 * a price is how it gets confirmed; retyping a constant on every costing is how
 * a typo gets into one.
 *
 * EITHER WAY THE FIGURE SHOWN COMES FROM THE RATE MASTER, so correcting a
 * divisor is still a settings change rather than a deploy — and either way what
 * is in the box when the form is submitted is what lands in THIS sheet's
 * snapshot. A prefilled box is an ordinary box; "unless changed" is just what
 * happens when somebody types over it.
 *
 * The name is `rate_<field>`, which `parseCostingRates` reads back. The label
 * comes from RATE_LABELS so the box on the form and the sentence the sheet
 * prints when a rate is missing are the same words.
 */
function Rate({
  field,
  suggestion,
  entered,
  editing,
}: {
  field: keyof CostingRates;
  suggestion: number | undefined;
  entered: number | undefined;
  /** Reopening a saved costing, rather than starting a new one. */
  editing: boolean;
}) {
  const name = `rate_${field}`;
  const prefill = PREFILLED_RATES.has(field);

  /*
   * A NEW costing gets the standard divisors filled in; a SAVED one gets back
   * exactly what it holds, blanks included.
   *
   * The `editing` half is not a nicety. A blank box posts nothing, so "never
   * typed" and "deliberately cleared" arrive here identically — and clearing a
   * divisor is the only way to say "nobody has priced this yet" and make the
   * engine ask. Without the guard, a costing left not-final waiting on the
   * laminator's figure would show the standard number again the next time it
   * was opened, and the next save would write it in: the sheet would read final
   * at an unverified rate, with no screen anywhere saying what had happened.
   */
  const value = entered ?? (prefill && !editing ? suggestion : undefined);

  /*
   * What is in the box NOW, tracked only to say when it is far from standard.
   * The input stays uncontrolled — this never sets its value, so nothing here
   * can fight what somebody is typing.
   */
  const [typed, setTyped] = useState<string>(value === undefined ? "" : String(value));

  const n = Number(typed.trim());
  const off =
    typed.trim() !== "" &&
    Number.isFinite(n) &&
    n > 0 &&
    suggestion !== undefined &&
    suggestion > 0 &&
    Math.abs(n / suggestion - 1) > RATE_DEVIATION;
  const pct = off ? Math.round((n / suggestion! - 1) * 100) : 0;

  return (
    <div className="space-y-1.5">
      <Label htmlFor={name}>{RATE_LABELS[field]}</Label>
      <Input
        id={name}
        name={name}
        inputMode="decimal"
        autoComplete="off"
        defaultValue={value === undefined ? "" : String(value)}
        onChange={(e) => setTyped(e.target.value)}
      />
      {off ? (
        <p className="text-xs font-medium text-amber-600 dark:text-amber-500">
          {pct > 0 ? "+" : ""}
          {pct}% against the standard {suggestion!.toLocaleString("en-IN")}. Fine if this job is
          genuinely different — worth a second look if it is not.
        </p>
      ) : null}
      <p className="text-muted-foreground text-xs">
        {prefill
          ? "Standard for this process. Change it only if this job is different."
          : suggestion === undefined
            ? "No stored figure. Confirm it for this job."
            : `The rulebook says ${suggestion.toLocaleString("en-IN")} — unverified. Type what applies.`}
      </p>
    </div>
  );
}

function Section({
  title,
  note,
  children,
}: {
  title: string;
  note?: string;
  children: React.ReactNode;
}) {
  return (
    <fieldset className="space-y-3 border-t pt-4">
      <legend className="sr-only">{title}</legend>
      <div>
        <h3 className="text-sm font-semibold">{title}</h3>
        {note ? <p className="text-muted-foreground text-xs">{note}</p> : null}
      </div>
      {children}
    </fieldset>
  );
}

/**
 * THE COSTING FORM — section DD.
 *
 * EVERY BOX THAT IS BLANK STAYS BLANK. This is the whole discipline of the
 * screen: the engine distinguishes "nobody has said" from "confirmed as
 * nothing", so no field here is pre-filled with 0 and none is defaulted to a
 * typical value. A costing that comes back saying "the die charge has not been
 * confirmed" is doing its job; one that quietly charged ₹0 for a die is the
 * error that reaches a customer.
 *
 * NO PRICE HAS A DEFAULT (DD10). Utkarsh on the paper rate first — "Paper rates
 * are custom (Should be put in everytime while taking out costing)" — and then
 * on the rest: *"for final calculation rates should be entered manually for
 * now, we can change it afterwards."* So every rupee rate box is empty every
 * time, including on a copy of an old costing, and what the rate master holds
 * is printed UNDER each box as a hint rather than put inside it. A hint has to
 * be read and typed; a prefilled value gets accepted without being looked at,
 * and none of these prices has been checked against a supplier bill.
 *
 * THE SEVEN DIVISORS ARE PREFILLED, at his correction: *"No, the fixed divisors
 * should be pre entered unless changed."* A divisor is a property of the
 * process, not a price — see PREFILLED_RATES.
 *
 * THE RATE BOX SITS BESIDE THE THING IT PRICES, not in a block of twenty-one at
 * the bottom. A job with no foiling should never be asked for a foiling rate,
 * and the only layout that achieves that is the one where the rate lives next
 * to the tick box that turns it on.
 *
 * THE SPOT UV FRAME IS A SELECT, not a checkbox, because the question has three
 * answers — yes, no, and nobody has decided — and an unticked box would answer
 * it with a silent "no" and drop ₹1,000 from the price.
 *
 * NOTHING IS COMPUTED HERE. There is no live total, by choice: the engine is a
 * server module and duplicating any of its arithmetic in the browser would
 * create a second definition of the price. Save, and the sheet shows the
 * breakdown — which is also the only view that can say what is still missing.
 */
export function CostingForm({
  clients,
  suggested,
  sheet,
}: {
  clients: { id: string; name: string }[];
  /** What the rate master holds, shown as a hint under each rate box. */
  suggested: CostingRateEntries;
  sheet?: CostingSheetRow;
}) {
  const editing = sheet !== undefined;
  const entered: CostingRateEntries = sheet?.rates ?? {};
  const rate = (field: keyof CostingRates) => (
    <Rate
      key={field}
      field={field}
      suggestion={suggested[field]}
      entered={entered[field]}
      editing={editing}
    />
  );
  const [state, formAction] = useActionState(
    editing ? updateCostingAction : createCostingAction,
    initialState,
  );

  const [clientId, setClientId] = useState(sheet?.clientId ?? "");

  /*
   * WHAT THE JOB IS, held in state for one reason: so the form shows the rates
   * for the processes this job actually uses and nothing else.
   *
   * Before this there were twenty-one rate boxes on every costing. A plain
   * four-colour printed job — no coating, no foil, no die, no pasting — faced
   * seventeen boxes it would never use, each with a sentence under it about an
   * unverified figure. That is not a form somebody reads; it is a form somebody
   * scrolls past, and the one box that mattered got scrolled past with it.
   *
   * NOTHING IS REMOVED. Every rate is one tick away, and the tick is the
   * question the engine was going to ask anyway ("is this job foiled?"). The
   * form now asks it in the order the engine does.
   *
   * These mirror the inputs rather than controlling them — the inputs keep
   * their defaultValue and the form still posts in one piece. A mirror can
   * drift from what it reflects; what makes it safe here is that nothing is
   * DERIVED from this state. It decides what is on screen, never what is
   * submitted and never an amount: the engine recomputes from the posted form.
   */
  const [printingType, setPrintingType] = useState(sheet?.printingType ?? "");
  const [coloursNormal, setColoursNormal] = useState(sheet?.coloursNormal ?? 0);
  const [coloursMetallicUv, setColoursMetallicUv] = useState(sheet?.coloursMetallicUv ?? 0);
  const [lamination, setLamination] = useState<string>(sheet?.lamination ?? "None");
  const [varnish, setVarnish] = useState(sheet?.varnish ?? false);
  const [hybridUv, setHybridUv] = useState(sheet?.hybridUv ?? false);
  const [fullUv, setFullUv] = useState(sheet?.fullUv ?? false);
  const [spotUv, setSpotUv] = useState(sheet?.spotUv ?? false);
  const [foiling, setFoiling] = useState(sheet?.foiling ?? false);
  const [dieCutting, setDieCutting] = useState(sheet?.dieCutting ?? false);
  const [embossing, setEmbossing] = useState(sheet?.embossing ?? false);
  const [pasting, setPasting] = useState<string>(sheet?.pasting ?? "None");

  /** The one lamination divisor this finish uses — not all four. */
  const laminationRate: keyof CostingRates | null =
    lamination === "Matte"
      ? "laminationMatteDivisor"
      : lamination === "Gloss"
        ? "laminationGlossDivisor"
        : lamination === "Silver"
          ? "laminationSilverDivisor"
          : lamination === "Thermal Matte" || lamination === "Thermal Gloss"
            ? "laminationThermalDivisor"
            : null;

  /** A whole number typed into a count box, for deciding what to show. */
  const count = (v: string) => {
    const n = Number(v.replace(/[^\d]/g, ""));
    return Number.isFinite(n) ? n : 0;
  };

  return (
    <form action={formAction} className="space-y-5">
      {editing ? <input type="hidden" name="id" value={sheet.id} /> : null}

      {state.error ? (
        <p
          role="alert"
          className="border-destructive/40 bg-destructive/10 text-destructive rounded-md border px-3 py-2 text-sm"
        >
          {state.error}
        </p>
      ) : null}
      {state.ok && state.message ? (
        <p className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm">
          {state.message}
        </p>
      ) : null}

      {/* Said once, at the top, because the alternative is somebody hunting
          for the foiling rate on a job that is not foiled. */}
      <p className="text-muted-foreground text-xs">
        Tick what the job has and its rate box appears beside it. A box you cannot see is a
        process this job does not use — nothing is hidden from you, and nothing is assumed.
      </p>

      {/* ------------------------------------------------------------------ */}
      <Section
        title="The job"
        note="A costing can be taken before there is a customer — that is what a quotation is for. Pick a client, or type a name, or leave both empty."
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="clientId">Client on the master</Label>
            <select
              id="clientId"
              name="clientId"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              className={selectClass}
            >
              <option value="">— none —</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          {clientId === "" ? (
            <Field
              name="clientName"
              label="…or the name as given"
              inputMode="text"
              defaultValue={sheet?.clientName ?? ""}
              placeholder="Who asked for the price"
              hint="Typed here, nothing is added to the client master."
            />
          ) : null}

          <Field
            name="jobName"
            label="Job"
            inputMode="text"
            required
            defaultValue={sheet?.jobName}
            placeholder="Mono carton, 300 gsm"
            hint="This is what the quotation will say."
          />
          <Field
            name="product"
            label="Product"
            inputMode="text"
            defaultValue={sheet?.product ?? ""}
            placeholder="Carton / label / sleeve"
          />
        </div>
      </Section>

      {/* ------------------------------------------------------------------ */}
      <Section
        title="Paper and quantity"
        note="Three sizes. The SHEET is the paper as bought and only paper is costed on it. The PART is what that sheet is cut into and what the press runs — printing, the coatings, die cutting and pasting are all per part. The CARTON is the finished piece, printed on the quotation and costed on by nothing. Ups is pieces per PART. Quantity is rounded upward to a 1,000-sheet slab above 3,300."
      >
        <div className="grid gap-4 sm:grid-cols-3">
          <Field
            name="sheetLengthIn"
            label="Sheet length (in)"
            required
            defaultValue={trim(sheet?.sheetLengthIn ?? null)}
            placeholder="25"
          />
          <Field
            name="sheetWidthIn"
            label="Sheet width (in)"
            required
            defaultValue={trim(sheet?.sheetWidthIn ?? null)}
            placeholder="36"
          />
          <Field
            name="gsm"
            label="GSM"
            inputMode="numeric"
            required
            defaultValue={sheet ? String(sheet.gsm) : ""}
            placeholder="300"
          />
          <Field
            name="paperType"
            label="Paper"
            inputMode="text"
            defaultValue={sheet?.paperType ?? ""}
            placeholder="SBS / art card / kraft"
          />
          <Field
            name="paperRate"
            label="Paper rate (₹/kg)"
            defaultValue={trim(sheet?.paperRate ?? null)}
            placeholder="85"
            hint="Typed every costing. There is no stored rate for paper — confirm it for this job."
          />
          <div />
          <Field
            name="actualSheets"
            label="Sheets needed"
            inputMode="numeric"
            required
            defaultValue={sheet ? String(sheet.actualSheets) : ""}
            placeholder="5000"
          />
          {/* THE PART (DD14) — the piece the big sheet is cut into, which is
              what the press runs and the laminator coats. Blank is allowed: a
              job with no coating never needs it, and the engine asks the moment
              one is ticked. Both boxes or neither. */}
          <Field
            name="partLengthIn"
            label="Part length (in)"
            inputMode="decimal"
            defaultValue={trim(sheet?.partLengthIn ?? null)}
            placeholder="18"
            hint="The piece the sheet is cut into. Printing, the coatings, die cutting and pasting all run on this."
          />
          <Field
            name="partWidthIn"
            label="Part width (in)"
            inputMode="decimal"
            defaultValue={trim(sheet?.partWidthIn ?? null)}
            placeholder="12.5"
          />
          <Field
            name="partsPerSheet"
            label="Parts per sheet"
            inputMode="numeric"
            defaultValue={sheet ? String(sheet.partsPerSheet) : "1"}
            placeholder="4"
            hint="1 if the job runs on the whole sheet. Typed, not worked out — grain and gripper decide it."
          />
          <Field
            name="jobLengthIn"
            label="Carton length (in)"
            inputMode="decimal"
            defaultValue={trim(sheet?.jobLengthIn ?? null)}
            placeholder="10"
            hint="The finished piece. Printed on the quotation; nothing is costed on it."
          />
          <Field
            name="jobWidthIn"
            label="Carton width (in)"
            inputMode="decimal"
            defaultValue={trim(sheet?.jobWidthIn ?? null)}
            placeholder="8"
          />
          <Field
            name="ups"
            label="Ups (pieces per part)"
            inputMode="numeric"
            defaultValue={sheet?.ups ? String(sheet.ups) : ""}
            placeholder="2"
            hint="Per PART, not per sheet. Needed for lock pasting and for cost per piece."
          />
          <Field
            name="quotedQty"
            label="Quantity being quoted"
            inputMode="numeric"
            defaultValue={sheet?.quotedQty ? String(sheet.quotedQty) : ""}
            placeholder="15200"
            hint="What the customer is buying. Cost per piece and the quotation’s rate divide by this — not by sheets × ups, which is what runs."
          />
        </div>
      </Section>

      {/* ------------------------------------------------------------------ */}
      <Section
        title="Printing"
        note="One plate per colour. A metallic or UV plate replaces the normal plate rate for that colour — it is not charged on top."
      >
        <div className="grid gap-4 sm:grid-cols-4">
          <div className="space-y-1.5">
            <Label htmlFor="printingType">Printing</Label>
            <select
              id="printingType"
              name="printingType"
              defaultValue={sheet?.printingType ?? ""}
              onChange={(e) => setPrintingType(e.target.value)}
              className={selectClass}
            >
              <option value="">— not said —</option>
              {printingTypes.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
          <Field
            name="coloursNormal"
            label="Normal colours"
            inputMode="numeric"
            defaultValue={sheet ? String(sheet.coloursNormal) : "0"}
            onChange={(v) => setColoursNormal(count(v))}
          />
          {/* One box, not two. Metallic, UV and LED are the same thing and
              the rulebook priced them identically at ₹350 (DD12). */}
          <Field
            name="coloursMetallicUv"
            label="Metallic/UV/LED colours"
            inputMode="numeric"
            defaultValue={sheet ? String(sheet.coloursMetallicUv) : "0"}
            onChange={(v) => setColoursMetallicUv(count(v))}
          />
        </div>

        {/* The rate for the type chosen, and a plate rate only for a colour
            category this job actually has. Both printing rates used to show at
            once so that changing the type later did not lose a typed figure —
            now the box follows the type as it changes, which is better than
            keeping both on screen forever. */}
        <div className="grid gap-4 sm:grid-cols-2">
          {printingType === "Normal" ? rate("printingNormalPer1000") : null}
          {printingType === "LED/UV" ? rate("printingLedUvPer1000") : null}
          {coloursNormal > 0 ? rate("platingNormal") : null}
          {coloursMetallicUv > 0 ? rate("platingMetallicUv") : null}
        </div>
      </Section>

      {/* ------------------------------------------------------------------ */}
      <Section
        title="Surface"
        note="Varnish and lamination are alternatives, not extras. Hybrid UV and Full UV are different rates — they are not the same process. HSL coating and primer have no rate: type what the job costs, or leave them blank."
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="lamination">Lamination</Label>
            <select
              id="lamination"
              name="lamination"
              defaultValue={sheet?.lamination ?? "None"}
              onChange={(e) => setLamination(e.target.value)}
              className={selectClass}
            >
              {surfaces.map((s) => (
                <option key={s} value={s}>
                  {s === "None" ? "None" : s}
                </option>
              ))}
            </select>
          </div>

          {spotUv ? (
          <div className="space-y-1.5">
            <Label htmlFor="spotUvFrame">Spot UV frame</Label>
            <select
              id="spotUvFrame"
              name="spotUvFrame"
              defaultValue={
                sheet?.spotUvFrame === null || sheet?.spotUvFrame === undefined
                  ? ""
                  : sheet.spotUvFrame
                    ? "yes"
                    : "no"
              }
              className={selectClass}
            >
              <option value="">— nobody has said —</option>
              <option value="yes">Yes — charge the frame</option>
              <option value="no">No frame on this job</option>
            </select>
            <p className="text-muted-foreground text-xs">
              Three answers, not two. Left unsaid, the sheet asks rather than assuming no.
            </p>
          </div>
          ) : null}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Check
            name="varnish"
            label="Varnish"
            hint="Refused together with lamination."
            defaultChecked={sheet?.varnish}
            onChange={setVarnish}
          />
          <Check
            name="spotUv"
            label="Spot UV"
            defaultChecked={sheet?.spotUv}
            onChange={setSpotUv}
          />
          <Check
            name="hybridUv"
            label="Hybrid UV"
            hint="Charged at the silver rate."
            defaultChecked={sheet?.hybridUv}
            onChange={setHybridUv}
          />
          <Check
            name="fullUv"
            label="Full UV"
            defaultChecked={sheet?.fullUv}
            onChange={setFullUv}
          />
        </div>

        {/* ONE lamination divisor, the one this finish uses — not all four.
            Hybrid UV and Full UV still get their own boxes with their own
            labels when both are on, because the rulebook warns twice that the
            two are confused for each other and separate labels is what makes
            that hard. */}
        <div className="grid gap-4 sm:grid-cols-2">
          {laminationRate ? rate(laminationRate) : null}
          {varnish ? rate("varnishDivisor") : null}
          {hybridUv ? rate("hybridUvDivisor") : null}
          {fullUv ? rate("fullUvDivisor") : null}
          {spotUv ? rate("spotUvPerSheet") : null}
          {spotUv ? rate("spotUvFrame") : null}
        </div>

        {/* AMOUNTS, NOT RATES (31 Dec 2026). Every other box in this section
            is a divisor or a per-sheet rate the engine multiplies out; these
            two are what the job costs, typed in. Always shown rather than
            revealed by a tick box, because there is no tick box to reveal
            them — leaving one blank IS the answer that the job has none. */}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            name="hslCoating"
            label="HSL coating (₹)"
            defaultValue={trim(sheet?.hslCoating ?? null)}
          />
          <Field
            name="primer"
            label="Primer (₹)"
            defaultValue={trim(sheet?.primer ?? null)}
          />
        </div>
      </Section>

      {/* ------------------------------------------------------------------ */}
      <Section
        title="Foiling"
        note="Three separate charges: the area foiled, a running charge per foiled sheet, and the block. The area is what is actually foiled, not the whole sheet."
      >
        <Check
          name="foiling"
          label="This job is foiled"
          defaultChecked={sheet?.foiling}
          onChange={setFoiling}
        />
        {foiling ? (
        <>
        <div className="grid gap-4 sm:grid-cols-4">
          <Field
            name="foilAreaLengthIn"
            label="Foiled length (in)"
            defaultValue={trim(sheet?.foilAreaLengthIn ?? null)}
            placeholder="4"
          />
          <Field
            name="foilAreaWidthIn"
            label="Foiled width (in)"
            defaultValue={trim(sheet?.foilAreaWidthIn ?? null)}
            placeholder="3"
          />
          <Field
            name="foiledSheets"
            label="Foiled parts (press sheets)"
            inputMode="numeric"
            defaultValue={sheet?.foiledSheets ? String(sheet.foiledSheets) : ""}
            hint="Blank means every part. Count parts, not full sheets — the foil runs on parts."
          />
          <Field
            name="foilBlockCharge"
            label="Block charge (₹)"
            defaultValue={trim(sheet?.foilBlockCharge ?? null)}
            hint="Confirmed per job. There is no rate for a block."
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          {rate("foilingAreaFactor")}
          {rate("foilingRunningPerSheet")}
        </div>
        </>
        ) : null}
      </Section>

      {/* ------------------------------------------------------------------ */}
      <Section
        title="Die, cutting and embossing"
        note="A die that already exists costs nothing — enter 0. Left blank, the sheet asks, because an unconfirmed die is not a free die."
      >
        <div className="grid gap-4 sm:grid-cols-3">
          <Field
            name="dieCharge"
            label="Die charge (₹)"
            defaultValue={trim(sheet?.dieCharge ?? null)}
            hint="0 for an existing die; blank if nobody has said."
          />
          {embossing ? (
            <Field
              name="embossingPolymers"
              label="Embossing polymers"
              inputMode="numeric"
              defaultValue={sheet ? String(sheet.embossingPolymers) : "0"}
            />
          ) : null}
          <div className="space-y-3 pt-6">
            <Check
              name="dieCutting"
              label="Die cutting"
              defaultChecked={sheet?.dieCutting}
              onChange={setDieCutting}
            />
            <Check
              name="embossing"
              label="Embossing"
              defaultChecked={sheet?.embossing}
              onChange={setEmbossing}
            />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          {dieCutting ? rate("dieCuttingPer1000") : null}
          {embossing ? rate("embossingPer1000") : null}
          {embossing ? rate("embossingPolymer") : null}
        </div>
      </Section>

      {/* ------------------------------------------------------------------ */}
      <Section
        title="Folding and pasting"
        note="Side pasting is per 1,000 SHEETS. Lock pasting is per 1,000 FINISHED PIECES, so it needs ups."
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="pasting">Pasting</Label>
            <select
              id="pasting"
              name="pasting"
              defaultValue={sheet?.pasting ?? "None"}
              onChange={(e) => setPasting(e.target.value)}
              className={selectClass}
            >
              {pastings.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
          {pasting === "Manual" ? (
            <Field
              name="manualPastingCharge"
              label="Manual pasting (₹)"
              defaultValue={trim(sheet?.manualPastingCharge ?? null)}
              hint="Agreed per job. There is no rate for manual pasting."
            />
          ) : null}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          {pasting === "Side" ? rate("sidePastingPer1000Sheets") : null}
          {pasting === "Lock" ? rate("lockPastingPer1000Pieces") : null}
        </div>
      </Section>

      {/* ------------------------------------------------------------------ */}
      <Section
        title="Job charges"
        note="Packing is inside freight and forwarding and is never charged separately."
      >
        <div className="grid gap-4 sm:grid-cols-3">
          <Field
            name="labour"
            label="Labour (₹)"
            defaultValue={trim(sheet?.labour ?? null)}
          />
          <Field
            name="freight"
            label="Freight and forwarding (₹)"
            defaultValue={trim(sheet?.freight ?? null)}
          />
          <Field name="pvc" label="PVC (₹)" defaultValue={trim(sheet?.pvc ?? null)} />
        </div>
      </Section>

      {/* ------------------------------------------------------------------ */}
      <Section
        title="Margin"
        note="Markup adds a percentage of the COST. Gross margin is a percentage of the SELLING price — 20% markup on ₹100 is ₹120; 20% gross margin is ₹125."
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            name="marginPct"
            label="Margin (%)"
            defaultValue={trim(sheet?.marginPct ?? null)}
            placeholder="20"
            hint="Required before the costing can be approved."
          />
          <div className="space-y-1.5">
            <Label htmlFor="marginMode">Read the margin as</Label>
            <select
              id="marginMode"
              name="marginMode"
              defaultValue={sheet?.marginMode ?? "gross_margin"}
              className={selectClass}
            >
              {marginModes.map((m) => (
                <option key={m} value={m}>
                  {m === "markup" ? "Markup — % of cost" : "Gross margin — % of selling price"}
                </option>
              ))}
            </select>
          </div>
        </div>
      </Section>

      {/* ------------------------------------------------------------------ */}
      <Section title="Notes" note="Internal. These do not go on the quotation.">
        <Textarea
          id="notes"
          name="notes"
          rows={3}
          defaultValue={sheet?.notes ?? ""}
          placeholder="Anything the next person reading this sheet needs to know."
        />
      </Section>

      <div className="flex items-center gap-3 border-t pt-4">
        <Submit label={editing ? "Save changes" : "Take the costing"} />
        <p className="text-muted-foreground text-xs">
          Saved as a draft. The sheet will say what is still needed before it can be approved.
        </p>
      </div>
    </form>
  );
}
