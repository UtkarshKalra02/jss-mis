"use client";

import { AlertDialog } from "radix-ui";
import { useState } from "react";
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
 * The form submits from inside the dialog, so `useFormStatus` still reports
 * pending on the real button and the action is a normal progressive-enhanced
 * submit rather than a scripted click.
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

  return (
    <AlertDialog.Root open={open} onOpenChange={setOpen}>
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
              The real submit. Inside the form, so no scripted click and no
              second code path — the dialog is a gate in front of the button
              that was always there.
            */}
            <Button type="submit" size="sm" variant={variant}>
              {confirmLabel ?? label}
            </Button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
