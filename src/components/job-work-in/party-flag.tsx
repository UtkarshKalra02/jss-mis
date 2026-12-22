"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";
import { partyFlagAction, type FormState } from "@/modules/job-work-in/actions";

const initialState: FormState = { ok: false, error: null };

function Submit({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="sm" variant="outline" disabled={pending}>
      {pending ? "Saving…" : label}
    </Button>
  );
}

/**
 * Marks a client as a party that sends material for job work (section P19).
 *
 * ITS OWN RESOURCE, NOT `client: "write"`. Pradeep may do this himself by
 * decision (22 Dec 2026) — he bills job work and could not previously have
 * flagged a party he was about to bill. Granting him `client: "write"` would
 * have been the one-line version and would also have handed him the power to
 * rename a client and change their payment terms, neither of which was asked
 * for. `job_work_party` covers this one column and nothing else.
 *
 * A BUTTON, NOT A CHECKBOX, because it writes on click. A tick box that saves
 * silently leaves somebody unsure whether it took, and one that needs a
 * separate Save button is a second thing to forget.
 *
 * UNFLAGGING IS NOT DESTRUCTIVE and the message says so: consignments and bills
 * already recorded against the party stay exactly where they are. The flag only
 * affects where they sort in the picker.
 */
export function PartyFlag({
  clientId,
  clientName,
  doesJobWork,
}: {
  clientId: string;
  clientName: string;
  doesJobWork: boolean;
}) {
  const [state, action] = useActionState(partyFlagAction, initialState);

  return (
    <section className="rounded-lg border p-4">
      <h2 className="text-sm font-semibold">Job work</h2>
      <p className="text-muted-foreground mt-1 text-[13px]">
        {doesJobWork
          ? `${clientName} is marked as a job-work party — they send their own material for a process. They sort to the top of the Job Work In picker.`
          : `${clientName} is not marked as a job-work party. Material from them can still be recorded; the flag only decides where they sort in the picker.`}
      </p>

      <form action={action} className="mt-3 flex flex-wrap items-center gap-3">
        <input type="hidden" name="clientId" value={clientId} />
        <input type="hidden" name="doesJobWork" value={doesJobWork ? "false" : "true"} />
        <Submit label={doesJobWork ? "Unmark as job-work party" : "Mark as job-work party"} />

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
    </section>
  );
}
