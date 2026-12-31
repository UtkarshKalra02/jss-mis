"use client";

import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { StagePicker } from "@/components/stage-update/stage-picker";
import { updateStageAction, type FormState } from "@/modules/stage-update/actions";
import { isBackwardMove, type StageOption } from "@/modules/stage-update/precedence";
import type { ScannedLine } from "@/modules/stage-update/queries";

const initialState: FormState = { ok: false, error: null };

const FORM_ID = "scanned-card-update";

function Submit({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" form={FORM_ID} disabled={pending} className="w-full sm:w-auto">
      {pending ? "Recording…" : label}
    </Button>
  );
}

/**
 * Record a stage from the scanned card page (CC18).
 *
 * THE SAME ACTION THE GRID USES, deliberately. updateStageAction takes
 * (item, stage) pairs, so one line is one pair and a four-line card is four —
 * there is no second code path to drift. Every rule the grid enforces holds
 * here for free: the precedence order in the dropdown, the backward-move
 * confirmation, the "no longer open" check, and all-or-nothing writes.
 *
 * WHAT IS DIFFERENT IS THE SHAPE. The grid asks an operator to find a row
 * first. Here the sheet in his hand already said which job it is, so the card
 * is the page and the picker is the only control. Almost every card is one
 * line — 130 of 133 on production — so the common case is a single dropdown
 * and a button, which is what spec 6.7 asked for on a phone.
 *
 * ONE REMARK FOR THE CARD, not one per line. It is one thing that happened.
 */
export function ScannedCardUpdate({
  lines,
  stages,
}: {
  lines: ScannedLine[];
  stages: StageOption[];
}) {
  const [state, formAction] = useActionState(updateStageAction, initialState);
  const [picks, setPicks] = useState<Map<string, string>>(new Map());
  const [remarks, setRemarks] = useState("");
  const [confirming, setConfirming] = useState(false);

  const open = lines.filter((l) => l.itemStatus === "Open");
  const chosen = open.filter((l) => (picks.get(l.poItemId) ?? "") !== "");

  const seqOf = (code: string) => stages.find((s) => s.code === code)?.sequence ?? null;

  const backward = chosen.filter((l) => {
    const target = seqOf(picks.get(l.poItemId)!);
    return target !== null && isBackwardMove(l.currentStageSequence, target);
  });

  const set = (poItemId: string, code: string) =>
    setPicks((prev) => {
      const next = new Map(prev);
      if (code === "") next.delete(poItemId);
      else next.set(poItemId, code);
      return next;
    });

  if (open.length === 0) return null;

  const label = chosen.length > 1 ? `Record ${chosen.length} stages` : "Record stage";

  return (
    <form id={FORM_ID} action={formAction} className="space-y-4">
      {chosen.map((l) => (
        <div key={l.poItemId}>
          <input type="hidden" name="poItemId" value={l.poItemId} />
          <input type="hidden" name="stageCode" value={picks.get(l.poItemId)!} />
        </div>
      ))}
      <input type="hidden" name="remarks" value={remarks} />

      <div className="space-y-3">
        {open.map((l) => (
          <div key={l.poItemId} className="space-y-1.5">
            {open.length > 1 ? (
              <Label htmlFor={`stage-${l.poItemId}`} className="text-[13px]">
                {l.itemCode} · {l.itemName}
              </Label>
            ) : (
              <Label htmlFor={`stage-${l.poItemId}`}>What has just been done?</Label>
            )}
            <StagePicker
              id={`stage-${l.poItemId}`}
              stages={stages}
              jobType={l.jobType}
              value={picks.get(l.poItemId) ?? ""}
              onChange={(code) => set(l.poItemId, code)}
              ariaLabel={`Move ${l.itemCode} to a stage`}
              className="border-input bg-background h-11 w-full rounded-md border px-3 text-[15px]"
            />
          </div>
        ))}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="scan-remarks" className="text-[13px]">
          Anything worth noting (optional)
        </Label>
        <Textarea
          id="scan-remarks"
          rows={2}
          value={remarks}
          onChange={(e) => setRemarks(e.target.value)}
          placeholder="e.g. 200 sheets spoiled on make-ready"
          className="text-[15px]"
        />
      </div>

      {/*
        A backward move is confirmed, never blocked (F4) — rework is real. The
        confirm button submits this form by id, so the click that confirms is
        the click that writes, rather than a second click on a button the
        operator can no longer see the reason for.
      */}
      {backward.length > 0 ? (
        <Button
          type="button"
          onClick={() => setConfirming(true)}
          disabled={chosen.length === 0}
          className="w-full sm:w-auto"
        >
          {label}
        </Button>
      ) : (
        <Submit label={label} />
      )}

      {state.error ? (
        <p className="border-at-risk/40 bg-at-risk-bg rounded-lg border p-3 text-[13px]">
          {state.error}
        </p>
      ) : null}
      {state.ok && state.message ? (
        <p className="rounded-lg border border-emerald-500/40 bg-emerald-50 p-3 text-[13px] dark:bg-emerald-950/30">
          {state.message}
        </p>
      ) : null}

      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>That moves the job backwards</DialogTitle>
            <DialogDescription>
              {backward.length === 1
                ? `${backward[0]!.itemCode} is at ${backward[0]!.currentStageName ?? "no stage"} and would go back.`
                : `${backward.length} items would go back to an earlier stage.`}{" "}
              That is allowed and is recorded as a new event — the earlier one is never undone. Go
              ahead if the job has genuinely been reworked.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Submit label="Yes, record it" />
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </form>
  );
}
