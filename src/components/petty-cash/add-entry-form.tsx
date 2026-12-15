"use client";

import { useEffect, useState } from "react";
import { useActionState } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { formatINRPrecise } from "@/lib/format";
import { addPettyCashEntryAction, type FormState } from "@/modules/petty-cash/actions";
import type { PettyCashHeadRow } from "@/modules/petty-cash/queries";
import {
  AMOUNT_NOISE,
  LARGE_ENTRY_AMOUNT,
  pettyCashDirections,
} from "@/modules/petty-cash/validation";

const initialState: FormState = { ok: false, error: null };

const selectClass =
  "border-input bg-background h-9 w-full rounded-md border px-3 text-[13px] focus-visible:ring-ring/50 focus-visible:ring-[3px] focus-visible:outline-none";

function Submit() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="sm" disabled={pending}>
      {pending ? "Saving…" : "Add entry"}
    </Button>
  );
}

/**
 * One movement of cash, in or out.
 *
 * THE DIRECTION DECIDES WHAT THE FORM ASKS FOR. On the way out it needs a head,
 * because the by-head total for the month is the whole reason the heads are a
 * fixed list; on the way in it must not have one, because a top-up is not a
 * spend and would otherwise land in that total. The box is REMOVED rather than
 * disabled for a top-up, so there is nothing to leave filled in from a previous
 * entry — which is also what makes the server's "money coming in has no head"
 * a message nobody should ever see.
 *
 * The date defaults to the sheet being looked at, not to today. Somebody
 * writing up Monday on Tuesday morning opens Monday's sheet and types; making
 * them correct the date on every row is how entries end up on the wrong day.
 *
 * THE AMOUNT IS THE ONE CONTROLLED FIELD (CC11), for two reasons. The form has
 * to know what was typed to decide whether to ask about it, and a figure that
 * survives a refusal is the difference between "it would not take my entry"
 * and "it asked me something about my entry" — React resets an uncontrolled
 * form once the action returns, success or failure, so the number the person
 * is being asked to check would otherwise vanish as they were asked.
 */
export function AddEntryForm({
  heads,
  defaultDate,
  maxDate,
}: {
  heads: PettyCashHeadRow[];
  defaultDate: string;
  maxDate: string;
}) {
  const [state, formAction] = useActionState(addPettyCashEntryAction, initialState);
  const [direction, setDirection] = useState<(typeof pettyCashDirections)[number]>("Out");
  const [amount, setAmount] = useState("");

  const isOut = direction === "Out";

  /*
   * Read the same way the server reads it — commas and spaces stripped — so
   * the form and `addEntrySchema` cannot disagree about what was typed.
   * A figure that is not a number yet (mid-type, or nonsense) is simply not
   * large, and the server does the refusing.
   */
  const typed = Number(amount.replace(AMOUNT_NOISE, ""));
  const isLarge = Number.isFinite(typed) && typed > LARGE_ENTRY_AMOUNT;

  /*
   * Clear the amount once an entry is actually saved.
   *
   * React empties the UNCONTROLLED fields by itself when a form action
   * returns, so without this the one controlled field would be the only thing
   * left on screen — the previous entry's figure, sitting in an otherwise
   * blank form, one keypress away from being banked twice. On a REFUSAL it is
   * deliberately kept: that is the whole reason it is controlled.
   */
  useEffect(() => {
    if (state.ok) setAmount("");
  }, [state]);

  return (
    <form action={formAction} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="direction">Direction</Label>
          <select
            id="direction"
            name="direction"
            value={direction}
            onChange={(e) =>
              setDirection(e.target.value as (typeof pettyCashDirections)[number])
            }
            className={selectClass}
          >
            {/* Read off the pgEnum, never typed here (non-negotiable 5). */}
            {pettyCashDirections.map((d) => (
              <option key={d} value={d}>
                {d === "In" ? "In — cash into the tin" : "Out — cash spent"}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-2">
          <Label htmlFor="entryDate">Date the cash moved</Label>
          <Input
            id="entryDate"
            name="entryDate"
            type="date"
            required
            defaultValue={defaultDate}
            /* The database refuses a future date outright; the picker should
               not offer one in the first place. */
            max={maxDate}
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="amount">Amount (₹)</Label>
          <Input
            id="amount"
            name="amount"
            inputMode="decimal"
            required
            placeholder="350"
            autoComplete="off"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <p className="text-muted-foreground text-xs">
            Rupees. Commas and a ₹ sign are fine; the direction carries the sign, so never
            type a minus.
            {isLarge ? " Large entries are allowed — the form will just ask you to confirm." : ""}
          </p>
        </div>

        {isOut ? (
          <div className="space-y-2">
            <Label htmlFor="headId">Spent on</Label>
            <select id="headId" name="headId" required className={selectClass}>
              <option value="">Choose…</option>
              {heads.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div className="space-y-2">
            <Label htmlFor="party">Received from</Label>
            <Input id="party" name="party" placeholder="Amit Sir" autoComplete="off" />
          </div>
        )}

        {isOut ? (
          <div className="space-y-2">
            <Label htmlFor="party">Paid to</Label>
            <Input id="party" name="party" placeholder="auto / tea stall / courier" autoComplete="off" />
          </div>
        ) : null}

        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor="purpose">What it was for</Label>
          <Input
            id="purpose"
            name="purpose"
            required
            placeholder="samples to Naraina for Nature Packaging"
            autoComplete="off"
          />
          <p className="text-muted-foreground text-xs">
            Write it so it still makes sense in a month. This is the line somebody reads when
            they ask where the money went.
          </p>
        </div>
      </div>

      <div className="flex items-center gap-3">
        {/*
          Above the "worth a second look" figure the button asks instead of
          refusing (CC11). The old one-lakh cap refused outright, which blocked
          real floats and real loading bills, and because a refused entry never
          reaches the tin it read as the balance ignoring the person entirely.
        */}
        {isLarge ? (
          <ConfirmButton
            label="Add entry"
            variant="default"
            title={`Add ${formatINRPrecise(typed)} to the book?`}
            confirmLabel="Yes, that is right"
            description={
              <>
                <p>
                  That is larger than petty cash usually sees, so this is just a check
                  against a stray keypress — {formatINRPrecise(typed)}{" "}
                  {isOut ? "going out of" : "coming into"} the tin.
                </p>
                <p>
                  If it is right, go ahead. Nothing about the entry is different; it is
                  added and can be voided like any other.
                </p>
              </>
            }
          />
        ) : (
          <Submit />
        )}
        {state.error ? (
          <p role="alert" className="text-overdue text-[13px]">
            {state.error}
          </p>
        ) : null}
        {state.ok && state.message ? (
          <p role="status" className="text-on-time text-[13px]">
            {state.message}
          </p>
        ) : null}
      </div>
    </form>
  );
}
