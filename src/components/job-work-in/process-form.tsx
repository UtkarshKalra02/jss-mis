"use client";

import { useActionState } from "react";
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
export function ProcessList({
  jobWorkInId,
  rows,
  stages,
  mayWrite,
}: {
  jobWorkInId: string;
  rows: { id: string; stageCode: string; stageName: string; seq: number | null }[];
  stages: { code: string; name: string }[];
  mayWrite: boolean;
}) {
  const [state, action] = useActionState(addProcessAction, initialState);

  const already = new Set(rows.map((r) => r.stageCode));
  const addable = stages.filter((s) => !already.has(s.code));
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
              <span>{r.stageName}</span>
              {mayWrite ? <RemoveProcess id={r.id} name={r.stageName} /> : null}
            </li>
          ))}
        </ul>
      )}

      {mayWrite && addable.length > 0 ? (
        <form action={action} className="mt-2 flex flex-wrap items-end gap-2">
          <input type="hidden" name="jobWorkInId" value={jobWorkInId} />

          <select
            name="stageCode"
            required
            defaultValue=""
            aria-label="Process to add"
            className="border-input bg-background h-8 rounded-md border px-2 text-[13px]"
          >
            <option value="" disabled>
              Add a process…
            </option>
            {addable.map((s) => (
              <option key={s.code} value={s.code}>
                {s.name}
              </option>
            ))}
          </select>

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
