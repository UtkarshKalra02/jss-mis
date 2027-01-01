"use client";

import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { saveQuotationAction, type FormState } from "@/modules/quotations/actions";
import { lineAmount, quotationTotal, toleranceRange } from "@/modules/quotations/totals";

/**
 * Typing a quotation — section EE.
 *
 * TWO LEVELS OF REPEATING ROWS, which is what makes this more than a form:
 * several items, and several quantities under each one. A form cannot post a
 * tree, so every field is named `item.<lineNo>.qty.<i>` and two hidden fields
 * declare which line numbers and which quantity rows are live.
 *
 * DRIVEN BY DECLARED IDS, NOT BY COUNTING. `readQuotationForm` walks the ids in
 * `itemLines` and `qtyRows` rather than counting from zero, so removing a row
 * from the middle cannot shift every row below it onto its neighbour's
 * specification. Counting would have worked until the first time somebody
 * deleted line 2 of 5.
 */

type QtyRow = { key: number; qty: string; rate: string };
type ItemRow = {
  key: number;
  lineNo: number;
  name: string;
  specs: string;
  remarks: string;
  quantities: QtyRow[];
};

export type QuotationFormValues = {
  id?: string;
  quoteDate: string;
  clientId: string | null;
  clientName: string | null;
  clientRef: string | null;
  subject: string | null;
  validityDays: number | null;
  paymentTerms: string | null;
  deliveryTerms: string | null;
  freightTerms: string | null;
  extraTerms: string | null;
  notes: string | null;
  items: {
    lineNo: number;
    itemName: string;
    specifications: string | null;
    remarks: string | null;
    quantities: { qty: number; ratePerUnit: number | null }[];
  }[];
};

const initialState: FormState = { ok: false, error: null };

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
const newQty = (): QtyRow => ({ key: nextKey++, qty: "", rate: "" });
const newItem = (lineNo: number): ItemRow => ({
  key: nextKey++,
  lineNo,
  name: "",
  specs: "",
  remarks: "",
  quantities: [newQty()],
});

export function QuotationForm({ values, clients }: {
  values?: QuotationFormValues;
  clients: { id: string; code: string; name: string }[];
}) {
  const [state, formAction] = useActionState(saveQuotationAction, initialState);

  const [items, setItems] = useState<ItemRow[]>(() =>
    values && values.items.length > 0
      ? values.items.map((i) => ({
          key: nextKey++,
          lineNo: i.lineNo,
          name: i.itemName,
          specs: i.specifications ?? "",
          remarks: i.remarks ?? "",
          quantities:
            i.quantities.length > 0
              ? i.quantities.map((q) => ({
                  key: nextKey++,
                  qty: String(q.qty),
                  rate: q.ratePerUnit === null ? "" : String(q.ratePerUnit),
                }))
              : [newQty()],
        }))
      : [newItem(1)],
  );

  const patchItem = (key: number, patch: Partial<ItemRow>) =>
    setItems((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const patchQty = (itemKey: number, qtyKey: number, patch: Partial<QtyRow>) =>
    setItems((rows) =>
      rows.map((r) =>
        r.key === itemKey
          ? { ...r, quantities: r.quantities.map((q) => (q.key === qtyKey ? { ...q, ...patch } : q)) }
          : r,
      ),
    );

  /*
   * THE SAME ARITHMETIC THE PRINTED SHEET USES, imported rather than
   * reimplemented. A second copy here is how the figure on the screen and the
   * figure on the paper come to disagree — including the refusal to total a
   * quotation with alternatives, which is the part most likely to be "fixed"
   * into a sum by somebody who has not read why.
   */
  const live = items.map((i) => ({
    lineNo: i.lineNo,
    itemName: i.name || `Item ${i.lineNo}`,
    quantities: i.quantities
      .filter((q) => q.qty.trim() !== "")
      .map((q) => ({
        qty: Number(q.qty.replace(/[,\s]/g, "")) || 0,
        ratePerUnit: q.rate.trim() === "" ? null : Number(q.rate.replace(/[,\s]/g, "")),
      }))
      .filter((q) => q.qty > 0),
  }));
  const total = quotationTotal(live);

  return (
    <form action={formAction} className="space-y-6">
      {values?.id ? <input type="hidden" name="id" value={values.id} /> : null}
      <input type="hidden" name="itemLines" value={items.map((i) => i.lineNo).join(",")} />

      {state.error ? (
        <p className="border-destructive/40 bg-destructive/5 text-destructive rounded-md border px-3 py-2 text-sm">
          {state.error}
        </p>
      ) : null}

      {/* ---------------------------------------------------------------- */}
      <section className="space-y-4">
        <h2 className="text-sm font-semibold">Who and when</h2>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field name="quoteDate" label="Quotation date" type="date"
                 defaultValue={values?.quoteDate ?? new Date().toISOString().slice(0, 10)} required />
          <Field name="clientRef" label="Their reference" defaultValue={values?.clientRef ?? ""}
                 hint="The enquiry number or email they quoted at us. Optional." />

          <div className="space-y-2">
            <Label htmlFor="clientId">Client</Label>
            <select id="clientId" name="clientId" defaultValue={values?.clientId ?? ""}
                    className="border-input bg-background h-9 w-full rounded-md border px-3 text-[13px]">
              <option value="">Not on the client list yet…</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>{c.code} — {c.name}</option>
              ))}
            </select>
            <p className="text-muted-foreground text-xs">
              Leave blank and type the name below for a customer who has no record yet.
            </p>
          </div>

          <Field name="clientName" label="Or type their name" defaultValue={values?.clientName ?? ""}
                 hint="Used only when no client is chosen above." />
        </div>

        <Field name="subject" label="Subject" defaultValue={values?.subject ?? ""}
               hint="One line, printed under the address — e.g. “Quotation for printing of mono cartons”." />
      </section>

      {/* ---------------------------------------------------------------- */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Items</h2>
          <Button type="button" variant="outline" size="sm"
                  onClick={() =>
                    setItems((rows) => [
                      ...rows,
                      newItem(Math.max(0, ...rows.map((r) => r.lineNo)) + 1),
                    ])
                  }>
            + Add an item
          </Button>
        </div>

        {items.map((item) => (
          <div key={item.key} className="space-y-3 rounded-md border p-4">
            <input type="hidden" name={`item.${item.lineNo}.qtyRows`}
                   value={item.quantities.map((_, i) => i).join(",")} />

            <div className="flex items-start justify-between gap-3">
              <div className="flex-1 space-y-2">
                <Label htmlFor={`item.${item.lineNo}.name`}>Item {item.lineNo}</Label>
                <Input id={`item.${item.lineNo}.name`} name={`item.${item.lineNo}.name`}
                       value={item.name} onChange={(e) => patchItem(item.key, { name: e.target.value })}
                       placeholder="Mono carton, 300 gsm" />
              </div>
              {items.length > 1 ? (
                <Button type="button" variant="ghost" size="sm" className="mt-7"
                        onClick={() => setItems((rows) => rows.filter((r) => r.key !== item.key))}>
                  Remove
                </Button>
              ) : null}
            </div>

            <div className="space-y-2">
              <Label htmlFor={`item.${item.lineNo}.specs`}>Specification</Label>
              <Textarea id={`item.${item.lineNo}.specs`} name={`item.${item.lineNo}.specs`}
                        value={item.specs} rows={4}
                        onChange={(e) => patchItem(item.key, { specs: e.target.value })}
                        placeholder={"Board: 300 gsm FBB\nSize: 4\" x 3\" x 1.5\"\nPrinting: 4 colour + spot UV\nFinish: Matt lamination"} />
              <p className="text-muted-foreground text-xs">
                Type whatever this job needs said about it, one thing a line. Printed exactly as
                typed — a carton and a book do not share a specification shape, so nothing here is
                a fixed list.
              </p>
            </div>

            {/* The quantities. Several of them are ALTERNATIVES. */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Quantities and rates</Label>
                <Button type="button" variant="outline" size="sm"
                        onClick={() => patchItem(item.key, { quantities: [...item.quantities, newQty()] })}>
                  + Another quantity
                </Button>
              </div>

              {item.quantities.map((q, qi) => {
                const n = Number(q.qty.replace(/[,\s]/g, "")) || 0;
                const band = n > 0 ? toleranceRange(n) : null;
                const amt =
                  n > 0 && q.rate.trim() !== ""
                    ? lineAmount({ qty: n, ratePerUnit: Number(q.rate.replace(/[,\s]/g, "")) })
                    : null;
                return (
                  <div key={q.key} className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto_auto]">
                    <div className="space-y-1">
                      <span className="text-muted-foreground text-xs">Quantity</span>
                      <Input name={`item.${item.lineNo}.qty.${qi}`} value={q.qty} inputMode="numeric"
                             onChange={(e) => patchQty(item.key, q.key, { qty: e.target.value })}
                             placeholder="10,000" />
                      {band ? (
                        <p className="text-muted-foreground text-xs">
                          ±10% → {band.min.toLocaleString("en-IN")}–{band.max.toLocaleString("en-IN")}
                        </p>
                      ) : null}
                    </div>
                    <div className="space-y-1">
                      <span className="text-muted-foreground text-xs">Rate per piece ₹</span>
                      <Input name={`item.${item.lineNo}.rate.${qi}`} value={q.rate} inputMode="decimal"
                             onChange={(e) => patchQty(item.key, q.key, { rate: e.target.value })}
                             placeholder="2.5673" />
                    </div>
                    <p className="pb-2 text-right text-sm tabular-nums">
                      {amt !== null ? `₹${amt.toLocaleString("en-IN")}` : "—"}
                    </p>
                    {item.quantities.length > 1 ? (
                      <Button type="button" variant="ghost" size="sm"
                              onClick={() =>
                                patchItem(item.key, {
                                  quantities: item.quantities.filter((x) => x.key !== q.key),
                                })
                              }>
                        Remove
                      </Button>
                    ) : <span />}
                  </div>
                );
              })}

              {item.quantities.length > 1 ? (
                <p className="text-muted-foreground text-xs">
                  More than one quantity is an <strong>alternative</strong> the customer chooses
                  between, not a second line that adds on. The printed sheet will not show a grand
                  total while any item has options.
                </p>
              ) : null}
            </div>

            <div className="space-y-2">
              <Label htmlFor={`item.${item.lineNo}.remarks`}>Remarks</Label>
              <Input id={`item.${item.lineNo}.remarks`} name={`item.${item.lineNo}.remarks`}
                     value={item.remarks}
                     onChange={(e) => patchItem(item.key, { remarks: e.target.value })} />
            </div>
          </div>
        ))}

        <p className="text-muted-foreground text-sm">
          {total.kind === "total"
            ? `Total: ₹${total.amount.toLocaleString("en-IN")}`
            : total.kind === "alternatives"
              ? total.reason
              : total.kind === "incomplete"
                ? total.reason
                : "Nothing priced yet."}
        </p>
      </section>

      {/* ---------------------------------------------------------------- */}
      <section className="space-y-4">
        <h2 className="text-sm font-semibold">Terms</h2>
        <p className="text-muted-foreground text-sm">
          Seven standing clauses print on every quotation — GST excluded, ±10% tolerance, approved
          proof, shade variation, tooling charged separately, rates subject to material prices, and
          Delhi jurisdiction. These four are the ones only JSS knows; leave one blank and the sheet
          prints a ruled line to write it on rather than a term nobody agreed to.
        </p>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field name="validityDays" label="Valid for (days)" type="number" min={1} max={365}
                 defaultValue={values?.validityDays ?? ""} />
          <Field name="paymentTerms" label="Payment" defaultValue={values?.paymentTerms ?? ""}
                 placeholder="50% advance, balance against delivery" />
          <Field name="deliveryTerms" label="Delivery" defaultValue={values?.deliveryTerms ?? ""}
                 placeholder="12–14 working days from approval of the proof" />
          <Field name="freightTerms" label="Freight" defaultValue={values?.freightTerms ?? ""}
                 placeholder="Ex-works Okhla; transport at actuals" />
        </div>

        <div className="space-y-2">
          <Label htmlFor="extraTerms">Anything else, for this job only</Label>
          <Textarea id="extraTerms" name="extraTerms" rows={3} defaultValue={values?.extraTerms ?? ""} />
        </div>

        <div className="space-y-2">
          <Label htmlFor="notes">Internal notes</Label>
          <Textarea id="notes" name="notes" rows={2} defaultValue={values?.notes ?? ""} />
          <p className="text-muted-foreground text-xs">Not printed. For us.</p>
        </div>
      </section>

      <Submit label={values?.id ? "Save" : "Start the draft"} />
    </form>
  );
}
