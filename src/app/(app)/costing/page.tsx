import type { Metadata } from "next";
import Link from "next/link";

import { requireAccess } from "@/auth/guard";
import { can } from "@/auth/roles";
import { Button } from "@/components/ui/button";
import { formatDate, formatINR } from "@/lib/format";
import { listCostings } from "@/modules/costing/queries";

export const metadata: Metadata = { title: "Costing · JSS MIS" };

/**
 * COSTING — the list (section DD).
 *
 * WHO REACHES IT. Three roles have the resource at all: OWNER, ACCOUNTS and
 * ADMIN, all at "write", which is what Utkarsh asked for on 5 Dec 2026 — "only
 * visible to owner, accounts and admin and all can write as well". The other
 * five have no sidebar entry and get /forbidden on the URL, because NAV and
 * requireAccess read the same matrix.
 *
 * EVERY FIGURE ON THIS PAGE IS DERIVED. Nothing computed is stored, so the cost
 * and the price are recomputed from each row's inputs and its own frozen rates
 * every time the list is drawn. That is slower than reading a column and it is
 * the reason a costing taken in April still shows the figure the customer was
 * quoted after the rates change in May.
 *
 * "NOT FINAL" IS NOT A STORED STATUS. The database has Draft and Approved; the
 * third state in the rulebook is the engine saying it still wants an input, and
 * it is computed here rather than written anywhere.
 */
export default async function CostingPage() {
  const user = await requireAccess("costing");
  const rows = await listCostings();

  const mayWrite = can(user.role, "costing", "write");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Costing</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            What a job costs to make, and what it should be quoted at. No GST — that goes on the
            bill.
          </p>
        </div>
        {mayWrite ? (
          <Button asChild size="sm">
            <Link href="/costing/new">Take a costing</Link>
          </Button>
        ) : null}
      </div>

      {rows.length === 0 ? (
        <p className="text-muted-foreground rounded-md border border-dashed px-4 py-10 text-center text-sm">
          No costings yet.
          {mayWrite ? " Take one and it will be listed here, newest first." : ""}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-left text-[13px]">
            <thead className="bg-muted/50 text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Costing</th>
                <th className="px-3 py-2 font-medium">Job</th>
                <th className="px-3 py-2 font-medium">Client</th>
                <th className="px-3 py-2 text-right font-medium">Cost</th>
                <th className="px-3 py-2 text-right font-medium">Price</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Taken</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t">
                  <td className="px-3 py-2 align-top">
                    <Link href={`/costing/${r.id}`} className="font-medium hover:underline">
                      {r.costingNo}
                    </Link>
                    {r.quotationNo ? (
                      <span className="text-muted-foreground block text-xs tabular-nums">
                        {r.quotationNo}
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 align-top">
                    {r.jobName}
                    {r.product ? (
                      <span className="text-muted-foreground block text-xs">{r.product}</span>
                    ) : null}
                  </td>
                  <td className="text-muted-foreground px-3 py-2 align-top">
                    {r.clientLabel ?? "—"}
                  </td>
                  <td className="px-3 py-2 text-right align-top tabular-nums">
                    {formatINR(r.total)}
                  </td>
                  <td className="px-3 py-2 text-right align-top tabular-nums">
                    {r.price === null ? (
                      <span className="text-muted-foreground">no margin set</span>
                    ) : (
                      formatINR(r.price)
                    )}
                  </td>
                  <td className="px-3 py-2 align-top">
                    {/*
                     * Three states from two columns. "Not final" is the engine
                     * reporting an outstanding input, and it outranks "draft"
                     * in what it tells the reader: a draft is a decision, an
                     * incomplete costing is a question.
                     */}
                    {r.status === "Approved" ? (
                      <span className="font-medium text-emerald-700 dark:text-emerald-400">
                        Approved
                      </span>
                    ) : r.incomplete ? (
                      <span className="font-medium text-amber-700 dark:text-amber-400">
                        Not final
                      </span>
                    ) : (
                      <span className="text-muted-foreground">Draft</span>
                    )}
                  </td>
                  <td className="text-muted-foreground px-3 py-2 align-top">
                    {formatDate(r.createdAt)}
                    {r.raisedBy ? (
                      <span className="block text-xs">{r.raisedBy}</span>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
