import type { Metadata } from "next";
import Link from "next/link";

import { requireAccess } from "@/auth/guard";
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
      <div>
        <Link href="/costing" className="text-muted-foreground text-xs hover:underline">
          ← Costing
        </Link>
        <h1 className="mt-1 text-xl font-semibold">Take a costing</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Fill in what is known, rates included. Anything left blank is treated as a question,
          not as nothing — the sheet will say what it still needs before this can be approved.
        </p>
      </div>

      {/* `suggested` is printed UNDER each rate box, never inside it (DD10). */}
      <CostingForm clients={clients} suggested={suggested.rates} />
    </div>
  );
}
