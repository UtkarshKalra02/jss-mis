"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import {
  copyQuotationAction,
  issueQuotationAction,
  setQuotationStatusAction,
  voidQuotationAction,
  type FormState,
} from "@/modules/quotations/actions";

const initial: FormState = { ok: false, error: null };

function Pending({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="sm" disabled={pending}>
      {pending ? "Working…" : label}
    </Button>
  );
}

/**
 * What can be done to a quotation, and when.
 *
 * ISSUING IS THE ONE-WAY DOOR, so it is a confirm rather than a button. After
 * it, the document has a number a customer is holding and the figures stop
 * being editable — revising a price means copying it to a new draft, which is
 * the button beside it.
 */
export function QuotationControls({
  id,
  issued,
  status,
}: {
  id: string;
  issued: boolean;
  status: string;
}) {
  const [issueState, issue] = useActionState(issueQuotationAction, initial);
  const [copyState, copy] = useActionState(copyQuotationAction, initial);
  const [statusState, setStatus] = useActionState(setQuotationStatusAction, initial);
  const [voidState, voidIt] = useActionState(voidQuotationAction, initial);

  const error =
    issueState.error ?? copyState.error ?? statusState.error ?? voidState.error ?? null;

  return (
    <div className="space-y-3">
      {error ? (
        <p className="border-destructive/40 bg-destructive/5 text-destructive rounded-md border px-3 py-2 text-sm">
          {error}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {!issued ? (
          <form action={issue}>
            <input type="hidden" name="id" value={id} />
            <ConfirmButton
              variant="default"
              size="sm"
              label="Issue"
              confirmLabel="Issue it"
              title="Issue this quotation?"
              description="It takes the next QT number and becomes the document the customer is holding. After this its items and prices cannot be changed — revising a price means copying it to a new draft."
            />
          </form>
        ) : null}

        <form action={copy}>
          <input type="hidden" name="id" value={id} />
          <Button type="submit" size="sm" variant="outline">
            Copy to a new draft
          </Button>
        </form>

        {issued ? (
          <>
            {/*
              What the customer said. Only reachable once issued — nothing can
              be accepted that was never sent, which the action enforces too.
            */}
            {(["Accepted", "Rejected", "Expired"] as const)
              .filter((s) => s !== status)
              .map((s) => (
                <form key={s} action={setStatus}>
                  <input type="hidden" name="id" value={id} />
                  <input type="hidden" name="status" value={s} />
                  <Pending label={s} />
                </form>
              ))}
          </>
        ) : null}

        <form action={voidIt}>
          <input type="hidden" name="id" value={id} />
          <ConfirmButton
            size="sm"
            variant="outline"
            label="Void"
            confirmLabel="Void it"
            title="Void this quotation?"
            description="It stops appearing in the register. Nothing is deleted — the audit trail keeps it, and a customer holding the paper still has it."
          />
        </form>
      </div>
    </div>
  );
}
