"use client";

import { Plus, X } from "lucide-react";
import { useActionState, useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { todayIST } from "@/lib/dates";
import { createGrnAction, type FormState } from "@/modules/materials/actions";
import { isPaperish } from "@/modules/materials/paper";
import type {
  CategoryOption,
  MaterialOption,
  TypeOption,
} from "@/modules/materials/queries";

import { MaterialPicker } from "./material-picker";
import { QuickAddMaterial } from "./quick-add-material";
import { Feedback, Submit, inputClass, useRedirectOnSuccess } from "./form-bits";

const initialState: FormState = { ok: false, error: null };

/**
 * The picker opens on paper and keeps the rest of the store a word away.
 *
 * Module-level because the picker memoises its row list against this object;
 * built inline it would be a new object every render and the memo would never
 * hold. Paper is roughly half the store by count and the thing most receipts
 * are, but ink, chemical, adhesive and lamination are the other half of what
 * arrives — so this narrows what is LISTED, and typing still finds everything.
 */
const PAPER_SCOPE = { label: "Paper", match: isPaperish };

/**
 * The line grid, shared by the headings and every row, so they cannot drift.
 *
 * MATERIAL GETS THE LION'S SHARE of what is left after the two numeric
 * columns. It is the only cell whose content is unbounded — names here run to
 * 48 characters — and it is the one you have to read to know what you are
 * receiving, while For job takes a word and Remarks usually takes none. An
 * earlier 2.2 / 1.1 / 1.3 split truncated a paper to "Pvc Silver M…", which
 * is not enough of a name to check a delivery against.
 */
const COLS =
  "md:grid-cols-[2rem_minmax(0,3fr)_9.5rem_7.5rem_minmax(0,1fr)_minmax(0,1.1fr)_2.5rem]";

type Line = {
  key: string;
  materialId: string;
  qty: string;
  /** How it was counted, when it came in bundles (V1). Both or neither. */
  bundles: string;
  sheetsPerBundle: string;
  jobRef: string;
  remarks: string;
};
let seq = 0;
const blank = (materialId = ""): Line => ({
  key: `l${(seq += 1)}`,
  materialId,
  qty: "",
  bundles: "",
  sheetsPerBundle: "",
  jobRef: "",
  remarks: "",
});

/**
 * A goods receipt: one vendor document, one or more lines, each becoming a
 * batch (section O). Lines post as parallel arrays like the PO form's items,
 * and for the same reason every row renders every field.
 */
export function GrnForm({
  materials,
  categories,
  types,
  presetMaterialId,
}: {
  materials: MaterialOption[];
  categories: CategoryOption[];
  types: TypeOption[];
  /** From ?material=…, so "Receive more" on a material's page starts filled. */
  presetMaterialId?: string;
}) {
  const [state, formAction] = useActionState(createGrnAction, initialState);
  useRedirectOnSuccess(state);
  const id = useId();
  const [lines, setLines] = useState<Line[]>([blank(presetMaterialId)]);

  /*
   * THE RECEIPT IS WHERE A MATERIAL LEGITIMATELY ENTERS (23 Dec 2026).
   *
   * A tempo arrives with board nobody has entered, and the alternative was to
   * abandon a half-typed receipt with seven columns already filled, go to the
   * materials screen, and come back to retype the lot.
   *
   * `addingFor` holds the KEY OF THE LINE that asked, so the new material lands
   * in the row the person was standing in rather than the first one — with four
   * lines typed, selecting into the wrong one is worse than not selecting at
   * all, because it silently changes a line they had already finished.
   *
   * Deliberately NOT on the issue and adjustment forms: you cannot issue or
   * adjust a material you have never received, so a + New there would make
   * something with no stock and look like it had worked.
   */
  const [addingFor, setAddingFor] = useState<string | null>(null);
  const [extraMaterials, setExtraMaterials] = useState<MaterialOption[]>([]);

  /** The fresh row, until revalidation hands this component the real list. */
  const pickable = [
    ...extraMaterials.filter((m) => !materials.some((x) => x.id === m.id)),
    ...materials,
  ];

  /**
   * Bundles and sheets-per-bundle, with the quantity kept in step.
   *
   * The quantity is what the ledger stores, so it is never left to be typed
   * separately once both bundle figures are present — two numbers claiming to
   * be the same fact is what the check constraint refuses and what J18
   * removed `sheets_per_ream` to avoid. Clearing either one hands the box
   * back, because loose stock still gets typed straight in.
   */
  const patchBundles = (key: string, field: "bundles" | "sheetsPerBundle", value: string) =>
    setLines((rows) =>
      rows.map((r) => {
        if (r.key !== key) return r;
        const next = { ...r, [field]: value };
        const b = Number(next.bundles);
        const per = Number(next.sheetsPerBundle);
        const both = next.bundles !== "" && next.sheetsPerBundle !== "" && b > 0 && per > 0;
        return { ...next, qty: both ? String(b * per) : next.qty };
      }),
    );

  const patch = (key: string, field: keyof Line, value: string) =>
    setLines((rows) => rows.map((r) => (r.key === key ? { ...r, [field]: value } : r)));

  return (
    <div className="space-y-4">
      {/* BESIDE the receipt form, never inside it: a form within a form is
          invalid HTML and the browser drops the inner one silently. */}
      {addingFor !== null ? (
        <QuickAddMaterial
          categories={categories}
          types={types}
          onAdded={(created) => {
            setExtraMaterials((rows) => [created, ...rows]);
            patch(addingFor, "materialId", created.id);
            setAddingFor(null);
          }}
          onCancel={() => setAddingFor(null)}
        />
      ) : null}

      <form action={formAction} className="space-y-6">
        <section className="rounded-lg border p-4">
        <h2 className="text-sm font-medium">Receipt</h2>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor={`${id}-date`}>Received on</Label>
            <Input id={`${id}-date`} name="receivedDate" type="date" required defaultValue={todayIST()} />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${id}-vendor`}>Vendor</Label>
            <Input id={`${id}-vendor`} name="vendor" required placeholder="M/s Sugandh Enterprises" />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${id}-inv`}>Invoice / challan no.</Label>
            <Input id={`${id}-inv`} name="invoiceNo" />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${id}-url`}>Invoice scan</Label>
            <Input id={`${id}-url`} name="invoiceUrl" type="url" placeholder="https://drive.google.com/…" />
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor={`${id}-remarks`}>Remarks</Label>
            <Input id={`${id}-remarks`} name="remarks" />
          </div>
        </div>
      </section>

      <section className="space-y-3">
        {/* Wraps rather than collides: at phone width the hint is longer than
            the row, and `justify-between` alone butted it against the heading
            with no gap at all ("LinesEach line becomes a batch…"). */}
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 className="text-sm font-medium">Lines</h2>
          <span className="text-muted-foreground max-w-prose text-xs">
            Each line becomes a batch. If the material was marked in transit, clear that on its
            page.
          </span>
        </div>
        {/*
          A GRID, NOT A TABLE, AND NOT A SIDEWAYS SCROLL.

          This was a table whose Material column was 18rem at its narrowest,
          with two more 10rem minimums after it. A paper's name runs to 48
          characters here ("Pvc Silver Metallised 20X30 120Gsm Release paper"),
          so the row was always wider than the page and `overflow-x-auto` put
          Bundles × sheets and Qty off the right-hand edge — the store was
          typing into boxes it could not see, on the one screen it uses most.

          So the material cell is allowed to truncate instead of forcing the
          row wide, and below `md` the line stops being a row at all: each
          field gets its label and its own line. The store works on a phone,
          where no amount of column fiddling makes seven fields fit across.
        */}
        <div className="rounded-lg border">
          <div
            className={`text-muted-foreground hidden gap-2 border-b px-2 py-2 text-[11px] md:grid ${COLS} md:items-center`}
          >
            <span />
            <span>Material</span>
            <span className="text-center">Bundles × sheets</span>
            <span className="text-right">Qty</span>
            <span>For job</span>
            <span>Remarks</span>
            <span />
          </div>
          <div className="divide-y">
            {lines.map((line, i) => {
              const chosen = materials.find((m) => m.id === line.materialId);
              const fromBundles = line.bundles !== "" && line.sheetsPerBundle !== "";
              return (
                <div
                  key={line.key}
                  className={`grid gap-3 p-3 md:items-center md:gap-2 md:p-2 ${COLS}`}
                >
                  <span className="text-muted-foreground text-[12px] md:text-center md:tabular-nums">
                    <span className="font-medium md:hidden">Line {i + 1}</span>
                    <span className="hidden md:inline">{i + 1}</span>
                  </span>

                  <div className="min-w-0">
                    <Label className="mb-1 block text-[11px] md:hidden">Material</Label>
                    <div className="flex items-start gap-1.5">
                      <div className="min-w-0 flex-1">
                        <MaterialPicker
                          name="materialId"
                          materials={pickable}
                          value={line.materialId}
                          onChange={(v) => patch(line.key, "materialId", v)}
                          label={`Material, line ${i + 1}`}
                          scope={PAPER_SCOPE}
                        />
                      </div>
                      {/* Per line, because the panel fills the line that asked.
                          With four lines typed, landing a new material in the
                          wrong row silently changes one somebody had finished. */}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="shrink-0"
                        onClick={() => setAddingFor(line.key)}
                        disabled={addingFor !== null}
                        title="Add a material that is not in the list"
                      >
                        + New
                      </Button>
                    </div>
                  </div>

                  {/*
                    "5 bundles of 460 came" (V1). Typing both fills the
                    quantity, because the ledger stores sheets and the two
                    must not be able to disagree — the check constraint
                    refuses it if they ever do. Leave them blank for loose
                    stock and type the quantity as before.
                  */}
                  <div className="min-w-0">
                    <Label className="mb-1 block text-[11px] md:hidden">Bundles × sheets</Label>
                    <div className="flex items-center gap-1">
                      <input
                        name="bundles"
                        type="number"
                        min={1}
                        step="1"
                        inputMode="numeric"
                        value={line.bundles}
                        onChange={(e) => patchBundles(line.key, "bundles", e.target.value)}
                        className={`${inputClass} min-w-0 text-right tabular-nums`}
                        placeholder="5"
                        aria-label={`Bundles, line ${i + 1}`}
                      />
                      <span className="text-muted-foreground shrink-0 text-[11px]">×</span>
                      <input
                        name="sheetsPerBundle"
                        type="number"
                        min={1}
                        step="1"
                        inputMode="numeric"
                        value={line.sheetsPerBundle}
                        onChange={(e) => patchBundles(line.key, "sheetsPerBundle", e.target.value)}
                        className={`${inputClass} min-w-0 text-right tabular-nums`}
                        placeholder="460"
                        aria-label={`Sheets per bundle, line ${i + 1}`}
                      />
                    </div>
                  </div>

                  <div className="min-w-0">
                    <Label className="mb-1 block text-[11px] md:hidden">Qty</Label>
                    <div className="flex items-center gap-1">
                      <input
                        name="qty"
                        type="number"
                        min={0.01}
                        step="0.01"
                        required
                        readOnly={fromBundles}
                        value={line.qty}
                        onChange={(e) => patch(line.key, "qty", e.target.value)}
                        className={`${inputClass} min-w-0 text-right tabular-nums ${
                          fromBundles ? "bg-muted/50" : ""
                        }`}
                        aria-label={`Quantity, line ${i + 1}`}
                      />
                      <span className="text-muted-foreground w-10 shrink-0 text-[11px]">
                        {chosen?.unit ?? ""}
                      </span>
                    </div>
                  </div>

                  {/* Paper bought for a particular job (P3). Issues for
                      that job are offered this batch first. */}
                  <div className="min-w-0">
                    <Label className="mb-1 block text-[11px] md:hidden">For job</Label>
                    <input
                      name="lineJobRef"
                      value={line.jobRef}
                      onChange={(e) => patch(line.key, "jobRef", e.target.value)}
                      className={inputClass}
                      placeholder="Nicobar"
                      aria-label={`Job, line ${i + 1}`}
                    />
                  </div>

                  <div className="min-w-0">
                    <Label className="mb-1 block text-[11px] md:hidden">Remarks</Label>
                    <input
                      name="lineRemarks"
                      value={line.remarks}
                      onChange={(e) => patch(line.key, "remarks", e.target.value)}
                      className={inputClass}
                      aria-label={`Remarks, line ${i + 1}`}
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => setLines((rows) => rows.filter((r) => r.key !== line.key))}
                    disabled={lines.length === 1}
                    className="text-muted-foreground hover:text-overdue flex items-center gap-1.5 justify-self-start text-[12px] disabled:opacity-30 md:justify-self-center md:text-[13px]"
                    aria-label={`Remove line ${i + 1}`}
                  >
                    <X className="size-4" />
                    <span className="md:hidden">Remove line</span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => setLines((r) => [...r, blank()])}>
          <Plus className="size-4" /> Add line
        </Button>
      </section>

        <Feedback state={state} />
        <Submit label="Record receipt" />
      </form>
    </div>
  );
}
