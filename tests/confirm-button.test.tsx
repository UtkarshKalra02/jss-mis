// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ConfirmButton } from "@/components/ui/confirm-button";

/**
 * THE TEST THAT SHOULD HAVE EXISTED ON 8 DEC 2026.
 *
 * ConfirmButton guards fourteen controls — voiding and issuing a quotation,
 * voiding a challan, recording a job-work return, receiving material back from
 * a vendor, retiring a design, removing a tool, and more. From 8 Dec to 1 Jan
 * every one of them did nothing at all when clicked, and 1,362 passing tests
 * said nothing, because until now nothing in this suite rendered a component.
 * Utkarsh found it by trying to void a quotation.
 *
 * The cause: the dialog's submit button is rendered through
 * AlertDialog.Portal, which puts it in document.body. A submit button's form
 * owner is its nearest ANCESTOR form element — portalled out, it had none, so
 * the browser ignored the click.
 *
 * These tests run in jsdom, which is not a real browser. What they CAN check
 * is the thing that was wrong: that the button ends up outside the form and
 * submits it anyway.
 */

afterEach(cleanup);

function Harness({ action, formId }: { action: (fd: FormData) => void; formId?: string }) {
  return (
    <form action={action} id={formId}>
      {/* Nearly every form in this app carries one of these, and it is the
          reason form.id cannot be used to find the form — see below. */}
      <input type="hidden" name="id" value="q1" />
      <ConfirmButton
        label="Void"
        confirmLabel="Void it"
        title="Void this quotation?"
        description="It stops appearing in the register."
      />
    </form>
  );
}

async function openDialog() {
  await userEvent.click(screen.getByRole("button", { name: "Void" }));
  return screen.getByRole("button", { name: "Void it" });
}

describe("the confirmation dialog", () => {
  it("runs the form's action when confirmed", async () => {
    const action = vi.fn();
    render(<Harness action={action} />);

    expect(action).not.toHaveBeenCalled();
    const confirm = await openDialog();
    await userEvent.click(confirm);

    /* The whole bug, in one assertion. */
    expect(action).toHaveBeenCalledTimes(1);
  });

  it("carries the hidden fields with it", async () => {
    const action = vi.fn();
    render(<Harness action={action} />);
    await userEvent.click(await openDialog());

    const fd = action.mock.calls[0]![0] as FormData;
    /* Without the id, the action has nothing to void. */
    expect(fd.get("id")).toBe("q1");
  });

  it("does nothing until it is confirmed", async () => {
    const action = vi.fn();
    render(<Harness action={action} />);
    await userEvent.click(screen.getByRole("button", { name: "Void" }));
    expect(action).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(action).not.toHaveBeenCalled();
  });
});

describe("how it reaches the form", () => {
  it("is genuinely outside the form, and submits it anyway", async () => {
    const action = vi.fn();
    const { container } = render(<Harness action={action} />);
    const confirm = await openDialog();
    const form = container.querySelector("form")!;

    /*
     * If this ever starts failing because the button IS inside the form, the
     * portal has gone and the form attribute is no longer load-bearing — but
     * the test above still proves the click works, which is what matters.
     */
    expect(form.contains(confirm)).toBe(false);
    expect(confirm.getAttribute("form")).toBe(form.getAttribute("id"));
  });

  it("points at an id that really resolves back to the form", async () => {
    /*
     * THE BUG IN THE FIRST FIX, AND WHAT THIS TEST CAN AND CANNOT SEE.
     *
     * In a REAL browser a form exposes its named controls as its own
     * properties, so on a form containing <input name="id"> — which nearly
     * every form in this app has — `form.id` returns that INPUT ELEMENT
     * rather than the id string. The first fix read the property and would
     * have written form="[object HTMLInputElement]" on every screen: the same
     * silence in a new coat. TypeScript cannot see it, because
     * HTMLFormElement.id is declared as a string.
     *
     * JSDOM DOES NOT REPRODUCE THAT SHADOWING. It was measured here on 1 Jan
     * 2027: with the hidden input present, jsdom still returns a string from
     * form.id. So this file CANNOT catch that mistake, and a green run here
     * is not evidence against it. What caught it was a probe in a real
     * browser, and what guards it now is the source-level check in
     * tests/permission-surface.test.ts that forbids reading form.id at all.
     *
     * What this test does check is the part jsdom models correctly: whatever
     * id is used, it resolves back to this form and is not a stringified
     * object.
     */
    const action = vi.fn();
    const { container } = render(<Harness action={action} />);
    const confirm = await openDialog();
    const form = container.querySelector("form")!;

    const attr = confirm.getAttribute("form");
    expect(attr).toBeTruthy();
    expect(attr).not.toContain("[object");
    expect(document.getElementById(attr!)).toBe(form);
  });

  it("keeps an id the form already had", async () => {
    const action = vi.fn();
    const { container } = render(<Harness action={action} formId="given-by-the-page" />);
    const confirm = await openDialog();

    expect(container.querySelector("form")!.getAttribute("id")).toBe("given-by-the-page");
    expect(confirm.getAttribute("form")).toBe("given-by-the-page");
  });

  it("gives two dialogs on one page two different forms", async () => {
    const a = vi.fn();
    const b = vi.fn();
    render(
      <div>
        <Harness action={a} />
        <Harness action={b} />
      </div>,
    );

    const triggers = screen.getAllByRole("button", { name: "Void" });
    await userEvent.click(triggers[1]!);
    await userEvent.click(screen.getByRole("button", { name: "Void it" }));

    /* A shared or guessed id would fire the wrong row's action — on a register
       of fifty challans, that is the wrong challan voided. */
    expect(b).toHaveBeenCalledTimes(1);
    expect(a).not.toHaveBeenCalled();
  });
});
