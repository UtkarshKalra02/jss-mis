"use client";

import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import {
  addProcessAction,
  removeProcessAction,
  type FormState,
} from "@/modules/job-work-in/actions";

const initialState: FormState = { ok: false, error: null };

function Add() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="sm" variant="secondary" disabled={pending}>
      {pending ? "Adding…" : "Add process"}
    </Button>
  );
}

/**
 * Amends the processes on a consignment that is already recorded (23 Dec 2026).
 *
 * The actions went in with 0062 and nothing rendered them, so the list of
 * processes was fixed the moment somebody pressed save. "They also want it
 * pasted" is an ordinary thing for a party to say three days in, and an ERP
 * that cannot take that amendment sends the work back onto paper.
 *
 * The NEXT number in the sequence is offered as the default position, because
 * a process added later is usually done last — but it stays editable and may be
 * left blank, which records "no agreed position" rather than asserting one.
 */
export type ProcessChoice = {
  optionId: string;
  optionCode: string;
  optionLabel: string;
  stageCode: string;
  stageName: string;
  values: { id: string; value: string }[];
};

export type ProcessRow = {
  id: string;
  stageCode: string;
  stageName: string;
  optionLabel: string | null;
  valueLabel: string | null;
  label: string;
  seq: number | null;
};

/**
 * Amends the processes on a consignment that is already recorded (23 Dec 2026),
 * and since 1 Jan 2027 says WHICH of each (0073).
 *
 * The actions went in with 0062 and nothing rendered them, so the list of
 * processes was fixed the moment somebody pressed save. "They also want it
 * pasted" is an ordinary thing for a party to say three days in, and an ERP
 * that cannot take that amendment sends the work back onto paper.
 *
 * THE LIST IS NOW SERVICES, NOT FLOOR POSITIONS. It used to offer the stage
 * list, which includes Design and Material Ready — neither of which anybody
 * sends material for — and could only ever say "Lamination". It now offers the
 * factory's own vocabulary, so the choice is "Silver Lamination" and then
 * "Normal", and the two are picked in one breath.
 *
 * THE KIND DROPDOWN IS DRIVEN IN THE BROWSER, not by a round trip. Picking the
 * process and then waiting to be told its kinds would be two page loads to
 * record one thing the clerk already knows.
 *
 * The NEXT number in the sequence is offered as the default position, because
 * a process added later is usually done last — but it stays editable and may be
 * left blank, which records "no agreed position" rather than asserting one.
 */
export function ProcessList({
  jobWorkInId,
  rows,
  stages,
  mayWrite,
}: {
  jobWorkInId: string;
  rows: ProcessRow[];
  stages: ProcessChoice[];
  mayWrite: boolean;
}) {
  const [state, action] = useActionState(addProcessAction, initialState);
  const [optionId, setOptionId] = useState("");

  /*
   * Already on this consignment, by OPTION rather than by stage. The old check
   * was by stage, which would now hide Silver Lamination the moment matt
   * lamination was added — they are different services at the same stage, and
   * a party can legitimately ask for both.
   */
  const already = new Set(rows.map((r) => `${r.stageCode}:${r.optionLabel ?? ""}`));
  const addable = stages.filter((s) => !already.has(`${s.stageCode}:${s.optionLabel}`));

  const chosen = addable.find((s) => s.optionId === optionId) ?? null;
  const nextSeq = rows.reduce((m, r) => Math.max(m, r.seq ?? 0), 0) + 1;

  return (
    <div className="mt-3 border-t pt-3">
      <p className="text-muted-foreground mb-2 text-[13px]">Processes</p>

      {rows.length === 0 ? (
        <p className="text-muted-foreground text-[13px]">
          No process recorded. Add the one they asked for.
        </p>
      ) : (
        <ul className="space-y-1">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-x-3 text-[13px]">
              <span className="text-muted-foreground tabular-nums">
                {r.seq === null ? "—" : `${r.seq}.`}
              </span>
              <span>{r.label}</span>
              {/* The stage is worth showing only when it is not already
                  obvious from the service's own name. */}
              {r.optionLabel && r.optionLabel !== r.stageName ? (
                <span className="text-muted-foreground text-xs">at {r.stageName}</span>
              ) : null}
              {mayWrite ? <RemoveProcess id={r.id} name={r.label} /> : null}
            </li>
          ))}
        </ul>
      )}

      {mayWrite && addable.length > 0 ? (
        <form action={action} className="mt-2 flex flex-wrap items-end gap-2">
          <input type="hidden" name="jobWorkInId" value={jobWorkInId} />
          {/* The stage comes from the chosen service, never picked separately:
              picking both by hand is how "Lamination, kind Binding" happens. */}
          <input type="hidden" name="stageCode" value={chosen?.stageCode ?? ""} />

          <select
            name="fabricationOptionId"
            required
            value={optionId}
            onChange={(e) => setOptionId(e.target.value)}
            aria-label="Process to add"
            className="border-input bg-background h-8 rounded-md border px-2 text-[13px]"
          >
            <option value="" disabled>
              Add a process…
            </option>
            {addable.map((s) => (
              <option key={s.optionId} value={s.optionId}>
                {s.optionLabel}
              </option>
            ))}
          </select>

          {chosen && chosen.values.length > 0 ? (
            <select
              name="fabricationValueId"
              required
              defaultValue=""
              aria-label={`Which ${chosen.optionLabel}`}
              className="border-input bg-background h-8 rounded-md border px-2 text-[13px]"
            >
              <option value="" disabled>
                Which one…
              </option>
              {chosen.values.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.value}
                </option>
              ))}
            </select>
          ) : null}

          <input
            name="seq"
            inputMode="numeric"
            defaultValue={String(nextSeq)}
            maxLength={3}
            aria-label="Position in the sequence"
            className="border-input bg-background h-8 w-16 rounded-md border px-2 text-[13px]"
          />

          <Add />

          {state.error ? (
            <span className="text-destructive text-[13px]" role="alert">
              {state.error}
            </span>
          ) : null}
          {state.ok && state.message ? (
            <span className="text-[13px] text-emerald-700 dark:text-emerald-400" role="status">
              {state.message}
            </span>
          ) : null}
        </form>
      ) : null}
    </div>
  );
}

function RemoveProcess({ id, name }: { id: string; name: string }) {
  const [state, action] = useActionState(removeProcessAction, initialState);

  return (
    <form action={action} className="inline">
      <input type="hidden" name="id" value={id} />
      <ConfirmButton
        label="Remove"
        title={`Remove ${name} from this consignment?`}
        description={`It stops being part of what we are doing to their material. Anything already returned stays recorded. Removing a process is for one entered in error — if the work was agreed and then dropped, say so in the remarks instead.`}
        confirmLabel="Remove it"
        variant="outline"
        size="sm"
      />
      {state.error ? (
        <span className="text-destructive ml-2 text-xs" role="alert">
          {state.error}
        </span>
      ) : null}
    </form>
  );
}
