import type { Metadata } from "next";

import { requireAccess } from "@/auth/guard";
import { ClientForm } from "@/components/clients/client-form";

export const metadata: Metadata = { title: "Add client · JSS MIS" };

export default async function NewClientPage() {
  // "create", not "write": OWNER may add a client (K20) but not edit one.
  await requireAccess("client", "create");

  return (
    <div className="max-w-3xl">
      <h1 className="page-title">Add client</h1>
      <p className="text-muted-foreground mt-1 mb-8 text-[13px]">
        Only the code and name are required. The rest can be filled in later — a PO often
        arrives before the paperwork does.
      </p>

      <ClientForm mode="create" />
    </div>
  );
}
