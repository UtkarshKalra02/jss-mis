"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { billingAction, type FormState } from "@/modules/job-work-in/actions";

const initialState: FormState = { ok: false, error: null };

function Submit() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="sm" variant="secondary" disabled={pending}>
      {pending ? "Saving…" : "Save billing"}
    </Button>
  );
}

/**
 * Records that a bill was raised in Busy, and later that it was paid.
 *
 * THERE IS NO AMOUNT BOX AND THERE WILL NOT BE. Utkarsh chose dates and
 * references only (22 Dec 2026), so rule 5 holds: Busy is the book of record for
 * money. What this captures is a POINTER to Busy's document and the two dates
 * that let the system work out "twenty-four days past terms" on its own.
 *
 * BOTH FIELDS OF A PAIR OR NEITHER, enforced here and by a CHECK: a bill number
 * with no date, or a date with no number, is half a record that no screen can
 * report on honestly.
 *
 * UNCONTROLLED ON PURPOSE, unlike the forms that take a quantity. These are
 * dates and short references read off a document that is in front of the person;
 * if a submission is refused, the document is still there to read again. The
 * fields also carry the stored values as defaults, so the form shows the current
 * state rather than blanks.
 */
export function BillingForm({
  jobWorkInId,
  billedOn,
  billRef,
  paidOn,
  paymentRef,
  paymentTermsDays,
}: {
  jobWorkInId: string;
  billedOn: string | null;
  billRef: string | null;
  paidOn: string | null;
  paymentRef: string | null;
  paymentTermsDays: number;
}) {
  const [state, action] = useActionState(billingAction, initialState);

  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="jobWorkInId" value={jobWorkInId} />

      <div className="grid gap-3 sm:grid-cols-4">
        <div className="grid gap-1.5">
          <Label htmlFor={`bill-on-${jobWorkInId}`}>Billed on</Label>
          <Input
            id={`bill-on-${jobWorkInId}`}
            name="billedOn"
            type="date"
            defaultValue={billedOn?.slice(0, 10) ?? ""}
          />
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor={`bill-ref-${jobWorkInId}`}>Bill no. (from Busy)</Label>
          <Input
            id={`bill-ref-${jobWorkInId}`}
            name="billRef"
            maxLength={60}
            placeholder="e.g. JW/2026/118"
            defaultValue={billRef ?? ""}
          />
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor={`paid-on-${jobWorkInId}`}>Paid on</Label>
          <Input
            id={`paid-on-${jobWorkInId}`}
            name="paidOn"
            type="date"
            defaultValue={paidOn?.slice(0, 10) ?? ""}
          />
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor={`pay-ref-${jobWorkInId}`}>Payment ref.</Label>
          <Input
            id={`pay-ref-${jobWorkInId}`}
            name="paymentRef"
            maxLength={60}
            placeholder="NEFT / cheque no."
            defaultValue={paymentRef ?? ""}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Submit />
        <span className="text-muted-foreground text-[13px]">
          Due date is worked out from this party&apos;s {paymentTermsDays}-day terms. No amount is
          stored here — that stays in Busy.
        </span>
      </div>

      <div>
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
