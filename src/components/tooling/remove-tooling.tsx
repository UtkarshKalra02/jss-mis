"use client";

import { useActionState } from "react";

import { ConfirmButton } from "@/components/ui/confirm-button";
import { removeToolingAction, type FormState } from "@/modules/tooling/actions";

const initialState: FormState = { ok: false, error: null };

/**
 * Removes a tool from the register.
 *
 * Deliberately worded to steer away from itself. A tool that is broken or gone
 * is `Scrapped` or `Lost` — those are facts about the metal and belong in the
 * record. Removal says the ROW should never have been typed, which is a much
 * rarer thing, and it takes the row out of every screen.
 *
 * Redirects on success, because the page it was removed from no longer resolves
 * (G11).
 */
export function RemoveToolingCard({ toolNo, toolId }: { toolNo: string; toolId: string }) {
  const [state, formAction] = useActionState(removeToolingAction, initialState);

  return (
    <section className="border-overdue/30 rounded-lg border p-4">
      <h2 className="text-sm font-medium">Remove from the register</h2>
      <p className="text-muted-foreground mt-1 text-[13px]">
        Only for a record typed by mistake. If the tool is broken or missing, set its
        condition to Scrapped or its status to Lost instead — that is a fact worth keeping,
        and removing the row loses it.
      </p>

      {/*
        WAS A NATIVE `confirm()` AND IS NOW A DIALOG (P16). The browser one
        could not be styled, could not say more than a line, and — the reason
        it had to go — is suppressible: one person ticking "don't show me
        these again" turns off every guard in the application at once.
      */}
      <form action={formAction} className="mt-3">
        <input type="hidden" name="id" value={toolId} />
        <ConfirmButton
          label="Remove"
          title={`Remove ${toolNo} from the register?`}
          confirmLabel="Remove it"
          description={
            <>
              <p>
                It disappears from the register, from the design it is attached to, and from
                every job card that lists it.
              </p>
              <p>
                Only do this for a record typed by mistake. If the tool is broken or missing,
                Cancel and set its condition to Scrapped or its status to Lost — those are facts
                worth keeping.
              </p>
            </>
          }
        />
        {state.error ? (
          <p role="alert" className="text-overdue mt-2 text-[13px]">
            {state.error}
          </p>
        ) : null}
      </form>
    </section>
  );
}
