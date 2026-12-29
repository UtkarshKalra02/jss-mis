import type { Metadata } from "next";
import Link from "next/link";

import { requireAccess } from "@/auth/guard";
import { can } from "@/auth/roles";
import { DataTable } from "@/components/data-table/data-table";
import { PageHeader } from "@/components/shell/page-header";
import { Button } from "@/components/ui/button";
import { purchaseOrderColumns } from "@/modules/purchase-orders/columns";
import { listPurchaseOrders } from "@/modules/purchase-orders/queries";

export const metadata: Metadata = { title: "Purchase orders · JSS MIS" };

export default async function PurchaseOrdersPage() {
  const user = await requireAccess("purchase_order");
  // "Capture PO" is offered on "create", which the PLANNER holds (P5).
  // Nothing on this list edits a row, so nothing here needs "write".
  const canCreate = can(user.role, "purchase_order", "create");
  const canImport = can(user.role, "import", "write");

  const orders = await listPurchaseOrders();

  return (
    <div>
      <PageHeader
        title="Purchase orders"
        description="Open counts live items — the same derived definition the Item Tracker uses."
        actions={
          canCreate ? (
            <>
              {canImport ? (
                <Button asChild size="sm" variant="outline">
                  <Link href="/purchase-orders/import">Import from Excel</Link>
                </Button>
              ) : null}
              <Button asChild size="sm">
                <Link href="/purchase-orders/new">Capture PO</Link>
              </Button>
            </>
          ) : null
        }
      />

      <div className="mt-6">
        <DataTable
          columns={purchaseOrderColumns}
          data={orders}
          emptyMessage={
            canCreate ? "No purchase orders yet. Capture the first one." : "No purchase orders yet."
          }
        />
      </div>
    </div>
  );
}
