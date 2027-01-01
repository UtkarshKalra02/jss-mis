"use client";

import { AlertDialog } from "radix-ui";
import { useEffect, useId, useRef, useState } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * A submit button that asks first.
 *
 * WHY THIS EXISTS RATHER THAN `confirm()`. The browser dialog was what the
 * tooling remove card used, and it has three problems that matter here: it
 * cannot be styled, so it looks like a browser warning rather than part of
 * the system; it cannot say what will happen in more than one line; and it is
 * suppressible — a person who ticks "don't show me these again" silently
 * turns every guard in the app off.
 *
 * WHAT IT GUARDS. Anything that cannot be undone by clicking the same button
 * again. Removing a design, retiring one, removing a tool. Not approving
 * artwork: that appends an event and the next event corrects it, so a
 * confirmation there would be a speed bump in a loop people run daily, and a
 * speed bump in a daily loop is a thing people learn to click through without
 * reading — which is how the real one gets missed.
 *
 * HOW IT REACHES THE FORM, AND WHY THAT TOOK A SECOND ATTEMPT. The first
 * version put a plain `type="submit"` inside the dialog and a comment saying
 * it was "inside the form". It was inside the form in the REACT tree and
 * nowhere near it in the DOM: `AlertDialog.Portal` renders into
 * `document.body`, and a submit button's form owner is its nearest ANCESTOR
 * form element. Portalled out, it had no owner, so the browser ignored every
 * click. Fourteen guarded actions — voiding a quotation, issuing one,
 * recording a job-work return, receiving material back from a vendor — did
 * nothing at all from 8 Dec 2026 until Utkarsh reported the void on 1 Jan.
 *
 * It now finds the form it was rendered inside (a zero-size marker that is NOT
 * portalled, then `closest("form")`), gives that form an id if it has none,
 * and points the dialog's button at it with the `form` attribute — which is
 * exactly what the attribute is for. Still one code path and still a real
 * submit: no scripted `.click()`.
 *
 * The dialog closes when the submission actually starts, not on the click.
 * Closing in the click handler can unmount the button before the browser gets
 * to the default action, which would reintroduce the same silence by a
 * different route.
 */
export function ConfirmButton({
  label,
  title,
  description,
  confirmLabel,
  variant = "destructive",
  size = "sm",
}: {
  label: string;
  title: string;
  description: React.ReactNode;
  confirmLabel?: string;
  variant?: "outline" | "destructive" | "default";
  size?: "sm" | "default";
}) {
  const [open, setOpen] = useState(false);
  const { pending } = useFormStatus();

  /* Plain characters only: React's own useId contains punctuation that is
     awkward to carry in an attribute, and this value ends up in the DOM. */
  const fallbackId = `confirm-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const marker = useRef<HTMLSpanElement>(null);
  const [formId, setFormId] = useState<string | undefined>(undefined);

  useEffect(() => {
    const form = marker.current?.closest("form");
    if (!form) return;
    /*
     * getAttribute, NOT form.id. A form exposes its named controls as its own
     * properties, and nearly every form in this app carries
     * `<input type="hidden" name="id">` — so `form.id` hands back that INPUT
     * ELEMENT, not the id string. The first draft of this fix used the
     * property and would have written form="[object HTMLInputElement]" on
     * every screen, which is the same silence in a new coat. A browser probe
     * caught it; nothing in the type system could, because HTMLFormElement.id
     * is declared as a string.
     */
    let id = form.getAttribute("id");
    if (!id) {
      id = fallbackId;
      form.setAttribute("id", id);
    }
    setFormId(id);
  }, [fallbackId]);

  /* Once the action is running the question has been answered. */
  useEffect(() => {
    if (pending) setOpen(false);
  }, [pending]);

  return (
    <AlertDialog.Root open={open} onOpenChange={setOpen}>
      {/* Stays in the DOM beside the trigger, so it can find the form. */}
      <span ref={marker} aria-hidden className="hidden" />

      <AlertDialog.Trigger asChild>
        <Button type="button" size={size} variant={variant} disabled={pending}>
          {pending ? "Working…" : label}
        </Button>
      </AlertDialog.Trigger>

      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[1px]" />
        <AlertDialog.Content
          className={cn(
            "bg-background fixed top-1/2 left-1/2 z-50 w-[calc(100vw-2rem)] max-w-md",
            "-translate-x-1/2 -translate-y-1/2 rounded-lg border p-5 shadow-lg",
          )}
        >
          <AlertDialog.Title className="text-base font-medium">{title}</AlertDialog.Title>
          <AlertDialog.Description asChild>
            <div className="text-muted-foreground mt-2 space-y-2 text-[13px]">{description}</div>
          </AlertDialog.Description>

          <div className="mt-5 flex justify-end gap-2">
            <AlertDialog.Cancel asChild>
              <Button type="button" size="sm" variant="outline">
                Cancel
              </Button>
            </AlertDialog.Cancel>
            {/*
              The real submit, pointed at the form by id because the portal put
              it outside that form in the DOM. Disabled until the form has been
              found, so it is never a button that silently does nothing — the
              exact failure this replaces.
            */}
            <Button type="submit" form={formId} disabled={!formId} size="sm" variant={variant}>
              {confirmLabel ?? label}
            </Button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
