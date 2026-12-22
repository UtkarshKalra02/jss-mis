"use client";

import { useState } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { QuickAddPanel } from "@/components/ui/quick-add";
import { quickAddPartyAction } from "@/modules/job-work-in/actions";

/**
 * Adds a job-work party without leaving the arrival form.
 *
 * It asks for a NAME. Phone and payment terms are offered because a clerk
 * usually has both to hand, and terms decide when the dues screen starts
 * chasing; both are optional and terms defaults to 30 days. The code is
 * allocated, not typed.
 *
 * The plumbing lives in QuickAddPanel now — this is only the judgement about
 * which fields a party cannot sensibly exist without.
 */
export function QuickAddParty({
  onAdded,
  onCancel,
}: {
  onAdded: (id: string, label: string) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");

  return (
    <QuickAddPanel
      title="New party"
      action={quickAddPartyAction}
      onAdded={(id, label) => {
        setName("");
        onAdded(id, label);
      }}
      onCancel={onCancel}
      submitLabel="Add party"
      note="A code is allotted automatically. GSTIN, address and the rest can be filled in later from the party's own screen — this only needs enough to record the material."
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="grid gap-1.5">
          <Label htmlFor="qap-name">
            Their name <span className="text-destructive">*</span>
          </Label>
          <Input
            id="qap-name"
            name="name"
            required
            maxLength={200}
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Shree Packaging"
          />
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="qap-phone">Phone</Label>
          <Input id="qap-phone" name="contactPhone" maxLength={40} placeholder="optional" />
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="qap-terms">Pays in (days)</Label>
          <Input
            id="qap-terms"
            name="paymentTermsDays"
            inputMode="numeric"
            defaultValue="30"
            maxLength={3}
          />
        </div>
      </div>
    </QuickAddPanel>
  );
}
