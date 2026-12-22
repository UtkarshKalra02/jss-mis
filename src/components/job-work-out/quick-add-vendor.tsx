"use client";

import { useState } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { QuickAddPanel } from "@/components/ui/quick-add";
import { addVendorAction } from "@/modules/job-work-out/actions";

/**
 * Adds a job-work vendor from the consignment form itself.
 *
 * NO NEW ACTION. addVendorAction already validated and wrote a vendor for the
 * master screen; it only needed to hand the new row's id back, which the master
 * screen ignores. A second write path for the same table is how two sets of
 * rules start disagreeing about what a vendor is.
 *
 * A NAME IS ALL IT TAKES, because that is all the vendor master requires.
 * Phone is offered because the whole point of the register is chasing them.
 */
export function QuickAddVendor({
  onAdded,
  onCancel,
}: {
  onAdded: (id: string, label: string) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");

  return (
    <QuickAddPanel
      title="New vendor"
      action={addVendorAction}
      onAdded={(id, label) => {
        setName("");
        onAdded(id, label);
      }}
      onCancel={onCancel}
      submitLabel="Add vendor"
      note="Contact name and remarks can be added later from the vendor list."
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor="qav-name">
            Their name <span className="text-destructive">*</span>
          </Label>
          <Input
            id="qav-name"
            name="name"
            required
            minLength={2}
            maxLength={120}
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Shree Lamination"
          />
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="qav-phone">Phone</Label>
          <Input id="qav-phone" name="phone" maxLength={40} placeholder="optional" />
        </div>
      </div>
    </QuickAddPanel>
  );
}
