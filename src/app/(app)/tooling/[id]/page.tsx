import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { requireAccess } from "@/auth/guard";
import { can } from "@/auth/roles";
import { RemoveToolingCard } from "@/components/tooling/remove-tooling";
import { ToolingForm } from "@/components/tooling/tooling-form";
import { cn } from "@/lib/utils";
import {
  clientOptions,
  designOptions,
  getTooling,
  getToolingRecord,
} from "@/modules/tooling/queries";
import { arrivalLabel, daysOnOrder, isAwaited } from "@/modules/tooling/arrival";
import { TOOL_TYPE_LABELS } from "@/modules/tooling/validation";

export const metadata: Metadata = { title: "Tool · JSS MIS" };

/**
 * One tool: what it is, where it is, and what it replaced.
 *
 * THE PROVENANCE BOX WAS REMOVED (decision I10). It carried client, design,
 * made date, vendor, cost, impressions used and last used — the history of the
 * metal rather than the answer to the question this register is opened for.
 *
 * Two consequences are deliberate and worth knowing before anybody "restores"
 * it. Five of those fields are still on the EDIT FORM and are therefore
 * write-only on this screen: they can be recorded and are not displayed back.
 * And the links from a tool to its design and its client are gone, so the
 * relationship is now navigable only in the other direction, from the design
 * screen's panel (I8).
 *
 * THE REPLACEMENT CHAIN IS THE INTERESTING PART. The v1 data already carries
 * entries like "OLD DIE (FERTILINA TAB 60)", so old and new versions of the
 * same tooling coexist informally today. Reading the chain in both directions —
 * what this replaced, and what replaced it — is what turns that into something
 * you can follow rather than infer from a name.
 *
 * "Which designs use it" is at most ONE design (I4): a tool carries a single
 * nullable design_id, so tooling shared between designs is not expressible
 * today. That is a limit of the schema as specified, not an oversight here.
 */
export default async function ToolingDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requireAccess("tooling");
  const canWrite = can(user.role, "tooling", "write");

  const { id } = await params;
  const tool = await getTooling(id);
  if (!tool) notFound();

  const record = await getToolingRecord(id);
  const [designs, clients] = canWrite
    ? await Promise.all([designOptions(), clientOptions()])
    : [[], []];

  const waiting = daysOnOrder(tool);

  return (
    <div className="max-w-3xl">
      <Link href="/tooling" className="text-muted-foreground text-[13px] hover:underline">
        ← Job Kitting
      </Link>

      <h1 className="page-title mt-2 tabular-nums">{tool.toolNo}</h1>
      <p className="mt-1 text-[13px]">{tool.name}</p>

      {/* Arrival gets its own line at size, because it is the answer (P15).
          A tool still on order says so, and says who from — a blank on this
          line would read as somebody having forgotten to type it. */}
      <p
        className={cn(
          "mt-4 text-lg font-semibold",
          isAwaited(tool) && "text-at-risk font-normal",
        )}
      >
        {arrivalLabel({ ...tool, vendor: record?.vendor ?? tool.vendor })}
      </p>
      <p className="text-muted-foreground mt-1 text-[13px]">
        {TOOL_TYPE_LABELS[tool.toolType as keyof typeof TOOL_TYPE_LABELS] ?? tool.toolType} ·{" "}
        <span className={cn(tool.condition === "Damaged" && "text-overdue")}>
          {tool.condition}
        </span>{" "}
        · <span className={cn(tool.status === "Lost" && "text-overdue")}>{tool.status}</span>
      </p>

      {/* Only while it is actually outstanding. A number of days against a
          tool that arrived would be a figure nobody asked for. */}
      {waiting !== null ? (
        <p className="text-at-risk mt-1 text-[13px] tabular-nums">
          {waiting} day{waiting === 1 ? "" : "s"} on order
        </p>
      ) : null}

      {record?.remarks ? (
        <p className="bg-neutral-status-bg text-muted-foreground mt-4 rounded-md px-3 py-2 text-[13px]">
          {record.remarks}
        </p>
      ) : null}

      {canWrite && record ? (
        <div className="mt-8 space-y-6">
          <section className="rounded-lg border p-4">
            <h2 className="mb-4 text-sm font-medium">Edit</h2>
            <ToolingForm
              mode="edit"
              tool={{ ...tool, ...record }}
              designs={designs}
              clients={clients}
            />
          </section>

          <RemoveToolingCard toolNo={tool.toolNo} toolId={tool.id} />
        </div>
      ) : null}
    </div>
  );
}
