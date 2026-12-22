"use client";

import { useActionState, useEffect } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";

/**
 * The shape every quick-add action answers with.
 *
 * Structural on purpose: each module declares its own FormState and they are
 * not the same type, but they agree on these four fields. `createdId` is the
 * one that matters here — without the new row's id there is nothing to select,
 * and the clerk is back to hunting for what they just made.
 */
export type QuickAddState = {
  ok: boolean;
  error: string | null;
  message?: string;
  createdId?: string;
};

function Submit({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="sm" variant="secondary" disabled={pending}>
      {pending ? "Adding…" : label}
    </Button>
  );
}

/**
 * MAKE THE MASTER FROM THE FIELD THAT NEEDS IT.
 *
 * Utkarsh, 22 Dec 2026: "How do you even add the party in this?" The answer was
 * that you left the screen, found another one, filled in eleven fields and came
 * back to retype everything — with a lorry at the gate. Then: "Apply the + New
 * treatment to the other masters too." This is the shell that makes that cheap,
 * so the next master is a form body rather than a fifth copy of the plumbing.
 *
 * It is the Busy and Tally idiom, which is the whole reason it reads as obvious
 * to the people who will use it.
 *
 * THREE THINGS THIS GETS RIGHT THAT A COPY-PASTE KEPT GETTING WRONG:
 *
 *   - A SEPARATE <form>. A form inside a form is invalid HTML and browsers drop
 *     the inner one silently, so this must sit BESIDE the host form, never
 *     within it. Parents hand the new id back through `onAdded`.
 *   - It fires `onAdded` from an effect keyed on the state object, not on
 *     `onAdded` itself, which parents recreate every render.
 *   - It renders `error` AND `message`. A panel that shows only `error` tells
 *     a clerk nothing when the thing worked.
 *
 * What it deliberately does NOT do is decide what the minimum fields are. That
 * is a judgement per master — a material cannot exist without a category, a
 * vendor needs only a name — and burying it in a shared component is how a
 * shared component starts lying about one of its callers.
 */
export function QuickAddPanel({
  title,
  action,
  onAdded,
  onCancel,
  note,
  submitLabel = "Add",
  children,
}: {
  title: string;
  action: (prev: QuickAddState, formData: FormData) => Promise<QuickAddState>;
  /** Called with the new row's id once it exists, so the host can select it. */
  onAdded: (id: string, label: string) => void;
  onCancel: () => void;
  /** One line under the fields: what is being skipped and where to fill it in. */
  note?: string;
  submitLabel?: string;
  children: React.ReactNode;
}) {
  const [state, formAction] = useActionState(action, { ok: false, error: null });

  useEffect(() => {
    if (state.ok && state.createdId) onAdded(state.createdId, state.message ?? "");
    // onAdded is recreated each render; depending on it would re-fire this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  return (
    <form action={formAction} className="bg-muted/40 space-y-3 rounded-md border p-3">
      <p className="text-[13px] font-medium">{title}</p>

      {children}

      {note ? <p className="text-muted-foreground text-[13px]">{note}</p> : null}

      <div className="flex flex-wrap items-center gap-2">
        <Submit label={submitLabel} />
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        {state.error ? (
          <span className="text-destructive text-[13px]" role="alert">
            {state.error}
          </span>
        ) : null}
      </div>
    </form>
  );
}
