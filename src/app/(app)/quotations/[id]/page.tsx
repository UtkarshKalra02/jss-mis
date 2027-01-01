import Link from "next/link";
import { notFound } from "next/navigation";

import { requireAccess } from "@/auth/guard";
import { QuotationControls } from "@/components/quotations/quotation-controls";
import { PageHeader } from "@/components/shell/page-header";
import { Button } from "@/components/ui/button";
import { formatDate, formatINRPrecise, formatQty } from "@/lib/format";
import { getQuotation, toItemLines } from "@/modules/quotations/queries";
import { lineAmount, quotationTotal, toleranceRange } from "@/modules/quotations/totals";

export const metadata = { title: "Quotation" };

export default async function QuotationPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requireAccess("quotation");
  const { id } = await params;
  const quote = await getQuotation(id);
  if (!quote) notFound();

  const mayWrite = user.role === "ADMIN" || user.role === "ACCOUNTS" || user.role === "OWNER";
  const issued = quote.issuedAt !== null && quote.quoteNo !== null;
  const total = quotationTotal(toItemLines(quote));

  return (
    <div className="space-y-6">
      <PageHeader
        title={quote.quoteNo ?? "Draft quotation"}
        description={quote.subject ?? undefined}
        actions={
          <div className="flex gap-2">
            {!issued && mayWrite ? (
              <Button asChild variant="outline">
                <Link href={`/quotations/${id}/edit`}>Edit</Link>
              </Button>
            ) : null}
            <Button asChild>
              <Link href={`/quotations/${id}/print`}>Print</Link>
            </Button>
          </div>
        }
      >
        <span className="text-muted-foreground text-sm">
          {quote.clientLabel ?? "No client named"} · {formatDate(quote.quoteDate)} · {quote.status}
        </span>
      </PageHeader>

      {!issued ? (
        <p className="rounded-md border px-3 py-2 text-sm">
          <strong>Still a draft.</strong> It has no quotation number yet and prints with a “not a
          quotation” band across it. Issue it when it is ready to go.
        </p>
      ) : null}

      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-left">
            <tr>
              <th className="px-3 py-2 font-medium">#</th>
              <th className="px-3 py-2 font-medium">Item and specification</th>
              <th className="px-3 py-2 text-right font-medium">Quantity</th>
              <th className="px-3 py-2 text-right font-medium">Rate ₹</th>
              <th className="px-3 py-2 text-right font-medium">Amount ₹</th>
            </tr>
          </thead>
          <tbody>
            {quote.items.map((item) =>
              (item.quantities.length > 0
                ? item.quantities
                : [{ id: `${item.id}-none`, qty: 0, ratePerUnit: null }]
              ).map((q, qi) => {
                const band = q.qty > 0 ? toleranceRange(q.qty) : null;
                const amount = q.qty > 0 ? lineAmount(q) : null;
                return (
                  <tr key={q.id} className="border-t align-top">
                    {qi === 0 ? (
                      <>
                        <td className="px-3 py-2 tabular-nums" rowSpan={Math.max(item.quantities.length, 1)}>
                          {item.lineNo}
                        </td>
                        <td className="px-3 py-2" rowSpan={Math.max(item.quantities.length, 1)}>
                          <p className="font-medium">{item.itemName}</p>
                          {item.specifications ? (
                            <p className="text-muted-foreground mt-0.5 whitespace-pre-line text-xs">
                              {item.specifications}
                            </p>
                          ) : null}
                        </td>
                      </>
                    ) : null}
                    <td className="px-3 py-2 text-right tabular-nums">
                      {q.qty > 0 ? formatQty(q.qty) : "—"}
                      {band ? (
                        <span className="text-muted-foreground block text-xs">
                          ±10% → {formatQty(band.min)}–{formatQty(band.max)}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {q.ratePerUnit !== null ? q.ratePerUnit.toFixed(4) : "—"}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {amount !== null ? formatINRPrecise(amount) : "—"}
                    </td>
                  </tr>
                );
              }),
            )}
          </tbody>
        </table>
      </div>

      <p className="text-sm">
        {total.kind === "total" ? (
          <>
            <strong>Total: {formatINRPrecise(total.amount)}</strong> — excluding GST.
          </>
        ) : total.kind === "alternatives" ? (
          total.reason
        ) : total.kind === "incomplete" ? (
          total.reason
        ) : (
          "Nothing priced yet."
        )}
      </p>

      {mayWrite ? <QuotationControls id={id} issued={issued} status={quote.status} /> : null}
    </div>
  );
}
