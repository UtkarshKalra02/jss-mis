"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { addVendorAction, type FormState } from "@/modules/job-work-out/actions";

const initialState: FormState = { ok: false, error: null };

function Submit() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="sm" variant="outline" disabled={pending}>
      {pending ? "Adding…" : "Add vendor"}
    </Button>
  );
}

/**
 * Adds a vendor, from the screen that needs one.
 *
 * It is here rather than in Admin because the moment somebody needs a vendor is
 * the moment they are recording a consignment to one. Sending them elsewhere to
 * create it is how a register fills up with "Misc" and "Other".
 *
 * THE PHONE NUMBER IS THE POINT OF THE REST OF THE FORM. A vendor you cannot
 * telephone is a vendor you cannot chase, and chasing is what the register is
 * for. It is optional anyway, because refusing to record a consignment over a
 * missing phone number would be the register getting in the way of the work.
 */
export function AddVendorForm() {
  const [state, action] = useActionState(addVendorAction, initialState);

  return (
    <form action={action} className="grid gap-3 sm:grid-cols-4">
      <div className="grid gap-1.5">
        <Label htmlFor="v-name">Vendor name</Label>
        <Input id="v-name" name="name" required placeholder="Shree Lamination" />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="v-phone">
          Phone <span className="text-muted-foreground font-normal">(optional)</span>
        </Label>
        <Input id="v-phone" name="phone" placeholder="For chasing" />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="v-contact">
          Contact person <span className="text-muted-foreground font-normal">(optional)</span>
        </Label>
        <Input id="v-contact" name="contact" />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="v-remarks">
          Remarks <span className="text-muted-foreground font-normal">(optional)</span>
        </Label>
        <Input id="v-remarks" name="remarks" placeholder="What they do" />
      </div>

      <div className="flex items-center gap-3 sm:col-span-4">
        <Submit />
        {state.error ? (
          <p className="text-destructive text-[13px]" role="alert">
            {state.error}
          </p>
        ) : null}
        {state.ok && state.message ? (
          <p className="text-[13px] text-emerald-700 dark:text-emerald-400">{state.message}</p>
        ) : null}
      </div>
    </form>
  );
}
