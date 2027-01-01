import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { requireAccess } from "@/auth/guard";
import { ROLE_DESCRIPTIONS, ROLE_LABELS, ROLES, type Role } from "@/auth/roles";
import { PageHeader } from "@/components/shell/page-header";
import { PermissionSheet } from "@/components/permissions/permission-sheet";
import { sheetFor } from "@/modules/permissions/queries";

export const metadata: Metadata = { title: "Role permissions · JSS MIS" };

export default async function RolePermissionsPage({
  params,
}: {
  params: Promise<{ role: string }>;
}) {
  const user = await requireAccess("admin", "write");
  const { role: raw } = await params;

  if (!(ROLES as readonly string[]).includes(raw)) notFound();
  const role = raw as Role;

  const sheet = await sheetFor(role);

  return (
    <div>
      <PageHeader
        title={ROLE_LABELS[role]}
        description={ROLE_DESCRIPTIONS[role]}
      />

      <p className="text-muted-foreground mt-4 max-w-2xl text-[13px]">
        This changes what everybody with this role can reach. It takes effect
        the next time they load a page — nobody has to sign out and back in.
      </p>

      <PermissionSheet
        role={role}
        cells={sheet.cells}
        warnings={sheet.warnings}
        changedCount={sheet.changedCount}
        actorRole={user.role}
      />
    </div>
  );
}
