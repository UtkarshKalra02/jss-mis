"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";

import { ROLE_LABELS, type Resource, type Role } from "@/auth/roles";
import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import {
  LEVEL_HELP,
  LEVELS,
  LEVEL_LABELS,
  NOT_BUILT,
  type Level,
} from "@/modules/permissions/constants";
import {
  resetRoleAction,
  saveRolePermissionsAction,
  type FormState,
} from "@/modules/permissions/actions";
import type { Cell } from "@/modules/permissions/queries";

const initial: FormState = { ok: false, error: null };

function Save() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="sm" disabled={pending}>
      {pending ? "Saving…" : "Save changes"}
    </Button>
  );
}

/** Turns "job_work_in" into "Job work in". Labels live nowhere else. */
function readable(resource: string) {
  const s = resource.replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function PermissionSheet({
  role,
  cells,
  warnings,
  changedCount,
  actorRole,
}: {
  role: Role;
  cells: Cell[];
  warnings: { needs: Resource; alsoNeeds: Resource; why: string }[];
  changedCount: number;
  actorRole: Role;
}) {
  const [saveState, save] = useActionState(saveRolePermissionsAction, initial);
  const [resetState, reset] = useActionState(resetRoleAction, initial);

  /* Held locally so the warnings and the "changed" marks move as you click,
     rather than only after a save. */
  const [draft, setDraft] = useState<Record<string, Level>>(
    Object.fromEntries(cells.map((c) => [c.resource, c.effective])),
  );

  const error = saveState.error ?? resetState.error ?? null;
  const message = saveState.error ? null : (saveState.message ?? resetState.message ?? null);

  const dirty = cells.filter((c) => draft[c.resource] !== c.effective).length;
  const offDefault = cells.filter((c) => draft[c.resource] !== c.fallback).length;

  /* The same rule the action enforces, said before the click rather than after. */
  const locksMeOut = (resource: string, level: Level) =>
    resource === "admin" && level !== "write" && (role === "ADMIN" || role === actorRole);

  return (
    <div className="mt-6">
      {error ? (
        <p className="border-destructive/40 bg-destructive/5 text-destructive mb-4 rounded-md border px-3 py-2 text-sm">
          {error}
        </p>
      ) : null}
      {message ? (
        <p className="mb-4 rounded-md border border-emerald-500/40 bg-emerald-500/5 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-300">
          {message}
        </p>
      ) : null}

      {warnings.length > 0 ? (
        <div className="mb-4 rounded-md border border-amber-500/40 bg-amber-500/5 px-3 py-2">
          <p className="text-sm font-medium text-amber-800 dark:text-amber-200">
            These go together
          </p>
          <ul className="mt-1 space-y-1">
            {warnings.map((w) => (
              <li key={`${w.needs}-${w.alsoNeeds}`} className="text-[13px] text-amber-800 dark:text-amber-200/90">
                <span className="font-medium">
                  {readable(w.needs)} without {readable(w.alsoNeeds)}.
                </span>{" "}
                {w.why}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <form action={save}>
        <input type="hidden" name="role" value={role} />

        <div className="overflow-hidden rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Screen</th>
                <th className="px-3 py-2 text-left font-medium">Access</th>
                <th className="hidden px-3 py-2 text-left font-medium sm:table-cell">
                  What it means
                </th>
              </tr>
            </thead>
            <tbody>
              {cells.map((c) => {
                const value = draft[c.resource] ?? c.effective;
                const off = value !== c.fallback;
                const blocked = locksMeOut(c.resource, value);
                const notBuilt = (NOT_BUILT as readonly string[]).includes(c.resource);
                return (
                  <tr key={c.resource} className="border-t">
                    <td className="px-3 py-2">
                      <span className="font-medium">{readable(c.resource)}</span>
                      {off ? (
                        <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[11px] text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                          changed
                        </span>
                      ) : null}
                      {off ? (
                        <span className="text-muted-foreground block text-[11px]">
                          default: {LEVEL_LABELS[c.fallback]}
                        </span>
                      ) : null}
                      {notBuilt ? (
                        <span className="text-muted-foreground/70 block text-[11px]">
                          No screen yet — changing this does nothing.
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2">
                      <select
                        name={`level:${c.resource}`}
                        value={value}
                        onChange={(e) =>
                          setDraft((d) => ({ ...d, [c.resource]: e.target.value as Level }))
                        }
                        className="border-input bg-background rounded-md border px-2 py-1 text-sm"
                      >
                        {LEVELS.map((l) => (
                          <option key={l} value={l}>
                            {LEVEL_LABELS[l]}
                          </option>
                        ))}
                      </select>
                      {blocked ? (
                        <span className="text-destructive block text-[11px]">
                          This would lock you out — it will be refused.
                        </span>
                      ) : null}
                    </td>
                    <td className="text-muted-foreground hidden px-3 py-2 text-[13px] sm:table-cell">
                      {LEVEL_HELP[value]}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Save />
          <span className="text-muted-foreground text-[13px]">
            {dirty === 0
              ? "No unsaved changes."
              : `${dirty} unsaved ${dirty === 1 ? "change" : "changes"}.`}
          </span>
          <Link href="/admin/permissions" className="text-muted-foreground text-[13px] underline underline-offset-2">
            Back to roles
          </Link>
        </div>
      </form>

      {changedCount > 0 ? (
        <form action={reset} className="mt-6 border-t pt-4">
          <input type="hidden" name="role" value={role} />
          <p className="text-muted-foreground mb-2 text-[13px]">
            {ROLE_LABELS[role]} has {changedCount}{" "}
            {changedCount === 1 ? "permission" : "permissions"} away from the
            built-in default{offDefault !== changedCount ? ", plus unsaved edits" : ""}.
          </p>
          <ConfirmButton
            size="sm"
            variant="outline"
            label="Put this role back to the defaults"
            confirmLabel="Put it back"
            title={`Reset ${ROLE_LABELS[role]}?`}
            description="Every permission change made here is undone and the role goes back to the access it was designed with. Nothing else about the people in that role changes."
          />
        </form>
      ) : null}
    </div>
  );
}
