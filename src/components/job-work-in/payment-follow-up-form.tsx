"use client";

import { useActionState, useEffect, useState } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { paymentFollowUpAction, type FormState } from "@/modules/job-work-in/actions";

const initialState: FormState = { ok: false, error: null };

function Submit() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="sm" variant="secondary" disabled={pending}>
      {pending ? "Saving…" : "Record call"}
    </Button>
  );
}

/**
 * Records one payment chase against a PARTY (section P19).
 *
 * AGAINST THE PARTY, NOT THE BILL, by decision: one phone call covers
 * everything they owe, and a form that made somebody log the same call against
 * three bills is a form that stops being used.
 *
 * The note is controlled (CC11: React 19 wipes uncontrolled fields after every
 * action, so a refusal would erase what was just typed about a finished call)
 * and clears on success so one call cannot be banked twice.
 */
export function PaymentFollowUpForm({
  partyId,
  partyName,
  chases,
  lastChasedAt,
}: {
  partyId: string;
  partyName: string;
  chases: number;
  lastChasedAt: string | null;
}) {
  const [state, action] = useActionState(paymentFollowUpAction, initialState);
  const [note, setNote] = useState("");

  useEffect(() => {
    if (state.ok) setNote("");
  }, [state]);

  const nowIST = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 16);

  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="partyId" value={partyId} />

      <p className="text-muted-foreground text-[13px]">
        {chases === 0
          ? `Nobody has rung ${partyName} about payment yet.`
          : `Rung ${chases === 1 ? "once" : `${chases} times`}${
              lastChasedAt
                ? `, last on ${new Date(lastChasedAt).toLocaleDateString("en-IN", {
                    timeZone: "Asia/Kolkata",
                    day: "2-digit",
                    month: "short",
                  })}`
                : ""
            }.`}
      </p>

      <div className="grid gap-3 sm:grid-cols-4">
        <div className="grid gap-1.5">
          <Label htmlFor={`pf-at-${partyId}`}>Rang at</Label>
          <Input
            id={`pf-at-${partyId}`}
            name="chasedAt"
            type="datetime-local"
            required
            defaultValue={nowIST}
          />
        </div>

        <div className="grid gap-1.5 sm:col-span-2">
          <Label htmlFor={`pf-note-${partyId}`}>What they said</Label>
          <Input
            id={`pf-note-${partyId}`}
            name="note"
            required
            maxLength={500}
            placeholder="Accounts says cheque on Friday / no answer / disputing one line"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor={`pf-promise-${partyId}`}>
            Will pay by <span className="text-muted-foreground">(if said)</span>
          </Label>
          <Input id={`pf-promise-${partyId}`} name="promisedPayBy" type="date" />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Submit />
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
      </div>
    </form>
  );
}
