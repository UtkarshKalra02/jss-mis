"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState } from "react";
import { useFormStatus } from "react-dom";

import { PaperPicker } from "@/components/materials/paper-picker";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  releaseJobCardAction,
  updateJobCardPlanAction,
  type FormState,
} from "@/modules/job-cards/actions";
import { supplyByValues } from "@/modules/job-cards/validation";
import { raiseCardForConsignmentAction } from "@/modules/job-work-in/actions";
import type { FabricationOptionRow, Selection } from "@/modules/fabrication/queries";
import type { PaperOption } from "@/modules/materials/queries";

import {
  defaultPaperSupplyBy,
  paperSupplyWasDefaulted,
} from "@/modules/job-cards/supply";

import { PaperQuantity } from "./paper-quantity";

const initialState: FormState = { ok: false, error: null };

const inputClass =
  "border-input bg-background mt-1.5 h-9 w-full rounded-md border px-2 text-[13px]";

export type MachineOption = { id: string; name: string; sheetSize: string | null };

export type JobCardPlanValues = {
  id?: string;
  plannedQty?: number | null;
  plannedDate?: string | null;
  paperSupplyBy?: string | null;
  plateSupplyBy?: string | null;
  plateJobId?: string | null;
  machineId?: string | null;
  checklistPaper?: boolean;
  checklistPlates?: boolean;
  checklistColour?: boolean;
  paperSize?: string | null;
  paperGsm?: string | null;
  paperFinish?: string | null;
  materialId?: string | null;
  paperQty?: number | null;
  paperBundle?: string | null;
  paperSheetsPerBundle?: number | null;
  paperParts?: number | null;
  ups?: number | null;
  paperRemarks?: string | null;
  execNoOfColours?: string | null;
  execPantone?: string | null;
  fabricationRemarks?: string | null;
  notes?: string | null;
};

function Submit({ label, name, value }: { label: string; name?: string; value?: string }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" name={name} value={value} disabled={pending} size="sm">
      {pending ? "Saving…" : label}
    </Button>
  );
}

function Field({
  name,
  label,
  hint,
  type = "text",
  placeholder,
  defaultValue,
  min,
}: {
  name: string;
  label: string;
  hint?: string;
  type?: string;
  placeholder?: string;
  defaultValue?: string | number | null;
  /** Only meaningful for type="number"; keeps a typo out before zod sees it. */
  min?: number;
}) {
  return (
    <label className="block">
      <span className="text-[13px] font-medium">{label}</span>
      <input
        type={type}
        name={name}
        min={min}
        inputMode={type === "number" ? "numeric" : undefined}
        placeholder={placeholder}
        defaultValue={defaultValue ?? ""}
        className={inputClass}
      />
      {hint ? <span className="text-muted-foreground mt-1 block text-[12px]">{hint}</span> : null}
    </label>
  );
}

function SupplySelect({
  name,
  label,
  defaultValue,
  hint,
}: {
  name: string;
  label: string;
  defaultValue?: string | null;
  /** Why a value arrived pre-selected, when one did. */
  hint?: string;
}) {
  return (
    <label className="block">
      <span className="text-[13px] font-medium">{label}</span>
      <select name={name} defaultValue={defaultValue ?? ""} className={inputClass}>
        {/*
          Blank is the honest default. Neither is a safe guess, and whichever
          was picked would be PRINTED on the sheet the floor works from as
          though somebody had decided it.

          ONE EXCEPTION, SINCE SECTION Z: paper on a JOB WORK order arrives
          pre-selected as Party. That is not a guess — "job work" means the
          client sent the material in, so the answer is carried by a fact
          somebody already entered on the order rather than invented here. The
          caller passes a `hint` saying so, the person sees it in the dropdown
          before saving, and it is applied only when a card is being released,
          never written over an existing card's blank.

          Any FURTHER default would be the thing this comment refuses. Plate
          supply in particular is still blank on job work: a client who sends
          board has said nothing about who makes the plate.
        */}
        <option value="">Not decided yet</option>
        {supplyByValues.map((v) => (
          <option key={v} value={v}>
            {v}
          </option>
        ))}
      </select>
      {hint ? <span className="text-muted-foreground mt-1 block text-[12px]">{hint}</span> : null}
    </label>
  );
}

/**
 * The job card as somebody types it — the pen-written half of the paper form.
 *
 * ONE FORM FOR RELEASE AND FOR CORRECTION. A card is a document typed before
 * it is printed, and a typo in the sheet size must not mean removing the card
 * and releasing another, which would burn a JC number for a corrected
 * sentence. The only difference between the modes is the item, which is fixed
 * on an existing card (H1), and the second-card question, asked once.
 *
 * FINAL QUANTITY AND WASTAGE ARE NOT HERE. They belong to the transcription
 * form on the card's own screen, because they are written on the sheet after
 * the run and typing them back is a different act by a different person at a
 * different time (J4, J6).
 */
export function JobCardForm({
  mode,
  poItemId,
  jobWorkInId,
  itemCode,
  pendingQty,
  card,
  defaultPlannedDate,
  machines,
  fabricationOptions,
  designSelected,
  cardSelected,
  hasExistingCard,
  startOpen,
  gangedOn,
  recentRuns,
  papers,
  gsmTolerancePct,
  preferredMaterialId,
  isJobWork,
}: {
  /**
   * "jobwork" raises a card for a PARTY'S CONSIGNMENT (1 Jan 2027).
   *
   * Utkarsh: *"when you make the job work job card, it should give options to
   * add all things manually."* The raise form used to ask for a planned date
   * and nothing else, so the card was born empty and printed as ruled lines.
   * Rather than build a second form with the same twenty fields — two places to
   * add a column and one to forget — it is a third mode on this one. Its only
   * real differences are the action it posts to, the consignment it carries
   * instead of a PO item, and no ganging: the raise action does not put a
   * consignment on a shared plate, and offering a control whose value would be
   * ignored is worse than not asking.
   */
  mode: "release" | "edit" | "jobwork";
  poItemId?: string;
  /** The consignment this card is being raised for, in "jobwork" mode. */
  jobWorkInId?: string;
  /**
   * NULLABLE SINCE 0062. A card whose only line is a party's consignment has no
   * PO item, so no item code — the heading falls back to the card number.
   */
  itemCode: string | null;
  pendingQty?: number;
  card?: JobCardPlanValues;
  /**
   * On release: the day the planning board already put this item on (M1),
   * so the card is born with it. Passed on its own rather than as a partial
   * `card`, because `card` also means "this is an existing card" to the
   * fabrication labels below.
   */
  defaultPlannedDate?: string | null;
  machines: MachineOption[];
  /** Run-scope fabrication options this design has — new die or old, etc. */
  /** The whole vocabulary. The card answers all of it now (J24). */
  fabricationOptions: FabricationOptionRow[];
  /** What the item's design says, where there is one. Defaults, not answers. */
  designSelected: Map<string, Selection>;
  /** What this card has already said. Wins over the design, per option. */
  cardSelected: Map<string, Selection>;
  hasExistingCard?: boolean;
  /** True on /job-cards/new, where the whole page IS the form. */
  startOpen?: boolean;
  /** Papers in the store, for the picker (O2), and the GSM tolerance it works to. */
  papers: PaperOption[];
  gsmTolerancePct: number;
  /** The design's usual paper (O6), offered first on a card with none. */
  preferredMaterialId?: string | null;
  /**
   * Whether this item's order is job work — the client's own material (Z).
   *
   * Pre-selects Party for "Paper supplied by" when a card is RELEASED, and
   * never on an existing one. See the SupplySelect call below for why that
   * distinction is the whole of it.
   */
  isJobWork?: boolean;
  /**
   * The run this card is ganged onto, when it is on one.
   *
   * The sheet then belongs to the RUN and is edited there (J15), so this form
   * stops offering paper, plate, supply and machine rather than presenting
   * inputs whose values would be ignored. A form that accepts a value it will
   * not use is worse than one that does not ask.
   */
  gangedOn?: { id: string; runNo: string } | null;
  /** Recent plates this job could join, for the release form (J15, H5). */
  recentRuns?: { id: string; runNo: string; runDate: string; machine: string | null; cardCount: number }[];
}) {
  const router = useRouter();
  const [state, formAction] = useActionState(
    mode === "release"
      ? releaseJobCardAction
      : mode === "jobwork"
        ? raiseCardForConsignmentAction
        : updateJobCardPlanAction,
    initialState,
  );
  const [open, setOpen] = useState(mode !== "release" || startOpen === true);
  const [gang, setGang] = useState<"none" | "existing" | "new">("none");

  /*
   * Whether the sheet belongs to a run rather than to this card (J15).
   *
   * Already ganged, or about to join an EXISTING plate — in both cases that
   * run owns the paper, plate and machine and this card's columns are never
   * read. Offering the inputs anyway is how somebody types a sheet that is
   * then silently ignored.
   *
   * "New run" is deliberately NOT here: what is typed becomes the new plate's
   * sheet, because this is the first job on it and there is nothing to
   * disagree with yet.
   */
  const sheetOnRun = Boolean(gangedOn) || gang === "existing";
  const [gangRunId, setGangRunId] = useState("");
  /*
   * The card's fabrication, seeded from whatever is already known: the card's
   * own answer if it has one, otherwise the design's. The design is a DEFAULT
   * here and nothing more — once this form is saved the card carries its own
   * opinion of every option it rendered (J24).
   */
  const [fabTicked, setFabTicked] = useState<Set<string>>(
    () =>
      new Set(
        fabricationOptions
          .filter((o) => {
            const card = cardSelected.get(o.id);
            return card ? card.applies : designSelected.has(o.id);
          })
          .map((o) => o.id),
      ),
  );

  const [fabValues, setFabValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      fabricationOptions.map((o) => [
        o.id,
        cardSelected.get(o.id)?.valueId ?? designSelected.get(o.id)?.valueId ?? "",
      ]),
    ),
  );

  const toggleFab = (id: string) =>
    setFabTicked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  useEffect(() => {
    if (state.ok && state.redirectTo) router.push(state.redirectTo);
  }, [state.ok, state.redirectTo, router]);

  if (!open) {
    return (
      <div className="mt-4">
        <Button
          size="sm"
          variant={hasExistingCard ? "outline" : "default"}
          onClick={() => setOpen(true)}
        >
          {hasExistingCard ? "Release another card" : "Release to production"}
        </Button>
        {hasExistingCard ? (
          <p className="text-muted-foreground mt-1.5 text-[12px]">
            A second card is for a split or repeat run. One card still covers one item.
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <form
      action={formAction}
      className={
        mode === "release" && !startOpen
          ? "bg-muted/30 mt-4 rounded-lg border p-4"
          : "space-y-6"
      }
    >
      {mode === "release" ? (
        <input type="hidden" name="poItemId" value={poItemId} />
      ) : mode === "jobwork" ? (
        <input type="hidden" name="jobWorkInId" value={jobWorkInId} />
      ) : (
        <input type="hidden" name="id" value={card!.id} />
      )}

      {mode === "release" && !startOpen ? (
        <div className="mb-4 flex items-baseline justify-between">
          <h3 className="text-sm font-medium">Release {itemCode} to production</h3>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="text-muted-foreground text-[12px] hover:underline"
          >
            Cancel
          </button>
        </div>
      ) : null}

      <div className={mode === "release" ? "space-y-6" : "space-y-6"}>
        {/* ---------------------------------------------------------------- */}
        {/* Check list — the paper card's top-left corner                     */}
        {/* ---------------------------------------------------------------- */}
        <section>
          <h4 className="text-sm font-medium">Check list</h4>
          <p className="text-muted-foreground mt-1 text-[12px]">
            Recorded, not enforced. Nothing refuses to print a card with these clear — the
            paper form never did either.
          </p>
          <div className="mt-2 flex flex-wrap gap-4">
            {(
              [
                ["checklistPaper", "Paper", card?.checklistPaper],
                ["checklistPlates", "Plates", card?.checklistPlates],
                ["checklistColour", "Colour", card?.checklistColour],
              ] as const
            ).map(([name, label, checked]) => (
              <label key={name} className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  name={name}
                  defaultChecked={checked ?? false}
                  className="accent-primary size-4"
                />
                <span className="text-[13px]">{label}</span>
              </label>
            ))}
          </div>
        </section>

        {/* ---------------------------------------------------------------- */}
        {/* Supply, machine, quantity                                         */}
        {/* ---------------------------------------------------------------- */}
        <section className="grid gap-4 sm:grid-cols-2">
          <Field
            name="plannedQty"
            label="Quantity to run"
            type="number"
            defaultValue={card?.plannedQty ?? pendingQty}
            hint={
              mode === "release"
                ? "Defaults to what is still owed. Lower it for a split run."
                : undefined
            }
          />
          <Field
            name="plannedDate"
            label="Planned date"
            type="date"
            defaultValue={card?.plannedDate ?? defaultPlannedDate ?? undefined}
          />

          {!sheetOnRun ? (
            <>
              {/*
                JOB WORK PRE-SELECTS PARTY (section Z), and only when RELEASING.

                Job work means the client sent the material in, so Party is the
                answer almost every time — and the person raising the card sees
                it in the dropdown and can change it before saving, which is
                what makes a default honest rather than an assertion.

                `card?.paperSupplyBy ?? …` reads "a stored answer always wins",
                and `mode === "release"` is what stops this reaching an existing
                card. Without that second test, opening an old job-work card
                whose supply was never recorded and saving any other field would
                write Party into a column nobody had answered — the backfill
                that W1 and Y2 both refuse, arriving through a form instead of a
                migration.
              */}
              <SupplySelect
                name="paperSupplyBy"
                label="Paper supplied by"
                defaultValue={defaultPaperSupplyBy({
                  stored: card?.paperSupplyBy,
                  mode,
                  isJobWork,
                })}
                hint={
                  paperSupplyWasDefaulted({
                    stored: card?.paperSupplyBy,
                    mode,
                    isJobWork,
                  })
                    ? "Job work — the client sent the material. Change it if that is wrong."
                    : undefined
                }
              />
              <SupplySelect
                name="plateSupplyBy"
                label="Plate supplied by"
                defaultValue={card?.plateSupplyBy}
              />
            </>
          ) : null}

          {!sheetOnRun ? (
            <Field
              name="plateJobId"
              label="Plate / Job ID"
              placeholder="As the platemaker gave it"
              defaultValue={card?.plateJobId}
            />
          ) : null}

          {/* A tick list, because the press master exists — it has been on the
              paper card all along (J10). Hidden while ganged: one plate runs
              on one press, and that is the run's fact (J15). */}
          <label className={sheetOnRun ? "hidden" : "block"}>
            <span className="text-[13px] font-medium">Machine</span>
            <select name="machineId" defaultValue={card?.machineId ?? ""} className={inputClass}>
              <option value="">Not decided yet</option>
              {machines.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                  {m.sheetSize ? ` — ${m.sheetSize}` : ""}
                </option>
              ))}
            </select>
          </label>
        </section>

        {/* ---------------------------------------------------------------- */}
        {/* Paper detail — the PARENT SHEET, not the finished size            */}
        {/* ---------------------------------------------------------------- */}
        <section>
          <h4 className="text-sm font-medium">Paper detail</h4>
          {gangedOn ? (
            <p className="text-muted-foreground mt-1 text-[12px]">
              This job is ganged onto run <span className="font-medium">{gangedOn.runNo}</span>,
              which owns the sheet — size, GSM, finish, plate, supply and machine are entered
              once on the run and shared by every job on it. Edit them there.
            </p>
          ) : gang === "existing" ? (
            /* Not typed here, because the run already has a sheet and would win
               over anything entered (J15). Saying so beats a field that saves
               and is then ignored. */
            <p className="text-muted-foreground mt-1 text-[12px]">
              The run you are joining owns the sheet — size, GSM, finish, plate, supply and
              machine come from it. Edit them on the run if they are wrong.
            </p>
          ) : gang === "new" ? (
            <p className="text-muted-foreground mt-1 text-[12px]">
              This becomes the new plate&rsquo;s sheet, shared by every job added to it later.
              The parent sheet it prints on, not the finished size of the job.
            </p>
          ) : (
            <p className="text-muted-foreground mt-1 text-[12px]">
              The parent sheet this run prints on, not the finished size of the job. Typed per
              card, because it is a decision made out of whatever stock is in the building.
            </p>
          )}
          {/* Size, GSM and finish, from the store where it has the paper
              (O2). The three inputs keep their names; the picker only adds
              which SKU and how many sheets are on the shelf. */}
          <div className={sheetOnRun ? "hidden" : "mt-2 space-y-4"}>
            <PaperPicker
              papers={papers}
              tolerancePct={gsmTolerancePct}
              defaults={{
                materialId: card?.materialId,
                paperSize: card?.paperSize,
                paperGsm: card?.paperGsm,
                paperFinish: card?.paperFinish,
              }}
              preferredMaterialId={card ? null : preferredMaterialId}
            />
            <div className="sm:max-w-md">
              <Field name="paperRemarks" label="Remarks" defaultValue={card?.paperRemarks} />
            </div>
          </div>

          {/* How much paper, in the bundles the godown deals in; how many
              pieces each parent sheet is cut into before the press; and how
              many finished pieces are printed on one press sheet. All three
              sheet counts are worked out from these and none is stored
              (J18, section Y). */}
          <PaperQuantity
            className={sheetOnRun ? "hidden" : "mt-4"}
            qty={card?.paperQty}
            bundle={card?.paperBundle}
            sheetsPerBundle={card?.paperSheetsPerBundle}
            parts={card?.paperParts}
            ups={sheetOnRun ? undefined : (card?.ups ?? null)}
          />

          {/*
            UPS SURVIVES THE GANG, because it is not a fact about the sheet.
            When the sheet belongs to a shared plate the whole paper band above
            is hidden — size, GSM, quantity and parts are the run's, not this
            card's. Ups is different: four cartons ganged onto one sheet have
            four different ups, so it stays per card and has to be asked for
            here or a ganged card could never record it at all.
          */}
          {sheetOnRun ? (
            <div className="mt-4 sm:max-w-3xs">
              <Field
                name="ups"
                label="Ups"
                type="number"
                min={1}
                defaultValue={card?.ups ?? undefined}
                hint="Finished pieces of THIS job on one press sheet. Each job ganged onto the sheet has its own."
              />
            </div>
          ) : null}
        </section>

        {/* ---------------------------------------------------------------- */}
        {/* Job execution — everything except what the floor writes           */}
        {/* ---------------------------------------------------------------- */}
        <section>
          <h4 className="text-sm font-medium">Job execution</h4>
          <p className="text-muted-foreground mt-1 text-[12px]">
            Printed on the card. Final quantity, wastage and the run remark are the only
            things left blank on the page.
          </p>
          <div className="mt-2 grid gap-4 sm:grid-cols-2">
            <Field
              name="execNoOfColours"
              label="No. of colours"
              placeholder="4/c"
              defaultValue={card?.execNoOfColours}
            />
            {/* NOT the tooling register's pantone_no, which identifies a
                physical ink or plate. This is what the press must mix for this
                run, and it prints whether or not a tooling row exists (J18). */}
            <Field
              name="execPantone"
              label="Pantone"
              placeholder="Pantone 485 C"
              defaultValue={card?.execPantone}
            />
          </div>
        </section>

        {/* ---------------------------------------------------------------- */}
        {/* Fabrication — the whole block, answered on the card (J24)         */}
        {/* ---------------------------------------------------------------- */}
        {fabricationOptions.length > 0 ? (
          <section>
            <h4 className="text-sm font-medium">Fabrication detail</h4>
            <p className="text-muted-foreground mt-1 text-[12px]">
              What is done to the job after it comes off the press. Tick what this job needs
              and answer it — this is the block the floor reads, and it is answered here
              because most items have no design linked to them.
            </p>

            <div className="mt-3 space-y-2">
              {fabricationOptions.map((option) => {
                const ticked = fabTicked.has(option.id);
                const fromDesign = designSelected.has(option.id);
                const card = cardSelected.get(option.id);

                /* Says where the line stands when the card disagrees with its
                   design. Two places can answer this question — that was the
                   trade accepted in J24 — so the screen has to say which one
                   did, rather than one quietly winning. */
                const differs = fromDesign !== ticked;

                return (
                  <div
                    key={option.id}
                    className={cn(
                      "flex flex-wrap items-center gap-3 rounded-md border px-3 py-2",
                      ticked ? "bg-muted/40" : "opacity-70",
                    )}
                  >
                    {/* Every rendered option is posted as "seen", ticked or
                        not. Seen-and-unticked is what lets this card say a job
                        does NOT have something its design does. */}
                    <input type="hidden" name="fabricationSeenOptionId" value={option.id} />

                    <label className="flex min-w-56 items-center gap-2">
                      <input
                        type="checkbox"
                        checked={ticked}
                        onChange={() => toggleFab(option.id)}
                        className="accent-primary size-4"
                      />
                      <span className="text-[13px] font-medium">{option.label}</span>
                    </label>

                    {ticked ? (
                      <>
                        <input type="hidden" name="fabricationOptionId" value={option.id} />
                        {option.values.length > 0 ? (
                          <select
                            name="fabricationValueId"
                            value={fabValues[option.id] ?? ""}
                            onChange={(e) =>
                              setFabValues((v) => ({ ...v, [option.id]: e.target.value }))
                            }
                            aria-label={`${option.label} — which`}
                            className="border-input bg-background h-9 rounded-md border px-2 text-[13px]"
                          >
                            <option value="">Not answered yet</option>
                            {option.values.map((v) => (
                              <option key={v.id} value={v.id}>
                                {v.value}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="text-muted-foreground text-[12px]">
                            Nothing more to say
                          </span>
                        )}
                      </>
                    ) : (
                      /* An unticked option still posts nothing but its seen id,
                         so no value is carried on a process the job does not
                         have — turning it back on must not resurrect an old
                         answer (F17). */
                      <span className="text-muted-foreground text-[12px]">Not on this job</span>
                    )}

                    <span className="ml-auto text-[11px]">
                      {differs ? (
                        <span className="text-at-risk">
                          {ticked ? "added on this card" : "removed on this card"}
                        </span>
                      ) : fromDesign ? (
                        <span className="text-muted-foreground">from the design</span>
                      ) : card ? (
                        <span className="text-muted-foreground">set on this card</span>
                      ) : null}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}

        {/* Ganging, decided here rather than after the card exists (J15).
            Only on release: an existing card's plate is changed from the run
            screen, where the rest of the plate is visible. */}
        {mode === "release" && recentRuns ? (
          <section>
            <h4 className="text-sm font-medium">Sheet</h4>
            <p className="text-muted-foreground mt-1 text-[12px]">
              A small job can share one sheet with another client&rsquo;s to save paper and
              plate. Each keeps its own card, quantity and delivery — only the sheet is
              shared.
            </p>

            <div className="mt-2 space-y-2">
              {(
                [
                  ["none", "Its own sheet"],
                  ["existing", "Add to a recent press run"],
                  ["new", "Start a new press run"],
                ] as const
              ).map(([value, label]) => (
                <label key={value} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="gangChoice"
                    checked={gang === value}
                    onChange={() => setGang(value)}
                    className="accent-primary size-4"
                    disabled={value === "existing" && recentRuns.length === 0}
                  />
                  <span className="text-[13px]">
                    {label}
                    {value === "existing" && recentRuns.length === 0 ? (
                      <span className="text-muted-foreground"> — none in the last 30 days</span>
                    ) : null}
                  </span>
                </label>
              ))}
            </div>

            {gang === "existing" ? (
              <select
                value={gangRunId}
                onChange={(e) => setGangRunId(e.target.value)}
                aria-label="Which press run"
                className={`${inputClass} max-w-md`}
              >
                <option value="">Choose a run…</option>
                {recentRuns.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.runNo} · {r.runDate}
                    {r.machine ? ` · ${r.machine}` : ""} · {r.cardCount} job
                    {r.cardCount === 1 ? "" : "s"}
                  </option>
                ))}
              </select>
            ) : null}

            {/* Posted as hidden fields so the action reads one shape whichever
                choice was made. */}
            {gang === "existing" && gangRunId ? (
              <input type="hidden" name="gangPressRunId" value={gangRunId} />
            ) : null}
            {gang === "new" ? <input type="hidden" name="gangNewRun" value="1" /> : null}
          </section>
        ) : null}

        <section className="grid gap-4">
          <label className="block">
            <span className="text-[13px] font-medium">Fabrication remarks</span>
            <textarea
              name="fabricationRemarks"
              rows={2}
              maxLength={1000}
              defaultValue={card?.fabricationRemarks ?? ""}
              className="border-input bg-background mt-1.5 w-full rounded-md border px-3 py-2 text-[13px]"
            />
          </label>

          <label className="block">
            <span className="text-[13px] font-medium">Notes for the floor</span>
            <textarea
              name="notes"
              rows={2}
              maxLength={1000}
              defaultValue={card?.notes ?? ""}
              className="border-input bg-background mt-1.5 w-full rounded-md border px-3 py-2 text-[13px]"
            />
          </label>
        </section>
      </div>

      {/* The second-card question (J3), riding on the BUTTON's own name/value
          rather than a state-driven hidden input: a click submits before React
          re-renders, so a state flag would arrive one submit late (F20). */}
      {state.needsSecondCardConfirmation ? (
        <div className="bg-at-risk-bg mt-4 rounded-md px-3 py-2.5">
          <p className="text-at-risk text-[13px] font-medium">{state.message}</p>
          <p className="text-muted-foreground mt-1 text-[12px]">
            This is allowed — a PO item may have several cards for split and repeat runs.
            Each card still covers this one item.
          </p>
          <div className="mt-3">
            <Submit label="Release anyway" name="confirmSecondCard" value="1" />
          </div>
        </div>
      ) : (
        <div className="mt-4 flex items-center gap-3">
          <Submit
            label={mode === "release" ? "Release" : mode === "jobwork" ? "Raise card" : "Save"}
          />
          {state.error ? (
            <p role="alert" className="text-overdue text-[13px]">
              {state.error}
            </p>
          ) : null}
          {state.ok && state.message ? (
            <p role="status" className="text-on-time text-[13px]">
              {state.message}
            </p>
          ) : null}
        </div>
      )}
    </form>
  );
}
