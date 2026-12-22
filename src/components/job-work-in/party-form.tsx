"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  createPartyAction,
  setPartyActiveAction,
  updatePartyAction,
  type FormState,
} from "@/modules/job-work-in/actions";

const initialState: FormState = { ok: false, error: null };

type Party = {
  id: string;
  code: string;
  name: string;
  gstin: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  contactName: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  paymentTermsDays: number;
  isActive: boolean;
  notes: string | null;
};

function Submit({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="sm" disabled={pending}>
      {pending ? "Saving…" : label}
    </Button>
  );
}

/**
 * Add or edit a job-work party (0062).
 *
 * THIS REPLACED A TICK BOX ON THE CLIENT SCREEN. Utkarsh chose a separate
 * master on 22 Dec 2026 — "the party shouldn't be existing clients please" —
 * reversing the decision he made three hours earlier. The cost is on the record
 * in DECISIONS: a company that does both printing and job work is now two
 * records, and nothing totals them.
 *
 * LEANER THAN THE CLIENT FORM, because a party is a narrower thing: no credit
 * limit, no client type, no enquiry history. Payment terms matter more here
 * than anywhere, since the due date is billed_on plus this number and that is
 * what lets the dues screen say "24 days past terms" while holding no amount.
 */
export function PartyForm({ party }: { party?: Party }) {
  const editing = party !== undefined;
  const [state, action] = useActionState(
    editing ? updatePartyAction : createPartyAction,
    initialState,
  );

  return (
    <div className="space-y-4">
      <form action={action} className="space-y-3">
        {editing ? <input type="hidden" name="id" value={party.id} /> : null}

        <div className="grid gap-3 sm:grid-cols-3">
          <div className="grid gap-1.5">
            <Label htmlFor="pty-code">Code</Label>
            <Input
              id="pty-code"
              name="code"
              required
              maxLength={30}
              placeholder="e.g. JWP-SHREE"
              defaultValue={party?.code ?? ""}
            />
          </div>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="pty-name">Name</Label>
            <Input
              id="pty-name"
              name="name"
              required
              maxLength={200}
              defaultValue={party?.name ?? ""}
            />
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div className="grid gap-1.5">
            <Label htmlFor="pty-gstin">GSTIN</Label>
            <Input id="pty-gstin" name="gstin" maxLength={20} defaultValue={party?.gstin ?? ""} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="pty-terms">Pays in (days)</Label>
            <Input
              id="pty-terms"
              name="paymentTermsDays"
              type="number"
              min={0}
              max={365}
              required
              className="tabular-nums"
              defaultValue={party?.paymentTermsDays ?? 30}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="pty-contact">Contact</Label>
            <Input
              id="pty-contact"
              name="contactName"
              maxLength={120}
              defaultValue={party?.contactName ?? ""}
            />
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div className="grid gap-1.5">
            <Label htmlFor="pty-phone">Phone</Label>
            <Input
              id="pty-phone"
              name="contactPhone"
              maxLength={40}
              defaultValue={party?.contactPhone ?? ""}
            />
          </div>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="pty-email">Email</Label>
            <Input
              id="pty-email"
              name="contactEmail"
              maxLength={200}
              defaultValue={party?.contactEmail ?? ""}
            />
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="pty-a1">Address</Label>
            <Input
              id="pty-a1"
              name="addressLine1"
              maxLength={200}
              defaultValue={party?.addressLine1 ?? ""}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="pty-a2">Address line 2</Label>
            <Input
              id="pty-a2"
              name="addressLine2"
              maxLength={200}
              defaultValue={party?.addressLine2 ?? ""}
            />
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-4">
          <div className="grid gap-1.5">
            <Label htmlFor="pty-city">City</Label>
            <Input id="pty-city" name="city" maxLength={100} defaultValue={party?.city ?? ""} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="pty-state">State</Label>
            <Input id="pty-state" name="state" maxLength={100} defaultValue={party?.state ?? ""} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="pty-pin">Pincode</Label>
            <Input id="pty-pin" name="pincode" maxLength={10} defaultValue={party?.pincode ?? ""} />
          </div>
          <div className="grid gap-1.5 sm:col-span-1">
            <Label htmlFor="pty-notes">Notes</Label>
            <Input id="pty-notes" name="notes" maxLength={1000} defaultValue={party?.notes ?? ""} />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Submit label={editing ? "Save party" : "Add party"} />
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

      {editing ? <ActiveToggle party={party} /> : null}
    </div>
  );
}

/**
 * Takes a party out of use, or puts them back.
 *
 * NOT A DELETE, and the dialog says why: material comes back from a party long
 * after they stop sending new work, and their bills go unpaid longer still.
 */
function ActiveToggle({ party }: { party: Party }) {
  const [state, action] = useActionState(setPartyActiveAction, initialState);

  return (
    <form action={action} className="flex flex-wrap items-center gap-3 border-t pt-4">
      <input type="hidden" name="id" value={party.id} />
      <input type="hidden" name="isActive" value={party.isActive ? "false" : "true"} />
      <ConfirmButton
        label={party.isActive ? "Mark inactive" : "Mark active"}
        title={party.isActive ? `Stop using ${party.name}?` : `Use ${party.name} again?`}
        description={
          party.isActive
            ? "They drop below the active parties in the picker and stay selectable, because material can come back from a party long after they stop sending new work. Their consignments and bills are untouched."
            : "They sort back up with the active parties in the picker. Nothing else changes."
        }
        confirmLabel={party.isActive ? "Mark inactive" : "Mark active"}
        variant={party.isActive ? "destructive" : "default"}
      />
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
    </form>
  );
}
