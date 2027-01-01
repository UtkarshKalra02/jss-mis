import Link from "next/link";
import { notFound } from "next/navigation";

import { requireAccess } from "@/auth/guard";
import { can } from "@/auth/roles";
import { ChallanControls } from "@/components/challans/challan-controls";
import { PageHeader } from "@/components/shell/page-header";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import { getChallan } from "@/modules/challans/queries";

export const metadata = { title: "Challan" };

export default async function ChallanPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requireAccess("challan");
  const { id } = await params;
  const doc = await getChallan(id);
  if (!doc) notFound();

  const mayWrite = can(user.role, "challan", "write");
  const linked = doc.jobWorkOutId !== null || doc.jobWorkInReturnId !== null;

  return (
    <div className="space-y-6">
      <PageHeader
        title={doc.challanNo}
        description={doc.kind}
        actions={
          <div className="flex gap-2">
            {mayWrite ? (
              <Button asChild variant="outline">
                <Link href={`/challans/${id}/edit`}>Correct</Link>
              </Button>
            ) : null}
            <Button asChild>
              <Link href={`/challans/${id}/print`}>Print 3 copies</Link>
            </Button>
          </div>
        }
      >
        <span className="text-muted-foreground text-sm">
          {doc.partyName} · {formatDate(doc.challanDate)}
        </span>
      </PageHeader>

      {doc.origin === "Written on paper" ? (
        <p className="rounded-md border-2 px-3 py-2 text-sm">
          <strong>Recorded, not issued.</strong> These goods went out on a challan written by hand.
          The printed sheet says so, so nobody hands it over as a second copy.
        </p>
      ) : null}

      {linked ? (
        <p className="text-muted-foreground text-sm">
          Written automatically with the movement it belongs to, so the goods and their paper were
          recorded together.
        </p>
      ) : null}

      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-left">
            <tr>
              <th className="px-3 py-2 font-medium">#</th>
              <th className="px-3 py-2 font-medium">Description</th>
              <th className="px-3 py-2 text-right font-medium">Quantity</th>
              <th className="px-3 py-2 font-medium">Unit</th>
            </tr>
          </thead>
          <tbody>
            {doc.items.map((line) => (
              <tr key={line.id} className="border-t align-top">
                <td className="px-3 py-2 tabular-nums">{line.lineNo}</td>
                <td className="px-3 py-2">
                  <p className="whitespace-pre-line">{line.description}</p>
                  {line.remarks ? (
                    <p className="text-muted-foreground mt-0.5 text-xs">{line.remarks}</p>
                  ) : null}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {line.qty.toLocaleString("en-IN", { maximumFractionDigits: 2 })}
                </td>
                <td className="px-3 py-2">{line.unit}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-muted-foreground text-xs">Vehicle</dt>
          <dd>{doc.vehicleNo ?? "—"}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground text-xs">Transporter</dt>
          <dd>{doc.transporter ?? "—"}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground text-xs">E-way bill</dt>
          <dd>{doc.ewayBillNo ?? "—"}</dd>
        </div>
      </dl>

      {mayWrite ? <ChallanControls id={id} /> : null}
    </div>
  );
}
