"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { saveChaseWindowAction, type FormState } from "@/modules/job-work-out/actions";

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
 * How long silence is allowed to run before work sent outside is chased (P18).
 *
 * THE HELP TEXT SAYS THE NUMBER IS UNVERIFIED, on screen and not only in the
 * source, because the person reading it is the only one who can fix that. Seven
 * days was an estimate; this project has already shipped two invented
 * thresholds that turned out to be wrong, and both were corrected the moment
 * somebody who knows the factory looked at them.
 */
export function ChaseWindowForm({ current }: { current: number }) {
  const [state, formAction] = useActionState(saveChaseWindowAction, initialState);

  return (
    <form action={formAction} className="max-w-sm space-y-4">
      <div className="space-y-2">
        <Label htmlFor="chaseAfterDays">Chase work sent outside after (days)</Label>
        <Input
          id="chaseAfterDays"
          name="chaseAfterDays"
          type="number"
          min={0}
          max={90}
          defaultValue={current}
          className="tabular-nums"
        />
        <p className="text-muted-foreground text-xs">
          Applies when no return date was promised: a consignment is due a chase this many days
          after it leaves, and reappears this many days after a call nobody answered. When a vendor
          has promised a date, that date wins and this is ignored. Zero chases everything from the
          day it leaves.
        </p>
        <p className="text-muted-foreground text-xs">
          This figure is an estimate, not a measurement — nobody has yet said how long a laminator
          may reasonably sit on a consignment. Correcting it here is better than leaving it.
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
