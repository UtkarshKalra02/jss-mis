import type { Metadata } from "next";
import Link from "next/link";

import { requireAccess } from "@/auth/guard";
import { can } from "@/auth/roles";
import { DataTable } from "@/components/data-table/data-table";
import { PageHeader } from "@/components/shell/page-header";
import { Button } from "@/components/ui/button";
import { dispatchColumns } from "@/modules/dispatches/columns";
import { listDispatches } from "@/modules/dispatches/queries";

export const metadata: Metadata = { title: "Dispatch · JSS MIS" };

export default async function DispatchPage() {
  const user = await requireAccess("dispatch");
  const canWrite = can(user.role, "dispatch", "write");

  const dispatches = await listDispatches();

  return (
    <div>
      <PageHeader
        title="Dispatch"
        description="Busy issues the delivery challan that goes with the goods. This is the MIS's own record that a delivery happened, and what it consumed from the order."
        actions={
          canWrite ? (
            <Button asChild size="sm">
              <Link href="/dispatch/new">New dispatch note</Link>
            </Button>
          ) : null
        }
      />

      <div className="mt-6">
        <DataTable
          columns={dispatchColumns}
          data={dispatches}
          emptyMessage={
            canWrite ? "No dispatches yet. Enter the first dispatch note." : "No dispatches yet."
          }
        />
      </div>
    </div>
  );
}
