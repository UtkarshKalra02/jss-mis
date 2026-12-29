import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { requireAccess } from "@/auth/guard";
import { PageHeader } from "@/components/shell/page-header";
import { CostingForm } from "@/components/costing/costing-form";
import { getCosting, listClientsForCosting } from "@/modules/costing/queries";
import { loadSuggestedRates } from "@/modules/costing/rate-settings";

export const metadata: Metadata = { title: "Edit costing · JSS MIS" };

/**
 * Editing a DRAFT.
 *
 * An approved costing is sent back to its sheet rather than opened here. The
 * action refuses it too — a quotation number has to keep referring to the same
 * figures — but a form that renders and then refuses on submit wastes the
 * typing, so the refusal happens before the page draws.
 */
export default async function EditCostingPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireAccess("costing", "write");

  const { id } = await params;
  const found = await getCosting(id);
  if (!found) notFound();

  if (found.sheet.status === "Approved") redirect(`/costing/${id}`);

  const [clients, suggested] = await Promise.all([
    listClientsForCosting(),
    loadSuggestedRates(),
  ]);

  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader
        title={`Edit ${found.sheet.costingNo}`}
        description={
          <>
            The rate boxes hold what this costing was taken with. Correcting one changes this
            costing and no other — every sheet carries its own rates.
          </>
        }
      >
        {/* The sheet itself. The breadcrumb reaches the Costing list; this
            reaches the one record being edited, which is a different place. */}
        <Link
          href={`/costing/${id}`}
          className="text-muted-foreground text-[13px] hover:underline"
        >
          {found.sheet.costingNo}
        </Link>
      </PageHeader>

      <CostingForm clients={clients} suggested={suggested.rates} sheet={found.sheet} />
    </div>
  );
}
