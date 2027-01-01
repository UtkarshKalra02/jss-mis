"use client";

import { useActionState, useEffect, useState } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { QuickAddVendor } from "@/components/job-work-out/quick-add-vendor";
import { sendOutAction, voidSendOutAction, type FormState } from "@/modules/job-work-out/actions";
import { materialUnits } from "@/modules/job-work-out/validation";

const initialState: FormState = { ok: false, error: null };

const selectClass =
  "border-input bg-background h-9 w-full rounded-md border px-3 text-[13px] focus-visible:ring-ring/50 focus-visible:ring-[3px] focus-visible:outline-none";

function Submit() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="sm" disabled={pending}>
      {pending ? "Recording…" : "Record consignment"}
    </Button>
  );
}

export type ItemOption = { id: string; itemCode: string; itemName: string; clientName: string | null };
export type StageOption = { code: string; name: string };
export type VendorOption = { id: string; name: string; phone: string | null };

/**
 * One consignment of material leaving the building.
 *
 * THE TIME IS PART OF THE RECORD, not decoration — Utkarsh asked for
 * "time/date" in that order. It defaults to now, because the overwhelmingly
 * common case is somebody recording a tempo that has just left, and a default
 * of midnight would be a wrong time on every row that nobody bothered to fix.
 *
 * NOTHING HERE IS CONTROLLED EXCEPT THE QUANTITY, and that is for the same
 * reason petty cash controls its amount (CC11): React 19 resets uncontrolled
 * fields when an action completes, success or failure, so a refusal would
 * otherwise wipe a form somebody has just filled in. The quantity is the field
 * most likely to be refused — it is the only one typed rather than picked — so
 * it is the one worth keeping. It clears on success, so the same figure cannot
 * be recorded twice by accident.
 */
export function SendOutForm({
  items,
  stages,
  vendors,
}: {
  items: ItemOption[];
  stages: StageOption[];
  vendors: VendorOption[];
}) {
  const [state, action] = useActionState(sendOutAction, initialState);
  const [qty, setQty] = useState("");

  /*
   * The vendor box is controlled so a vendor made from "+ New" can be selected
   * the moment it exists (23 Dec 2026). `justAdded` holds the new row until
   * revalidation hands this component a fresh `vendors` list — without it the
   * select would carry an id that matches no <option> and show blank, which
   * looks exactly like the save having failed.
   */
  const [vendorId, setVendorId] = useState("");
  const [adding, setAdding] = useState(false);
  const [justAdded, setJustAdded] = useState<{ id: string; name: string } | null>(null);

  useEffect(() => {
    if (state.ok) setQty("");
  }, [state]);

  // The browser wants a local wall-clock string with no zone. IST, because the
  // factory and everyone typing into this is in Delhi; the server reads it back
  // as IST too, so the two agree.
  const nowIST = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 16);

  if (items.length === 0) {
    return (
      <p className="text-muted-foreground text-[13px]">
        Nothing is open to send out. An item has to be on an order before material can go
        anywhere.
      </p>
    );
  }

  /*
   * No early return for an empty vendor list any more. It used to say "add one
   * below", which meant leaving this screen; now the panel is right here, so an
   * empty list is a prompt rather than a dead end.
   */
  const knownVendors = justAdded && !vendors.some((v) => v.id === justAdded.id)
    ? [{ id: justAdded.id, name: justAdded.name, phone: null }, ...vendors]
    : vendors;

  return (
    <div className="space-y-3">
      {adding ? (
        <QuickAddVendor
          onAdded={(id, label) => {
            setJustAdded({ id, name: label.replace(/ added\.$/, "") });
            setVendorId(id);
            setAdding(false);
          }}
          onCancel={() => setAdding(false)}
        />
      ) : null}

      <form action={action} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <div className="grid gap-1.5 sm:col-span-2 lg:col-span-1">
        <Label htmlFor="jw-item">Item going out</Label>
        <select id="jw-item" name="poItemId" required className={selectClass} defaultValue="">
          <option value="" disabled>
            Choose an item…
          </option>
          {items.map((i) => (
            <option key={i.id} value={i.id}>
              {i.itemCode} — {i.itemName}
              {i.clientName ? ` (${i.clientName})` : ""}
            </option>
          ))}
        </select>
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor="jw-stage">For what</Label>
        <select id="jw-stage" name="stageCode" required className={selectClass} defaultValue="">
          <option value="" disabled>
            Choose a process…
          </option>
          {stages.map((s) => (
            <option key={s.code} value={s.code}>
              {s.name}
            </option>
          ))}
        </select>
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor="jw-vendor">Where it went</Label>
        <div className="flex items-center gap-2">
          <select
            id="jw-vendor"
            name="vendorId"
            required
            className={selectClass}
            value={vendorId}
            onChange={(e) => setVendorId(e.target.value)}
          >
            <option value="" disabled>
              {knownVendors.length === 0 ? "No vendors yet — add one" : "Choose a vendor…"}
            </option>
            {knownVendors.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
                {v.phone ? ` · ${v.phone}` : ""}
              </option>
            ))}
          </select>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setAdding(true)}
            disabled={adding}
          >
            + New
          </Button>
        </div>
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor="jw-sent-at">Sent at</Label>
        <Input id="jw-sent-at" name="sentAt" type="datetime-local" required defaultValue={nowIST} />
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor="jw-qty">Quantity</Label>
        <Input
          id="jw-qty"
          name="sentQty"
          inputMode="numeric"
          placeholder="10000"
          required
          value={qty}
          onChange={(e) => setQty(e.target.value)}
        />
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor="jw-unit">Counted in</Label>
        <select id="jw-unit" name="unit" required className={selectClass} defaultValue="Sheet">
          {materialUnits.map((u) => (
            <option key={u} value={u}>
              {u}
            </option>
          ))}
        </select>
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor="jw-expected">
          Promised back <span className="text-muted-foreground font-normal">(optional)</span>
        </Label>
        <Input id="jw-expected" name="expectedBack" type="date" />
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor="jw-vendor-challan">
          Their challan no <span className="text-muted-foreground font-normal">(optional)</span>
        </Label>
        <Input id="jw-vendor-challan" name="vendorChallanNo" placeholder="As on their paperwork" />
      </div>

      <div className="grid gap-1.5 sm:col-span-2 lg:col-span-3">
        <Label htmlFor="jw-remarks">
          Remarks <span className="text-muted-foreground font-normal">(optional)</span>
        </Label>
        <Input id="jw-remarks" name="remarks" placeholder="Anything the next person needs to know" />
      </div>

      <div className="flex items-center gap-3 sm:col-span-2 lg:col-span-3">
        <Submit />
        {state.error ? (
          <p className="text-destructive text-[13px]" role="alert">
            {state.error}
          </p>
        ) : null}
        {state.ok && state.message ? (
          <p className="text-[13px] text-emerald-700 dark:text-emerald-400">{state.message}</p>
        ) : null}
        </div>
      </form>
    </div>
  );
}

/**
 * Removes a send-out recorded by mistake, and its challan with it.
 *
 * The action refuses when material has already come back, and says so, so the
 * measurement somebody made at the gate cannot be wiped by one click here.
 */
export function RemoveSendOut({
  id,
  challanNo,
  vendorName,
  qty,
  unit,
}: {
  id: string;
  challanNo: string;
  vendorName: string;
  qty: number;
  unit: string;
}) {
  const [state, action] = useActionState(voidSendOutAction, initialState);

  return (
    <form action={action} className="inline">
      <input type="hidden" name="id" value={id} />
      <ConfirmButton
        label="Remove"
        title={`Remove ${challanNo}?`}
        description={`${qty.toLocaleString("en-IN")} ${unit} would stop counting as being at ${vendorName}, and challan ${challanNo} would be struck through with it. Use this only if the send-out was recorded by mistake.`}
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
