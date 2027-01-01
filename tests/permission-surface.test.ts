import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { RESOURCES, type Resource } from "@/auth/roles";
import { NOT_BUILT } from "@/modules/permissions/constants";

/**
 * The standing version of an audit run on 1 Jan 2027, after Utkarsh asked to
 * "check everything if something is broken or some things are clashing".
 *
 * These read SOURCE, not behaviour, and that is the honest description of
 * them: they cannot prove a screen works. What they can do is notice the two
 * shapes of mistake that this codebase has actually produced — a permission
 * nothing enforces, and a control wired to the wrong resource — neither of
 * which any behavioural test has ever caught, because nothing here renders a
 * component.
 */

const walk = (d: string, out: string[] = []): string[] => {
  for (const e of readdirSync(d)) {
    const p = join(d, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
};

const FILES = walk("src");
const read = (f: string) => readFileSync(f, "utf8");

function enforcedResources(): Set<string> {
  const found = new Set<string>();
  for (const f of FILES) {
    if (f.endsWith("src/auth/roles.ts")) continue;
    const s = read(f);
    for (const m of s.matchAll(/requireAccess\(\s*"([a-z_]+)"/g)) found.add(m[1]!);
    for (const m of s.matchAll(/assertCan\([^,]+,\s*"([a-z_]+)"/g)) found.add(m[1]!);
  }
  return found;
}

describe("every permission leads somewhere", () => {
  it("each resource is either enforced by a guard or declared unbuilt", () => {
    const enforced = enforcedResources();
    const unaccounted = RESOURCES.filter(
      (r) => !enforced.has(r) && !(NOT_BUILT as readonly string[]).includes(r),
    );
    /*
     * A resource nothing enforces is a row in the permissions panel that does
     * nothing when changed. Four of those existed on 1 Jan — the phase-5
     * money screens Busy owns. They are declared rather than deleted, because
     * deleting the grant would lose the record of who was meant to have it.
     */
    expect(unaccounted, `nothing enforces: ${unaccounted.join(", ")}`).toEqual([]);
  });

  it("the unbuilt list does not claim something that IS enforced", () => {
    const enforced = enforcedResources();
    const stale = (NOT_BUILT as readonly Resource[]).filter((r) => enforced.has(r));
    /* When the reports screen is finally built, this is the line that says so. */
    expect(stale, `built now, remove from NOT_BUILT: ${stale.join(", ")}`).toEqual([]);
  });

  it("names only real resources", () => {
    for (const r of NOT_BUILT) expect(RESOURCES).toContain(r);
  });
});

describe("permission checks read the request, not the defaults", () => {
  it("no screen asks by bare role", () => {
    /*
     * can(user.role, ...) answers from the code matrix and ignores anything an
     * administrator changed in the panel — a revocation that silently does not
     * apply. can(user, ...) carries the grants loaded for this request.
     */
    const offenders: string[] = [];
    for (const f of FILES) {
      if (f.endsWith("src/auth/roles.ts")) continue;
      const s = read(f);
      for (const m of s.matchAll(/\b(can|allowedResources)\(\s*(\w+)\.role\b/g)) {
        offenders.push(`${f}: ${m[0]}`);
      }
    }
    expect(offenders, offenders.join("\n")).toEqual([]);
  });
});

describe("the confirm dialog can still reach its form", () => {
  const source = read("src/components/ui/confirm-button.tsx");
  /* Prose explaining the bug mentions the bug. Check the code, not the
     comments that warn about it. */
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

  it("points its submit at the form by id", () => {
    /*
     * THE BUG THIS PINS. AlertDialog.Portal renders into document.body, so a
     * type="submit" inside it has no ancestor form and the browser ignores
     * every click. Fourteen guarded actions did nothing from 8 Dec 2026 to
     * 1 Jan 2027 — voiding a quotation, issuing one, recording a job-work
     * return, receiving material back from a vendor.
     */
    expect(code).toContain('type="submit"');
    expect(code).toMatch(/form=\{formId\}/);
  });

  it("reads the form's id as an attribute, never as a property", () => {
    /*
     * form.id does NOT give the id. A form exposes its named controls as its
     * own properties, and nearly every form here carries
     * <input type="hidden" name="id">, so form.id hands back that INPUT. The
     * first fix used the property and would have written
     * form="[object HTMLInputElement]" everywhere. TypeScript cannot see this:
     * HTMLFormElement.id is declared as a string.
     */
    expect(code).toContain('form.getAttribute("id")');
    expect(code).not.toMatch(/\bform\.id\b/);
  });
});
