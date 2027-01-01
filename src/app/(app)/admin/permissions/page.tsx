import type { Metadata } from "next";
import Link from "next/link";

import { requireAccess } from "@/auth/guard";
import { ROLE_DESCRIPTIONS, ROLE_LABELS, type Role } from "@/auth/roles";
import { PageHeader } from "@/components/shell/page-header";
import { changedCounts } from "@/modules/permissions/queries";
import { ROLE_ORDER } from "@/modules/permissions/constants";

export const metadata: Metadata = { title: "Permissions · JSS MIS" };

export default async function PermissionsPage() {
  await requireAccess("admin", "write");
  const counts = await changedCounts();

  const total = Object.values(counts).reduce((a, b) => a + b, 0);

  return (
    <div>
      <PageHeader
        title="Permissions"
        description="What each role can open and change. Pick a role to edit it."
      />

      <p className="text-muted-foreground mt-4 max-w-2xl text-[13px]">
        Every role starts from a built-in default that was written down with a
        reason. Anything changed here overrides that default and is listed as
        changed, so it is always clear what has been altered and what has not.
        To change which role a person has, use{" "}
        <Link href="/admin/users" className="underline underline-offset-2">
          Users
        </Link>{" "}
        instead.
      </p>

      {total === 0 ? (
        <p className="text-muted-foreground mt-2 text-[13px]">
          Nothing has been changed yet — every role is on its default.
        </p>
      ) : null}

      <div className="mt-6 grid gap-3 sm:grid-cols-2">
        {ROLE_ORDER.map((role: Role) => {
          const n = counts[role] ?? 0;
          return (
            <Link
              key={role}
              href={`/admin/permissions/${role}`}
              className="hover:border-primary/40 hover:bg-muted/40 rounded-lg border p-4 transition-colors"
            >
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-sm font-medium">{ROLE_LABELS[role]}</p>
                {n > 0 ? (
                  <span className="bg-amber-100 text-amber-900 rounded px-1.5 py-0.5 text-[11px] font-medium dark:bg-amber-950 dark:text-amber-200">
                    {n} changed
                  </span>
                ) : (
                  <span className="text-muted-foreground/60 text-[11px]">default</span>
                )}
              </div>
              <p className="text-muted-foreground mt-1 text-[13px]">
                {ROLE_DESCRIPTIONS[role]}
              </p>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
