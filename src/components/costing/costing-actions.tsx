"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";
import {
  approveCostingAction,
  restoreCostingAction,
  voidCostingAction,
  type FormState,
} from "@/modules/costing/actions";

const initialState: FormState = { ok: false, error: null };

function Submit({
  label,
  busy,
  variant = "default",
}: {
  label: string;
  busy: string;
  variant?: "default" | "outline" | "destructive";
}) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="sm" variant={variant} disabled={pending}>
      {pending ? busy : label}
    </Button>
  );
}

function Result({ state }: { state: FormState }) {
  if (state.error) {
    return (
      <p role="alert" className="text-destructive text-xs">
        {state.error}
      </p>
    );
  }
  if (state.ok && state.message) {
    return <p className="text-muted-foreground text-xs">{state.message}</p>;
  }
  return null;
}

/**
 * Approve — which is what issues the quotation number.
 *
 * The button is rendered even when the engine still wants inputs, and the
 * server refuses with the list of what is missing. Hiding it would be tidier
 * and worse: the person would be left looking for the approve button and
 * guessing, instead of being told "still needed: the paper rate, the die
 * charge" in the words the sheet uses everywhere else.
 */
export function ApproveCosting({ id, blocked }: { id: string; blocked: boolean }) {
  const [state, action] = useActionState(approveCostingAction, initialState);

  return (
    <form action={action} className="space-y-1.5">
      <input type="hidden" name="id" value={id} />
      <Submit label="Approve and number the quotation" busy="Approving…" />
      {blocked ? (
        <p className="text-muted-foreground text-xs">
          Inputs are still outstanding — approving will say which.
        </p>
      ) : null}
      <Result state={state} />
    </form>
  );
}

/**
 * Void. Nothing is deleted (non-negotiable 7): the sheet stays, with its
 * costing number and any quotation number, so a number is never reissued and
 * whoever is holding the printed quotation can be told what happened to it.
 */
export function VoidCosting({ id, quotationNo }: { id: string; quotationNo: string | null }) {
  const [state, action] = useActionState(voidCostingAction, initialState);

  return (
    <form action={action} className="space-y-1.5">
      <input type="hidden" name="id" value={id} />
      <Submit label="Void this costing" busy="Voiding…" variant="outline" />
      {quotationNo ? (
        <p className="text-muted-foreground text-xs">
          {quotationNo} keeps its number and will not be reissued.
        </p>
      ) : null}
      <Result state={state} />
    </form>
  );
}

export function RestoreCosting({ id }: { id: string }) {
  const [state, action] = useActionState(restoreCostingAction, initialState);

  return (
    <form action={action} className="space-y-1.5">
      <input type="hidden" name="id" value={id} />
      <Submit label="Put it back" busy="Restoring…" variant="outline" />
      <Result state={state} />
    </form>
  );
}
