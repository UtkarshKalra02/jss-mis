"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";
import {
  createToolingAction,
  updateToolingAction,
  type FormState,
} from "@/modules/tooling/actions";
import type { ToolingRow } from "@/modules/tooling/queries";
import {
  TOOL_TYPE_LABELS,
  toolConditions,
  toolStatuses,
  toolTypes,
} from "@/modules/tooling/validation";

const initialState: FormState = { ok: false, error: null };

type DesignOption = {
  id: string;
  designCode: string;
  jobName: string;
  clientName: string;
};

type ClientOption = { id: string; code: string; name: string };

function Submit({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending}>
      {pending ? "Saving…" : label}
    </Button>
  );
}

function Text({
  name,
  label,
  hint,
  defaultValue,
  required,
  type = "text",
  placeholder,
}: {
  name: string;
  label: string;
  hint?: string;
  defaultValue?: string | number | null;
  required?: boolean;
  type?: string;
  placeholder?: string;
}) {
  return (
    <label className="block">
      <span className="text-[13px] font-medium">{label}</span>
      <input
        type={type}
        name={name}
        required={required}
        placeholder={placeholder}
        defaultValue={defaultValue ?? ""}
        className="border-input bg-background mt-1.5 h-9 w-full rounded-md border px-2 text-[13px]"
      />
      {hint ? <span className="text-muted-foreground mt-1 block text-[12px]">{hint}</span> : null}
    </label>
  );
}

/**
 * Add and edit tooling.
 *
 * WHAT THIS FORM ASKS FOR CHANGED IN 0058 (P15). Location sat at the top and
 * was required, because the register existed to answer "where is the die".
 * Location, size, colour, ink and Pantone are gone, and the two dates that
 * replaced them sit where location did — ordered and received are now the
 * fields the register is read for, and burying them under vendor and
 * condition would make them the ones people skip.
 *
 * NEITHER DATE IS `required`. An old die in the racks was never ordered, and a
 * tool on order has not arrived. The form says which case it is looking at
 * rather than refusing the save.
 */
export function ToolingForm({
  mode,
  tool,
  designs,
  clients,
}: {
  mode: "create" | "edit";
  tool?: ToolingRow & {
    madeDate?: string | null;
    cost?: string | null;
    impressionsUsed?: number | null;
    lastUsedDate?: string | null;
    remarks?: string | null;
  };
  designs: DesignOption[];
  clients: ClientOption[];
}) {
  const router = useRouter();
  const [state, formAction] = useActionState(
    mode === "create" ? createToolingAction : updateToolingAction,
    initialState,
  );

  const [toolType, setToolType] = useState(tool?.toolType ?? "DIE");
  const [status, setStatus] = useState(tool?.status ?? "In House");
  const [designId, setDesignId] = useState(tool?.designId ?? "");

  useEffect(() => {
    if (state.ok && state.redirectTo) router.push(state.redirectTo);
  }, [state.ok, state.redirectTo, router]);

  return (
    <form action={formAction} className="space-y-6">
      {mode === "edit" ? <input type="hidden" name="id" value={tool!.id} /> : null}

      <section className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="text-[13px] font-medium">Type</span>
            <select
              name="toolType"
              value={toolType}
              onChange={(e) => setToolType(e.target.value)}
              className="border-input bg-background mt-1.5 h-9 w-full rounded-md border px-2 text-[13px]"
            >
              {toolTypes.map((t) => (
                <option key={t} value={t}>
                  {TOOL_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
            {mode === "edit" ? (
              <span className="text-muted-foreground mt-1 block text-[12px]">
                The tool number keeps its original prefix. It is written on the metal, and
                renumbering after the fact is how the shelf and the screen stop agreeing.
              </span>
            ) : null}
          </label>

          <Text
            name="name"
            label="Name"
            required
            defaultValue={tool?.name}
            placeholder="OLD DIE (FERTILINA TAB 60)"
            hint="What it is, in your words. This is what people search for."
          />
        </div>

        {/* Where location used to sit, and for the same reason: these are
            what the register is read for now, so they go above vendor and
            condition rather than under them. */}
        <div className="grid gap-4 sm:grid-cols-2">
          <Text
            name="orderedDate"
            type="date"
            label="Ordered on"
            defaultValue={tool?.orderedDate ?? ""}
            hint={
              status === "Ordered"
                ? "When the order went to the vendor. The chase list is sorted by this."
                : "Leave blank for tooling that was never ordered through the system."
            }
          />
          <Text
            name="receivedDate"
            type="date"
            label="Received on"
            defaultValue={tool?.receivedDate ?? ""}
            hint="Leave blank until it arrives. Filling this takes it off the outstanding list."
          />
        </div>
      </section>

      <section className="space-y-4">
        <h2 className="text-sm font-medium">Condition and whereabouts</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="text-[13px] font-medium">Condition</span>
            <select
              name="condition"
              defaultValue={tool?.condition ?? "Good"}
              className="border-input bg-background mt-1.5 h-9 w-full rounded-md border px-2 text-[13px]"
            >
              {toolConditions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="text-[13px] font-medium">Status</span>
            <select
              name="status"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="border-input bg-background mt-1.5 h-9 w-full rounded-md border px-2 text-[13px]"
            >
              {toolStatuses.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <span className="text-muted-foreground mt-1 block text-[12px]">
              {status === "Ordered"
                ? "Record it now with the vendor, and edit this same row to In House when it arrives — a received tool is an edit, never a second record."
                : "Set by hand. There is no issue/return workflow — if it goes to a vendor, change this."}
            </span>
          </label>
        </div>

        {/* Vendor came back with the Ordered status (I11). It was taken off
            with the rest of the provenance block, and without it "ordered from
            whom" cannot be recorded — which is most of what the status is for.
            The other four provenance fields stay off. */}
        <Text
          name="vendor"
          label={status === "Ordered" ? "Ordered from" : "Made by"}
          defaultValue={tool?.vendor}
          placeholder="Modern Dies"
        />
      </section>

      <section className="space-y-4">
        <h2 className="text-sm font-medium">What it is for</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="text-[13px] font-medium">Design</span>
            <select
              name="designId"
              value={designId}
              onChange={(e) => setDesignId(e.target.value)}
              className="border-input bg-background mt-1.5 h-9 w-full rounded-md border px-2 text-[13px]"
            >
              <option value="">None — generic tooling</option>
              {designs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.designCode} · {d.jobName} · {d.clientName}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="text-[13px] font-medium">Client</span>
            <select
              name="clientId"
              defaultValue={tool?.clientId ?? ""}
              disabled={designId !== ""}
              className="border-input bg-background mt-1.5 h-9 w-full rounded-md border px-2 text-[13px] disabled:opacity-60"
            >
              <option value="">None</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} · {c.name}
                </option>
              ))}
            </select>
            <span className="text-muted-foreground mt-1 block text-[12px]">
              {designId
                ? "Taken from the design. The database sets it, so the two cannot disagree."
                : "Only for tooling with no design against it."}
            </span>
          </label>
        </div>
      </section>

      {/*
        TWO SECTIONS HAVE BEEN REMOVED FROM THIS FORM, at different times and
        for different reasons.

        "THE TOOL ITSELF" (I10) carried made date, vendor, cost, impressions
        used and last used. Those five COLUMNS are still on the table and any
        value already recorded is untouched — the actions simply stopped
        writing them, so an edit cannot quietly null a cost somebody typed.

        "REPLACEMENT" (P15) carried "this replaces…". That column is GONE, not
        hidden: 0058 dropped replaces_tool_id along with location, size,
        colour, ink and Pantone. There is nothing left to preserve and nothing
        for an edit to blank.
      */}
      <section className="space-y-4">
        <label className="block">
          <span className="text-[13px] font-medium">Remarks</span>
          <textarea
            name="remarks"
            rows={3}
            maxLength={1000}
            defaultValue={tool?.remarks ?? ""}
            className="border-input bg-background mt-1.5 w-full rounded-md border px-3 py-2 text-[13px]"
          />
        </label>
      </section>

      <div className="flex items-center gap-3">
        <Submit label={mode === "create" ? "Add to register" : "Save"} />
        {state.error ? (
          <p role="alert" className="text-overdue text-[13px]">
            {state.error}
          </p>
        ) : null}
        {state.ok && state.message ? (
          <p role="status" className="text-on-time text-[13px]">
            {state.message}
          </p>
        ) : null}
      </div>
    </form>
  );
}
