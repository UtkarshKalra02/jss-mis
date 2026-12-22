"use client";

import { useActionState, useEffect, useState } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { followUpAction, type FormState } from "@/modules/job-work-out/actions";

const initialState: FormState = { ok: false, error: null };

function Submit() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="sm" variant="secondary" disabled={pending}>
      {pending ? "Saving…" : "Record follow-up"}
    </Button>
  );
}

/**
 * Records one chase against a consignment (section P18).
 *
 * THE NOTE IS THE CONTROLLED FIELD, and it is controlled for the reason CC11
 * established: React 19 resets an uncontrolled field after every form action,
 * success or failure alike, so a refused submission would wipe what somebody
 * had just typed about a phone call they have now finished. It is cleared on
 * success instead, so the same note cannot be banked twice.
 *
 * NO PROMISED DATE IS THE DEFAULT. The commonest outcome of ringing a laminator
 * is that nobody picks up, and a date box that starts filled in would quietly
 * turn that into a promise nobody made.
 */
export function FollowUpForm({
  jobWorkOutId,
  vendorName,
  lastChasedAt,
  chases,
}: {
  jobWorkOutId: string;
  vendorName: string;
  lastChasedAt: string | null;
  chases: number;
}) {
  const [state, action] = useActionState(followUpAction, initialState);
  const [note, setNote] = useState("");

  useEffect(() => {
    if (state.ok) setNote("");
  }, [state]);

  const nowIST = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 16);

  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="jobWorkOutId" value={jobWorkOutId} />

      <p className="text-muted-foreground text-[13px]">
        {chases === 0
          ? `Nobody has rung ${vendorName} about this yet.`
          : `Rung ${chases === 1 ? "once" : `${chases} times`}${
              lastChasedAt
                ? `, last on ${new Date(lastChasedAt).toLocaleDateString("en-IN", {
                    timeZone: "Asia/Kolkata",
                    day: "2-digit",
                    month: "short",
                  })}`
                : ""
            }.`}
      </p>

      <div className="grid gap-3 sm:grid-cols-4">
        <div className="grid gap-1.5">
          <Label htmlFor={`fu-at-${jobWorkOutId}`}>Rang at</Label>
          <Input
            id={`fu-at-${jobWorkOutId}`}
            name="chasedAt"
            type="datetime-local"
            required
            defaultValue={nowIST}
          />
        </div>

        <div className="grid gap-1.5 sm:col-span-2">
          <Label htmlFor={`fu-note-${jobWorkOutId}`}>What they said</Label>
          <Input
            id={`fu-note-${jobWorkOutId}`}
            name="note"
            required
            maxLength={500}
            placeholder="No answer / Ramesh says Friday / half is ready"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor={`fu-promise-${jobWorkOutId}`}>
            New date promised <span className="text-muted-foreground">(if any)</span>
          </Label>
          <Input id={`fu-promise-${jobWorkOutId}`} name="promisedBack" type="date" />
        </div>
      </div>

      <div className="flex items-center gap-3">
        <Submit />
        {/*
          TWO SEPARATE FIELDS, because FormState puts them in different places:
          ok() sets { ok: true, error: null, message }, so a form that renders
          only `error` shows nothing at all on success. Rendering `error` with a
          colour switched on `ok` looks right and is dead code — the branch can
          never run. Shipped that way in P18 and fixed here.
        */}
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
