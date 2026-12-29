import type { Metadata } from "next";

import { requireAccess } from "@/auth/guard";
import { PageHeader } from "@/components/shell/page-header";
import { CostingForm } from "@/components/costing/costing-form";
import { listClientsForCosting } from "@/modules/costing/queries";
import { loadSuggestedRates } from "@/modules/costing/rate-settings";

export const metadata: Metadata = { title: "Take a costing · JSS MIS" };

/**
 * A new costing (section DD).
 *
 * `requireAccess("costing", "write")` rather than plain read: this screen does
 * nothing but write, so a role that could only read it would be shown a form
 * every button of which the server refuses.
 */
export default async function NewCostingPage() {
  await requireAccess("costing", "write");
  const [clients, suggested] = await Promise.all([
    listClientsForCosting(),
    loadSuggestedRates(),
  ]);

  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader
        title="Take a costing"
        description={
          <>
            Fill in what is known, rates included. Anything left blank is treated as a
            question, not as nothing — the sheet will say what it still needs before this can
            be approved.
          </>
        }
      />

      {/* `suggested` is printed UNDER each rate box, never inside it (DD10). */}
      <CostingForm clients={clients} suggested={suggested.rates} />
    </div>
  );
}
