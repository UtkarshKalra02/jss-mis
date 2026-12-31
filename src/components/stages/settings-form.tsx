"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  saveAtRiskWindowAction,
  saveAutoCloseBelowAction,
  saveAutoClosePctAction,
  type FormState,
} from "@/modules/stages/actions";

const initialState: FormState = { ok: false, error: null };

function Submit() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending}>
      {pending ? "Saving…" : "Save"}
    </Button>
  );
}

export function AtRiskWindowForm({ current }: { current: number }) {
  const [state, formAction] = useActionState(saveAtRiskWindowAction, initialState);

  return (
    <form action={formAction} className="max-w-sm space-y-4">
      <div className="space-y-2">
        <Label htmlFor="atRiskWindowDays">At-risk window (days)</Label>
        <Input
          id="atRiskWindowDays"
          name="atRiskWindowDays"
          type="number"
          min={0}
          max={60}
          defaultValue={current}
          className="tabular-nums"
        />
        <p className="text-muted-foreground text-xs">
          An open item counts as at risk when its committed date falls within this many days
          and it has not reached READY.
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


/**
 * The residual below which a part-delivered item closes itself (T1).
 *
 * The help text says what ZERO does, because "0" in a threshold box is the
 * kind of value somebody types to mean "off" and then has to go and check. It
 * does mean off — no pending quantity is below zero — and saying so here is
 * cheaper than finding out.
 *
 * SINCE 0065 IT IS HALF THE RULE. The share below must pass too, and the help
 * text says so: a threshold box that describes itself as the whole test is how
 * somebody sets 5,000 expecting more to retire and sees nothing change.
 */
export function AutoCloseBelowForm({ current }: { current: number }) {
  const [state, formAction] = useActionState(saveAutoCloseBelowAction, initialState);

  return (
    <form action={formAction} className="max-w-sm space-y-4">
      <div className="space-y-2">
        <Label htmlFor="autoCloseBelow">Auto-close residuals under (pieces)</Label>
        <Input
          id="autoCloseBelow"
          name="autoCloseBelow"
          type="number"
          min={0}
          max={100000}
          defaultValue={current}
          className="tabular-nums"
        />
        <p className="text-muted-foreground text-xs">
          A part-delivered item with less than this many pieces still pending closes itself,
          provided the balance is also under the share below. It never closes an item nothing
          has been delivered against. Zero switches the rule off.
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


/**
 * The share of the order below which a residual retires itself (0065).
 *
 * Utkarsh, 31 Dec 2026: "If an item is owed below 10% of its original quantity,
 * it should be closed automatically."
 *
 * WHY BOTH BOXES EXIST. Order sizes here run from 700 to 108,000 pieces against
 * a median of 5,000, so neither test works alone. On 31 Dec three real items
 * were one day from being written off by the piece threshold by itself — 290 of
 * 1,000, 1,000 of 3,000 and 1,105 of 5,000, which is 29%, 33% and 22% of their
 * orders. At the other end, 10% of a 108,000 order is 10,800 pieces.
 *
 * THE HELP TEXT NAMES THE FOUNDING EXAMPLE because 10% excludes it by a single
 * point: 0043 was written for "10,000 ordered, 8,900 delivered, 1,100 still
 * owed", and that residual is 11%. Whoever wonders why a job stopped retiring
 * itself should find the answer here rather than in a migration header.
 */
export function AutoClosePctForm({ current }: { current: number }) {
  const [state, formAction] = useActionState(saveAutoClosePctAction, initialState);

  return (
    <form action={formAction} className="max-w-sm space-y-4">
      <div className="space-y-2">
        <Label htmlFor="autoClosePct">…and under this share of the order (%)</Label>
        <Input
          id="autoClosePct"
          name="autoClosePct"
          type="number"
          min={0}
          max={100}
          defaultValue={current}
          className="tabular-nums"
        />
        <p className="text-muted-foreground text-xs">
          Both tests must pass before anything closes, which stops a small order losing a
          large share of itself. At 10%, a 1,100-piece balance on a 10,000 order stays open
          because it is 11% — raise this to 15 if those should retire. Zero switches the rule
          off; 100 lets the piece threshold decide alone.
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
