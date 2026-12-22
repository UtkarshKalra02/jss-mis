import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { requireAccess } from "@/auth/guard";
import { can } from "@/auth/roles";
import { PartyForm } from "@/components/job-work-in/party-form";
import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/lib/format";
import { getParty, jobWorkInRegister, paymentFollowUpsFor } from "@/modules/job-work-in/queries";

export const metadata: Metadata = { title: "Job work party · JSS MIS" };

/** One job-work party: their details, their consignments, and the chase log. */
export default async function JobWorkPartyPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await requireAccess("job_work_party");
  const mayWrite = can(user.role, "job_work_party", "write");

  const party = await getParty(id);
  if (!party) notFound();

  const [register, chases] = await Promise.all([
    jobWorkInRegister(),
    paymentFollowUpsFor(id),
  ]);
  const theirs = register.filter((r) => r.partyId === id);

  return (
    <div className="max-w-3xl space-y-8">
      <div>
        <Link
          href="/job-work-parties"
          className="text-muted-foreground text-[13px] hover:underline"
        >
          ← Job work parties
        </Link>
        <h1 className="mt-2 text-xl font-semibold tracking-tight">{party.name}</h1>
        <p className="text-muted-foreground mt-1 text-[13px]">
          {party.code} · {party.paymentTermsDays} day terms
          {party.isActive ? "" : " · inactive"}
        </p>
      </div>

      {mayWrite ? (
        <section className="rounded-lg border p-4">
          <PartyForm party={party} />
        </section>
      ) : (
        <dl className="grid gap-x-8 gap-y-3 rounded-lg border p-4 text-[13px] sm:grid-cols-2">
          {([
            ["GSTIN", party.gstin],
            ["Address", [party.addressLine1, party.addressLine2].filter(Boolean).join(", ")],
            ["City", party.city],
            ["Contact", party.contactName],
            ["Phone", party.contactPhone],
            ["Email", party.contactEmail],
          ] as const).map(([label, value]) => (
            <div key={label}>
              <dt className="text-muted-foreground text-xs">{label}</dt>
              <dd>{value || "—"}</dd>
            </div>
          ))}
        </dl>
      )}

      <section className="space-y-2">
        <h2 className="text-sm font-semibold">Their consignments ({theirs.length})</h2>
        {theirs.length === 0 ? (
          <p className="text-muted-foreground text-[13px]">
            Nothing recorded from this party yet.
          </p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {theirs.map((r) => (
              <li key={r.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 p-3">
                <Link
                  href="/job-work-in"
                  className="font-mono text-[13px] font-medium hover:underline"
                >
                  {r.challanNo}
                </Link>
                <span className="text-[13px]">{r.description}</span>
                <span className="text-muted-foreground text-[13px]">
                  {r.processes ?? "no process recorded"}
                </span>
                {r.isComplete ? (
                  <Badge variant="secondary">all back</Badge>
                ) : (
                  <Badge variant="outline">
                    {r.balanceQty.toLocaleString("en-IN")} {r.unit} here
                  </Badge>
                )}
                {r.paymentOverdue ? (
                  <Badge variant="destructive">{r.daysPastTerms}d past terms</Badge>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      {chases.length > 0 ? (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">Payment calls ({chases.length})</h2>
          <ol className="space-y-1 rounded-lg border p-3">
            {chases.map((c) => (
              <li key={c.id} className="flex flex-wrap items-baseline gap-x-3 text-[13px]">
                <span className="text-muted-foreground">
                  {formatDate(c.chasedAt.slice(0, 10))}
                </span>
                <span>{c.note}</span>
                {c.promisedPayBy ? (
                  <span className="font-medium">said {formatDate(c.promisedPayBy)}</span>
                ) : (
                  <span className="text-muted-foreground">no date given</span>
                )}
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </div>
  );
}
