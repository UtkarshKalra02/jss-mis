"use client";

import { useRef, useState } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { QuickAddPanel } from "@/components/ui/quick-add";
import { materialUnitEnum } from "@/db/schema/enums";
import { quickAddMaterialAction, type FormState } from "@/modules/materials/actions";
import type { CategoryOption, TypeOption } from "@/modules/materials/queries";

const selectClass =
  "border-input bg-background h-9 w-full rounded-md border px-2 text-[13px] focus-visible:ring-ring/50 focus-visible:ring-[3px] focus-visible:outline-none";

/**
 * Adds a material without abandoning a half-typed receipt or issue.
 *
 * ASKS FOR THE UNIT, and does not guess it. The SKU is built from the category
 * and type codes so those cannot be defaulted either. Everything else — size,
 * GSM, colour, finish, reorder levels — waits for the material's own screen,
 * because none of it stops the board at the gate being written down.
 */
export type NewMaterial = NonNullable<FormState["createdMaterial"]>;

export function QuickAddMaterial({
  categories,
  types,
  onAdded,
  onCancel,
}: {
  categories: CategoryOption[];
  types: TypeOption[];
  /**
   * The new material, shaped as the picker needs to render it — not just an id.
   * Handed over so the row is selectable before revalidation lands, instead of
   * showing blank, which looks exactly like the save having failed.
   */
  onAdded: (created: NewMaterial) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");

  /*
   * The panel's contract is id and label, which is all most masters need. The
   * row itself is caught here, where the action's own FormState is in scope and
   * typed, rather than widening that contract for one caller.
   */
  const created = useRef<NewMaterial | null>(null);
  const run = async (prev: FormState, formData: FormData): Promise<FormState> => {
    const result = await quickAddMaterialAction(prev, formData);
    created.current = result.createdMaterial ?? null;
    return result;
  };

  const liveCategories = categories.filter((c) => c.isActive);
  const liveTypes = types.filter((t) => t.isActive);

  return (
    <QuickAddPanel
      title="New material"
      action={run}
      onAdded={() => {
        setName("");
        if (created.current) onAdded(created.current);
      }}
      onCancel={onCancel}
      submitLabel="Add material"
      note="The SKU is built from the category and type. Size, GSM, colour, finish and reorder levels can be filled in later from the material's own screen."
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor="qam-name">
            What it is called <span className="text-destructive">*</span>
          </Label>
          <Input
            id="qam-name"
            name="name"
            required
            maxLength={200}
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Art Card 300 gsm"
          />
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="qam-unit">
            Counted in <span className="text-destructive">*</span>
          </Label>
          <select id="qam-unit" name="unit" required className={selectClass} defaultValue="">
            <option value="" disabled>
              Choose a unit…
            </option>
            {materialUnitEnum.enumValues.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="qam-category">
            Category <span className="text-destructive">*</span>
          </Label>
          <select
            id="qam-category"
            name="categoryId"
            required
            className={selectClass}
            defaultValue=""
          >
            <option value="" disabled>
              Choose a category…
            </option>
            {liveCategories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} — {c.name}
              </option>
            ))}
          </select>
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="qam-type">
            Type <span className="text-destructive">*</span>
          </Label>
          <select id="qam-type" name="typeId" required className={selectClass} defaultValue="">
            <option value="" disabled>
              Choose a type…
            </option>
            {liveTypes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.code} — {t.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* A unit that is wrong does not fail — it records 500 kilos as 500
          sheets — so it is said out loud rather than left to be discovered. */}
      <p className="text-muted-foreground text-[13px]">
        The unit decides what every later quantity means, so it is worth getting
        right now.
      </p>
    </QuickAddPanel>
  );
}
