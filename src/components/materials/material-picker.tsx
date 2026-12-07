"use client";

import { Check, ChevronsUpDown } from "lucide-react";
import { useMemo, useState } from "react";

import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { formatQty } from "@/lib/format";
import { cn } from "@/lib/utils";
import { matchesQuery, queryWords, searchText } from "@/modules/materials/search";

/**
 * STRUCTURAL, not `MaterialOption`. The store's list and the paper list are
 * two different queries with two different shapes, and both are pickable —
 * the picker should say what it needs rather than name one of them.
 */
export type PickableMaterial = {
  id: string;
  sku: string;
  name: string;
  typeName: string | null;
  categoryName: string | null;
  size: string | null;
  gsm: string | number | null;
  finish: string | null;
  unit: string;
  closingStock: string;
};

/**
 * Choosing one of four hundred materials by typing, not by scrolling.
 *
 * THE NATIVE DROPDOWN COULD NOT BE SEARCHED. A browser's <select> jumps on the
 * first characters of an option, and every option here starts with its SKU —
 * so "sbs 25x36" matched nothing and the only way to a paper was to scroll the
 * whole list. That is the one control the store touches on every receipt.
 *
 * MATCHING IS WORD BY WORD, IN ANY ORDER, across SKU, name, type, category,
 * size, GSM and finish. "sbs 25x36 325" and "325 sbs 36" both find
 * P-SBS-007 — the store thinks in dimensions and weights, and in whatever
 * order they come to mind, never in the order the name happens to be written.
 *
 * The list is capped while typing and says so. Four hundred rows in a popover
 * is slow on the phone the store actually uses, and a list nobody can read to
 * the end of is not a list — but a silent cap would hide the paper somebody
 * is looking for, so it is never silent.
 *
 * A SCOPE NARROWS WHAT IS LISTED WITHOUT NARROWING WHAT IS FINDABLE. Given
 * one, the picker opens on it — paper, 218 rows, not the whole store's 409 —
 * and typing still searches everything: matches outside the scope appear
 * below the others under a heading that says they are outside it. This is the
 * only shape that was acceptable for the GRN form, because more than half of
 * every receipt ever recorded is not paper (656 of 1,295 batches: ink,
 * chemical, adhesive, lamination). A scope that actually removed those rows
 * would make most of the store impossible to receive.
 *
 * Posts a hidden input, so the surrounding form submits exactly what the old
 * <select> did and no action or validation changed.
 */
const LIMIT = 60;

/**
 * Outside-the-scope matches are a reminder, not a list to browse: the point is
 * "the thing you typed is not paper, here it is" — so a handful, and the count
 * when there are more.
 */
const OUTSIDE_LIMIT = 8;

export function MaterialPicker({
  name,
  materials,
  value,
  onChange,
  id,
  label = "material",
  disabled,
  emptyLabel,
  scope,
}: {
  /** Field name to post. Omit for a picker that only drives other controls. */
  name?: string;
  materials: PickableMaterial[];
  value: string;
  onChange: (materialId: string) => void;
  id?: string;
  /** Used in the accessible name: "Material, line 2". */
  label?: string;
  disabled?: boolean;
  /**
   * Shown when nothing is chosen, and offered as the first row to go back to
   * — for a field where "none" is a real answer, like a design's usual paper
   * (O6). Omitted where a choice is required, so there is nothing to clear to.
   */
  emptyLabel?: string;
  /**
   * Which rows the picker opens on, and what to call them. Everything else
   * stays searchable and appears under its own heading while typing.
   *
   * MUST BE A STABLE OBJECT — a module-level constant, not one built in the
   * parent's render — because the row list is memoised against it.
   */
  scope?: { label: string; match: (m: PickableMaterial) => boolean };
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  /** Set by the toggle, and only when a scope was given. */
  const [showAll, setShowAll] = useState(false);

  const rows = useMemo(
    () =>
      materials.map((m) => ({
        m,
        text: searchText(m),
        inScope: scope ? scope.match(m) : true,
      })),
    [materials, scope],
  );

  const scoping = scope !== undefined && !showAll;

  const matches = useMemo(() => {
    const words = queryWords(query);
    if (words.length === 0) return rows;
    return rows.filter((r) => matchesQuery(r.text, words));
  }, [rows, query]);

  /** In the scope (or everything, unscoped) — the list proper. */
  const inside = scoping ? matches.filter((r) => r.inScope) : matches;

  /**
   * Outside it, and only once something is typed. With an empty box these
   * would be the rest of the store appended to the list, which is the thing
   * the scope exists to avoid.
   */
  const outside = scoping && query.trim() !== "" ? matches.filter((r) => !r.inScope) : [];

  const shown = inside.slice(0, LIMIT);
  const alsoShown = outside.slice(0, OUTSIDE_LIMIT);
  const scopeCount = useMemo(() => rows.filter((r) => r.inScope).length, [rows]);
  const chosen = materials.find((m) => m.id === value);

  /**
   * One row, used for both lists. Outside-the-scope rows carry their category,
   * because on a paper-first picker the useful fact about a match is which
   * part of the store it came from.
   */
  const row = (m: PickableMaterial, withCategory = false) => (
    <CommandItem
      key={m.id}
      value={m.id}
      onSelect={() => {
        onChange(m.id);
        setQuery("");
        setOpen(false);
      }}
      className="gap-2"
    >
      <Check className={cn("size-4 shrink-0", m.id === value ? "opacity-100" : "opacity-0")} />
      <span className="min-w-0 flex-1">
        <span className="block truncate">
          <span className="tabular-nums">{m.sku}</span> — {m.name}
        </span>
        <span className="text-muted-foreground block truncate text-[11px]">
          {withCategory && m.categoryName ? `${m.categoryName} · ` : ""}
          {m.typeName}
          {m.size ? ` · ${m.size}` : ""}
          {m.gsm ? ` · ${m.gsm} GSM` : ""}
        </span>
      </span>
      <span className="text-muted-foreground shrink-0 text-[11px] tabular-nums">
        {formatQty(m.closingStock)} {m.unit}
      </span>
    </CommandItem>
  );

  return (
    <>
      {name ? <input type="hidden" name={name} value={value} /> : null}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            id={id}
            disabled={disabled}
            aria-label={chosen ? `${label}: ${chosen.sku} ${chosen.name}` : `${label}, none chosen`}
            className={cn(
              "border-input bg-background flex h-9 w-full items-center justify-between gap-2 rounded-md border px-2 text-left text-[13px]",
              "focus-visible:ring-ring/50 focus-visible:ring-[3px] focus-visible:outline-none",
              "disabled:cursor-not-allowed disabled:opacity-50",
            )}
          >
            {chosen ? (
              <span className="truncate">
                <span className="tabular-nums">{chosen.sku}</span>
                <span className="text-muted-foreground"> — {chosen.name}</span>
              </span>
            ) : (
              <span className="text-muted-foreground">
                {emptyLabel ?? "Search by SKU, name, size or GSM…"}
              </span>
            )}
            <ChevronsUpDown className="text-muted-foreground size-4 shrink-0" />
          </button>
        </PopoverTrigger>

        {/* One width expression rather than a width with a min and a max: on a
            phone a min-width beats a max-width, which is how the first attempt
            at this ran off the side of the screen. At least 26rem so a paper's
            name is readable out of the GRN form's narrow table cell, as wide as
            the trigger where the trigger is wider, never wider than the screen. */}
        <PopoverContent
          align="start"
          className="w-[min(max(var(--radix-popover-trigger-width),26rem),calc(100vw-2rem))] p-0"
        >
          {/* shouldFilter off: the matching above is word-by-word across every
              field, which cmdk's own scoring does not do. */}
          <Command shouldFilter={false}>
            <CommandInput
              value={query}
              onValueChange={setQuery}
              placeholder="sbs 25x36 325 · duplex gray · nova nol"
            />
            {/* The scope toggle, above the list rather than beside the trigger:
                it changes what the list below is, and the counts are the
                argument for pressing it. */}
            {scope ? (
              <div className="flex items-center gap-1 border-b px-2 py-1.5">
                {(
                  [
                    [false, scope.label, scopeCount],
                    [true, "All materials", rows.length],
                  ] as const
                ).map(([all, label, n]) => (
                  <button
                    key={label}
                    type="button"
                    aria-pressed={showAll === all}
                    onClick={() => setShowAll(all)}
                    className={cn(
                      "flex items-baseline gap-1.5 rounded-md border px-2 py-1 text-[12px] transition-colors",
                      "focus-visible:ring-ring/50 focus-visible:ring-[3px] focus-visible:outline-none",
                      showAll === all
                        ? "border-primary bg-primary/10 text-primary font-medium"
                        : "hover:bg-muted/50 border-transparent",
                    )}
                  >
                    {label}
                    <span
                      className={cn(
                        "text-[11px] tabular-nums",
                        showAll === all ? "text-primary/70" : "text-muted-foreground",
                      )}
                    >
                      {n}
                    </span>
                  </button>
                ))}
              </div>
            ) : null}
            <CommandList>
              <CommandEmpty>
                {scoping
                  ? `Nothing matches “${query}” — not in ${scope!.label.toLowerCase()}, not anywhere else in the store. Try fewer words, or the SKU.`
                  : `Nothing matches “${query}”. Try fewer words, or the SKU.`}
              </CommandEmpty>
              {emptyLabel ? (
                <CommandItem
                  value="__none__"
                  onSelect={() => {
                    onChange("");
                    setQuery("");
                    setOpen(false);
                  }}
                  className="gap-2"
                >
                  <Check className={cn("size-4 shrink-0", value ? "opacity-0" : "opacity-100")} />
                  <span className="text-muted-foreground">{emptyLabel}</span>
                </CommandItem>
              ) : null}
              {shown.map(({ m }) => row(m))}
              {inside.length > LIMIT ? (
                <p className="text-muted-foreground px-3 py-2 text-[11px]">
                  {inside.length - LIMIT} more match. Add a word to narrow it.
                </p>
              ) : null}

              {/* Matches the scope excludes. Shown while typing so that asking
                  for ink on a paper-first picker finds ink instead of nothing
                  — the scope is about what is listed first, never about what
                  can be received. */}
              {alsoShown.length > 0 ? (
                <>
                  <p className="text-muted-foreground border-t px-3 pt-2 pb-1 text-[11px]">
                    {outside.length === 1 ? "1 match" : `${outside.length} matches`} outside{" "}
                    {scope!.label.toLowerCase()}
                    {outside.length > OUTSIDE_LIMIT ? `, showing ${OUTSIDE_LIMIT}` : ""}
                  </p>
                  {alsoShown.map(({ m }) => row(m, true))}
                </>
              ) : null}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </>
  );
}
