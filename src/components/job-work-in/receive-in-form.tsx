"use client";

import { useActionState, useEffect, useState } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { QuickAddParty } from "@/components/job-work-in/quick-add-party";
import type { ProcessChoice } from "@/components/job-work-in/process-form";
import { receiveInAction, voidConsignmentAction, type FormState } from "@/modules/job-work-in/actions";
import { materialUnits } from "@/modules/job-work-in/validation";

const initialState: FormState = { ok: false, error: null };

function Submit() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="sm" disabled={pending}>
      {pending ? "Saving…" : "Record arrival"}
    </Button>
  );
}

/**
 * Records a party's material arriving (section P19).
 *
 * THE DESCRIPTION IS TYPED, NOT PICKED. Their material has no item code here —
 * we never ordered it — so there is nothing to choose from. It is the one field
 * with no help available, which is why it carries a placeholder showing the
 * shape of a useful answer.
 *
 * Description and quantity are CONTROLLED, for the CC11 reason: React 19 resets
 * uncontrolled fields after every action, success or failure alike, so a refused
 * submission would wipe what somebody typed while a lorry waits. They clear on
 * success so the same consignment cannot be banked twice.
 */
export function ReceiveInForm({
  parties,
  stages,
  mayAddParty,
}: {
  parties: { id: string; code: string; name: string; isActive: boolean }[];
  stages: ProcessChoice[];
  /**
   * job_work_party write, which is NOT the same as being able to use this form.
   *
   * FLOOR may record a party's material arriving but may not create a party,
   * and quickAddPartyAction checks job_work_party — so showing them "+ New"
   * meant offering a button that redirects to /forbidden. The second instance
   * of that mistake in one evening; the first was the job-card controls.
   */
  mayAddParty: boolean;
}) {
  const [state, action] = useActionState(receiveInAction, initialState);
  const [description, setDescription] = useState("");
  const [qty, setQty] = useState("");

  /*
   * The party is CONTROLLED so a party added from this screen can be selected
   * the moment it exists. `justAdded` carries one the server made after this
   * page was rendered, so it can be offered before the revalidated list arrives.
   */
  const [partyId, setPartyId] = useState("");
  const [adding, setAdding] = useState(false);
  const [justAdded, setJustAdded] = useState<{ id: string; label: string } | null>(null);

  /*
   * PICKED IN ORDER. Checkboxes submit in DOM order, not click order, so the
   * sequence somebody chose would be lost — laminate-then-paste and
   * paste-then-laminate would arrive identical. The ticks are for reading; the
   * hidden inputs below carry the real answer, emitted in the order picked.
   */
  const [picked, setPicked] = useState<{ optionId: string; valueId: string }[]>([]);

  useEffect(() => {
    if (state.ok) {
      setDescription("");
      setQty("");
      setPicked([]);
    }
  }, [state]);

  const toggle = (optionId: string) =>
    setPicked((cur) =>
      cur.some((p) => p.optionId === optionId)
        ? cur.filter((p) => p.optionId !== optionId)
        : [...cur, { optionId, valueId: "" }],
    );

  const setValue = (optionId: string, valueId: string) =>
    setPicked((cur) => cur.map((p) => (p.optionId === optionId ? { ...p, valueId } : p)));

  /* "Silver Lamination — Normal", for the line that shows the sequence back. */
  const labelOf = (p: { optionId: string; valueId: string }) => {
    const o = stages.find((s) => s.optionId === p.optionId);
    if (!o) return p.optionId;
    const v = o.values.find((x) => x.id === p.valueId);
    return v ? `${o.optionLabel} — ${v.value}` : o.optionLabel;
  };

  const nowIST = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 16);

  return (
    <div className="space-y-3">
      {adding && mayAddParty ? (
        <QuickAddParty
          onAdded={(id, label) => {
            setJustAdded({ id, label });
            setPartyId(id);
            setAdding(false);
          }}
          onCancel={() => setAdding(false)}
        />
      ) : null}

      <form action={action} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="grid gap-1.5">
          <Label htmlFor="jwi-client">
            Party <span className="text-destructive">*</span>
          </Label>
          <div className="flex items-center gap-2">
            <select
              id="jwi-client"
              name="partyId"
              required
              value={partyId}
              onChange={(e) => setPartyId(e.target.value)}
              className="border-input bg-background h-9 min-w-0 flex-1 rounded-md border px-3 text-[13px]"
            >
              <option value="" disabled>
                {parties.length === 0 && !justAdded ? "No parties yet — add one" : "Choose a party…"}
              </option>
              {/* Their own master since 0062, not the client list. Inactive
                  parties are still offered, because material comes back from one
                  long after they stop sending new work. */}
              {parties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} — {p.name}
                  {p.isActive ? "" : " (inactive)"}
                </option>
              ))}
              {/* One added from this screen, before the refreshed list lands. */}
              {justAdded && !parties.some((p) => p.id === justAdded.id) ? (
                <option value={justAdded.id}>{justAdded.label}</option>
              ) : null}
            </select>

            {/* THE ANSWER TO "how do you even add the party in this?" — here,
                beside the field that wants one. Shown only to somebody the
                action will actually accept. */}
            {mayAddParty ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setAdding((v) => !v)}
              >
                {adding ? "Close" : "+ New"}
              </Button>
            ) : null}
          </div>
        </div>

        <div className="grid gap-1.5 sm:col-span-2">
          <Label>
            Processes <span className="text-destructive">*</span>{" "}
            <span className="text-muted-foreground">(tick them in the order they are done)</span>
          </Label>
          {/*
            TICK BOXES, NOT A MULTI-SELECT (23 Dec 2026).

            Utkarsh: "And how do you pick multiple processes." It was a
            <select multiple>, which needs a Ctrl-click nobody discovers — the
            control looked like an ordinary dropdown and silently kept only
            whatever was clicked last. A person who had not been told the trick
            could not record two processes at all.

            The order is the order ticked, because somebody choosing laminate
            then paste means that sequence; it is shown back as it builds so the
            sequence is visible before saving rather than after.
          */}
          <div className="space-y-2 rounded-md border px-3 py-2">
            {stages.map((o) => {
              const at = picked.findIndex((p) => p.optionId === o.optionId);
              const mine = at === -1 ? null : picked[at]!;
              return (
                <div key={o.optionId} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <label className="flex cursor-pointer items-center gap-1.5 text-[13px] select-none">
                    <input
                      type="checkbox"
                      className="size-4"
                      checked={at !== -1}
                      onChange={() => toggle(o.optionId)}
                    />
                    {at !== -1 ? (
                      <span className="text-muted-foreground tabular-nums">{at + 1}.</span>
                    ) : null}
                    {o.optionLabel}
                  </label>

                  {/* The kind, beside its own tick box rather than in a second
                      list — "which lamination" is part of choosing lamination,
                      not a separate question asked afterwards. */}
                  {mine && o.values.length > 0 ? (
                    <select
                      required
                      value={mine.valueId}
                      onChange={(e) => setValue(o.optionId, e.target.value)}
                      aria-label={`Which ${o.optionLabel}`}
                      className="border-input bg-background h-7 rounded-md border px-1.5 text-[13px]"
                    >
                      <option value="" disabled>
                        Which one…
                      </option>
                      {o.values.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.value}
                        </option>
                      ))}
                    </select>
                  ) : null}
                </div>
              );
            })}
          </div>

          {/*
            What the server actually reads: getAll("processes"), in order.

            ONE TOKEN PER PROCESS — "optionId|valueId" — rather than two
            parallel arrays. Parallel arrays desync the moment one entry is
            dropped or reordered, and the failure is silent: the wrong kind
            against the wrong process. A pair that travels together cannot.
          */}
          {picked.map((p) => (
            <input
              key={p.optionId}
              type="hidden"
              name="processes"
              value={`${p.optionId}|${p.valueId}`}
            />
          ))}

          <p className="text-muted-foreground min-h-[1.2em] text-[13px]">
            {picked.length === 0
              ? "Nothing ticked yet."
              : picked.map((p) => labelOf(p)).join(" → ")}
          </p>
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="jwi-at">Arrived at</Label>
          <Input id="jwi-at" name="receivedAt" type="datetime-local" required defaultValue={nowIST} />
        </div>
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor="jwi-desc">What arrived</Label>
        <Input
          id="jwi-desc"
          name="description"
          required
          maxLength={300}
          placeholder="8,000 printed cartons, 300gsm — for matt lamination"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-4">
        <div className="grid gap-1.5">
          <Label htmlFor="jwi-qty">Quantity</Label>
          <Input
            id="jwi-qty"
            name="receivedQty"
            inputMode="numeric"
            required
            placeholder="8000"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
          />
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="jwi-unit">Unit</Label>
          <select
            id="jwi-unit"
            name="unit"
            defaultValue="Sheet"
            className="border-input bg-background h-9 rounded-md border px-3 text-[13px]"
          >
            {materialUnits.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="jwi-promised">
            Promised back <span className="text-muted-foreground">(if agreed)</span>
          </Label>
          <Input id="jwi-promised" name="promisedBack" type="date" />
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="jwi-their">Their challan no.</Label>
          <Input id="jwi-their" name="theirChallanNo" maxLength={60} placeholder="their docket" />
        </div>
      </div>

      <div className="flex items-center gap-3">
        <Submit />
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
    </div>
  );
}

/**
 * Removes a consignment recorded by mistake.
 *
 * NOT THE SAME BUTTON AS VOIDING A RETURN, and deliberately worded harder.
 * Voiding a return moves a balance; this removes the whole arrival, and with
 * it the only record that a party's material is in the building. The action
 * refuses outright when returns, a job card or a bill exist against it, and
 * says which to undo first — so this button is for the typo caught the same
 * afternoon, not for tidying up history.
 */
export function RemoveConsignment({
  id,
  challanNo,
  partyName,
  qty,
  unit,
}: {
  id: string;
  challanNo: string;
  partyName: string;
  qty: number;
  unit: string;
}) {
  const [state, action] = useActionState(voidConsignmentAction, initialState);

  return (
    <form action={action} className="inline">
      <input type="hidden" name="id" value={id} />
      <ConfirmButton
        label="Remove"
        title={`Remove ${challanNo}?`}
        description={`${qty.toLocaleString("en-IN")} ${unit} from ${partyName} would stop counting as being in the building. Use this only if the arrival was recorded by mistake — the row stays on the record, struck through, with who removed it and when.`}
        confirmLabel="Remove it"
        variant="outline"
      />
      {state.error ? (
        <span className="text-destructive ml-2 text-xs" role="alert">
          {state.error}
        </span>
      ) : null}
    </form>
  );
}
