"use client";

import { useActionState } from "react";

import { ConfirmButton } from "@/components/ui/confirm-button";
import { voidChallanAction, type FormState } from "@/modules/challans/actions";

const initial: FormState = { ok: false, error: null };

export function ChallanControls({ id }: { id: string }) {
  const [state, voidIt] = useActionState(voidChallanAction, initial);

  return (
    <div className="space-y-3">
      {state.error ? (
        <p className="border-destructive/40 bg-destructive/5 text-destructive rounded-md border px-3 py-2 text-sm">
          {state.error}
        </p>
      ) : null}
      <form action={voidIt}>
        <input type="hidden" name="id" value={id} />
        <ConfirmButton
          label="Void"
          title="Void this challan?"
          description="It stops appearing in the register. Its number stays spent, so voiding does not leave a gap — a gap means a challan that was never recorded, which is the thing worth chasing. Nothing is deleted; whoever is holding the paper still has it."
          confirmLabel="Void it"
        />
      </form>
    </div>
  );
}
