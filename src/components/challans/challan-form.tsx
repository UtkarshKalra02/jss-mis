"use client";

import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  createChallanAction,
  updateChallanAction,
  type FormState,
} from "@/modules/challans/actions";
import {
  CHALLAN_KINDS,
  CHALLAN_ORIGINS,
  type ChallanKind,
  type ChallanOrigin,
} from "@/modules/challans/constants";

/**
 * Writing a challan by hand — 0071.
 *
 * Most challans are written for you: recording material out to a vendor, or a
 * party's goods going home, writes one in the same transaction. This form is
 * for the other two cases Utkarsh named — *"anything that goes out"* that fits
 * neither, and a challan *"made on paper"* being typed in so it is not lost.
 */

type Line = { key: number; lineNo: number; description: string; qty: string; unit: string; remarks: string };

export type ChallanFormValues = {
  id?: string;
  challanNo?: string;
  challanDate: string;
  kind: ChallanKind;
  origin: ChallanOrigin;
  partyName: string;
  partyAddress: string | null;
  partyGstin: string | null;
  shipTo: string | null;
  vehicleNo: string | null;
  transporter: string | null;
  ewayBillNo: string | null;
  remarks: string | null;
  items: { lineNo: number; description: string; qty: number; unit: string; remarks: string | null }[];
};

const initialState: FormState = { ok: false, error: null };
const selectClass =
  "border-input bg-background h-9 w-full rounded-md border px-3 text-[13px] focus-visible:ring-ring/50 focus-visible:ring-[3px] focus-visible:outline-none";

function Submit({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending}>
      {pending ? "Saving…" : label}
    </Button>
  );
}

function Field({
  name,
  label,
  hint,
  ...props
}: { name: string; label: string; hint?: string } & React.ComponentProps<typeof Input>) {
  return (
    <div className="space-y-2">
      <Label htmlFor={name}>{label}</Label>
      <Input id={name} name={name} {...props} />
      {hint ? <p className="text-muted-foreground text-xs">{hint}</p> : null}
    </div>
  );
}

let nextKey = 1;
const newLine = (lineNo: number): Line => ({
  key: nextKey++,
  lineNo,
  description: "",
  qty: "",
  unit: "Sheet",
  remarks: "",
});

export function ChallanForm({ values }: { values?: ChallanFormValues }) {
  const [state, formAction] = useActionState(
    values?.id ? updateChallanAction : createChallanAction,
    initialState,
  );

  const [lines, setLines] = useState<Line[]>(() =>
    values && values.items.length > 0
      ? values.items.map((i) => ({
          key: nextKey++,
          lineNo: i.lineNo,
          description: i.description,
          qty: String(i.qty),
          unit: i.unit,
          remarks: i.remarks ?? "",
        }))
      : [newLine(1)],
  );
  const [origin, setOrigin] = useState<ChallanOrigin>(values?.origin ?? "Issued here");

  const patch = (key: number, p: Partial<Line>) =>
    setLines((rows) => rows.map((r) => (r.key === key ? { ...r, ...p } : r)));

  return (
    <form action={formAction} className="space-y-6">
      {values?.id ? <input type="hidden" name="id" value={values.id} /> : null}
      <input type="hidden" name="itemLines" value={lines.map((l) => l.lineNo).join(",")} />

      {state.error ? (
        <p className="border-destructive/40 bg-destructive/5 text-destructive rounded-md border px-3 py-2 text-sm">
          {state.error}
        </p>
      ) : null}

      <section className="space-y-4">
        <h2 className="text-sm font-semibold">The challan</h2>

        <div className="grid gap-4 sm:grid-cols-3">
          <Field
            name="challanDate"
            label="Date the goods move"
            type="date"
            defaultValue={values?.challanDate ?? new Date().toISOString().slice(0, 10)}
            required
            disabled={Boolean(values?.id)}
            hint={values?.id ? "Fixed once written. Void and rewrite if it is wrong." : undefined}
          />

          <div className="space-y-2">
            <Label htmlFor="kind">What is it for</Label>
            <select id="kind" name="kind" defaultValue={values?.kind ?? "Other"} className={selectClass}>
              {CHALLAN_KINDS.map((k) => (
                <option key={k} value={k}>{k}</option>
              ))}
            </select>
            <p className="text-muted-foreground text-xs">
              Printed on the sheet. Goods move without a sale only for a stated reason.
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="origin">Issued here or on paper</Label>
            <select
              id="origin"
              name="origin"
              value={origin}
              onChange={(e) => setOrigin(e.target.value as ChallanOrigin)}
              className={selectClass}
            >
              {CHALLAN_ORIGINS.map((o) => (
                <option key={o} value={o}>{o}</option>
              ))}
            </select>
          </div>
        </div>

        {origin === "Written on paper" ? (
          <p className="rounded-md border px-3 py-2 text-sm">
            <strong>This will be recorded, not issued.</strong> It still takes a number, so the
            register has no hole in it — but its printed sheet says the goods already went out on a
            handwritten challan, so nobody hands over a second copy. Put the handwritten number in
            remarks.
          </p>
        ) : null}
      </section>

      <section className="space-y-4">
        <h2 className="text-sm font-semibold">Who it is going to</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field name="partyName" label="Consignee" defaultValue={values?.partyName ?? ""} required
                 maxLength={200} hint="The vendor, party or whoever is receiving the goods." />
          <Field name="partyGstin" label="Their GSTIN" defaultValue={values?.partyGstin ?? ""}
                 maxLength={20} hint="Optional. Blank prints a line to write on." />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="partyAddress">Their address</Label>
            <Textarea id="partyAddress" name="partyAddress" rows={3} maxLength={400}
                      defaultValue={values?.partyAddress ?? ""} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="shipTo">Ship to, if somewhere else</Label>
            <Textarea id="shipTo" name="shipTo" rows={3} maxLength={400}
                      defaultValue={values?.shipTo ?? ""} />
            <p className="text-muted-foreground text-xs">
              Left blank, the sheet prints their address above.
            </p>
          </div>
        </div>
      </section>

      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">What is going out</h2>
          <Button type="button" variant="outline" size="sm"
                  onClick={() =>
                    setLines((rows) => [...rows, newLine(Math.max(0, ...rows.map((r) => r.lineNo)) + 1)])
                  }>
            + Add a line
          </Button>
        </div>

        {lines.map((line) => (
          <div key={line.key} className="grid items-end gap-2 rounded-md border p-3 sm:grid-cols-[1fr_7rem_7rem_auto]">
            <div className="space-y-1">
              <Label htmlFor={`item.${line.lineNo}.description`}>Line {line.lineNo}</Label>
              <Input id={`item.${line.lineNo}.description`} name={`item.${line.lineNo}.description`}
                     value={line.description} maxLength={500}
                     onChange={(e) => patch(line.key, { description: e.target.value })}
                     placeholder="12,000 printed sheets, 300 gsm, for lamination" />
            </div>
            <div className="space-y-1">
              <span className="text-muted-foreground text-xs">Quantity</span>
              <Input name={`item.${line.lineNo}.qty`} value={line.qty} inputMode="decimal"
                     onChange={(e) => patch(line.key, { qty: e.target.value })} placeholder="12,000" />
            </div>
            <div className="space-y-1">
              <span className="text-muted-foreground text-xs">Unit</span>
              <Input name={`item.${line.lineNo}.unit`} value={line.unit} maxLength={20}
                     onChange={(e) => patch(line.key, { unit: e.target.value })} />
            </div>
            {lines.length > 1 ? (
              <Button type="button" variant="ghost" size="sm"
                      onClick={() => setLines((rows) => rows.filter((r) => r.key !== line.key))}>
                Remove
              </Button>
            ) : <span />}
          </div>
        ))}
      </section>

      <section className="space-y-4">
        <h2 className="text-sm font-semibold">Transport</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field name="vehicleNo" label="Vehicle no." defaultValue={values?.vehicleNo ?? ""} maxLength={30} />
          <Field name="transporter" label="Transporter" defaultValue={values?.transporter ?? ""} maxLength={120} />
          <Field name="ewayBillNo" label="E-way bill no." defaultValue={values?.ewayBillNo ?? ""}
                 maxLength={30} hint="Recorded only. Raised on the portal, not here." />
        </div>
        <div className="space-y-2">
          <Label htmlFor="remarks">Remarks</Label>
          <Textarea id="remarks" name="remarks" rows={2} maxLength={500} defaultValue={values?.remarks ?? ""} />
        </div>
      </section>

      <Submit label={values?.id ? "Save the correction" : "Write the challan"} />
    </form>
  );
}
