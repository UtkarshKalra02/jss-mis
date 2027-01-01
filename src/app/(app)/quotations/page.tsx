import Link from "next/link";

import { requireAccess } from "@/auth/guard";
import { PageHeader } from "@/components/shell/page-header";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import { listQuotations } from "@/modules/quotations/queries";

export const metadata = { title: "Quotations" };

/**
 * The quotation register — section EE.
 *
 * ACCOUNTS, Amit and ADMIN only, on the same resource the actions check.
 */
export default async function QuotationsPage() {
  const user = await requireAccess("quotation");
  const rows = await listQuotations();
  const mayWrite = user.role === "ADMIN" || user.role === "ACCOUNTS" || user.role === "OWNER";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Quotations"
        description="What we have quoted, and to whom. Prices only — Busy raises the bill."
        actions={
          mayWrite ? (
            <Button asChild>
              <Link href="/quotations/new">New quotation</Link>
            </Button>
          ) : null
        }
      />

      {rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          No quotations yet. A quotation starts as a draft and takes its QT number when it is
          issued, so a draft you abandon leaves no gap in the series.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left">
              <tr>
                <th className="px-3 py-2 font-medium">Number</th>
                <th className="px-3 py-2 font-medium">Date</th>
                <th className="px-3 py-2 font-medium">Client</th>
                <th className="px-3 py-2 font-medium">Subject</th>
                <th className="px-3 py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t">
                  <td className="px-3 py-2 font-medium tabular-nums">
                    <Link href={`/quotations/${r.id}`} className="underline underline-offset-2">
                      {/* A draft has no number yet, and saying so beats an empty cell. */}
                      {r.quoteNo ?? "Draft"}
                    </Link>
                  </td>
                  <td className="px-3 py-2">{formatDate(r.quoteDate)}</td>
                  <td className="px-3 py-2">{r.clientLabel ?? "—"}</td>
                  <td className="px-3 py-2">{r.subject ?? "—"}</td>
                  <td className="px-3 py-2">{r.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
