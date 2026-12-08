"use client";

import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { formatDateTime } from "@/lib/format";
import {
  deleteDesignAction,
  recordApprovalEventAction,
  setDesignActiveAction,
  type FormState,
} from "@/modules/designs/actions";
// From `approval-types`, NOT `approval`: the latter imports @/db, which in a
// client component drags the database client into the browser bundle and
// kills the page on missing env. See the note at the top of that file.
import { formatTurnaround, type ApprovalHistory } from "@/modules/designs/approval-types";

const initialState: FormState = { ok: false, error: null };

function Submit({
  label,
  variant,
}: {
  label: string;
  variant?: "outline" | "destructive" | "default";
}) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="sm" variant={variant} disabled={pending}>
      {pending ? "Working…" : label}
    </Button>
  );
}

function Feedback({ state }: { state: FormState }) {
  if (state.error) {
    return (
      <p role="alert" className="text-overdue mt-2 text-sm">
        {state.error}
      </p>
    );
  }
  if (state.ok && state.message) {
    return (
      <p role="status" className="text-on-time mt-2 text-sm">
        {state.message}
      </p>
    );
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* Approval                                                                    */
/* -------------------------------------------------------------------------- */

const TONE: Record<string, string> = {
  Approved: "text-on-time",
  Rejected: "text-overdue",
  "On Hold": "text-at-risk",
  Pending: "text-muted-foreground",
};

/**
 * Artwork approval — P14.
 *
 * Approval is an action, not a form field (spec 6.5): it records who decided
 * and when, which a dropdown buried among paper sizes would not. Somebody
 * editing the GSM should not be able to approve the artwork on the way past.
 *
 * WHAT CHANGED IN P14. Sending is now one of the actions, so the system knows
 * what the turnaround is measured FROM; Hold joined Approve and Reject; and
 * every one of them appends a row instead of only overwriting three columns.
 * The clock, the round count and the history below all read those rows.
 *
 * THE BUTTONS OFFERED DEPEND ON WHERE IT IS. A design nobody has sent cannot
 * be approved by the client, so the first thing offered is Send. Once it is
 * out, the three answers appear. This is the one place the screen is opinionated
 * about order, and it is opinionated because the alternative — six buttons
 * always — is how somebody approves artwork that was never sent.
 */
export function DesignApproval({
  designId,
  approvalStatus,
  approvedAt,
  approverName,
  history,
}: {
  designId: string;
  approvalStatus: string;
  approvedAt: Date | string | null;
  approverName: string | null;
  history: ApprovalHistory;
}) {
  const [state, formAction] = useActionState(recordApprovalEventAction, initialState);
  const [showAll, setShowAll] = useState(false);
  const [note, setNote] = useState("");

  const awaiting = history.openHours !== null;
  const lastClosed = [...history.rounds].reverse().find((r) => r.hours !== null) ?? null;

  return (
    <section className="rounded-lg border p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-medium">Artwork approval</h2>
        <span className={`text-[13px] font-medium ${TONE[approvalStatus] ?? ""}`}>
          {awaiting ? "Awaiting client" : approvalStatus}
        </span>
      </div>

      {/* The clock. Only ever shown where there is something real to measure —
          a backfilled approval has no send date and says so by its absence. */}
      <dl className="mt-3 grid grid-cols-3 gap-3 text-[13px]">
        <div>
          <dt className="text-muted-foreground text-[12px]">
            {awaiting ? "Out with the client" : "Last turnaround"}
          </dt>
          <dd className="mt-0.5 font-medium tabular-nums">
            {awaiting
              ? formatTurnaround(history.openHours)
              : formatTurnaround(lastClosed?.hours ?? null)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground text-[12px]">Total, all rounds</dt>
          <dd className="mt-0.5 font-medium tabular-nums">
            {formatTurnaround(history.totalHours)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground text-[12px]">Times sent</dt>
          <dd className="mt-0.5 font-medium tabular-nums">{history.sendCount}</dd>
        </div>
      </dl>

      <p className="text-muted-foreground mt-3 text-[13px]">
        {approvalStatus === "Approved" ? (
          <>
            Approved{approverName ? ` by ${approverName}` : ""} on {formatDateTime(approvedAt)}.
          </>
        ) : awaiting ? (
          "Sent and not yet answered."
        ) : approvalStatus === "Rejected" ? (
          "Rejected. Nothing should go to plate until this is resolved."
        ) : approvalStatus === "On Hold" ? (
          "On hold — see the reason below."
        ) : history.sendCount === 0 ? (
          "Not sent to the client yet. Nothing is being measured until it is."
        ) : (
          "Not yet approved."
        )}
      </p>

      {/*
        ONE FORM PER BUTTON, with the note carried into each as a hidden
        input, rather than one form and four submit buttons.

        The obvious shape — `<button type="submit" name="kind" value="Rejected">`
        inside a single form — did not work: the action received an empty
        `kind` and refused every decision. Whatever the cause, the submitter's
        value is not something to bet a daily workflow on, and a hidden input
        is sent by every browser that has ever existed. The note is React
        state so the four forms cannot disagree about what it says.
      */}
      <div className="mt-3 space-y-3">
        {awaiting || approvalStatus !== "Pending" ? (
          <label className="block">
            <span className="text-[13px] font-medium">
              Reason <span className="text-muted-foreground">— needed to reject or hold</span>
            </span>
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={1000}
              placeholder="Batch code sits over the fold"
              className="border-input bg-background mt-1.5 h-9 w-full rounded-md border px-2 text-[13px]"
            />
          </label>
        ) : null}

        <div className="flex flex-wrap gap-2">
          <KindForm
            action={formAction}
            designId={designId}
            note={note}
            kind="Sent"
            label={history.sendCount === 0 ? "Mark as sent" : "Send again"}
          />

          {history.sendCount > 0 ? (
            <>
              {approvalStatus !== "Approved" ? (
                <KindForm
                  action={formAction}
                  designId={designId}
                  note={note}
                  kind="Approved"
                  label="Approve"
                />
              ) : null}
              {approvalStatus !== "Rejected" ? (
                <KindForm
                  action={formAction}
                  designId={designId}
                  note={note}
                  kind="Rejected"
                  label="Reject"
                  variant="outline"
                />
              ) : null}
              {approvalStatus !== "On Hold" ? (
                <KindForm
                  action={formAction}
                  designId={designId}
                  note={note}
                  kind="On Hold"
                  label="Hold"
                  variant="outline"
                />
              ) : null}
            </>
          ) : null}

          {approvalStatus !== "Pending" ? (
            <KindForm
              action={formAction}
              designId={designId}
              note={note}
              kind="Reopened"
              label="Back to pending"
              variant="outline"
            />
          ) : null}
        </div>
      </div>

      <Feedback state={state} />

      {history.rounds.length > 0 ? (
        <div className="mt-4 border-t pt-3">
          <div className="flex items-baseline justify-between">
            <h3 className="text-[13px] font-medium">History</h3>
            {history.rounds.length > 2 ? (
              <button
                type="button"
                onClick={() => setShowAll((v) => !v)}
                className="text-primary text-[12px] hover:underline"
              >
                {showAll ? "Show less" : `All ${history.rounds.length} rounds`}
              </button>
            ) : null}
          </div>

          <ol className="mt-2 space-y-2">
            {(showAll ? history.rounds : history.rounds.slice(-2))
              .slice()
              .reverse()
              .map((r) => (
                <li key={r.number} className="text-[13px]">
                  <span className="text-muted-foreground tabular-nums">Round {r.number}</span>{" "}
                  <span className={TONE[r.outcome ?? "Pending"] ?? ""}>
                    {r.outcome ?? "awaiting an answer"}
                  </span>
                  {r.hours !== null ? (
                    <span className="text-muted-foreground"> · {formatTurnaround(r.hours)}</span>
                  ) : null}
                  <span className="text-muted-foreground">
                    {" "}
                    · sent {formatDateTime(r.sentAt)}
                  </span>
                  {r.note ? (
                    <span className="mt-0.5 block text-[12px] italic">“{r.note}”</span>
                  ) : null}
                </li>
              ))}
          </ol>
        </div>
      ) : null}
    </section>
  );
}

/** One kind, one form. Everything the action needs travels as hidden inputs. */
function KindForm({
  action,
  designId,
  note,
  kind,
  label,
  variant,
}: {
  action: (formData: FormData) => void;
  designId: string;
  note: string;
  kind: string;
  label: string;
  variant?: "outline" | "destructive" | "default";
}) {
  return (
    <form action={action}>
      <input type="hidden" name="id" value={designId} />
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="note" value={note} />
      <Submit label={label} variant={variant} />
    </form>
  );
}

/* -------------------------------------------------------------------------- */
/* Retire and remove                                                           */
/* -------------------------------------------------------------------------- */

export function DesignActiveToggle({
  designId,
  designCode,
  isActive,
}: {
  designId: string;
  designCode: string;
  isActive: boolean;
}) {
  const [state, formAction] = useActionState(setDesignActiveAction, initialState);

  return (
    <section className="rounded-lg border p-4">
      <h2 className="text-sm font-medium">{isActive ? "Retire design" : "Reinstate design"}</h2>
      <p className="text-muted-foreground mt-1 text-[13px]">
        {isActive
          ? `${designCode} stays on every item that already uses it, but cannot be chosen for new ones.`
          : `${designCode} becomes selectable again on new PO items.`}
      </p>

      <form action={formAction} className="mt-3">
        <input type="hidden" name="id" value={designId} />
        {/*
          Reinstating needs no confirmation: it is the undo for retiring, and
          asking twice to undo something is noise. Retiring is confirmed
          because it changes what the PO capture screen offers, which is a
          change somebody else notices before the person who made it does.
        */}
        {isActive ? (
          <ConfirmButton
            label="Retire"
            variant="outline"
            title={`Retire ${designCode}?`}
            confirmLabel="Retire it"
            description={
              <>
                <p>
                  It disappears from the design picker, so nobody can put it on a new PO item.
                </p>
                <p>
                  Every item that already uses it keeps working, and you can reinstate it from
                  this screen at any time.
                </p>
              </>
            }
          />
        ) : (
          <Submit label="Reinstate" variant="outline" />
        )}
      </form>

      <Feedback state={state} />
    </section>
  );
}

export function DesignDelete({
  designId,
  designCode,
  jobName,
}: {
  designId: string;
  designCode: string;
  jobName?: string;
}) {
  const [state, formAction] = useActionState(deleteDesignAction, initialState);

  return (
    <section className="border-overdue/30 rounded-lg border p-4">
      <h2 className="text-sm font-medium">Remove design</h2>
      <p className="text-muted-foreground mt-1 text-[13px]">
        Soft delete — {designCode} and its route stop appearing anywhere, and every PO item that
        referenced it keeps working. Retiring is usually what you want; removing is for a design
        entered by mistake.
      </p>

      <form action={formAction} className="mt-3">
        <input type="hidden" name="id" value={designId} />
        <ConfirmButton
          label="Remove"
          title={`Remove ${designCode}?`}
          confirmLabel="Remove it"
          description={
            <>
              <p>
                {jobName ? <strong>{jobName}</strong> : designCode} disappears from every screen,
                along with its route. Its approval history goes with it.
              </p>
              <p>
                This is for a design typed by mistake. If the job is simply finished with, use
                Retire instead — that keeps the record and only stops it being chosen again.
              </p>
            </>
          }
        />
      </form>

      <Feedback state={state} />
    </section>
  );
}
