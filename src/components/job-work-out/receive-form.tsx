"use client";

import { useActionState, useEffect, useState } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  receiveAction,
  voidReceiptAction,
  type FormState,
} from "@/modules/job-work-out/actions";

const initialState: FormState = { ok: false, error: null };

function Submit({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="sm" disabled={pending}>
      {pending ? "Saving…" : label}
    </Button>
  );
}

/**
 * Records one return against a consignment.
 *
 * IT DEFAULTS TO THE WHOLE OUTSTANDING BALANCE, because the common case by far
 * is that everything came back at once, and making somebody retype 9,900 when
 * the screen already knows the figure is how a wrong number gets typed. It is
 * editable, because the second-commonest case is a partial return.
 *
 * ASKING WHEN MORE COMES BACK THAN WENT OUT. A return bigger than the balance
 * is not refused — the server records it and the balance goes negative, which
 * is the honest thing — but it is worth a question first, because the usual
 * cause is a slipped key rather than a genuine surplus. Same shape as the
 * petty cash confirm (CC11): ask, name the figure, and take yes for an answer.
 */
export function ReceiveForm({
  jobWorkOutId,
  balanceQty,
  unit,
}: {
  jobWorkOutId: string;
  balanceQty: number;
  unit: string;
}) {
  const [state, action] = useActionState(receiveAction, initialState);
  const [qty, setQty] = useState(String(Math.max(balanceQty, 0)));

  useEffect(() => {
    if (state.ok) setQty("0");
  }, [state]);

  const typed = Number(qty.replace(/[,\s]/g, ""));
  const overdelivering = Number.isFinite(typed) && typed > balanceQty;

  const nowIST = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 16);

  return (
    <form action={action} className="grid gap-3 sm:grid-cols-4">
      <input type="hidden" name="jobWorkOutId" value={jobWorkOutId} />

      <div className="grid gap-1.5">
        <Label htmlFor={`rcv-at-${jobWorkOutId}`}>Received at</Label>
        <Input
          id={`rcv-at-${jobWorkOutId}`}
          name="receivedAt"
          type="datetime-local"
          required
          defaultValue={nowIST}
        />
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor={`rcv-qty-${jobWorkOutId}`}>How many came back</Label>
        <Input
          id={`rcv-qty-${jobWorkOutId}`}
          name="receivedQty"
          inputMode="numeric"
          required
          value={qty}
          onChange={(e) => setQty(e.target.value)}
        />
      </div>

      <div className="grid gap-1.5 sm:col-span-2">
        <Label htmlFor={`rcv-remarks-${jobWorkOutId}`}>
          Remarks <span className="text-muted-foreground font-normal">(optional)</span>
        </Label>
        <Input
          id={`rcv-remarks-${jobWorkOutId}`}
          name="remarks"
          placeholder="Short delivery, damage, anything noted on their challan"
        />
      </div>

      <div className="flex items-center gap-3 sm:col-span-4">
        {overdelivering ? (
          <ConfirmButton
            title="More came back than went out?"
            description={`${typed.toLocaleString("en-IN")} ${unit} is ${(typed - balanceQty).toLocaleString("en-IN")} more than the ${balanceQty.toLocaleString("en-IN")} still outstanding. That usually means a slipped key or two consignments returned on one challan. Recorded as typed, the balance will show as negative.`}
            confirmLabel="Record it anyway"
            label="Record return"
            variant="default"
          />
        ) : (
          <Submit label="Record return" />
        )}
        {state.error ? (
          <p className="text-destructive text-[13px]" role="alert">
            {state.error}
          </p>
        ) : null}
        {state.ok && state.message ? (
          <p className="text-[13px] text-emerald-700 dark:text-emerald-400">{state.message}</p>
        ) : null}
      </div>
    </form>
  );
}

/**
 * Voids a return. Confirmed, because a quantity leaving the balance changes
 * what the register says is still outstanding, and that is worth a sentence.
 */
export function VoidReceipt({ id, qty, unit }: { id: string; qty: number; unit: string }) {
  const [state, action] = useActionState(voidReceiptAction, initialState);

  return (
    <form action={action} className="inline">
      <input type="hidden" name="id" value={id} />
      <ConfirmButton
        title="Void this return?"
        description={`The receipt for ${qty.toLocaleString("en-IN")} ${unit} stays on the record, struck through, and those ${qty.toLocaleString("en-IN")} go back to being outstanding. Record the real figure afterwards.`}
        confirmLabel="Void it"
        variant="outline"
        size="sm"
        label="Void"
      />
      {state.error ? (
        <span className="text-destructive ml-2 text-xs" role="alert">
          {state.error}
        </span>
      ) : null}
    </form>
  );
}
