"use client";

import { useActionState, useEffect, useState } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { returnOutAction, voidReturnAction, type FormState } from "@/modules/job-work-in/actions";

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
 * Records material going back to the party (section P19).
 *
 * Defaults to the whole outstanding balance, and asks before recording more
 * than arrived — both for the reasons the outward ReceiveForm sets out. The
 * over-delivery case is not refused, because the honest record of a mistyped
 * figure is the negative balance it produces; it is only questioned first.
 */
export function ReturnForm({
  jobWorkInId,
  balanceQty,
  unit,
}: {
  jobWorkInId: string;
  balanceQty: number;
  unit: string;
}) {
  const [state, action] = useActionState(returnOutAction, initialState);
  const [qty, setQty] = useState(String(Math.max(balanceQty, 0)));

  useEffect(() => {
    if (state.ok) setQty("0");
  }, [state]);

  const typed = Number(qty.replace(/[,\s]/g, ""));
  const over = Number.isFinite(typed) && typed > balanceQty;
  const nowIST = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 16);

  return (
    <form action={action} className="grid gap-3 sm:grid-cols-4">
      <input type="hidden" name="jobWorkInId" value={jobWorkInId} />

      <div className="grid gap-1.5">
        <Label htmlFor={`ret-at-${jobWorkInId}`}>Went back at</Label>
        <Input
          id={`ret-at-${jobWorkInId}`}
          name="returnedAt"
          type="datetime-local"
          required
          defaultValue={nowIST}
        />
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor={`ret-qty-${jobWorkInId}`}>How many</Label>
        <Input
          id={`ret-qty-${jobWorkInId}`}
          name="returnedQty"
          inputMode="numeric"
          required
          value={qty}
          onChange={(e) => setQty(e.target.value)}
        />
      </div>

      {/*
        THE CHALLAN NUMBER WAS TYPED HERE UNTIL 0071, and it was the only
        outgoing document in the system with no series behind it. The register
        writes it now, in the same transaction as the return, so there is
        nothing to type and nothing to forget.
      */}
      <p className="text-muted-foreground text-xs">
        A challan is written and numbered automatically when you record this,
        and prints in three copies.
      </p>

      <div className="flex items-end gap-3">
        {over ? (
          <ConfirmButton
            label="Record return"
            title="More going back than arrived?"
            description={`${typed.toLocaleString("en-IN")} ${unit} would go back against ${balanceQty.toLocaleString("en-IN")} ${unit} still here. The balance will go negative, which usually means a slipped key rather than a genuine surplus. It will be recorded either way.`}
            confirmLabel="Yes, record it"
            variant="default"
          />
        ) : (
          <Submit label="Record return" />
        )}
      </div>

      <div className="sm:col-span-4">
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

/** Voids a return. Confirmed, because the balance moves. */
export function VoidReturn({ id, qty, unit }: { id: string; qty: number; unit: string }) {
  const [state, action] = useActionState(voidReturnAction, initialState);

  return (
    <form action={action} className="inline">
      <input type="hidden" name="id" value={id} />
      <ConfirmButton
        label="Void"
        title="Void this return?"
        description={`${qty.toLocaleString("en-IN")} ${unit} would go back onto the balance as still here. The row stays on the record, struck through, with who voided it and when.`}
        confirmLabel="Void it"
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
