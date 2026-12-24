"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Label } from "@/components/ui/label";
import {
  attachToCardAction,
  detachFromCardAction,
  raiseCardForConsignmentAction,
  type FormState,
} from "@/modules/job-work-in/actions";

const initialState: FormState = { ok: false, error: null };

function Submit() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="sm" variant="secondary" disabled={pending}>
      {pending ? "Adding…" : "Add to card"}
    </Button>
  );
}

function RaiseSubmit() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="sm" disabled={pending}>
      {pending ? "Raising…" : "Raise its own card"}
    </Button>
  );
}

/**
 * RAISES A JOB CARD FOR THIS CONSIGNMENT, on its own JWC series.
 *
 * Utkarsh, 24 Dec 2026: "Can the job work has a different job card?" Until now
 * it could not — a consignment could only be put on a card raised for somebody
 * else's order, because every path that created a card started from a PO item.
 *
 * ONE FIELD, and it is optional. He asked for a card that is "just for record
 * and for the floor", so there is no machine, no paper spec and no plate: none
 * of those are true of a card that never reaches a press schedule. A date stays
 * because a sheet saying "by Thursday" earns its place, and because the JWC
 * number's financial year comes from the card's own date.
 */
export function RaiseCardForm({ jobWorkInId }: { jobWorkInId: string }) {
  const [state, action] = useActionState(raiseCardForConsignmentAction, initialState);

  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="jobWorkInId" value={jobWorkInId} />

      <div className="flex flex-wrap items-end gap-3">
        <div className="grid gap-1.5">
          <Label htmlFor={`raise-${jobWorkInId}`}>Wanted by (optional)</Label>
          <input
            id={`raise-${jobWorkInId}`}
            name="plannedDate"
            type="date"
            className="border-input bg-background h-9 rounded-md border px-3 text-[13px]"
          />
        </div>

        <RaiseSubmit />
      </div>

      <p className="text-muted-foreground text-[13px]">
        A card of its own, numbered on the <strong>JWC</strong> series so job work is countable
        apart from production. It prints the party, their challan, what arrived and the processes.
        It will not reach Stage Update or the planning board.
      </p>

      {state.error ? (
        <p className="text-destructive text-[13px]" role="alert">
          {state.error}
        </p>
      ) : null}
      {state.ok && state.message ? (
        <p className="text-[13px] text-emerald-700 dark:text-emerald-400" role="status">
          {state.message}
        </p>
      ) : null}
    </form>
  );
}

/**
 * Puts a party's consignment onto a job card (0062).
 *
 * Utkarsh, 22 Dec 2026: "The job work should be able to have a job card as
 * well." The rules, the actions and the tests went in with 0062; this is the
 * control that was missing, and without it the feature was a database shape
 * nobody could reach.
 *
 * CARD ONLY, NO STAGES — his choice, and the help text below says so plainly
 * rather than leaving a press operator to find out that one of these cards
 * cannot be moved through Stage Update.
 *
 * Only open cards are offered. A Completed or Cancelled card is not something
 * you hand to the floor, and attaching work to one would be a way of losing it.
 */
export function AttachToCardForm({
  jobWorkInId,
  cards,
}: {
  jobWorkInId: string;
  cards: { id: string; jcNo: string; status: string; plannedDate: string | null }[];
}) {
  const [state, action] = useActionState(attachToCardAction, initialState);

  if (cards.length === 0) {
    return (
      <p className="text-muted-foreground text-[13px]">
        No other open job card to add this to — raise one of its own above.
      </p>
    );
  }

  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="jobWorkInId" value={jobWorkInId} />

      <div className="flex flex-wrap items-end gap-3">
        <div className="grid gap-1.5">
          <Label htmlFor={`card-${jobWorkInId}`}>Job card</Label>
          <select
            id={`card-${jobWorkInId}`}
            name="jobCardId"
            required
            defaultValue=""
            className="border-input bg-background h-9 rounded-md border px-3 text-[13px]"
          >
            <option value="" disabled>
              Choose an open card…
            </option>
            {cards.map((c) => (
              <option key={c.id} value={c.id}>
                {c.jcNo} · {c.status}
                {c.plannedDate ? ` · ${c.plannedDate}` : ""}
              </option>
            ))}
          </select>
        </div>

        <Submit />
      </div>

      <p className="text-muted-foreground text-[13px]">
        The card prints with this consignment on it. It will not appear on Stage Update or the
        planning board — progress for a party&apos;s material stays on the arrived and returned
        dates above.
      </p>

      {state.error ? (
        <p className="text-destructive text-[13px]" role="alert">
          {state.error}
        </p>
      ) : null}
      {state.ok && state.message ? (
        <p className="text-[13px] text-emerald-700 dark:text-emerald-400" role="status">
          {state.message}
        </p>
      ) : null}
    </form>
  );
}

/**
 * Takes a consignment off a card.
 *
 * Confirmed, because the floor may already be holding the printed sheet — and
 * the dialog says that rather than asking a bare "are you sure".
 */
export function DetachFromCard({
  lineId,
  jcNo,
  challanNo,
}: {
  lineId: string;
  jcNo: string;
  challanNo: string;
}) {
  const [state, action] = useActionState(detachFromCardAction, initialState);

  return (
    <form action={action} className="inline">
      <input type="hidden" name="id" value={lineId} />
      <ConfirmButton
        label="Take off"
        title={`Take ${challanNo} off ${jcNo}?`}
        description={`The card stays as it is and keeps anything else on it. If ${jcNo} has already been printed and is on the floor, the sheet in somebody's hand will still list this consignment.`}
        confirmLabel="Take it off"
        variant="outline"
      />
      {state.error ? (
        <span className="text-destructive ml-2 text-xs" role="alert">
          {state.error}
        </span>
      ) : null}
    </form>
  );
}
