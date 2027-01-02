# Backlog

Requirements captured from Utkarsh that are not yet built, recorded here so they survive
between working sessions. When something here is built, it moves into
[`DECISIONS.md`](DECISIONS.md) as a decision with a code, and the entry below is struck
out rather than deleted — the requirement is the thing the decision has to answer to.

---

## ~~Excel/CSV importer (Phase 2)~~ — BUILT

Captured verbatim, 18 Aug 2026. Built in chunk 10; see decisions F28–F31 in
[`DECISIONS.md`](DECISIONS.md). The requirement is kept in full below, struck through in the
heading rather than deleted, because it is what the decisions answer to.

**One line of it was amended on 25 Aug 2026 and no longer describes what is built.** The
"unmatched names are REJECTED — never auto-create" validation was refusing whole files over
"NATUREEXPERT AYURVEDIC PVT LTD" versus "Natureexpert Ayurvedic". Matching is now tolerant,
creation is allowed where nothing on file resembles the name, and a name that resembles one
goes to a per-row decision instead of being refused. The original wording is left in place
below, because the amendment is only legible against what it replaced. See **F32**.

> Purpose: bulk entry of ~40 historical completed jobs from paper books,
> and later batch catch-up by a data-entry person. NOT the primary entry
> path — the forms are.
>
> Build as a SCREEN, not a CLI script. A non-technical person will use it.
>
> - Downloadable .xlsx template: exact columns needed, one example row,
>   locked header row.
> - One row = one job: client name, PO no, PO date, item name, ordered qty,
>   rate, committed date (may be blank), dispatch date, dispatched qty,
>   challan no.
> - Upload -> parse -> VALIDATION PREVIEW SCREEN before anything is
>   written. Row-by-row status: OK / warning / error, with the specific
>   reason per row.
> - Errors block that row only, never the whole file. Show a count summary.
> - Validations: client exists (unmatched names are REJECTED with an
>   offer to create — never auto-create), dates parse as DD/MM/YYYY,
>   qty is a positive integer, dispatched qty <= ordered qty, duplicate
>   detection on client + PO no + item name.
> - On confirm: creates purchase_order, po_item, dispatch, dispatch_line
>   and stage_events in ONE transaction.
> - Every row attributed to the logged-in user in audit_log, plus an
>   import_batch_id so a bad batch can be identified and reversed.
> - Blank committed_date is allowed and flagged — those jobs count toward
>   lead time but are EXCLUDED from OTD.
> - "Import History" list: batch, date, user, rows imported, undo action.
>
> Historical rows get a MINIMAL stage history, not a full invented one:
> PO_RECEIVED at po_date, DISPATCHED at dispatch_date. Nothing in between.
> Do not fabricate intermediate stages.
>
> Dedupe key on re-run: client + PO no + item name. Match = skip with a
> warning, never overwrite.

### Consequences that fall out of the above

These are not new requirements. They are what the requirements force, written down so
they are not rediscovered mid-build.

**`committed_date` becomes nullable.** Settled as decision F8: the column becomes
nullable, the PO capture form keeps requiring it with no exceptions, the importer is the
only path allowed to write null, `v_otd` excludes those rows entirely, and every screen
renders them as "Historical — no commitment recorded" rather than as a blank cell. Spec
section 10 was amended to match. This is the one place Phase 2 relaxes a non-negotiable,
and it is a deliberate, narrow exception rather than a drift.

**Undo cannot delete stage events.** `stage_event` is append-only, enforced by a database
trigger, so reversing a batch cannot remove the events it wrote. Undo therefore
soft-deletes the `po_item` rows, which removes them from `v_po_item_status` and every view
built on it — the events remain in the table, attached to rows nothing displays. That is
the correct outcome rather than a workaround: the history of what was entered and then
withdrawn is exactly what an audit trail is for.

**A new dependency is needed to write .xlsx.** The template has a locked header row, which
means generating a real workbook, not a CSV with a different extension. The stack is fixed
but says nothing about file parsing; this needs explicit approval before it is added.


---

## ~~Delegation module (BMP Week 9)~~ — BUILT

Captured 25 Aug 2026. Built the same day; see decisions **G1–G9** in
[`DECISIONS.md`](DECISIONS.md). The first module in the system that the v1 spec does not
describe at all — it comes from the Business Mastery Program and is orthogonal to the six
build phases rather than jumping ahead of them.

> A weekly accountability layer for ONE-TIME tasks. It is NOT a to-do list and
> NOT for recurring work.
>
> - `delegation_task`: assigned_to, assigned_by, task, level L2/L3/L4,
>   date_given, expected_date (NOT NULL — a task without a date is not
>   delegated), status, completed_at, blocker_note.
> - DELIBERATELY NO recurrence field. Recurring work belongs on a checklist.
> - Derived, never stored: days_late, is_overdue, and a per-person scorecard.
> - My Tasks: the assignee may ONLY change status, completed_at and
>   blocker_note. Done requires completed_at; Blocked requires blocker_note.
>   Enforced server-side, not just in the form.
> - Delegate: task text and expected_date editable ONLY by assigned_by or
>   ADMIN. The assignee cannot move their own goalposts.
> - Scorecard: the Executive Meeting screen. Large, legible, no interaction.
> - Dashboard card: "You have N overdue tasks".
> - Reassignment must leave an audit trail showing both people. Scores must not
>   be launderable by moving a late task.
> - Roles: everyone gets My Tasks. ADMIN delegates to anyone, non-admins only
>   to themselves. Scorecard = ADMIN and OWNER.

### Two holes the requirement did not cover

Not new requirements — things the requirements force, found while building and settled
rather than left.

**Cancelling was a laundering route.** The assignee may change `status`, and `Cancelled` is
a status. Excluding cancelled tasks from the score would then let anybody cancel what they
were about to miss and reach 100%; including them would punish somebody for work genuinely
withdrawn from them. Resolved as G3: only the delegator or ADMIN may cancel, and cancelled
tasks are then safely excluded. The two halves only hold together.

**The OWNER conflict was real and is now a documented exception to B2, not a softening of
it.** Decision G2: OWNER may UPDATE `status`, `completed_at` and `blocker_note` on
`delegation_task` rows already assigned to him, and nothing else anywhere. A second account
was rejected as the *wider* grant despite looking safer. Eleven tests, eight negative, pin
the boundary.

---

## ~~Removing a record 404s the screen it was removed from~~ — FIXED TWICE

Found 25 Aug 2026 while fixing the same bug in Delegation (decision G11). **Fixed on 2 Sep
2026, on FOUR screens rather than three** — a fourth instance turned up when the bug was
reported from use.

`/clients/[id]`, `/designs/[id]`, `/admin/users/[id]` and
`/purchase-orders/[id]/items/[itemId]` each call `notFound()` when their record is missing,
and each had a Remove button whose action soft-deleted the record and returned `ok()` with
no redirect. The record then left the query the page reads, so the confirmation for
removing something was a 404.

**The fourth one was not in this list and is worth noting**, because it is why "three
screens" was the wrong count: `removePoItemAction` is reachable from the PO item's own
detail page, not only from the order. Removing an item while standing on
`/purchase-orders/[id]/items/[itemId]` had exactly the same failure, and nobody had walked
that path. The lesson is that the audit for this bug is "which actions soft-delete a row
that some page reads by id", not "which detail screens have a Remove button".

Cancelling deliberately does NOT redirect anywhere. A cancelled item, PO or challan is
still there and still worth looking at; only removal makes the page unreadable.

**The 2 Sep fix did not work, and the bug was reported again on 3 Sep.** Returning a
destination for a `useEffect` to push to loses a race against the server action's own
re-render of the current route — the page calls `notFound()` and React commits that before
the effect runs. The real fix is a server `redirect()` with `unstable_rethrow` in the
catch, applied to all eight remove actions. See **J13**, which supersedes G11's prescription
while keeping its diagnosis.

The fix is the one already applied in `src/modules/delegation/actions.ts`: return
`ok(message, "/clients")` from the delete action and push to it from the control component,
following the `redirectTo` convention the design, PO and dispatch forms already use. Do NOT
call next/navigation's `redirect()` inside the action — it works by throwing and every one
of these actions has a try/catch that would report the successful removal as a failure.

Left out of the delegation fix on purpose at the time: three more screens in a bugfix
commit was a bigger review than the bug deserved, and none of them was new. That judgement
turned out to cost a real 404 in use, which is the argument for taking the whole class next
time rather than the instance in front of you.

---

## ~~Press run grouping (ganged jobs)~~ — BUILT

Captured 26 Aug 2026, built the same day; see decisions **H1–H7** in
[`DECISIONS.md`](DECISIONS.md).

> Roughly 3-8 jobs a month are "ganged" — items from DIFFERENT clients printed
> together on one plate to fill a sheet. Today the system cannot represent this
> at all, so the item tracker implies each ran standalone, which is false.
>
> Does NOT reverse the one-item-per-job-card rule. job_card.po_item_id stays
> exactly as it is. Ganging is a grouping ABOVE job cards, not a loosening
> below them.
>
> - press_run: run_no (FY series, prefix PR), run_date, machine (free text),
>   notes. job_card gets a NULLABLE press_run_id.
> - Deliberately out of scope: cost splitting, shared scheduling/capacity, and
>   any constraint that ganged cards share a stage or move together.
> - Screens: "Add to press run" from the job card; a press run detail view
>   where cross-client is normal and must not warn; a "Ganged with 2 others"
>   badge in the Item Tracker.
> - No sidebar entry, no list screen, no reports.
> - ADMIN and PLANNER create and edit; everyone with the Item Tracker sees the
>   badge.

### What is still blocked

**The feature is inert until Phase 4.** Nothing in the application creates a job card —
every reference to `job_card` is a read, and `getItemJobCards` says so itself. So there is
nothing to gang yet. The schema, the run screen, the badge and the actions are all built and
tested; they light up when the Phase 4 planning board starts creating job cards.

Because there is no job card screen, "Add to press run" was placed in the Item Tracker's job
cards panel (decision H6). When the planning board arrives, it should call the same server
actions in `src/modules/press-runs/actions.ts` rather than growing its own.

---

## ~~Tooling register~~ (now "Job Kitting") — BUILT

Captured 27 Aug 2026, built the same day; see decisions **I1–I9** in
[`DECISIONS.md`](DECISIONS.md).

> Tracks the physical tooling the factory owns. Punit (ORDER_DESK) owns it.
>
> - Four types in ONE table with a discriminator: PLATE, FOIL_BLOCK, DIE,
>   EMBOSS_BLOCK. Not four near-identical tables.
> - tool_no from the FY series, prefix per type (PLT, FBL, DIE, EMB).
>   location NOT NULL and prominent everywhere — the most-used field.
>   replaces_tool_id for old/new versions of the same tooling.
> - Migrate design.die_id / plate_id / die_status / plate_status into tooling,
>   then DROP them. Do not leave both. Migration has a dry-run.
> - Screens: searchable/filterable register, add/edit, detail with the
>   replacement chain, and the tooling attached to a design on the design
>   screen.
> - NO issue/return workflow. Status is set manually.
> - ORDER_DESK and ADMIN write. Everyone else read-only. FLOOR gets read-only
>   search on mobile.

### Still to run against production

The design-column migration is a **three-step sequence** and the steps are not
interchangeable (I7):

```bash
npm run db:migrate                              # 0014, 0015 — create tooling
DOTENV_CONFIG_PATH=.env.production.local npm run migrate:tooling          # dry run
DOTENV_CONFIG_PATH=.env.production.local npm run migrate:tooling -- --apply
npm run db:migrate                              # 0016 — drop the four columns
```

Migration 0016 refuses to run until the script has been applied, so a plain `db:migrate`
cannot drop the data early. Verified in both directions against a real database.

Every migrated row lands with `location = "Not recorded — please update"`. Search the
register for that phrase and fill them in from the shelf — until that is done, the register
knows what tooling exists but not where any of it is.

### Known limit, deliberately not built

A tool belongs to at most ONE design (`design_id` is a single nullable FK, as specified).
Tooling genuinely shared between designs cannot be expressed and would need a junction
table. The detail screen therefore shows one design where the requirement said "which
designs use it".


---

## ~~Job planning board (Phase 4)~~ — BUILT, then rebuilt

Built 14 Sep 2026 around job cards (decisions **L1–L5**); rebuilt 15 Sep 2026 around
items after Utkarsh's correction (decisions **M1–M4**) in [`DECISIONS.md`](DECISIONS.md).

Spec 6.6, planning **PO items** onto days at a chosen station, in a re-orderable queue,
with a hand-picked dispatch list per day, the printed daily floor plan in English or
Hindi, and today's dispatch on the dashboard read against the challans.

### Left open, deliberately

- **Hindi stage names are blank** until typed on Admin › Stages (L3), and the sheet's
  column headings are unverified translations in `src/modules/planning/floor-plan.ts`.
  Both are one edit away once somebody on the floor has read a Hindi sheet.
- **Drag to reorder.** The queue is moved with buttons (up / down / first). Drag-and-drop
  is a nicer gesture and a heavier dependency; add it if the buttons grate after a week of
  real meetings.
- **Push to a chosen day.** "Next day →" is the one push offered. A date picker per line
  is straightforward if the meeting often skips a day.
- **Capacity per machine.** "Komori: 3 jobs · 18,000 sheets tomorrow" would make
  overbooking visible. The data is on the plan lines already; it is a header, not a
  feature.
- **Readiness on the board.** The card's kitting ticks (paper / plates / colour) are not
  shown on the left panel yet; when the real kitting gate is built it belongs there.
- **ACCOUNTS does not get the board.** Pradeep raises cards (K11) but `job_planning` was
  left on the matrix as it stood (L1). One line to widen.

---

## Items before their PO — two edges left open

Captured 18 Sep 2026 with section N of DECISIONS.md.

- **A "repeat of" link that survives.** The new row carries "Repeat of ITM-…" in its
  remarks and shares the source item's design, and that is the whole of the connection.
  Editing the remark loses it; an item with no design has only the remark. A
  `repeat_of_po_item_id` column would make it a fact, and would earn itself the day
  somebody asks "how many lots of this have we run for them" — nobody has asked yet.
- **Moving several items onto one PO in one go.** The move is per item, from the item's
  page. A client whose late PO covers five items added on five days does it five times.
  A picker on the PO page — "add existing items of this client" — is the obvious next
  shape if that becomes the common case rather than the rare one.

## The kitting gate — NOT BUILT, and not what "Job Kitting" is

Captured 2 Sep 2026, alongside the rename recorded as **I10** in
[`DECISIONS.md`](DECISIONS.md). Written down the same day the register was renamed,
precisely because the shared word is what would otherwise get this ticked off as done.

The Business Mastery Program's **kitting gate** is a readiness check run against ONE JOB
before it starts:

> Are material, plate, die and artwork all ready? If any one of them is not, the job does
> not go to the floor.

That is a checklist tied to a `job_card` — answered once per job, on a specific day, with
a go/no-go outcome. It is **not** the register now labelled Job Kitting, which is a
permanent inventory of physical tooling answering "where is the die kept". The two share a
word and nothing else.

Not built, and not to be built as a side effect of anything else. When it is built it
should be:

- a checklist against `job_card`, not against `tooling` and not against `po_item`;
- capable of blocking or warning at release (J1), which is the only point in the system
  where a job is declared ready to go to the floor;
- honest about material, which the system cannot see at all today — see the IMS entry
  below. A gate that ticks "material ready" from nothing but somebody's say-so is a gate
  in name only, and the register cannot supply that half of the answer.

---

## ~~IMS — inventory management, board / ink / foil stock~~ — BUILT

Built 19 Sep 2026 as the store (section O of DECISIONS.md), from the factory's own IMS
sheet, with the job-linked issue the entry below said was the precondition: paper is chosen
on the job card from stock and issued against the card. The argument below still holds and
is why the card's page offers the issue pre-filled rather than leaving the count to drift.

### Left open, deliberately

- **`material.average_daily_consumption` and `material.max_level`** are superseded by the
  view (P2) and read by nothing. Dropping them is a deploy-first migration.
- **Vendors** (`Dealer-Details`: three rows with phone numbers, and GRN vendor names typed
  four ways) are free text on the GRN. A vendor master is small and obvious once ordering
  is ever built; not before.
- **Job references are names, not links.** `job_ref` on batches and issues is the ledger's
  own free text. Matching it to a PO item or job card is a lookup that would earn itself
  when the store starts issuing against cards rather than names.
- **A press run has no material.** The run owns the sheet for ganged cards (J15) and its
  paper band is free text; `material_id` is on `job_card` only. Adding it to `press_run`
  is small when ganged jobs start being issued from the store.
- **`design.gsm` and `design.paper_type`** stay beside `design.material_id` (O6). Dropping
  them is a deploy-first migration once every live design that needs one is linked.
- **Exhausted batches and movement history before 19 Sep 2026** live in the sheet, not
  the database (O7). If anyone needs them queryable, the importer's shape extends to the
  Paper Batch Issues and Stock Adjustments tabs.
- **P-DUP-995, 720 sheets of Duplex 31.5x41.5 250Gsm Gray Back**: in the sheet's GRN and
  batch tabs, never in the ledger, so the sheet's own closing stock does not count it (P1).
  The material row exists with no stock. If the paper is real, receive it.
- **Vendor ordering.** The list flags what needs ordering; there is no purchase order to a
  vendor, so in-transit stays a typed figure.
- **The importer retires a person's adjustments without naming them.** A re-run
  soft-deletes the batches it wrote earlier and everything against them. Issues a person
  entered against one are counted and printed (`humanIssuesRetired`); adjustments are
  folded into `retiredAdjustments` with the importer's own. On 21 Sep 2026 the production
  replay retired `MA-2026-0001` (−8 Kg on I-PAN-257, entered by hand) this way, and it was
  only noticed by reading the log afterwards. The importer should list them the way it
  lists issues.

Captured 2 Sep 2026, verbatim:

> IMS (inventory management — board, ink, foil stock) is a future need. Out of scope until
> the costing engine and the real kitting gate exist, since IMS without job-linked material
> issue just becomes another unmaintained stock count.

Spec section 1 already puts "Inventory / material stock" out of scope for v1, so this is
not a new exclusion — it is the reason the exclusion should hold, recorded so that the next
person to want a stock screen finds the argument rather than re-running it.

The dependency is the load-bearing part. A stock count that nothing decrements is a number
that is right on the day it is typed and wrong every day after, and it looks exactly as
authoritative on both — the same failure mode I5 refused for tooling issue/return, and A2
flagged for the unmeasured stage targets.

---

## Component tests — the layer that currently has none

Captured 3 Sep 2026, after two defects on Stage Update (J17).

Server actions are tested against the real Neon database, and the rules most likely to be
argued about are pure functions with fast tests of their own (F25, H8, E14). Between them
sits the client component — the DOM wiring that decides which button submits which form and
what a click does to the selection — and it has no test at all. Both Stage Update defects
lived there, in code whose logic on either side was correct, and both were visible only by
opening the screen.

What is missing is a component-test stack: `jsdom` plus `@testing-library/react`, and a
second vitest project so the DOM tests are not slowed by the database ones (the current
config runs `fileParallelism: false` against a shared database, which is right for the
tests it has and wrong for these).

The two tests that would have caught J17 are worth writing first, as the shape of what
follows:

- tick two rows, choose a stage from ONE row's picker, and assert two `poItemId` fields
  leave the form — not one;
- select a backward move, click through the confirmation, and assert the action is called.

Not built here, because adding a test stack is a decision about how the project is
maintained rather than part of fixing a bug, and it should be taken deliberately.


## Making the order data true (N5, and what follows)

The imported delivery figures are approximate: deliveries that physically went out together
were recorded against whichever item came to hand, so some items read negative pending
(more sent than ordered) and their twins read a pending that was in fact already delivered.
`/items/by-name` is the pass that sizes this. What it finds decides the rest, and none of
the following is built:

- **An order-side adjustment**, the twin of `material_adjustment`: a signed, dated, reasoned
  row against a PO item saying what was delivered before or outside the system. Pending
  stays computed (`ordered − dispatched + adjustments`), so non-negotiable 2 holds. This is
  what turns reconstructing a year of challans into an afternoon. **Decide before building:**
  an item settled by adjustment was not delivered on a date, so it should be excluded from
  `v_otd` the way F8 excludes items with no committed date — never quietly counted on time.
- **Oldest-committed-date-first dispatch.** Two orders of one product are fungible, so a
  delivery should fill the earliest promise first and spill into the next — the rule the
  store already uses for issuing from batches. Would make the commonest recording mistake
  the default correct behaviour, and gives every lumped historical delivery one defensible
  split instead of a judgement call per item.
- **The item index.** `design` already is this — a design is client plus job name, everything
  else optional — and `po_item.design_id` already links them; nothing uses it (J24). Pointing
  items at designs makes the rollup exact rather than name-matched, and the design order book
  (P7) becomes the pending-by-item screen with no new code. Needs a backfill from the pass
  above, the design picker made required on PO capture, and probably relabelling "Designs"
  to "Items" or "Products" in the nav the way `tooling` is labelled "Job Kitting" (I10).


## "I need it more like an ERP system" — SCOPE SET 6 Oct, order still open

Stated by Utkarsh on 5 Oct 2026, verbatim: *"Also I need it more like an ERP system."*
Recorded here undecided, because the word covers several different pieces of work and
which of them he wants changes the build order for the next three months.

### Amended 6 Oct 2026 — the scope is now a module map

Utkarsh answered the first of the three questions below by handing over a module-by-module
table of the whole system and saying *"this is the full ERP System we are trying to make."*
So the answer is **everything the factory does in one place**, not just closing the money
loop — with HR and payroll explicitly excluded ("nothing about OTD needs it"), and costing
explicitly included rather than deferred. GST, e-way bills and HSN were not mentioned
either way; Busy stays the book of record until he says otherwise.

The table named two gaps this entry did not have: a **product master** (which `design`
already half-is) and a **bill of materials** — the recipe per product, from which material
planning, purchasing and costing all fall out. He called BOM the most important gap. That
is consistent with what this entry already said about purchasing being the biggest hole;
BOM is the thing one step upstream of it, and it is also the precondition for an MRP that
can say what to buy for accepted orders rather than what is low on the shelf.

**Four of the table's "missing" readings are out of date against the code**, and are
recorded here so they are not rebuilt:

- `po_item.design_id` is **no longer unused**. The job card reads it for tooling and for
  the fabrication block (J24), the item detail screen links through it, and the PO capture
  form has a design picker per row. What is still true is that the picker is *optional*, so
  the link is sparse — which is the real work, and it is already written up under "Making
  the order data true" above.
- The job card **does** capture output and wastage — `job_card.final_qty` and
  `wastage_qty`, entered on the execution form. **Rejection** is the part genuinely not
  modelled.
- The challan **does** carry transporter, vehicle number and e-way bill number, as free
  text. What is missing is a transporter master and an LR number, not the capture.
- `client.credit_limit` is captured and displayed on the client screen. Correct that
  nothing *enforces* it; it is a number on a page, not a check.

Everything else in the table matches what is here.

### Still open, and these are what decide the next three months

Setting the scope does not set the order, and the working agreement says phases ship
strictly in order. Purchasing, BOM and MRP are in none of the six phases.

- ~~Does **Phase 5 (invoice, receipt, AR)** still go first, or does **BOM → purchasing**
  displace it?~~ **Answered 6 Oct by R1 — Phase 5 is out, so BOM → purchasing is the next
  build, after the order data is true.** Phase 6 (reports) is now the only phase left in
  the spec's sequence, and it is no longer blocked by Phase 5.
- The order data is still wrong (see the entry above). Cost per job, profit per client and
  outstanding are all computed off the same items. That makes fixing it the precondition
  for all of this, not a parallel track — unchanged by the wider scope.


What the system is today is **one of the three loops an ERP has**, most of the way done:

| Loop | What it is | State |
|---|---|---|
| Order to cash | enquiry → PO → make → dispatch → invoice → money in | Built to dispatch. **Invoice, receipt and AR stop here by decision R1 — Busy keeps the money.** |
| Procure to pay | need → supplier PO → goods in → vendor bill → money out | **Barely started.** `grn` records goods arriving and `grn.vendor` is free text. No supplier master, no purchase order to a supplier. The **bill and the payable are out of scope** (R1); everything up to goods in is not. |
| Plan to produce | plan → job card → stages → output, at a known cost | Planned and tracked. Cost and efficiency are not measured at all. |

### The gaps that would make it an ERP rather than an order tracker

Ordered by how much each one adds against what it costs to build. None is built.

1. ~~**Phase 5 — the money in.** Invoice, receipt, allocation, AR ledger, ageing. Tables
   and `v_ar_ageing` already exist; only the screens are missing. This is the single
   thing that turns a tracker into an ERP, and it is already specified and sequenced.~~
   **Dropped 6 Oct 2026 — see R1.** "The money is tracked on Busy." The tables stay in
   place, unused. The argument above was wrong about one thing and it is worth keeping
   visible: closing the money loop turns a tracker into an ERP only if the money is not
   already closed somewhere else. Here it is.
2. **Purchasing — up to goods in, and no further.** A supplier master (replacing
   `grn.vendor` as text), a purchase order to a supplier, and receipt against that PO. The
   store already computes reorder levels (P2), so the trigger for "what to buy" exists;
   nothing downstream of it does. **This is the biggest true ERP hole.** The vendor bill
   and the payable are out of scope (R1) — a supplier PO is a dated commitment, which is an
   operations question; the bill is a posting, which is Busy's.
3. **Job costing.** Out of scope in v1 by decision — "Costing exists as a stage, not a
   calculation" (spec §1). It was going to become cheap after 1 and 2, because the inputs
   would all exist by then: paper issued against the card (O3), purchase prices from the
   vendor bill, and invoice value. **R1 removes two of those three**, so costing here can
   be quantity-accurate (paper eaten, paper wasted) and becomes money only if a rate is
   captured on the material or the supplier PO, or read out of Busy. Decide that when
   costing is wanted; do not assume it falls out of BOM.
4. **Outsourced work.** Lamination, foiling and pasting go out of the building. They are
   stages today, so the system knows a job is "at lamination" but not that it is at a
   named vendor, when it has to come back, or what it cost. This is both a costing input
   and the commonest cause of a missed committed date.
5. **Rejections and rework.** Not modelled anywhere. A short delivery from a rejected lot
   currently reads as the same thing as a short delivery from under-printing.
6. **Approvals.** No approval step on a quotation, a price, or a client credit limit.

### Named here so they are not assumed in

- **Machine time, makeready and wastage.** Spec §1 excludes these and gives the reason:
  no process timestamps are captured, so the system *cannot* produce utilisation or
  wastage. Making it able to is not a screen — it is a device on the floor and an
  operator entering data every run. Decide that as its own question, not as part of "ERP".
- **GST returns, e-way bills, HSN.** Busy is the book of record for accounts (spec header)
  and does this. Duplicating it buys reconciliation work, not capability.
- **HR, attendance, payroll.** Real ERPs include them. Nothing in the stated purpose of
  this system — OTD — needs them.

### Open questions awaiting his call

- ~~Does "ERP" mean **close the money loop** (1, then 2), or **know what each job costs**
  (3), or **everything the factory does in one place** (which includes the three excluded
  items above)?~~ **Answered 6 Oct: everything the factory does, less HR and payroll.** See
  the amendment above.
- Phase order is a non-negotiable of the working agreement — phases ship strictly in
  order. Purchasing is not in the six phases at all. Does it go **after** Phase 5, or does
  it displace it?
- The order data is still wrong (see the entry above). Every figure an ERP would add —
  cost per job, profit per client, outstanding — is computed off the same items. Fixing
  that is the precondition for all of this, not a parallel track.


## Undoing an import has no guard for work done since — NOT FIXED

Found 5 Oct 2026 while costing the routes for correcting the imported delivery figures.

`undoImportBatch` (`src/modules/imports/write.ts`) soft-deletes, in order, the dispatch
lines, challans, PO items, orders and created clients that carry the batch's id. It is
correct about what it owns — a purchase order the batch merely attached an item to has a
null `import_batch_id` and survives (F32).

**What it does not do is check whether anything was built on top of the items it is about
to delete.** Job cards, stage events, plan entries, press run membership and material
issues all reference `po_item.id` and none of them carry an import batch id, so none of
them is touched and none of them is counted. `undoImportAction` guards only that the batch
exists and has not already been undone.

The day after an import that is harmless, because nothing has happened yet — which is the
case the undo was written for, and it is honest for it. It is no longer that day. An
imported item that has since been planned, released as a card, moved through stages or
issued paper against would leave those rows pointing at a soft-deleted parent.

So **"undo and re-import a corrected sheet" is not currently a safe route** for fixing the
delivery figures, and it is the route somebody will reach for first because the button is
right there. Before that button can be trusted again it needs:

- a count, shown before the undo is confirmed, of the job cards, stage events, plan
  entries, press runs and material issues that reference items in the batch; and
- a refusal, or at minimum a second confirmation naming them, when that count is not zero.

Related, and the reason this is filed rather than fixed in passing: the **material**
importer has the same shape of problem in a different place — a re-run retires a person's
hand-entered adjustments and only names the issues it retired, not the adjustments (see
the IMS entry above). Both are the same lesson: an importer that can undo itself needs to
know what other people have since built on its rows.

## The BMP SOPs — phase 1.1 BUILT, the rest open

The SOP manual (`docs/sop/2026-11-17_JSS_SOP-Manual-v2.md`) and the brief for extending the
MIS to support it (`docs/sop-v2/BRIEF.md`) describe three rollout phases. **Phase 1.1, job
opening discipline, is built** — see DECISIONS section W and
`drizzle/0047_job_opening_discipline.sql`. Everything below is not.

The brief asked for a separate worktree, staging database and deploy target.
**Utkarsh dropped all three on 17 Nov 2026**: the work happens here on `main`, in small
additive changes, dev first. `docs/sop-v2/STAGING.md` is kept, marked superseded.

### Blocking on Utkarsh, and cheap to answer

- ~~**The shift calendar is a guess.**~~ ANSWERED 18 Nov 2026: 09:30–18:00, Sunday off,
  overtime extra and deliberately not counted. `0047` corrected and re-applied to dev.
- **Puneet has no role.** Phase 2.3 makes a first-sheet colour sign by Puneet a hard gate
  before a print stage can be marked running. There is no role he can hold. That needs a
  new `user_role` enum value (`PREPRESS` or similar), and **adding an enum value is
  one-way** — so the name wants deciding once rather than renaming later.
- **The delegation ladder does not match.** `delegationLevelEnum` is `L2, L3, L4` — three
  levels. The SOP's BMP levels are 1–4, and the brief describes L2–L5. Phase 3.2 has to
  reconcile three stored values with four described ones, which is a decision about
  meaning, not a rename.

### Known gaps in what IS built

- **A confirmation cannot be corrected** (DECISIONS W5). No screen edits
  `confirmed_at` / `confirmed_by` / `confirmation_source` once saved, so a mistyped time is
  permanently wrong in the measure. The fix is a separate audited action with a reason, not
  a field on the item edit form — putting it there would let any quantity correction
  silently rewrite the confirmation and drift the whole measure towards zero.
- **The 14-day promise is not wired to anything yet.** Phase 1.2 makes the artwork approval
  date the start of a 14-day commitment and suggests `committed_date = approval + 14 days`.
  `committed_date_basis` already carries a `Calculated` value, reserved in v1 for exactly
  this and still unused. Note the tension with non-negotiable 6: a *suggested* committed
  date is one step from a guessed one, and every override needs a logged reason.

### Conflicts in the brief that are not yet resolved

Raised when the plan was delivered, still open:

- **Hard quality gates on a live floor are dangerous.** Phase 2.3 would stop a print stage
  being marked running without Puneet's sign, and stop a challan being finalised without
  Ajay's 5-point packing check. If the person is absent, the gate stops dispatch, not just
  the record of it. Every gate needs a named override with a reason, or the floor will work
  around the system instead of through it.
- **Stale stage data undermines phase 1.** 68 of 99 open items had no stage event in 14
  days when this was measured. Flow-step tracking layered over data that is already not
  being kept current produces a more detailed wrong answer.
- **OTD may be measuring promises, not the factory.** Worth answering before phase 3 scores
  people on it: what is the distribution of (committed − PO date), and how many are under
  14 days?
- **Auto-close (T1) and SOP accountability pull against each other.** A residual under 1,500
  retires itself the month after its commitment. That is deliberate and Utkarsh's call, but
  phase 3's negative scores would be computed over a population that quietly shrinks.
- **"Job number" in the SOP is `item_code`**, not the PO's internal number. Worth stating
  plainly before screens start using the SOP's wording.
- **There is no "running" state to block re-planning against.** Phase 1.4 says never allow
  re-planning a job marked running. Nothing currently marks one.

### What is missing for the SOP to actually run — reviewed 18 Nov 2026

Asked directly: what else has to be added so the new SOP executes seamlessly. Answered by
reading the schema, not from memory. In the order that matters.

#### 1. There is no way to record *why* — and four separate SOP features need it

`audit_log` stores `table_name`, `record_id`, `action`, `changed_by`, `changed_at`,
`before`, `after`. It answers *what changed and who*. It does not answer *why*, and
**no table in the schema has a `reason` column** (checked: zero matches). The free-text
`notes` / `remarks` columns are content fields on business records, not override reasons.

Four separate things the brief asks for all need the same missing primitive:

| brief | what it asks for |
|---|---|
| 1.2 | suggested committed date, "log every override with a reason" |
| 1.3 | full-kit gate, "allow override by Utkarsh / Amit Sir only, logged" |
| 1.4 | urgent insertion log — who inserted, which job, which job was pushed |
| 2.3 | quality gates (and every gate needs a named override, or the floor routes around it) |

If each feature invents its own reason field there is no single answer to "what was
overridden this week", which is exactly what the Monday meeting needs and exactly what
phase 3's scores are computed against. **Build the override/reason primitive once, before
1.2 — not during it.** Likely shape: an append-only `override_log` (gate, record, actor,
reason required, what it displaced), on the same no-hard-delete rules as `stage_event`.

#### 2. Nobody can be told anything

`app_user.email` exists and is nullable — in practice NULL for all nine users. **There is
no phone column.** The SOP's entire follow-up engine assumes somebody gets notified:
Anushka's two rounds (11:00, 15:30), Help Ticket due dates, "stuck with (person)",
delegated-task deadlines. Today a due date is a number on a screen nobody opens.

The factory runs on WhatsApp — it is literally a `confirmation_source` value. Minimum
viable is **not** an API integration: a `phone` column on `app_user` plus `wa.me` / `tel:`
deep links, so a reminder from the PC screen is one tap. Cheap, and it is the difference
between a system people use and a system Anushka reads out loud.

#### 3. The data audit was never done, and phase 1.2 depends on it

Brief §2 asks for `docs/sop-v2/DATA-AUDIT.md`. **It does not exist** — it was dropped
along with the staging database on 17 Nov 2026 and never re-homed. It is still the single
highest-value piece of work available, and it is blocked on Utkarsh: it needs a read-only
query against production, which brief rule 1 forbids without his explicit say-so.

Why it blocks 1.2 rather than merely informing it: 68 of 99 open items had no stage event
in 14 days when last measured. **Layering ten O2D steps over stage data that is already
two-thirds stale produces a more detailed wrong answer, not a better one.** Flow-step
tracking is only worth building if the existing events are being kept current.

Brief §2 also asks for a **one-page cleanup checklist for staff** and a cleanup script that
does not run against production. Neither is written.

#### 4. New floor screens would ship English-only

Hindi appears in exactly two files in the whole codebase —
`src/components/planning/floor-plan-bar.tsx` and `src/modules/planning/floor-plan.ts`
(the printable floor plan). The brief's acceptance checks require "Hindi labels where floor
staff use it (Ajay, operators)" and 360 px phone width.

Every screen phase 1 and 2 add is floor-facing: the die-cut board, the 5-point full-kit
check, the packing check sign, the first-sheet colour sign. **English-only means Ajay and
the operators will not use them**, which is the seamlessness question itself and not a
polish item. The floor plan is the precedent to copy.

#### 5. Nothing exists that a member of staff could be handed

`docs/sop/` and `docs/sop-v2/` are written for whoever is building this. Preeti, Ajay,
Deepak and Anushka each need a half-page: which screen you open, what you type, when, and
what happens if you cannot. Cheap to write, and it is the actual gap between *built* and
*executed*.

#### 6. The binding constraint is staff minutes, not features

Phase 1.2 asks staff to record artwork sent, approval received, consumables ordered,
consumables received, full-kit done, and packing check — roughly five new touches per item,
on top of stage events that are already not being kept current on two-thirds of open items.

The brief already says to map existing stage events to O2D steps and "only ask staff to
record what is missing". That instruction should be treated as the hard constraint it is:
**for every remaining new touch, the question is what would make it a by-product of
something they already do, rather than a new form.** A step that is only reachable by
opening a second screen will not be recorded, and an unrecorded step scores as late.

#### Still open from earlier, unchanged

- `PREPRESS` role for Puneet — one-way enum addition, name it once (phase 2.3 gates on him).
- Delegation ladder: `L2, L3, L4` stored vs BMP 1–4 vs the brief's L2–L5 (phase 3.2).
- No "running" state exists to block re-planning against (phase 1.4).
- "Job number" in the SOP means `item_code`.
- A confirmation cannot be corrected once saved (DECISIONS W5).
- ~~**A manually closed job is invisible to OTD**~~ FIXED 19 Nov 2026, migration 0051 —
  and the diagnosis in X7 was wrong. See DECISIONS AA1: the faults were that a job closed
  with nothing dispatched was absent, and that a *short* delivery could score as **on time**.
  Both flattered OTD. T1's auto-close keeps its own scoring deliberately (AA3).
- **Wastage is captured but optional** on both `job_card.wastage_qty` and
  `press_run.wastage_qty` — both nullable, both wrapped in `absentOrBlank(...)`. Utkarsh
  expected it to be compulsory on 18 Nov 2026. Making it required needs zero to be a real
  typed answer and an explicit reasoned "not counted" escape, or the floor will type a fake
  zero — which is worse than a blank, because a blank is honest about not knowing.

---

## Petty cash — what section CC did not build

The tin ships on 20 Nov 2026 as a daily sheet: in, out, opening, closing, and the month by
head. Three things were put to Utkarsh in the same conversation and are not in it.

- **A physical cash count per day.** "Counted in the tin: ₹X", with the difference against
  the book shown beside it. **This is the first thing to add if the closing balance is ever
  argued with**, because without it the sheet is a list of claims rather than a reconciled
  book — nothing in the system can tell a missing entry from a miscount. Declined for now;
  the schema change is one nullable column on a new `petty_cash_count` row per day, not a
  column on `petty_cash` (a count is a fact about a day, not about a movement).

- **A link from an entry to a job card or PO item.** ₹200 auto to deliver JC-123. R1 wrote
  down that costing here can only ever be quantity-accurate because two of its three money
  inputs live in Busy; this would be the first money input to a job that does not. Declined.

- **A screen to manage the heads.** Seven are seeded (CONVEYANCE, FOOD, LOADING, COURIER,
  STATIONERY, REPAIRS, OTHER) and adding an eighth currently needs a migration or a
  hand-written row. `petty_cash_head` is already shaped for it — soft delete, a sequence, a
  unique code — so this is an Admin screen and nothing else. Worth doing the first time
  somebody asks for a head that is not on the list, and not before.

Two consequences of CC worth re-reading before changing anything near them:

- **B2 now has a whole-table exception** (CC2). It is only safe because `petty_cash` has no
  update path anywhere. Adding an edit form to petty cash is not a small change — it widens
  the OWNER's write from "insert and void" to "rewrite an amount after the fact", and
  `tests/petty-cash.test.ts` is written to fail if that happens silently.

- **R1 is no longer "no money in this system"** (CC1). It is "no money except the tin", and
  that holds only while petty cash stays out of Busy. If it is ever switched on there, the
  right move is a Busy voucher reference per entry — the `invoice.busy_synced` pattern — not
  two books.

## Costing — what section DD did not build

Built on 5 Dec 2026 from the rulebook Utkarsh pasted: the engine, the sheet, the rate
snapshot, approval, and the printed quotation. Four things it does not do, and one thing to
read before touching it.

> **Live on production since 5 Dec 2026.** 0053 was promoted the same afternoon, after the
> rehearsal passed against production data, and `"costing"` is back in `BUILT` (DD11). One thing
> is still outstanding and it is the one that matters: **nobody has looked at these screens.**
> Not `/costing/new`, not the sheet, not the list, not the printed quotation. They are verified by
> type-checker, build and 938 tests, which is not the same as having been seen. First costing that
> gets taken is the real test, and the figures on it should be checked by hand before anybody
> sends the quotation out.

- **Checking the three sizes against each other.** DD14 stores the sheet, the part and the
  carton, and `parts per sheet` and `ups` are both typed. Nothing checks that the numbers are
  consistent: four 18″ × 12.5″ parts do not fit on a 25″ × 36″ sheet, and the costing will
  happily say they do. The arithmetic to flag it is easy; the arithmetic to be RIGHT about it
  is not, because the allowance depends on grain direction, gripper margin and how the job is
  ganged. Worth doing as a **warning that never blocks** — "these sizes do not look like they
  fit" beside the box, never a refusal, because the person in front of the press knows
  something the formula does not. What must not be built is a calculated parts-per-sheet that
  overrides what somebody typed.

- **Switching the rate master back on.** This is the one Utkarsh has already asked for, in
  advance: *"rates should be entered manually for now, we can change it afterwards"* (DD10).
  Every rate is typed on each costing today, and the `costing_*` settings only supply the
  hint under each box. Turning it round is **one change in `createCostingAction`** — take the
  snapshot from `loadSuggestedRates()` and fall back to the typed box — and nothing already
  quoted moves, because every sheet carries its own rates. **What has to happen first is not
  code**: the twenty-one figures have to be confirmed against real jobs. A screen for editing
  them is worth less, until then, than a record of which have never been checked.

- **Copying an old costing.** The convenience that DD10 made necessary rather than merely
  nice: most jobs are a repeat with a different quantity, and retyping the rupee rates every
  time is the friction he accepted with "for now". (The seven divisors arrive prefilled, so
  they are not part of the friction.) It needs one decision, and it is not a small one — the
  copy **must** bring the rupee rates and **must not** bring the **paper rate** (DD4: typed
  every time), nor the die charge or the freight, since both are per-job confirmations rather
  than properties of the product. A copy that carried those forward would quietly turn a
  confirmed figure from March into a confirmed figure for December.

- **A link from a costing to the order it became, and from a job back to its costing.**
  `costing_sheet` has no `po_item_id` and `po_item` has no costing reference. That link is
  what would eventually answer *"did we make money on this job"* — and it needs more than a
  foreign key, because the answer wants actual consumption against the estimate, which R1
  noted this system can only do by quantity. Worth building the link before the analysis:
  even without actuals, "this item was quoted at QT-2026-0012" is useful on the item page.

- **Paper costed against the store, not against a typed rate.** The paper line is computed
  from sheet size, GSM and the rate somebody types; it never looks at `material` or at what
  a sheet of that size and GSM actually last cost. Joining the two is how the typed rate
  would eventually be cross-checked — and it is also the only route to a costing that is
  wrong *loudly* rather than quietly, because the store knows what paper cost last week.

Two things to read before changing anything near this module:

- **B2 now has an EDITABLE whole-table exception** (DD2). Petty cash was a whole table but
  has no update path at all; `costing_sheet` does, so an OWNER can genuinely change a number
  on an existing row. It is bounded by the actions layer refusing any edit of an *approved*
  sheet — not by the wrapper. **Removing that refusal, or adding another write path to
  `costing_sheet` that skips it, widens the OWNER's write far beyond what DD2 argues for.**
  `tests/costing-roles.test.ts` is written to go red if the wrapper's exception is widened to
  other tables, but it cannot see a new action that forgets the status check.

- **The quotation shows a rate per piece that Utkarsh did not ask for** (DD7). It is one line
  in `src/app/(print)/costing/[id]/quotation/page.tsx` and should come out if he does not
  want it on a customer document.

### Raised by the first real audit of a costing sheet — 5 Dec 2026

**~~Approval demands a figure that does not exist yet~~ — ANSWERED 6 Dec 2026, built as DD16.**
Utkarsh: *"it's the quantity being quoted."* `good_finished_qty` is now `quoted_qty` (migration
0056), it is asked for as *"Quantity being quoted"*, and it moved from `unresolved` to `missing`
because it is an input somebody has on the day rather than a head with no confirmed amount.

What this leaves open, and it is a real gap rather than a loose end: **there is now no column for
what actually came out good.** Spoilage against the quoted quantity is not recorded anywhere, so
"we quoted 15,200 and shipped 14,900" is not a question the system can answer, and cost per piece
is a cost per piece QUOTED, not per piece delivered. The name `good_finished_qty` was deliberately
freed up for that column to use when it arrives. It belongs with the job-card and dispatch work,
not with costing — a costing is taken before the job exists.

**A consistency warning across the three sizes and parts-per-sheet.** Still not built (carried from
DD14). `floor(sheet L ÷ part L) × floor(sheet W ÷ part W)` against the typed parts-per-sheet, as a
NON-BLOCKING note. It must never override a typed figure — grain and gripper margin make the
calculation confidently wrong on exactly the jobs where the answer is not obvious. The audited
costing would have passed it (25 × 30 into 25 × 15 is exactly 2).

**`RATE_DEVIATION` is 25% on judgement, not measurement.** Nobody has counted how far real JSS
rates sit from the standard. When somebody has, that constant is the one place to change — and the
threshold is the only thing standing between a doubled rate and a quotation.

## ~~The health endpoint's schema check reads an empty table as a missing column~~ — FIXED

Noticed 6 Dec 2026, while confirming migration 0056 had reached production. **Fixed 8 Dec 2026; see decision P11 in [`DECISIONS.md`](DECISIONS.md).**

`checkSchema()` in `src/app/api/health/route.ts` decides an expectation is met by
`result.rows.length > 0`. For a `select "some_column" from some_table limit 1` that conflates
two different answers: *the column is not there* (the query throws, which is the case the list
exists to catch) and *the table has no rows yet* (the query succeeds and returns nothing, which
says nothing at all about the schema).

So every expectation written as a bare `select … limit 1` against a table that could be empty
will report `upToDate: false`, with a `hint` telling whoever is reading it to run
`npm run db:migrate` — against a database that is already fully migrated. That is the same
class of fault as the one the comment at the top of `SCHEMA_EXPECTATIONS` was written about,
only inverted: not a confident all-clear on a database that is behind, but a confident alarm on
a database that is fine. The second is less dangerous and more annoying, and it will happen on
the day somebody clears test data.

Most of the list is already immune, because it asks `information_schema.columns` or `pg_proc`
rather than the data. Exactly three expectations have the vulnerable shape, and all three are
costing's, all three against `costing_sheet`:

- the job size and the merged metallic/UV colour count (`0054_costing_job_size`)
- the part size and parts per sheet (`0055_costing_parts`)
- the quoted quantity, renamed from good_finished_qty (`0056_costing_quoted_qty`)

It is not firing today because `costing_sheet` has the audited draft on it, which is the only
reason those three answer truthfully. On the dev branch, which has no costing rows, all three
report missing — and that is the state anybody setting up a fresh database would see first.

The fix is to stop asking the data and ask the catalogue — `information_schema.columns`, or
`select "col" from "tbl" where false`, which still throws on a missing column but returns zero
rows on a present one without needing any data to exist. The second is a smaller change: it
keeps every expectation's SQL in the same shape and only changes what counts as success, from
`rows.length > 0` to *did not throw*. Expectations that genuinely mean "there is at least one
row of this" — the costing rate rows are written that way on purpose — would then need saying
differently, which is the part that makes this more than a one-line change.

Worth doing before the next time somebody looks at `/api/health` to answer "did the migration
land?", because that is exactly when a false alarm costs the most.

---

## Product type on a design, for a product-wise chart — NOT BUILT

Raised 8 Dec 2026, from the ECERP screenshot Utkarsh brought in (decision P12). Its dashboard
carries a "Product-wise Production" donut — Carton Box 32.5%, Labels & Stickers 21.4%,
Corrugated Box 18.6%, Brochure 12.8%. He chose to leave it out rather than invent it.

**Nothing in this system records what KIND of thing a job is.** `design` has `print_type` and
`paper_type`, both free text and both empty on the dev branch; `po_item.item_name` is a sentence
somebody typed ("Mono Carton — 250ml"), not a category. So the chart cannot be built from what
is stored, and parsing the name for the word "carton" would be a guess rendered as a statistic.

What it needs, if it is ever wanted:

- a `product_type` enum or reference table — Carton Box, Mono Carton, Label, Corrugated Box,
  Folding Carton, Brochure, Catalogue, Other — with a migration and its down file;
- the field on the design form, required for new designs;
- **somebody going through every existing design and setting it.** This is the real cost. A
  donut computed over a half-filled column would put most of the business in "Other" and read as
  a statement about the product mix rather than about data entry.

Worth doing when somebody actually wants to know the mix — a sales question, not a production
one. Until then the dashboard's three charts are order book, output and store consumption.

---

## A target for monthly output — NOT BUILT

Raised 8 Dec 2026 with the above. ECERP's output chart draws a target line above its bars;
nothing in this system records a target for anything, so `OutputBars` shows actuals only (P12).

If it is wanted, the smallest honest version is **one monthly target per financial year, typed on
the Admin screen** and stored in `app_setting` beside the other numbers that live there. Then the
line means "what Utkarsh typed in April", which is a real thing, and the chart can say so.

What it must NOT be is a figure derived from last year's average and presented as a target. That
is the same class of invention as the 96.8% in the screenshot: believable, unattributable, and
indistinguishable from a decision somebody made.

---

## The weekly OTD report, emailed — NOT BUILT

Raised 8 Dec 2026 alongside the weekly report page (P13). Utkarsh asked to "give reports weekly";
asked whether that meant a page or something that arrives, he chose the page first and the digest
later.

**What is missing is the sending, not the report.** `/reports/weekly` already computes everything a
Monday email would contain: the week's percentage, the volume, and the list of items that missed
with client, dates and days late. `otdWeekly()` and `otdMisses()` take a runner and would be called
unchanged from a cron route.

What has to be decided and built:

- **A provider.** There is nothing in `package.json` — no nodemailer, no Resend, no SMTP client, no
  WhatsApp. Picking one needs an account and an API key, which Utkarsh creates; I do not handle
  credentials.
- **A recipient list.** Probably `app_setting`, so it changes without a deploy. Not a constant in
  the source, and not the `user` table either — the people who should read a delivery report are
  not the same set as the people with logins.
- **A cron entry** in `vercel.json`. The scheduling half is the easy half and already has a working
  example: `/api/cron/recompute-po-status` at 19:30 UTC. A Monday 03:30 UTC entry is 09:00 IST.
- **A rendering of the report that survives email**, which means a table in inline-styled HTML, not
  the React page.
- **Somewhere to record that a send happened**, or the first failed Monday is silent and stays
  silent. A send with no log is a report nobody knows they did not get.

Until then the page is the report, and it is one click from the sidebar.

---

## The test suite's 30-second timeout is a measure of the network, not the code

Raised 8 Dec 2026, during P13. `tests/numbering.test.ts > increments within a series` timed out at
30s on one full-suite run, then a re-run produced three timeouts, one of them at 926 seconds.

**It is not the tests.** A timing probe measured the twelve-week aggregate at 119ms and a bare
`select 1` at 487ms in the same window, and the file that had failed passed 13/13 in 14 seconds on
its own. The dev Neon branch degrades under the parallel load of a full suite — it is a serverless
branch being asked for sixty-odd concurrent connections — and vitest's per-test timeout then fires
on whichever test was unlucky.

So a red suite here can mean a slow link rather than a broken change, which is exactly the signal a
test suite exists to not give. Options, none chosen:

- Raise the timeout for the handful of tests that hold a transaction open across several
  round-trips. Cheapest, and hides a real slowdown if one ever arrives.
- Cap vitest's concurrency (`--pool-options.threads.maxThreads`). Slower wall clock, steadier.
- A local Postgres for tests. Fastest and steadiest; adds a thing to install before anybody can run
  the suite, which is the reason it was not done at the start.

Until one is picked: a timeout failure is re-run before it is believed, and the exit code is read
from vitest rather than from a pipe.

---

## "One form, one way" — PROPOSED AND NOT BUILT

Raised 8 Dec 2026. Utkarsh asked for the system to be easier to use — "Work on UI/UX as well in
the system, so it seems easy to use", and when pressed on what that meant: "Like it shouldn't be
complicated." Shown the four findings below he chose not to spend the work on it: **"Nah its okay,
if UI/UX could be improved a bit then its okay, if not then then also okay."**

So this is not a decision that the system is fine. It is a decision that this is not worth a day
right now. The measurements are kept so nobody has to take them again.

**What was measured, on 8 Dec 2026:**

1. **Every validation failure is one sentence at the bottom of the page.** `FormState` is
   `{ ok, error: string | null }` in every module. The costing form has 44 fields and the PO form
   has 21. A refused save says what is wrong and never which box. The information exists — zod
   returns a path with every issue — and is thrown away at the action boundary.

2. **Seven forms each define a private `Field` component**: clients, designs, costing, press runs,
   job cards, gang release, report filters. Three use `<Label htmlFor>` with `space-y-2` or
   `space-y-1.5`; three use a bare `<label>` with `text-[13px]`. Nothing shared exists in
   `src/components/ui/`. Each screen is defensible alone; together they read as seven systems.

3. **Required fields are invisible until the save is refused.** Job card form: 0 of 21 marked.
   Clients: 2 of 15. Costing: 8 of 44. The zod schemas know; the screens do not say.

4. **The sidebar is 26 items** across seven sections, several dimmed. Looked at and left alone —
   it mirrors the factory, and a shorter list would hide work rather than simplify it.

**If it is ever picked up**, the shape is: one shared `Field`, per-field errors threaded through
`FormState` from the zod issue paths, and required marks derived from the schema rather than typed
into the JSX so they cannot drift from what the server actually enforces. No business logic
changes; roughly fifteen files.

---

## Opened by P17 (21 Dec 2026), not built

### Dies on the sent-outside register

`tool_status` carries `'With Vendor'` and has since the tooling register was built. It is a status
with no history: it cannot say since when, to whom, or whether the die came back — the same fault
`approval_status` had before P14 turned it into a history.

Put to Utkarsh on 21 Dec 2026 whether dies should ride on the P17 register. He chose **job material
only for now**, so this is deliberately not built rather than overlooked.

If it is picked up, two things differ from job material and both matter. A die belongs to a
*design*, not to a PO item, so it would hang off `tooling.id` rather than `po_item_id`. And the
one-year return clock that applies to inputs **does not apply to moulds, dies, jigs and fixtures**
— so a register that treated the two the same would raise a deadline against a die that has none.

### `grn.vendor` is still free text

P17 added a real `vendor` master, and the store's goods receipts do not use it. `grn.vendor` remains
free text, so the same typos that justified the master are still accumulating on the receiving side,
and "everything we have ever bought from Shree" is still unanswerable.

Deliberately not done in 0059: it is a backfill over a table with real production rows, which needs
its own migration, its own rehearsal and a human deciding which spellings are the same vendor.
Bundling it into a feature migration is how a quiet destructive mistake happens.

### Nobody has used the sent-outside screen

The register is verified by 24 tests, a production build and a direct probe against the dev branch —
the balance arithmetic, partial returns, voids, over-delivery, the backdated-receipt trigger and the
duplicate-vendor guard all behave. **But no human has clicked it**, because signing in is Utkarsh's
to do and not mine. The forms, the confirm dialog on an over-delivery and the IST handling of
`datetime-local` are verified by reading and by tests, not by use.

Worth ten minutes the first time a real consignment goes out: record it, receive part of it back,
and check the figures say what the paperwork says.

---

## Opened by P18 (22 Dec 2026)

**The chase window is still an estimate.** `job_work_chase_after_days` is 7 and nobody has measured
it. It is tunable from Admin → Settings and labelled unverified on that screen, so this is cheap to
close — it needs one sentence from whoever deals with the laminators about how long is reasonable
before a call. Until then the register will ask for calls slightly too early, which is the safe
direction.

**Nobody has used the chase form.** Twenty-nine tests, a production build and a probe against the
real database say the arithmetic and the refusals are right; no person has typed into it. The first
real chase is the test that matters — record a call, then record a second one with a promised date,
and watch the consignment leave the list and come back when the date passes.

**No per-vendor chase record.** The register can say what is out with Shree right now and how often
this consignment has been chased. It cannot yet say *which vendor promises and misses most*, which
is the question that would actually change who gets the work. The rows now exist to answer it
(`promises` versus deliveries per vendor); the report does not.

**The register still has no notification of any kind.** Deliberate — see DECISIONS — but if a daily
figure in somebody's hand ever matters more than a figure on a screen they open, that is an outbound
channel decision (email or WhatsApp) and should be taken once for the whole system, not for this
feature. The declined weekly OTD digest is the other half of the same decision.

---

## Opened by P19 (22 Dec 2026)

**The payment chase interval is an estimate.** `payment_chase_after_days` is 7. Tunable in Admin →
Settings and labelled unverified there. Needs one sentence from Pradeep about how often an accounts
department should reasonably be rung.

**Nobody has used either new screen.** Thirty-nine tests and a probe against the real database say
the balances, the due dates and the four chase states are right. No person has recorded an arrival,
raised a bill against one, or rung a party from the screen.

**ORDER_DESK cannot record an arrival.** `job_work_in` mirrors `job_work_out`, where Punit reads.
For incoming material that is more questionable than it was for outgoing — the order desk is the
client-facing desk and a party's lorry arrives at the gate. Flagged twice now, unchanged both times,
because guessing differently each time is worse than being consistent and corrected.

**Regular client invoices are still entirely outside the system.** `client_payment_followup` is
deliberately not scoped to job work, so the table is already the right shape if normal sales
invoices ever need chasing. Nothing reads them today, and doing so would need the invoice side of
phase 5 that R1 dropped — or, more likely, the Busy read discussed on 21 Dec.

**`v_job_work_party_dues` cannot answer "which party pays slowest".** It knows days past terms right
now; it does not keep a history of how long each party took to pay once settled. The rows exist to
compute it (`billed_on` to `paid_on` per job), the report does not.

**The job-work flag is not shown in the clients list.** It is on the client's own page and in the
picker's ordering. Someone scanning the client list cannot see at a glance who the job-work parties
are.

---

## Opened by 0062 (22 Dec 2026)

**A party who is also a client is two records.** The accepted cost of a separate master. Nothing
links the two and no screen totals them, so "what does Shree Packaging do with us altogether" has
no answer. If that question ever gets asked, the fix is a nullable `client_id` on `job_work_party`
and a join — not a merge.

**A job-work job card cannot be moved through stages, and cannot be planned.** Utkarsh's choice
("card only, no stages"). The floor gets a sheet of paper and the register keeps the dates. If the
limit bites, `stage_event.po_item_id` would need the same two-anchor treatment `job_card_item` got,
and `v_po_item_status` would need auditing — the safety-by-construction property holds for job cards
only because those joins are inner.

**DONE 22 Dec 2026 — the attach control exists.** Left here with its outcome
because the gap was recorded as a gap: the register now has an "Add to card"
picker, the card screen lists its consignments, and the printed sheet gives them
their own band. Building it surfaced a 404 on any job-work card, written up in
DECISIONS.

**A card with no live lines 404s on its detail screen, PRE-EXISTING.** Remove a
card's last item — PO item or consignment, it makes no difference — and
`getJobCard` returns null while the card record survives, so `/job-cards/[id]`
404s. Verified against an ordinary PO-item card, so this is not something 0062's
second anchor introduced; a card has always been defined by its items. A test
pins the behaviour. Fixing it means deciding what an empty card IS, and whether
its detail screen should render a card with nothing on it — a product question,
not a refactor.

**The printed job card has no idea about consignments.** Related to the above and worse, because it
is the artefact the floor actually holds. `jobCardItems()` is restricted to PO-item lines, so a card
covering only a consignment prints a blank item list.

**`job_work_in.remarks` is captured and never shown.** It survived the reshape and no screen renders
it.

**Party codes are typed, like client codes.** Consistent, but two people naming parties on the same
afternoon will collide and only find out on save.

---

## After the ERP pass of 23 Dec 2026

**Every other master is still create-on-its-own-screen.** Clients, materials,
machines and job-work vendors all have the fault that was just fixed for
parties: if the one you need is missing, you leave what you are typing. The
`+ New` pattern on the arrival form is the template — a quick-add action that
allots a code, a small panel beside the picker, and the created id handed back
through `FormState.createdId`. Worth doing wherever a picker can come up empty
mid-task; the goods-receipt vendor field is the next most likely to bite, and it
is still free text.

**Nothing else in the system uses a multi-select**, checked at the time, so the
Ctrl-click fault was confined to this one control. If one is ever added, it
should use the tick-box pattern instead.

**A party's code cannot be changed from the quick-add path.** An allotted
`JWP-0001` can be edited afterwards from the party's own screen, but nobody is
prompted to, so parties created at the gate will keep their allotted codes. That
is probably fine and is being left deliberately — but if staff start wanting
real codes, the prompt belongs on the party screen, not in the hurry.

---

## Machines have no master screen at all — NOT BUILT

Raised 23 Dec 2026, while applying "+ New" to the other masters.

`machine` is picked on the job card, run sheet and gang release forms, and
`machineOptions()` reads it. But there is **no create action, no edit action and
no screen anywhere** — the rows are seeded and can only be changed by a
migration.

So a `+ New` for machines is not the small wiring job the others were: it needs
a master screen, a create action, a role decision about who may add one, and a
view on whether `sequence` and `is_active` are things anybody should be editing
from the browser.

Probably correct to leave alone. A press is bought once every few years, not
received at the gate with a tempo waiting, so the case that justified the other
quick-adds does not apply. Worth doing the first time somebody actually needs a
machine that is not in the list — and then as a proper screen, not a panel.

## "+ New" is on the receipt only, for materials

Deliberate, recorded so it does not read as an oversight. Issue and adjustment
both operate on material already in stock, and you cannot issue or adjust
something you have never received. A quick-add on those screens would create a
row with no stock and look as though it had worked.

If a reason appears to create a material from an issue — a correction, say — it
needs thinking about rather than copying the receipt's panel across.

## Every other picker is still a plain select or search

`QuickAddPanel` makes the next one cheap, but these were left alone because
nothing yet says they bite:

  - `stage` — seeded reference data, same situation as machines.
  - `material_category` and `material_type` — needed BY the material quick-add,
    so a nested quick-add. Possible, not obviously wanted.
  - `grn.vendor` is still free text (carried from the P17 note): typos become
    separate vendors and no per-vendor question about purchases can be answered.


---

# THE PRODUCTION AUDIT — 30 December 2026

Utkarsh asked what else should be in the system, what is missing, and what is not
working as it should. This is what production actually contains, read read-only off
the production branch on 30 Dec 2026. Everything here is MEASURED unless it says
otherwise. It partly supersedes "I need it more like an ERP system" above, which was
written on 6 Oct against the code rather than against the data.

## The finding that matters more than any missing module

**On-time delivery is 46%.** 157 of 340 dispatched items made their committed date.
Every po_item has a committed_date, so this is a real figure, not an artefact of
missing data.

| | items |
|---|---|
| on time | 157 |
| 1–3 days late | 28 |
| 4–7 days late | 42 |
| 8–30 days late | 90 |
| over a month late | 23 |

And the live book is worse than the history: **of 98 open items, 89 are already past
their committed date, 19 of them by over a month.**

The system was built to measure OTD. It measures it correctly. The answer is bad, and
no module added to this codebase changes that — which is why the first four items in
the build order below are not features.

## Nobody on the floor uses it

Writes per user, from audit_log, all time:

```
   2249  system           ADMIN            (seed and migrations)
   1699  preeti           PLANNER          last 25 Dec
   1565  utkarsh          ADMIN            last 27 Dec
   1493  anushka          DATA_ENTRY_FULL  last 30 Dec
    198  deepak           ADMIN            last 14 Sep
     86  pradeep          ACCOUNTS         last 15 Dec
     21  punit            ORDER_DESK       last 8 Dec
      4  amit             OWNER            last 20 Nov
      1  ajay             FLOOR            last 17 AUGUST
```

**Three office users carry the entire system.** The floor has made one entry since
August, so stage updates are being typed in the office, after the fact.

The consequence is measurable: **2.1 stage events per item.** Of 925 events, 436 are
PO_RECEIVED and 194 are DISPATCHED — **two thirds of all production tracking is just
"it arrived" and "it left"**, against only 107 PRINTING events for 396 items. So the
8-to-30-day lateness bucket, which is the biggest one, has nothing recorded in it that
could explain itself.

Note also: **Punit has 21 writes ever, last on 8 December** — three sittings were spent
in late December widening his permissions and building him registers.

## What is built and not used

Fourteen tables are empty, and they are almost everything built in December:

```
job_work_in, job_work_in_process, job_work_in_return, job_work_out,
job_work_receipt, job_work_party, job_work_followup, job_work_party_followup,
design_approval_event, quotation, invoice, invoice_line, receipt, receipt_allocation
```

The last five are expected (R1 dropped Phase 5). The first nine are three weeks of
work with nothing in them. **Features are going in faster than anyone adopts them.**
That is a fact about how this project is being run, not about the code.

## Things that are not working as they should

- **The global search box is dead on every screen.** Its tooltip says "Global search
  arrives with the Item Tracker in Phase 2". The Item Tracker SHIPPED — `/items` is in
  the sidebar. The most prominent control in the shell is waiting for something that
  already exists. Smallest available win.
- **The reorder engine computes nothing for 83% of the store.** 385 of 464 materials
  are `reorder_method = 'On demand'`, and 152 have no `lead_time_days`. P2 built
  consumption-based reordering and it is idle.
- **Petty cash shows ₹2,39,595 in the tin, last entry 14 December.** Either the tin is
  not being recorded or the balance is wrong.
- **`grn.vendor` is still free text** while `vendor` now exists with one row. Two
  places to name the same supplier. (Carried from P17.)
- **396 of 396 po_items have no `design_id`.** Not sparse — EMPTY. This is the one
  that reorders the roadmap; see below.
- **Only 125 of 396 items have a job card** (115 cards).
- `design` has 3 rows, `tooling` 1 (last touched 7 Sep), `enquiry` 1 (24 Sep),
  `delegation_task` 5 (29 Aug), `plan_entry` 45 and **dead since 24 November**,
  `costing_sheet` 4, `press_run` 7, `machine` 2.

What IS working, and heavily: materials (1797 issues, 1467 batches, 141 GRNs),
dispatch (354 lines, written daily), purchase orders (433 items), job card
fabrication (1666 rows).

## What a packaging ERP has that this does not

Billing, invoicing, receipts and AR are excluded throughout — Busy's, per the spec
header and R1. Grounded against vendor descriptions of packaging ERP and converting
MES (Amtech, ePS CommandCore, Advantive/Kiwiplan, Aptean Flex-Pack, Fabrico,
Shoplogix, Vorne); **that material is vendor marketing and should be read as the
industry describing itself, not as verified fact.**

### Estimating — the core module this system does not have

Every packaging ERP found is built around estimating, not order entry. For cartons
that means board grade and GSM, **ups per sheet, blank size, trim and sheet
optimisation**, make-ready allowance and waste norms, producing a cost before a price
is quoted.

- costing_sheet exists — **4 sheets**, last used 8 Dec.
- Ups / imposition / sheet optimisation — **missing**.
- Estimate → quote → order conversion — **missing**.
- Quote revisions and win/loss reasons — table exists, **empty**.

### Product specification and BOM

- Carton spec (L×W×H, board, flute, colours, coating, dieline, blank size) — `design`
  is half of this, **3 rows**.
- **Bill of materials — absent.** Called the most important gap on 6 Oct.
- Spec version control and customer sign-off — built (design_approval_event), **0 rows**.

**WHY BOM IS NOT NEXT, against the 6 Oct entry.** A BOM hangs off a product master; the
product master here is `design`; and **every one of 396 order lines has no design
linked**. There is nothing to attach a bill of materials to. Fixing the linkage comes
first, and that is an order-desk habit, not a schema.

### Planning and scheduling

- Job planning — **45 entries, dead since 24 November**.
- Finite capacity scheduling per machine — **missing**.
- **Make-ready minimisation** — sequencing by board, colour and die — **missing**.
  Changeover, from the last good sheet of one job to the first good sheet of the next,
  is described as the largest single loss in a short-run converting plant.
- Machine and shift calendar — **missing**.

### Shop floor / MES — the biggest true hole

- Stage tracking — **2.1 events per item**, office-entered.
- Machine run records — `press_run`, **7 rows**.
- Make-ready time vs run time — **missing**.
- Downtime with reasons — **missing**.
- **Setup waste vs running waste counted apart** — missing; `wastage_qty` is one number.
- OEE / utilisation — **missing**. Spec §1 excluded this for a stated reason (no
  process timestamps), which remains true.

### Quality — absent entirely

Rejection reasons and quantities, in-process checks, rework orders, hold/quarantine,
customer complaints and CAPA. **A short delivery from a rejected lot is currently
indistinguishable from one caused by under-printing.** With 90 items 8–30 days late,
this is the likeliest place the explanation lives.

### Procurement

- Goods receipt — **141 GRNs, works**.
- Supplier master with rates and lead times — `vendor` has **1 row**.
- Requisition → supplier PO → receipt against that PO — **missing**. Still the biggest
  structural ERP hole after the floor.

### Actual cost against estimate — what a packaging ERP is for

Material consumed vs estimate, machine hours vs estimate, waste vs norm, margin per job
and per client. **Absent.** The quantity half is within reach: material_issue is the
busiest table in the system.

### Also missing

Maintenance and breakdown history. Transporter master and LR number (the challan carries
transporter, vehicle and e-way bill as free text). **Credit limit enforcement** —
captured on 16 of 18 clients, checked nowhere. Batch traceability for food or pharma
customers, if any.

## The build order this audit argues for

1. ~~**QR on the job card → stage update.**~~ **BUILT 30 Dec (CC16).** Fixes the data,
   not a module.
2. **Rejection and rework.** The missing explanation for lateness.
3. **Make-ready and run time on press_run.** Turns 7 rows into the costing input.
4. **Supplier PO.** Completes procure-to-pay as far as R1 allows.
5. **Estimating properly** — ups, sheet optimisation, waste norms.
6. **BOM** — only once designs are actually linked to order lines.

And the two that are process rather than code, and matter more than any of the six:
**somebody owns the OTD figure and reviews it weekly**, and **stage entry becomes a
gate rather than a request** (an item that cannot be dispatched without a printing
event produces the data by itself).

## Not done, and why

The adoption problem is not solvable by me. I can make entry easier — CC16 does — but
"the floor updates the card" is a decision somebody at JSS enforces. Everything in the
list above is worth less than that happening.

## Auto-close can undo a reopen (found 31 Dec 2026, CC19)

`recompute_po_item_status` reads `closed_manually_at` first, so a manual close
is never overturned. But a **reopen clears that column**, and the item is then
judged on arithmetic alone — so a job reopened with a balance under both
auto-close thresholds is closed again immediately. Since CC19 dropped the month
wait, there is no longer any delay in which the floor could deliver the balance
and make the reopen stick.

**Not built, deliberately.** Nobody has ever reopened a manually closed job — 0
such transitions in `audit_log` — so a suppression column would be machinery for
a case that has not happened. But CC17 (31 Dec) gave Pradeep the power to close
and removed the thirty-day fence, so manual closes are about to become common
and reopens with them.

**If it needs fixing**, the cheap form is a `reopened_at` timestamp set by the
reopen action, which auto-close skips. One nullable column, and useful in its
own right. The expensive form — asking `audit_log` whether this item was ever
reopened — does not belong in a function that runs on every dispatch.

**How it would show up:** somebody reopens a job, tells the client the balance is
coming, and finds it Closed again the next time they look, with no record of
anyone closing it.

## The outward challan generator (asked for 31 Dec 2026, not built)

Utkarsh: *"I also need a full challan generator for anything that goes out.
Keep it different from Dispatch."* Removing the dispatch challan (CC20) was the
prerequisite. The generator itself is not built.

**What exists already:** `JW-YYYY-NNNN` numbers for `job_work_out`, since P17,
with a comment explaining why they are a separate series from the dispatch's
own. `job_work_in` has `our_challan_no` for a party's material going back.

**What does not exist:** any printable document for either. The `(print)` group
now holds costing, items, job cards, planning and press runs — nothing for job
work in or out.

**What "anything that goes out" has to cover**, by what the schema already
knows: material sent to a vendor for a process (`job_work_out`, with
`sent_qty`, the processes and the expected-back date), and a party's own
material going back to them when the work is done (`job_work_in`, whose
`our_challan_no` is the number it would carry). Both are goods leaving the
building on a document somebody signs for, and neither is a sale.

**The rule that constrains it:** rule 5. Quantities, descriptions, dates and
references — no rates, no amounts, no GST. The deleted dispatch challan is the
shape to copy for that, not for its purpose.

## Does HSL coating sit on a laminated sheet? (31 Dec 2026)

`costing_sheet` refuses varnish together with lamination at the database level,
because the rulebook names charging both as the mistake to prevent. HSL coating
and primer were deliberately **not** given that treatment — nobody has said they
conflict with anything, and refusing a combination on a guess would reject real
jobs. If either cannot coexist with lamination, varnish or UV, it is one CHECK
and one test.

## The importer's dispatch-number column (31 Dec 2026)

`format.ts` now offers a column headed **Dispatch no**, which still behaves as a
grouping key: blank allocates one, repeating it puts several rows on one
dispatch note. Production's one non-CH dispatch, `"77"`, came in through that
column — so the office may well be typing **Busy's** challan number there. If
so, the column should feed `busy_challan_no` and the DN should always be
allocated. CC20 preserved the existing behaviour rather than guess.

## Eighths of a bundle? (31 Dec 2026)

0068 admits multiples of 0.25 — halves and quarters — enforced identically by
`job_card_paper_qty_quarter`, `press_run_paper_qty_quarter`, a zod refine in
both validation modules, and `step={0.25}` on the shared input. If an eighth or
a third turns out to be a real quantity, all four have to move together, or
somebody is refused in one place for something the others allow.

## Other quantities that are still whole numbers

0068 changed `paper_qty` only. These are still `integer`, deliberately, and
each would round rather than refuse if a fraction ever reached it:

- `paper_parts` — a sheet is not cut into two and a half pieces.
- `paper_sheets_per_bundle` — a bundle does not hold 500.5 sheets.
- `planned_qty`, `ordered_qty`, `dispatched_qty` — pieces, not bundles.

Listed so that the next person asking "can this take a half" has the answer
without reading four schema files.

## EE follow-ups — the quotation document (opened 31 Dec 2026)

Shipped: the typed multi-item quotation, on the letterhead, ACCOUNTS/Amit/ADMIN
only. See `docs/DECISIONS.md` § EE. What it deliberately left:

- **Default terms in `app_setting`.** Validity, payment, delivery and freight
  start blank on every quotation. If JSS's usual terms are stable, store them
  once and prefill. Small, and the first thing the office will ask for.
- **A quotation from a costing sheet.** The two paths are separate on purpose
  today — `/costing/[id]/quotation` prices one job from the engine, and EE is
  typed by hand. A "bring this costing onto a quotation" button would join them
  without forcing either. Blocked in practice by there being 3 costings, all
  Draft, none approved.
- **The accepted quotation does not become a purchase order.** Marking one
  Accepted records what the customer said and nothing else. Turning an accepted
  quotation into a PO with its items would close the pre-order loop, and is the
  natural next step once anybody has actually sent one.
- **No validity expiry.** `validity_days` prints on the sheet and is enforced by
  nobody. A quotation past its validity still reads as live in the register. A
  nightly pass could move those to `Expired`, now that the cron actually runs.
- **`MAX_RATE` ₹1,00,000 and `MAX_QTY` ten million are unverified guesses.**

## EE2 follow-ups — the challan register

- **Nobody has printed a challan.** The three copies are proven by the build and
  by reading the markup; whether a press-room printer puts the black copy bars
  on the page, and whether three sheets come out in the right order, is
  unverified. One real print answers it.
- **`MAX_QTY` on a challan line is 10,000,000 — UNVERIFIED.** A guess, matching
  the quotation's. Nobody has measured the largest quantity that really goes out
  on one line.
- **The gap panel has never had a gap to report.** Production has zero challans,
  so `missingNumbers()` has only ever been exercised against test data. Its
  first real answer will come from the first voided or skipped number.
- **A challan cannot yet be raised from a job card or a PO item.** It is raised
  from the job-work screens or standalone. If the floor wants "write a challan
  for this job", that link does not exist.
- **`grn.vendor` is still free text**, so a challan's party and a goods
  receipt's vendor are two unrelated strings for the same firm. Moving goods
  receipts onto the vendor master would let a vendor's whole history — what went
  out, what came back, what was received — sit on one screen.
- **Busy's challan number on a dispatch is optional and unchased.** 0066 added
  the field; nothing lists dispatches that still have none. A panel like the
  payment follow-ups one would close that loop.

## EE3 follow-ups — the party job card

- **Nobody has printed one.** The black title bar and the ruled blanks are
  reasoned from CSS that is already in use, not watched coming off a printer.
- **A party card still cannot move through stages.** Utkarsh chose card-only on
  30 Dec. The card now reads as its own document, which strengthens rather than
  weakens the case for stage tracking — there is no PO item behind it to confuse
  the on-time figures with.

## FF follow-ups — the permissions panel

- **Nobody has changed a permission yet.** Every rule is proven against the
  real database and the lockout guard refuses four ways, but no administrator
  has used the screen.
- **Per-person exceptions were NOT built.** Utkarsh chose role-level on 1 Jan.
  If one person ever needs something their role should not have, this is the
  conversation to reopen.
- **A permission change is audited but not listed.** The audit log records who
  changed what; there is no screen that shows the history of a role's
  permissions. Worth building the first time somebody asks "who gave them that".
- **Four resources still lead nowhere** — invoice, receipt, ar_ledger, reports.
  Three are money, which rule 5 keeps in Busy. If they are never going to be
  built, the honest end state is deleting the resource and its grants.
- **The grid is one role at a time.** Comparing two roles means two pages. A
  read-only all-roles view would answer "who can see costing" at a glance.

## FG follow-ups — the confirm dialog

- **The suite still renders no components.** This bug was invisible to 1,341
  tests for three and a half weeks. The standing check added on 1 Jan reads the
  SOURCE of one file; it would not catch the same mistake made somewhere else.
  Real component tests need jsdom and @testing-library/react, which this
  project does not have. That is the gap worth closing.
- **Thirteen of the fourteen actions have still never been exercised.** Only
  the quotation void was reported. The others were equally dead and nobody
  noticed — which says as much about how little of this system is in daily use
  as it does about the bug.

### FH follow-ups (1 Jan 2027)

- **Nobody has removed anything yet.** The refusals are proven against the real
  database; the buttons have never been pressed by a person.
- **Thirteen of the fourteen revived confirm controls are still unexercised.**
  Only the quotation void is known to have been tried, and that by Utkarsh
  reporting it broken.
- **Only `ConfirmButton` has a component test.** The other client components —
  every form in the app — still render nowhere in the suite. jsdom is now
  available for them.
- **Clearing a bill has no screen.** `whyConsignmentCannotBeRemoved` tells the
  clerk to "clear the billing first", and there is currently no control that
  does it — `billingAction` only records a bill. The instruction is a dead end
  until that exists.
- **Pre-existing npm audit advisories** in `@hono/node-server`,
  `@modelcontextprotocol/sdk` and `@vitest/mocker` — all dev dependencies, none
  introduced by the jsdom install. `npm audit fix` would bump them; not done,
  because it was not asked for and could move the test runner underneath a
  green suite.

## FI follow-ups — process kinds and the job-work card

- **Costing's Silver is still one rate.** The job-card side now distinguishes
  Normal, Wet and Thermal silver lamination; `costing_surface` still has a
  single `Silver` priced by a divisor of 175. Splitting it needs three real
  rates from Utkarsh. Until then a silver job costs the same whichever kind it
  is. **Do not invent the divisors.**
- **"Matt" and "Matte".** The job card spells it `Matt`, costing spells it
  `Matte`. Same finish, two spellings, and anything comparing the two will
  quietly not match. Worth settling before something tries to price a card's
  finish automatically.
- **Varnish and Binding have no floor stage.** Both are in the fabrication
  vocabulary; neither maps to a stage, so neither can be booked in as job work.
  If a party ever sends material in for varnishing, it needs a stage first.
- **Nobody has used any of this.** No process kind has been recorded by a
  person, no paper-cutting consignment booked in, no job-work card raised with
  the full spec typed in, and no such card printed. The arithmetic, the database
  rules and the read-back are proven against the real dev branch; none of it is
  proven against a clerk.
- **`PAPER_CUTTING` has no target hours.** Left NULL on purpose rather than
  guessed, with `target_hours_verified` false — nobody has timed a guillotine.
  Until it is measured, paper cutting contributes nothing to a job's projected
  duration.
- **The raise form is long.** It now asks for the whole sheet, collapsed behind
  a button. If the register grows past a few dozen open consignments, raising a
  card may belong on its own page rather than inline.
