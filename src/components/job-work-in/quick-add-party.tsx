"use client";

import { useActionState, useEffect, useState } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { quickAddPartyAction, type FormState } from "@/modules/job-work-in/actions";

const initialState: FormState = { ok: false, error: null };

function Submit() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="sm" variant="secondary" disabled={pending}>
      {pending ? "Adding…" : "Add party"}
    </Button>
  );
}

/**
 * Adds a party WITHOUT LEAVING THE ARRIVAL FORM (23 Dec 2026).
 *
 * Utkarsh: "How do you even add the party in this?" The honest answer was that
 * you left the screen, scrolled to the bottom of another one, filled eleven
 * fields and came back to retype everything — with a lorry waiting. This is the
 * Busy and Tally idiom he already knows: make the master from the field that
 * needs it.
 *
 * It asks for a NAME. Phone and payment terms are offered because a clerk often
 * has both to hand, and terms decide when the dues screen starts chasing; both
 * are optional and terms defaults to 30 days. The code is allocated, not typed.
 *
 * SEPARATE <form>, not nested — a form inside a form is invalid HTML and
 * browsers drop the inner one, so this sits beside the arrival form and hands
 * the new party's id back through `onAdded`.
 */
export function QuickAddParty({
  onAdded,
  onCancel,
}: {
  onAdded: (id: string, label: string) => void;
  onCancel: () => void;
}) {
  const [state, action] = useActionState(quickAddPartyAction, initialState);
  const [name, setName] = useState("");

  useEffect(() => {
    if (state.ok && state.createdId) {
      onAdded(state.createdId, state.message ?? "");
      setName("");
    }
    // onAdded is recreated each render; depending on it would re-fire this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  return (
    <form action={action} className="bg-muted/40 space-y-3 rounded-md border p-3">
      <p className="text-[13px] font-medium">New party</p>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="grid gap-1.5">
          <Label htmlFor="qap-name">
            Their name <span className="text-destructive">*</span>
          </Label>
          <Input
            id="qap-name"
            name="name"
            required
            maxLength={200}
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Shree Packaging"
          />
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="qap-phone">Phone</Label>
          <Input id="qap-phone" name="contactPhone" maxLength={40} placeholder="optional" />
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="qap-terms">Pays in (days)</Label>
          <Input
            id="qap-terms"
            name="paymentTermsDays"
            inputMode="numeric"
            defaultValue="30"
            maxLength={3}
          />
        </div>
      </div>

      <p className="text-muted-foreground text-[13px]">
        A code is allotted automatically. GSTIN, address and the rest can be filled in later from
        the party&apos;s own screen — this only needs enough to record the material.
      </p>

      <div className="flex items-center gap-2">
        <Submit />
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        {state.error ? (
          <span className="text-destructive text-[13px]" role="alert">
            {state.error}
          </span>
        ) : null}
      </div>
    </form>
  );
}
