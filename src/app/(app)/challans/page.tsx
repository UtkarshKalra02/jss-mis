import Link from "next/link";

import { requireAccess } from "@/auth/guard";
import { PageHeader } from "@/components/shell/page-header";
import { Button } from "@/components/ui/button";
import { can } from "@/auth/roles";
import { formatDate } from "@/lib/format";
import { listChallans, missingNumbers } from "@/modules/challans/queries";

export const metadata = { title: "Challans" };

/**
 * THE CHALLAN REGISTER — 0071.
 *
 * Utkarsh, 31 Dec 2026: *"I need all challans which are made to be made here as
 * well. Or if made on paper type the details in the system. So no challan is
 * lost."*
 *
 * The gap panel is the point of the screen. One gapless series only helps if
 * somebody looks at it, so the register does the looking rather than asking
 * anybody to scroll a list and notice a number that is not there.
 */
export default async function ChallansPage() {
  const user = await requireAccess("challan");
  const [rows, gaps] = await Promise.all([listChallans(), missingNumbers()]);
  const mayWrite = can(user.role, "challan", "write");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Challans"
        description="Every challan JSS writes — material out for a process, a party's goods going home, and anything else that leaves. Quantities only; Busy issues the client's delivery challan."
        actions={
          mayWrite ? (
            <Button asChild>
              <Link href="/challans/new">Write a challan</Link>
            </Button>
          ) : null
        }
      />

      {gaps.length > 0 ? (
        <div className="rounded-md border-2 px-3 py-2">
          <p className="text-sm font-semibold">
            {gaps.length === 1 ? "One number has no challan" : `${gaps.length} numbers have no challan`}
          </p>
          <p className="text-muted-foreground mt-0.5 text-sm">
            {gaps.slice(0, 12).join(", ")}
            {gaps.length > 12 ? `, and ${gaps.length - 12} more` : ""}.
          </p>
          <p className="text-muted-foreground mt-1 text-xs">
            A number with nothing against it is worth asking about — a voided challan still shows in
            the list below, struck through, so a void is not what causes this.
          </p>
        </div>
      ) : rows.length > 0 ? (
        <p className="text-muted-foreground text-sm">
          No gaps in the series — every number from the first to the last has a challan against it.
        </p>
      ) : null}

      {rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          No challans yet. One is written automatically when you send material out for a process or
          record a party&apos;s goods going back, and you can write one here for anything else that
          leaves.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left">
              <tr>
                <th className="px-3 py-2 font-medium">Number</th>
                <th className="px-3 py-2 font-medium">Date</th>
                <th className="px-3 py-2 font-medium">Consignee</th>
                <th className="px-3 py-2 font-medium">For</th>
                <th className="px-3 py-2 text-right font-medium">Lines</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t">
                  <td className="px-3 py-2 font-medium tabular-nums">
                    <Link href={`/challans/${r.id}`} className="underline underline-offset-2">
                      {r.challanNo}
                    </Link>
                    {r.origin === "Written on paper" ? (
                      <span className="text-muted-foreground block text-xs">on paper</span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2">{formatDate(r.challanDate)}</td>
                  <td className="px-3 py-2">{r.partyName}</td>
                  <td className="px-3 py-2">{r.kind}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{r.lines}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
