"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { savePaymentChaseWindowAction, type FormState } from "@/modules/job-work-in/actions";

const initialState: FormState = { ok: false, error: null };

function Submit() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending}>
      {pending ? "Saving…" : "Save"}
    </Button>
  );
}

/**
 * How often to ring a party whose bill is past terms (P19).
 *
 * SEPARATE FROM the outward chase window above it, deliberately: how long you
 * leave a laminator alone and how long you leave an accounts department alone
 * are different judgements, and one setting serving both would mean neither
 * could be tuned honestly. Both are estimates and both say so on screen.
 */
export function PaymentChaseWindowForm({ current }: { current: number }) {
  const [state, formAction] = useActionState(savePaymentChaseWindowAction, initialState);

  return (
    <form action={formAction} className="max-w-sm space-y-4">
      <div className="space-y-2">
        <Label htmlFor="paymentChaseAfterDays">Chase a party again after (days)</Label>
        <Input
          id="paymentChaseAfterDays"
          name="paymentChaseAfterDays"
          type="number"
          min={0}
          max={90}
          defaultValue={current}
          className="tabular-nums"
        />
        <p className="text-muted-foreground text-xs">
          Once a bill is past the party&apos;s own payment terms, they show as needing a call. After
          a call that produced no date they go quiet for this many days. If they promised a date,
          that date wins and this is ignored.
        </p>
        <p className="text-muted-foreground text-xs">
          An estimate, not a measurement — nobody has said how often an accounts department should
          reasonably be rung. Correcting it here is better than leaving it.
        </p>
      </div>

      <div className="flex items-center gap-4">
        <Submit />
        {state.error ? (
          <p role="alert" className="text-overdue text-sm">
            {state.error}
          </p>
        ) : null}
        {state.ok && state.message ? (
          <p role="status" className="text-on-time text-sm">
            {state.message}
          </p>
        ) : null}
      </div>
    </form>
  );
}
