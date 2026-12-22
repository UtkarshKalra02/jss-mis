"use client";

import { useActionState, useEffect, useState } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { receiveInAction, type FormState } from "@/modules/job-work-in/actions";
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
}: {
  parties: { id: string; code: string; name: string; isActive: boolean }[];
  stages: { code: string; name: string }[];
}) {
  const [state, action] = useActionState(receiveInAction, initialState);
  const [description, setDescription] = useState("");
  const [qty, setQty] = useState("");

  useEffect(() => {
    if (state.ok) {
      setDescription("");
      setQty("");
    }
  }, [state]);

  const nowIST = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 16);

  return (
    <form action={action} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="grid gap-1.5">
          <Label htmlFor="jwi-client">Party</Label>
          <select
            id="jwi-client"
            name="partyId"
            required
            defaultValue=""
            className="border-input bg-background h-9 rounded-md border px-3 text-[13px]"
          >
            <option value="" disabled>
              Choose a party…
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
          </select>
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="jwi-stage">
            Processes <span className="text-muted-foreground">(pick one or more)</span>
          </Label>
          {/*
            A MULTI-SELECT SINCE 0062. It was a single dropdown for three hours,
            until Utkarsh said "multiple processes can also be done for job
            work" — a party sends printed board for lamination AND die-cutting
            AND pasting, and one dropdown could name only the first.

            The order picked is the order recorded, because somebody choosing
            laminate-then-paste means that sequence. The server reads this with
            getAll(), not get(): get() would keep the first and silently drop
            the rest, which is the kind of bug that only shows up on the second
            process.
          */}
          <select
            id="jwi-stage"
            name="stageCodes"
            required
            multiple
            size={Math.min(stages.length, 6)}
            className="border-input bg-background rounded-md border px-3 py-2 text-[13px]"
          >
            {stages.map((s) => (
              <option key={s.code} value={s.code}>
                {s.name}
              </option>
            ))}
          </select>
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
  );
}
