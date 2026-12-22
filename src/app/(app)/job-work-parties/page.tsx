import type { Metadata } from "next";
import Link from "next/link";

import { requireAccess } from "@/auth/guard";
import { can } from "@/auth/roles";
import { PartyForm } from "@/components/job-work-in/party-form";
import { Badge } from "@/components/ui/badge";
import { listParties } from "@/modules/job-work-in/queries";

export const metadata: Metadata = { title: "Job work parties · JSS MIS" };

/**
 * The job-work party master (0062).
 *
 * Utkarsh, 22 Dec 2026: "the party shouldn't be existing clients please, make a
 * separate for the inwards job work."
 *
 * THIS REVERSES A DECISION HE MADE THREE HOURS EARLIER. 0061 put these on
 * `client` behind a `does_job_work` tick, because a company doing both regular
 * printing and job work would otherwise become two rows that nothing can total.
 * That trade-off was put to him and he chose one list; he has now chosen the
 * other way, and the cost is unchanged and recorded in DECISIONS rather than
 * left as drift. A party who is also a client is two records here, and no screen
 * adds their printing to their job work.
 *
 * SEPARATE FROM CLIENTS IN THE NAV TOO, under Accounts rather than Masters,
 * because the people who maintain this list are the people who bill from it.
 */
export default async function JobWorkPartiesPage() {
  const user = await requireAccess("job_work_party");
  const mayWrite = can(user.role, "job_work_party", "write");

  const parties = await listParties();
  const active = parties.filter((p) => p.isActive);
  const inactive = parties.filter((p) => !p.isActive);

  return (
    <div className="space-y-8">
      {/*
        The add link sits in the HEADER as of 23 Dec 2026. The form was already
        on this page and only at the bottom of it, under the whole list, which
        is why Utkarsh asked "How do you even add the party in this?" — on a
        screen with thirty parties the control is below the fold and looks like
        it is not there. The anchor is the cheap half of the fix; the real half
        is the + New beside the party box on the arrival form, so this screen
        is not on the path at all when a lorry is waiting.
      */}
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold tracking-tight">Job work parties</h1>
          <p className="text-muted-foreground text-[13px]">
            The parties who send us their own material for a process. Separate from clients: a
            company that does both appears in each list, and nothing totals the two.
          </p>
        </div>
        {mayWrite ? (
          <a
            href="#add-a-party"
            className="border-input hover:bg-accent shrink-0 rounded-md border px-3 py-1.5 text-[13px] font-medium"
          >
            + Add a party
          </a>
        ) : null}
      </header>

      {parties.length === 0 ? (
        <p className="text-muted-foreground text-[13px]">
          No parties yet. Add the first one below, then record their material arriving under Job
          Work In — or skip this screen entirely and use the + New button beside the party box on
          the arrival form.
        </p>
      ) : (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold">
            Active ({active.length}
            {inactive.length > 0 ? ` · ${inactive.length} inactive` : ""})
          </h2>
          <ul className="divide-y rounded-lg border">
            {[...active, ...inactive].map((p) => (
              <li key={p.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 p-3">
                <Link
                  href={`/job-work-parties/${p.id}`}
                  className="text-[13px] font-medium hover:underline"
                >
                  {p.name}
                </Link>
                <span className="text-muted-foreground font-mono text-[13px]">{p.code}</span>
                {p.isActive ? null : <Badge variant="outline">inactive</Badge>}
                <span className="text-muted-foreground text-[13px]">
                  {p.paymentTermsDays}-day terms
                </span>
                {p.contactPhone ? (
                  <span className="text-muted-foreground text-[13px]">
                    {p.contactName ? `${p.contactName} · ` : ""}
                    {p.contactPhone}
                  </span>
                ) : null}
                {p.city ? (
                  <span className="text-muted-foreground text-[13px]">{p.city}</span>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      )}

      {mayWrite ? (
        <section className="space-y-3" id="add-a-party">
          <h2 className="text-sm font-semibold">Add a party</h2>
          <div className="rounded-lg border p-4">
            <PartyForm />
          </div>
        </section>
      ) : null}
    </div>
  );
}
