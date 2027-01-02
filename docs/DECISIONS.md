# Decisions

Questions raised against [`JSS_MIS_v1_SPEC.md`](JSS_MIS_v1_SPEC.md) and how they were
resolved. The spec is the book of record for *what* the system does; this file records
*why* the implementation looks the way it does where the spec was silent, ambiguous, or
self-contradictory.

Codes (A1, B4, C8…) are referenced from code comments. Keep them stable.

---

## A. Setup

**A1 — Neon.** Project exists. `DATABASE_URL` (pooled) is used by the app;
`DATABASE_URL_UNPOOLED` (direct) by drizzle-kit. Migrations need a stable session that a
pooler cannot guarantee.

**A2 — Stage target hours are placeholders.** The seeded `target_hours` come from an
example workbook and were **never measured on the factory floor**, yet they feed the WIP
ageing calculation. Two consequences, both required: the seed migration says so in a
comment, and `stage.target_hours_verified` stays `false` until a human edits the value,
which the Admin screen surfaces as "unverified". A comment alone is not enough — the
people reading the screen are not the people reading the migration.

**A3 — Client master access.** ADMIN creates, edits, deactivates. ORDER_DESK, PLANNER,
and ACCOUNTS get read and search (Punit cannot enter a PO without picking a client).
OWNER and FLOOR get nothing.

> **Amended by K19 (10 Sep 2026).** ORDER_DESK now has FULL client write — create, edit and
> deactivate. The reasoning below about PLANNER and ACCOUNTS still stands, and K19 also
> closed a hole where they could create clients anyway.

**A4 — User bootstrapping.** Users are seeded with **no usable password**
(`password_hash` null — the account exists but cannot authenticate). Passwords are set
one at a time via a CLI command. Passwords are never written into a config or seed file:
a file containing passwords is a file that can be committed or copied, and a temporary
password that is never written down cannot leak.

---

## B. Contradictions in the spec

**B1 — Section 2's role table contradicts section 6's screen headers.** Section 6 wins
in all three cases:

| Screen | Resolution |
|---|---|
| 6.4 Item Tracker | FLOOR gets read-only access. Ajay looking up an item on his phone is exactly the "stop asking people" use case section 6.4 exists for. |
| 6.8 Dispatch | ACCOUNTS gets it, alongside PLANNER. |
| 6.10 Receipts & AR | OWNER gets read-only access. |

Reports (6.11, no role stated in the spec) go to ADMIN, OWNER, ACCOUNTS.

The resulting matrix lives in `src/auth/roles.ts` and is read by **both** the sidebar and
the server-side guards. Two copies is how navigation and enforcement drift apart.

**B2 — OWNER is globally deny-write.** Enforced as a hard check inside the audit wrapper,
not by hiding navigation. Since every write goes through the wrapper (non-negotiable 3),
there is no route by which a forgotten guard on a future screen could let an OWNER write.

**B3 — Two different definitions of "at risk".** They are two different signals and both
are kept:

- **Item at risk** — committed date within N days and not yet READY (section 6.1). Drives
  the dashboard. N is configurable in `app_setting`, default 3.
- **Stage overrun** — an item has sat in a stage longer than that stage's
  `target_hours` (section 4.1). Drives `v_wip_ageing`.

**B4 — `stage.applies_to` describes the JOB, not the client.** The spec used New/Repeat
for both `client_type` and `applies_to`, but a long-standing repeat client still places
genuinely new jobs, and those jobs do need ENQUIRY and COSTING. Added
`po_item.job_type`, which the spec did not have. `client.client_type` is retained but is
descriptive/reporting only and drives nothing.

**B5 — `purchase_order.status` and `po_item.status` are derived but stored.** This looks
like a violation of non-negotiables 1 and 2, and the distinction matters:

- `current_stage` and `pending_qty` are **never** stored. They are always computed.
- These two status columns **are** stored, because they are filtered and indexed
  constantly, and because `Cancelled` is a human decision that cannot be derived from
  dispatch quantities at all.

The safeguard is that only the recompute function and the explicit Cancel action may
write them. No form ever does.

---

## C. Schema decisions

**C1 — `design.processes text[]` became a `design_process` junction table.** An array
column cannot carry a foreign key, so a typo like `'LAMINATON'` would sit undetected
until a report quietly under-counted. Non-negotiable 4 requires FK enforcement at the
database. As a junction table each row is checked against `stage.code`, and "which
designs need foiling?" becomes an ordinary join.

**C2 — `stage_event` references `stage.code` (text), not `stage.id`.** Stage events are
read directly when debugging derived-stage logic, and `'PRINTING'` is legible where a
uuid is not. The cost is that **stage codes are immutable** — the Admin screen allows
editing name, colour, target hours, sequence, and the optional flag, but never the code.
Changing a code would rewrite history.

Note this forces `stage.code` to carry a **full** unique constraint rather than the
partial one used elsewhere: a foreign key can only target a full UNIQUE. Stages are
configuration and are deactivated rather than deleted, so nothing is lost.

**C3 — Postgres enums for fixed lists; `stage` stays a table.** Anything that varies by
factory process is data; anything that varies only by code change is an enum. Adding an
enum value later needs a migration, which is intentional friction — a new order status
is a decision, not a typo. `committed_date_basis` was promoted from the spec's free text
to an enum on the same reasoning.

**C4 — SYSTEM user.** Nightly recomputes, seeds, and migration scripts have no logged-in
user but still write audit rows. They act as a seeded SYSTEM user (inactive, no password
hash, cannot log in). Migration and import scripts **do** write audit rows — otherwise
the first real audit trail has a hole in it exactly where the historical data arrived.

**C5 — Partial unique indexes.** All natural keys are `UNIQUE ... WHERE deleted_at IS
NULL`. Without the predicate, deactivating client `NAT` would permanently burn the code
`NAT`. Consequence: a deleted and a live row may share a code, which is the intent.

**C6 — Two tables are exempt from the standard column set.** `stage_event` is append-only
(no `updated_at`/`updated_by`/`deleted_at`, since none of those operations are
permitted). `audit_log` is the audit trail itself — auditing it is circular, and a
soft-deletable audit log is not an audit log. Both are enforced by triggers that raise on
UPDATE and DELETE.

**C7 — Numbering uses the Indian financial year, April to March.** `PO-2025-0001` is the
first PO of April 2025 through March 2026. `DSN` is the exception and is not year-scoped
(`fy_start = 0`), because a die or plate design outlives any financial year. Numbers are
allocated with `SELECT ... FOR UPDATE` inside the same transaction as the row they
number, so simultaneous PO entry cannot collide.

**C8 — Cross-entity integrity needs triggers.** Two pairs of foreign keys are
individually valid while jointly nonsense, and both are now blocked at the database:

- a `dispatch_line` whose `po_item` belongs to a different client than its `dispatch`
- an `invoice_line` whose `dispatch_line` belongs to a different client than its `invoice`

**C9 — All six views ship in Phase 1**, even though their screens do not. Non-negotiables
1 and 2 are *implemented* by `v_po_item_status`; until it exists, "derived, never stored"
is a promise rather than a property of the database.

**C10 — All date-boundary arithmetic casts to `Asia/Kolkata`.** A dispatch entered at 9pm
IST is 15:30 UTC the same day, but naive UTC comparison can roll it to the wrong date and
silently corrupt OTD — the one number this system exists to produce. The rule is repeated
at the top of the views migration.

---

## D. Deferred

- **File storage** (`purchase_order.file_url`, `design.artwork_url`) — columns exist and
  hold plain text. Deferred again at the start of Phase 2; see F5. A pasted Drive URL is
  the Phase 2 answer.
- **GST is not calculated here.** Busy is the book of record; tax amounts are typed in to
  match what Busy produced, and `invoice_no` is Busy's number, not one this system
  allocates.
- **Testing is deliberately narrow** — Vitest over the audit wrapper and the constraint
  triggers only. Those are the two things that are silently catastrophic when broken. No
  component tests.

---

## E. Decisions forced during the build

**E1 — Next.js pinned to 15.** `create-next-app@latest` installs Next 16. The stack is
fixed at 15, so it was pinned back to 15.5.23. Two artifacts of the downgrade had to be
corrected: `layout.tsx` used the Next 16 `LayoutProps<>` generic, and `eslint.config.mjs`
used flat-config imports that do not resolve against `eslint-config-next` 15 (bridged
with `FlatCompat` instead).

**E2 — `drizzle-orm/neon-serverless`, not `neon-http`.** The HTTP driver is lower latency
but **cannot do interactive transactions**. The audit wrapper writes the mutation and its
audit row in one transaction, so non-negotiable 3 is only enforceable with the
WebSocket-backed pool. Switching drivers for speed would silently break it.

**E3 — Hard `DELETE` is blocked only on the append-only tables.** `stage_event` and
`audit_log` raise on DELETE. The business tables do not, because the audit wrapper is the
only write path and exposes no hard delete — the application physically cannot issue one.
Leaving raw DELETE available at `psql` is an intentional escape hatch for genuine data
repair, which, being outside the app, is a decision someone has to make consciously.

**E4 — Known npm audit warnings.** `npm audit` reports moderate/high advisories in
`postcss` and `sharp`, both transitive dependencies of Next 15. The only offered fix is
upgrading to Next 16, which the fixed stack forbids. Both are build-time and
image-optimisation concerns rather than request-path issues. Revisit if the stack ever
moves to 16.

Adding `exceljs` in Phase 2 brought one more: a moderate advisory against `uuid` 8.3.2, a
missing buffer bounds check in v3/v5/v6 when a `buf` argument is supplied. It is not
reachable here. `exceljs` imports only `v4` and calls it with no arguments, from a single
file that generates conditional-formatting rule ids
(`lib/xlsx/xform/sheet/cf-ext/cf-rule-ext-xform.js`). Checked rather than assumed, and
worth rechecking if exceljs is ever upgraded.

**E5 — `last_login_at` is not routed through the audit wrapper.** It is session
bookkeeping rather than a business record change, and auditing every sign-in would bury
real changes under noise. The `set-password` CLI *does* write an audit row, because a
credential change is a security event — but it records only that the password changed,
never the hash. An audit log holding password hashes is a second copy of the credential
table with weaker access control.

**E6 — `requireAccess()` is the guard, not `requireUser()`.** Found by testing: a page
that only calls `requireUser()` proves somebody is signed in, not that they are allowed
on that screen, so a FLOOR account reached `/dashboard` by typing the URL even though the
matrix denies it. `src/auth/guard.ts` combines both checks in one call and redirects to
`/forbidden` on failure, so there is no reason for a page to reach for the weaker helper.
Middleware cannot do this job — it runs on the edge and only sees the JWT.

**E7 — Auth.js JWT type augmentation must target `@auth/core/jwt`.** `next-auth/jwt` is
a pure `export * from "@auth/core/jwt"`, so `declare module "next-auth/jwt"` creates a
NEW interface rather than merging with the real one, and the custom fields silently stay
`unknown` at every call site.

**E8 — Guarded pages re-read the account from the database on every request.** Auth.js
does not support database sessions with the credentials provider, so the session is a JWT
and the role and account status inside it are a snapshot frozen for the token's whole
lifetime (eight hours here). Trusting that snapshot means deactivating an account has no
effect until the token expires, and a role demotion leaves the old permissions live for
the rest of the day — both fail open, and neither is visible to whoever made the change.
`requireAccess()` therefore pays one indexed lookup per guarded page to ask who the user
is now. Verified end to end: an already-issued, still-valid session cookie is rejected
immediately after `is_active` is set false.

**E9 — Admin-set passwords are temporary.** When an ADMIN sets a password for somebody
else, `must_change_password` is set and the shell refuses to render until that person
chooses their own. Handing someone a password is unavoidable; leaving it in place is not,
so the password actually in use ends up known only to the person using it. Setting your
own password — from the panel or the CLI — does not set the flag, because being told to
immediately change a password you just chose is pointless friction. The CLI takes
`--force-change` for the case where it is used on someone else's behalf.

**E10 — Lockout guards on user administration.** `/admin/users` is the only way to
administer the system, and a single click can close it to everyone. You cannot
deactivate, delete, or demote yourself, and none of those are permitted against the last
ADMIN **who can actually sign in** — an admin with no password set is not a way back in,
so `activeAdminCount()` requires a password hash. The pages explain why a control is
unavailable rather than showing a dead button, and the server actions re-check
independently, since the page is only the explanation and never the enforcement.

**E11 — Usernames are immutable.** Audit rows and stage events are read by username in
practice, so renaming an account would quietly rewrite who appears to have done past
work. To change one, remove the account and add a new one; the partial unique index
frees the old username for reuse.

**E12 — The grid uses TanStack Table's `/legacy` entrypoint.** v9 ships a new native API
built on atoms, stores, and granular `Subscribe` components. It is more capable, but it is
a much larger mental model and almost every example, tutorial, and answer online is written
against the v8-shaped API — which `/legacy` carries forward on the current major. For a
codebase maintained by one person, matching the documentation that actually exists is worth
more than the newer API's ceiling. The choice is confined to
`src/components/data-table/data-table.tsx`, so migrating later is a change to one file.

**E13 — Only `code` and `name` are required on a client.** A purchase order routinely
arrives before anyone has the GSTIN or the billing address, and a form that refuses to save
without them gets fed placeholder junk that is worse than a blank. Empty fields are stored
as NULL rather than empty strings so "not known yet" stays distinguishable, and an unset
credit limit stays NULL because no limit is not the same as a limit of zero.

**E14 — Stage config saves the whole table at once.** The realistic task is entering
fourteen measured numbers after somebody has timed the floor, not editing one stage in
isolation, so all rows post together and commit in one transaction. The change detection is
extracted into `src/modules/stages/diff.ts` as a pure function so it can be unit tested
without a session: `target_hours` is `numeric(6,2)`, so the database returns `"6.00"` while
the form posts `"6"`, and comparing those as strings would mark every stage changed on every
save and write fourteen meaningless audit rows. Blank and zero are also kept distinct —
blank means no target, zero means the stage should be instantaneous.

**E15 — The "measured" tick can be turned off again.** Editing a target hour ticks it
automatically, since a number a human just typed is no longer the seeded placeholder. But
the box stays editable, because a revised estimate is still an estimate. A2 is about guesses
never presenting themselves as measurements, and that has to work in both directions.

**E16 — The brand indigo IS the section 7 accent.** The JSS mark's darkest colour
(`#3B3288`) is close enough to the "deep indigo" section 7 asks for that they are the same
token rather than two near-identical ones. The cyan and mid-blue exist so the mark renders
correctly and are deliberately not mapped to anything semantic — section 7 permits one
accent, and the logo having three colours is not a licence to colour buttons turquoise.
Dark mode lightens the same hue (`#8279E0`) rather than substituting a different colour.

**E17 — The logo is a redraw, not the original artwork.** `public/jss-logo.svg` was
reconstructed by hand from a raster image, as vectors so it stays crisp at 20px in the
sidebar and in print stylesheets later. It is a close approximation, not the real file.
Every usage points at that one path, so dropping in the genuine vector replaces it
everywhere with no code change.

**E18 — Theme is light / dark / system, not a two-way switch.** "System" is the honest
default for a desktop that follows the OS at dusk, and a plain toggle gives no way back to
it once touched. The toggle is reachable on the login screen too, before sign-in — somebody
on a night shift should not have to authenticate against a white screen first.

---

## F. Phase 2 decisions

Settled 18 Aug 2026, before any Phase 2 code was written, in answer to the ambiguities
raised after reading the shipped Phase 1. The importer requirements these sit alongside
are in [`BACKLOG.md`](BACKLOG.md).

**F1 — `stage_event` writes go through the audit wrapper, via a new `auditedAppend`.**
The wrapper's `AuditableTable` type requires `created_by`/`updated_by`/`deleted_at`, which
`stage_event` deliberately does not have (C6). The effect was that the one table Phase 2
exists to write had no audited write path at all, so non-negotiable 3 and the OWNER
deny-write rule (B2) both had a hole exactly where Phase 2 lands. `auditedAppend` closes
it: insert-only, no update or delete counterpart, same transaction, same OWNER check.
Leaving stage events to write directly and relying on `entered_by` was rejected — that
records who, but nothing records *that a write happened* in the one log that is supposed
to be complete.

The two write paths are mutually exclusive at the type level, and deliberately so:
`AuditableTable` requires `created_by`/`updated_by`/`deleted_at`, `AppendOnlyTable`
requires `entered_by`, and no table satisfies both. A business table therefore cannot be
appended to and a stage event cannot be updated — neither is reachable to write, rather
than merely discouraged in a comment. `tests/audit.test.ts` pins this with a pair of
`@ts-expect-error` directives inside a function that is never called, so `npm run
typecheck` fails the moment either boundary stops holding.

`entered_by` is stamped from the actor rather than accepted from the caller, for the same
reason `auditedInsert` stamps `created_by`: the person the audit row names and the person
the event names must not be able to disagree.

**F2 — Dispatch shows every item with `pending_qty > 0`, not only items at READY.**
Spec 6.8 gates the dispatch screen on `stage = READY`. Applied literally that would hide
precisely the rows Phase 2 needs, because backfilled historical jobs do not arrive at
READY — they arrive already delivered. Items not at READY are shown with a warning badge.
The rule is warn, never block. A gate that is wrong for the current month's real work is
worse than a badge somebody learns to read.

**F3 — Saving a dispatch writes a `DISPATCHED` stage event at the dispatch date.**
`event_at` is the dispatch date, not the moment of typing. `stage_event.event_at` already
means "when it actually happened on the floor" rather than when someone got round to
entering it, and back-dated challans are routine. Using `now()` would compress months of
backfilled history into a single afternoon and make every WIP-ageing and lead-time figure
derived from it meaningless.

**F4 — Stage Update offers stages in one fixed precedence.** Three sources could each
decide which stages apply, so the order between them is fixed rather than left to whoever
writes the query:

1. the design's `design_process` route, when the design has one;
2. otherwise `stage.applies_to` filtered by `po_item.job_type` (B4);
3. `is_optional` narrows within whichever of those applied.

Moving an item *backwards* is allowed, behind a confirmation warning. Rework is real on a
shop floor and a system that cannot express it gets worked around. Backward moves are
logged as ordinary events, because they are ordinary events — `stage_event` is append-only
and a correction has always been an append (C6).

**F5 — File uploads deferred a second time.** `purchase_order.file_url` and
`design.artwork_url` stay plain text columns holding a pasted Drive URL. Vercel Blob is a
new storage dependency, a new failure mode, and a new thing to back up, against a Phase 2
that is already six screens. Deferring costs nothing that is not recoverable: the columns
do not change shape when a real uploader arrives.

**F6 — Cancel ships in Phase 2, for both PO and item.** B5 permits exactly two writers to
`purchase_order.status` and `po_item.status`: the recompute function and an explicit
Cancel action. Building only the recompute half would leave `'Cancelled'` unreachable and
the safeguard untestable.

**F7 — A duplicate `po_no` within a client warns, and does not block.** Historical paper
records repeat and mistype PO numbers, and a hard uniqueness constraint would reject real
data that genuinely exists. The warning is at the form; there is no database constraint,
deliberately.

**F8 — `committed_date` is nullable in the database and required at every human entry
point.** Non-negotiable 6 and the importer requirement in `BACKLOG.md` could not both hold
as written: the column was `not null`, and a historical job copied out of a paper book
genuinely has no commitment attached to it. Recording an invented date would be worse than
recording none, because an invented date is indistinguishable from a real one and would
quietly become part of OTD. The resolution is narrow and has five parts, all of which are
required together:

1. The column becomes nullable.
2. The PO capture form requires it, always. There is no skip button and no exception.
3. The importer is the only path permitted to write null, and only for rows flagged as
   historical.
4. `v_otd` excludes null-committed rows entirely. They must never count as met and never
   count as missed — an item with no commitment cannot be late, and treating it as on time
   would inflate the one number this system exists to produce.
5. Every screen renders a null committed date as "Historical — no commitment recorded",
   never as a blank cell. A blank reads as missing data somebody should go and fill in; the
   whole point is that there is nothing to fill in.

Spec section 10 was amended to match, so the non-negotiable and the schema do not disagree.
This is the only point at which Phase 2 relaxes section 10, and it is written down here
precisely so that it stays the only one.

**F9 — Number allocation does not write an audit row.** Non-negotiable 3 says every write
goes through the audit wrapper, and `number_series` is the one table Phase 2 writes
outside it. The counter bump is bookkeeping rather than a business record change, on the
same reasoning that keeps `last_login_at` out of the wrapper (E5): auditing it would add
two rows of noise to every document created, burying the changes somebody actually needs
to find. Nothing is lost, because the allocated number is a column on the row that
consumed it, and that insert *is* audited — so "which number was issued, to what, by whom"
is still answerable from the log.

The safety property C7 asks for is preserved differently. `allocateNumber` takes a
transaction as a required argument rather than an optional one, so it cannot be called
outside the transaction that creates the row it numbers. If that row fails to insert, the
allocation rolls back with it and the number is not burnt. An OWNER attempting a write
allocates nothing, because the audited insert alongside it throws and takes the whole
transaction down.

**F10 — The financial year comes from the document's own date, not from today.** A PO
dated 28 March 2025 is the 2024-25 financial year's PO whether it is entered that week or
backfilled a year later, and C7 defines the series in terms of the document
("`PO-2025-0001` is the first PO of April 2025 through March 2026"), not in terms of the
typist. Allocation therefore takes the date of the thing being numbered and defaults to
today in IST only when none is given. The consequence is deliberate: the historical import
writes into old financial years' series, so numbers are chronological within a year but
not in creation order — which is correct, and is the behaviour anybody reading
`PO-2024-0007` would assume.

**F11 — The status write lock is a database refusal, not a compile error.** B5 promised
that only the recompute function and the Cancel action may write
`purchase_order.status` and `po_item.status`. Migration 0006 makes that true with a
`BEFORE UPDATE` trigger on both columns, keyed on a transaction-local setting
(`jss.allow_status_write`) that only those two writers turn on. Excluding `status` from
the TypeScript update types was considered and rejected on the same reasoning that put
the dispatch quantity ceiling in a trigger rather than in the application: a rule that
lives only in TypeScript is a rule the import script does not have, and a `psql` session
does not have at all.

`set_config(..., is_local => true)` is used rather than a session-level `SET`, because it
reverts on commit or rollback and is therefore safe behind a connection pooler in
transaction mode — which is exactly what `DATABASE_URL` is. `INSERT` is guarded as well as
`UPDATE`, or the lock could be sidestepped by creating rows that are born `Closed`; the
guard permits the `'Open'` default and nothing else.

The recompute half needs no application call site at all. It runs from `AFTER` triggers on
`dispatch_line`, on `dispatch` (cancelling a whole challan changes every item on it
without touching a single line row), and on `po_item.ordered_qty`. The spec asks for
"derived nightly + on write"; doing the on-write half in the application would mean every
future screen touching a dispatch has to remember to call it, and the screen that forgets
produces a wrong status that looks exactly like a right one.

Both recompute functions read `dispatched_qty` from `v_po_item_status` rather than
re-summing `dispatch_line`. That is measurably slower and worth it: the rules about which
challans consume order quantity then have one definition instead of two that can drift,
and the symptom of drift would be a status column disagreeing with the pending quantity
printed beside it.

`Cancelled` is never derived away, in either function. It is a human decision and dispatch
quantities have no opinion about it.

**F12 — The recompute writes its own audit rows.** It writes `status`, and non-negotiable
3 says every write is audited, so it inserts an `audit_log` row attributed to the SYSTEM
user (C4) inside the same transaction as the change. The `audit_log` schema comment
already anticipated this. Volume is a non-issue because the functions only write when the
computed value actually differs: a nightly sweep across unchanged rows logs nothing, and
an item transitions `Open → Closed` about once in its life.

These rows carry only the `status` field in `before`/`after`, not the whole-row snapshot
that `src/db/audit.ts` writes. The wrapper serialises JavaScript objects and so produces
camelCase keys, while `to_jsonb()` in SQL would produce snake_case ones; a partial object
is visibly a delta and cannot be mistaken for a snapshot in the wrong shape.

**F13 — The quantity ceiling is now enforced from both directions.** Migration 0001 stopped
`SUM(dispatch_line.qty)` exceeding `ordered_qty` by growing the dispatch side. Nothing
stopped the identical violation being reached from the other side — reducing `ordered_qty`
below what had already gone out. That path produces no error anywhere. It produces a
negative `pending_qty`, which surfaces as a minus sign in a column on the Item Tracker and
an item that quietly drops out of every "still owed" filter. Reducing an over-entered
order is legitimate, so the guard blocks only the part that is not: the challans have to
be corrected first, which is where the wrong number actually is.

**F14 — The six views are described to TypeScript, and deliberately not in the schema
barrel.** Until Phase 2 the views existed only in Postgres: correct, tested, and reachable
from `psql` and nowhere else. That is the state most likely to produce a second definition
of `pending_qty`, because a screen author who cannot select from `v_po_item_status` will
rebuild the arithmetic in a query instead — and the moment two definitions exist, one of
them is wrong (non-negotiable 2).

`src/db/views.ts` declares all six with `.existing()`, which tells drizzle-kit that
something else owns the definition. The file is kept OUT of `src/db/schema/index.ts`,
because that barrel is what drizzle-kit reads to decide what it manages; keeping views
outside it means no future `db:generate` can decide to emit a `DROP VIEW`. Queries do not
need the barrel — the view object carries its own definition. Verified: `db:generate`
reports no schema changes with the file present.

All six are described even though Phase 2 reads only the first, on the same reasoning as
C9. `tests/views.test.ts` selects every declared column from every view, so a column
renamed in a migration fails a test rather than a screen.

**F15 — The stage pill lightens in dark mode rather than switching colour.** Section 7
specifies the stage colour at 12% opacity behind solid text, which is a light-mode
instruction: a 12% wash of a dark slate is invisible on a dark background, and the solid
text on top of it is unreadable. Dark mode therefore lifts the tint to 22% and lightens
the text with `color-mix`, keeping the single hex from the `stage` table as the only
input — the same approach as the brand indigo in E16.

Non-negotiable 5 is what shapes the component: there is no map from stage code to colour
and no default palette. The colour and the label both arrive from the `stage` table via
`v_po_item_status`, so recolouring a stage on the Admin screen recolours every pill in the
app, and a stage added to the table renders correctly the first time it is used.

The tint rules are scoped with `:not(.stage-pill--none)` rather than being overridden
afterwards. Found by checking dark mode: `.dark .stage-pill` out-specifies
`.stage-pill--none` two classes to one, so the neutral "not started" pill was painted with
an unset `--stage-colour`, which `color-mix` resolves to fully transparent. An invisible
pill, in dark mode only — the kind of thing that ships unless somebody actually looks.

**F16 — Approval is an action, not a form field.** Spec 6.5 asks for "approval action with
timestamp", and the difference from a dropdown matters: `design.approval_status` is the
gate on whether anything goes to plate, so somebody editing a paper size should not be
able to approve the artwork on the way past. It sits in its own panel below the form with
its own buttons, alongside retire and remove, in the same shape the client screen uses.

Moving OFF `Approved` clears `approved_at` and `approved_by`. The database's
`design_approval_complete` check only constrains the `Approved` case, so nothing else
would stop a rejected design still displaying the name of the person who approved an
earlier version of it.

**F17 — Removing a process from a design's route and adding it back RESTORES the row.**
`design_process` carries a full unique constraint on `(design_id, stage_code)`, not the
partial one used for natural keys (C5) — correct for a junction row, since there is no
code to free for reuse. The consequence is that a soft-deleted route row is still visible
to the constraint, so re-adding lamination to a design that once had it cannot be an
insert. The write path restores instead. `tests/design-route.test.ts` pins both halves:
that the naive insert genuinely fails with the constraint name, and that restoring is the
way through. Without the first assertion the second reads as unnecessary ceremony and gets
simplified back into a bug.

**F18 — `stage.is_process` separates floor work from order lifecycle.** The design route
editor read every active stage, which non-negotiable 5 requires but meant ENQUIRY,
COSTING and PO_RECEIVED were offered as manufacturing steps. Nothing broke; they are simply
not things a design "passes through" the way LAMINATION is.

`stage.is_process` now carries that distinction, seeded in migration 0007:

- **true** — DESIGN, MATERIAL_READY, PRINTING, LAMINATION, UV, FOILING, DIE_CUT, PASTING.
  Things that happen to paper.
- **false** — ENQUIRY, COSTING, PO_RECEIVED, APPROVED, READY, DISPATCHED. Things that
  happen to an order.

It filters the design route editor and **nothing else**. Stage Update offers every stage
regardless, because Preeti has to move a job to READY and to DISPATCHED and neither is a
route step — the flag describes what a design's route may contain, not what a stage event
may be.

The column defaults to true, on the grounds that a stage added later is far more likely to
be a new floor process than a new lifecycle point, and that offering one option too many
in the route editor is a smaller error than silently hiding a real process. It is editable
on the Admin stage config screen, so the factory's vocabulary can change without a
migration — which is the same reasoning that keeps stages in a table rather than an enum
(C3).

**F19 — A PO item and its opening stage event are created together, always.** Spec 6.3
asks for a `PO_RECEIVED` event per item on save. It is written in the same function that
inserts the item — `insertPoItem` in `src/modules/purchase-orders/actions.ts` — rather than
alongside it at each call site, so there is no path that produces an item with no stage
history. That matters because an item whose `current_stage` is null is indistinguishable
from one somebody forgot to update, and the Item Tracker exists precisely to answer "where
is this?" without asking a person.

The event is dated by the **PO date**, not by the clock, on the same reasoning as F3 for
dispatch: a PO entered three weeks late is three weeks old, and dating it now would make
every ageing figure derived from it wrong in the flattering direction. `startOfDayIST()`
in `src/lib/dates.ts` does the conversion, and is the TypeScript counterpart of
`today_ist()` in the views (C10). A test asserts the resulting UTC instant, because the
whole point is that a naive parse would land on the wrong day.

**F20 — The PO capture form holds everything in React state.** Not a style preference. The
duplicate-PO-number question (F7) sends the form back to ask, and an uncontrolled form
whose fields reset at that moment would discard a ten-line purchase order to query a typo.
Rows also have to be addable and removable, which needs state regardless.

The confirmation itself rides on the "Save anyway" **button's** own `name`/`value`, not a
hidden input driven by state. Found while writing it: a click submits before React
re-renders, so a state-driven hidden input would arrive one submit late — the form would
ask the same question twice and the second answer would be the one that counted.

Items post as parallel arrays, one entry per field per row. Every row renders every field
including the empty ones, so array index i is row i throughout; a form that conditionally
omitted an input would silently shift every subsequent row's data by one.

**F21 — Cancelling a PO cancels its open items with it.** Otherwise the header reads
Cancelled while its items stay Open, and they go on appearing in the Item Tracker and on
Stage Update as live work against a dead order — the "stop asking people" failure the
tracker exists to prevent. Items already `Closed` are left alone: they were delivered, and
cancelling the order does not unhappen that.

Reinstating sets status back to Open and then runs the recompute rather than assuming Open
is right, because an item that was fully dispatched before being cancelled belongs at
Closed. Both directions go through `withStatusWrite` and the audit wrapper, so the Cancel
action is exactly the second sanctioned status writer B5 named — and nothing else.

Removing an item is separate and is for one entered by mistake. It is refused outright
once anything has been dispatched against it: soft-deleting then would leave live
`dispatch_line` rows pointing at a row nothing displays, while the challan still says the
goods went out.

**F22 — The Item Tracker's search state lives in the URL.** Query and the "open items only"
filter are both search parameters, so a search is a link. Preeti can send Punit the exact
screen she is looking at, the back button does what it appears to do, and the matching
rules stay in one SQL statement rather than being half-duplicated in the browser. The
input is debounced at 250ms — short enough to feel immediate at typing speed, long enough
that "NAT-2026" is one query rather than eight.

"Open items only" defaults ON. The question this screen answers is almost always about work
in progress, and a tracker that buries eighty live items under two years of delivered ones
answers it slowly.

**F23 — Search results sort overdue first, then nearest commitment, with NULLS LAST spelled
out.** Postgres sorts nulls FIRST in ascending order, so without the explicit `NULLS LAST`
every imported historical row — the ones with no committed date at all (F8) — would sit
above live work on the screen whose entire purpose is answering "where is this?". It is the
kind of default that produces a screen nobody trusts and nobody can quite explain.

**F24 — One search box across five fields, not five boxes.** Spec 6.4 lists item code, item
name, client, PO number and job card number. They are matched together with ILIKE, because
somebody being asked "where is the Nature carton?" has a fragment rather than a field name,
and frequently does not know whether the number they were given is ours or the client's.
Job card number is matched through an `EXISTS` rather than a join, so an item with three
job cards still returns once.

**F25 — The tracker shows no Invoices panel.** Spec 6.4 lists linked invoices, which are
Phase 5. An empty panel labelled "Invoices" on a screen that cannot yet have any is a
question rather than an answer — unlike the dashboard tiles, which say which phase they
arrive in because their whole layout is the point. Job cards are handled the other way and
are queried now, appearing only when there are any: they arrive in Phase 4 without changing
a screen people have already learned.

**F23 — A DISPATCHED stage event is written only when an item is FULLY delivered.** Spec
6.8 says the event goes in "where fully dispatched", and the distinction is load-bearing: a
partial delivery leaves the remainder in production, so moving the item to DISPATCHED would
take it off Stage Update while work continues on it. Partial delivery is the normal case
here, not the exception.

Which items qualify is read from `v_po_item_status` **after** the lines are written and
inside the same transaction, never worked out from the form. `pending_qty` is derived
(non-negotiable 2), so the view is the only thing that knows whether a partial delivery
from a previous month already covered part of this order.

The event is dated by the **dispatch date** (F3), and is skipped when the item is already
at DISPATCHED — so editing a challan does not stack duplicate events. An item that was
reopened by a cancelled challan and then completed again does get a second one, which is
correct: it happened twice.

Removing a line or cancelling a challan does **not** remove the events they caused.
`stage_event` is append-only (C6) and the item having reached DISPATCHED is a thing that
happened; moving it back is a Stage Update, and appears as a further row.

**F24 — Dispatch header editing cannot change the client.** Every line's item belongs to
the current one and the cross-client trigger (C8) would refuse, so the field is not
offered. Moving a delivery to another client means entering it as a different challan,
which is also what actually happened.

Changing the dispatch DATE is allowed, and the DISPATCHED events already written keep their
original date. That is not an oversight: a correction to history is an appended row, never
an edit to an old one, and the timeline showing both is the honest record.

**F22 — A Draft challan is typed but not gone, and consumes nothing.** Until migration
0008 everything that asked "which challans count?" asked it as `status <> 'Cancelled'`, so
a draft reduced `pending_qty` exactly as a dispatched one did. Starting a draft therefore
made an item disappear from the list of what a client was still owed, which is the opposite
of what a draft should mean.

The definition is now a POSITIVE list: goods have left when the challan says
`'Dispatched'`. Positive rather than `NOT IN ('Draft', 'Cancelled')` because the failure
modes are not equal. If a status is added later, an exclusion list would silently start
counting it — over-counting hides work that is still owed, and nothing surfaces it. A
positive list would silently stop counting it, which shows up as quantity still owed and
gets noticed.

Three things had to move together, and the change is wrong without any of them:

1. **The views.** `v_po_item_status` and `v_client_summary`'s own `dispatch_value` CTE,
   which joins `dispatch_line` directly rather than through the spine view. Missing the
   second would have left a client's dispatched VALUE counting drafts while their pending
   QUANTITY did not — a disagreement nobody reconciles until it is queried in a meeting.
2. **The quantity ceiling.** `dispatch_line_guard()` now uses the same definition, so
   "consumes order quantity" has exactly one. A line on a non-dispatched challan is not
   checked at all, because it consumes nothing yet.
3. **A new guard on the transition**, which is the hole this change opens. With drafts not
   counted, a draft for 1000 and a dispatch for 1000 against an order of 1000 are each
   individually valid and jointly impossible; promoting the draft would put 2000 against
   the item. The line-level trigger cannot see it, because promoting a draft touches no
   line. `dispatch_consumption_guard()` fires on the transition INTO consuming — becoming
   `'Dispatched'`, or being restored from a soft delete while already `'Dispatched'` — and
   names the first item that does not fit.

On the application side, promotion is the moment the goods left, so it is the moment the
DISPATCHED stage events are written (F23's rule, at the new time). Creating a draft writes
none; marking it dispatched writes them, dated by the challan; reinstating a cancelled
challan does the same, because that is also a transition into consuming.

**F25 — F4's precedence is a pure function, tested without a database.**
`src/modules/stage-update/precedence.ts` holds `stageChoicesFor()` and
`isBackwardMove()`, extracted from the screen for the same reason the stage-config diff was
(E14): this is the rule most likely to be argued about a year from now, and an argument is
far easier to settle against a test than against a component.
`tests/stage-precedence.test.ts` runs in about a tenth of a second with no database, no
session and no browser.

The function returns TWO lists rather than one filtered list — `route` and `other` — which
is how F4 and F18 hold together. F4 says the design's route takes precedence over
`applies_to`; F18 says Stage Update still offers every stage, because Preeti has to move a
job to READY and DISPATCHED and neither is a route step. So precedence orders the dropdown
rather than trimming it: the item's own route comes first under a heading that says why it
is the route, and everything else follows under "Other stages". A test asserts the two
lists together are always exactly the whole table — a dropdown that hides the stage
somebody needs at 6pm gets worked around, and the workaround is worse than the wrong order.

`is_optional` filters neither list. It is carried through so the screen can mark a stage as
one not every job needs, which is guidance rather than a restriction.

**F26 — The direction of a stage move is never validated on the server.** Backward moves
are allowed (F4), and the confirmation lives at the screen where the person can see what
they are about to do. Enforcing it in the action would make rework impossible rather than
deliberate, and rework that the system refuses to record is rework that happens anyway and
goes unrecorded.

The confirmation dialog's confirm button is a plain submit, so the click that confirms is
the click that submits — the same trap as the duplicate-PO button in F20, where a state
flag set on click arrives one submit late. It reaches the form by NAME (`form="..."`), not
by containment; J17 explains why the original containment did not hold.

**F27 — The phone view omits everything except the stage, deliberately.** Spec 6.7 asks for
"card list, large tap targets, single stage dropdown, nothing else", and the omissions are
the design: no bulk select, no remarks, no event time. Ajay is standing next to a machine
holding a phone in one hand, updating what just happened, and every field that is not the
stage is a field he has to get past. The desktop grid has all three, because Preeti is
catching up on a day at a keyboard and the event time is the difference between WIP ageing
that means something and WIP ageing that measures typing.

Both layouts are rendered and CSS decides which is visible, rather than measuring the
viewport in JavaScript — server-rendered markup that does not depend on a measurement
cannot flash the wrong layout before hydrating.

The desktop event-time field is a `datetime-local`, which carries no timezone. It is typed
by somebody standing in the factory, so the action parses it as IST explicitly (C10).
Letting it fall through to the server's local time would silently shift every batch entry
by five and a half hours.

**F28 — The importer is its own resource, granted to ADMIN and ORDER_DESK.** It writes
purchase orders AND dispatches, so granting it to ORDER_DESK is a deliberate widening:
Punit cannot reach the Dispatch screen but can create dispatch rows through a bulk import.
That is what the requirement asks for — "later batch catch-up by a data-entry person" — and
the importer is a far more constrained instrument than the dispatch screen. It only records
deliveries that already happened, every row is previewed before anything is written, and a
whole batch can be reversed in one action.

**F29 — Validation is a pure function, and it is the whole safety of the feature.**
`src/modules/imports/validate.ts` takes strings and lookups and returns a verdict per row.
No database, no file parsing, no session — so the rules that decide what reaches the
database are tested directly rather than through an upload. Three of them are worth
restating:

- ~~**An unmatched client is refused, never created.** Auto-creating from a spreadsheet is
  how "Nature Packaging", "Nature packaging Pvt Ltd" and "NAure Packaging" become three
  customers nobody notices until a report is split three ways.~~ **Superseded by F32**,
  which keeps the reasoning and changes the rule: creation is allowed where nothing on
  file resembles the name, and a name that resembles one goes to a human instead of being
  refused outright. The three-spellings failure is still the thing being prevented — it is
  now prevented by the near-match check rather than by refusing everything.
- **An error stops its own row and nothing else.** Forty jobs with two bad dates import
  thirty-eight.
- **Dates are read day-first.** Not cosmetic: `03/04/2026` is a different day under each
  convention and both parse silently, so guessing would put a job three weeks out with
  nothing to show for it. A blank committed date is accepted and flagged (F8); a committed
  date that is present but unreadable is refused, because importing it as blank would hide
  a typo.

Rows sharing a client and PO number become items on ONE purchase order, and rows sharing a
client and challan number go on ONE challan. Rows with no challan number get one each,
since merging every un-numbered delivery in a file into a single challan is not what
happened.

**F30 — The confirm step re-validates everything server-side.** The preview travels to the
browser and the raw rows come back with it, which is a convenience and not a trust
boundary: only rows the second pass accepts are written, so nothing can be posted in that
the validator would have refused. The lookups are re-read too, because the database may have
changed since the preview was produced.

The parser and the template are two readings of one format, kept in a single `COLUMNS`
array. When they drift the failure is unpleasant in a specific way — the template teaches
somebody to fill in a file the importer cannot read, and the error arrives as "PO date is
blank" on a spreadsheet where the PO date is plainly filled in — so a round-trip test
builds the template, writes rows into it and parses them back.

One thing that only showed up in that round trip: a date cell with no date format reads
back as the raw Excel serial (`46117`), and `46117` is a perfectly plausible quantity. Only
knowing which COLUMN a value came from makes it a date, so `COLUMNS` marks the date fields
and the parser converts serials in those columns alone.

**F31 — Undo is a soft delete, and cannot be anything else.** `stage_event` is append-only,
enforced by a trigger, so the PO_RECEIVED and DISPATCHED events a batch wrote cannot be
removed. Soft-deleting the `po_item` rows takes them out of `v_po_item_status` and every
view built on it, leaving those events attached to rows nothing displays. That is the right
outcome rather than a workaround: what was entered and then withdrawn is exactly what an
audit trail is for.

Only rows CARRYING the batch id are touched, which is what makes attaching safe. An order
the batch added an item to but did not create keeps its null `import_batch_id` and survives
with everything else on it. Dedupe keys are built from live rows only, so an undone batch
stops blocking a re-import — undo exists so a bad spreadsheet can be fixed and run again.

**F32 — The importer matches clients tolerantly, creates them where there is no doubt, and
refuses to decide where there is.** Amends F29's first bullet, which refused every
unmatched name outright. That rule was safe and unusable: the paper book says
"NATUREEXPERT AYURVEDIC PVT LTD", the client list says "Natureexpert Ayurvedic", and forty
rows were refused over a difference nobody would call a difference.

The replacement has three outcomes and the third is the whole point.

1. **Normalise both sides before comparing.** Lowercase, collapse internal whitespace,
   trim, strip trailing punctuation, and strip legal suffixes from the end — pvt, pvt.,
   private, ltd, ltd., limited, llp, & co, and co, co., inc — repeatedly, so "pvt ltd"
   comes off in two passes. A company does not become a different customer on the day
   somebody stops typing "Pvt Ltd" after its name. A name that is *nothing but* a suffix
   keeps it, because stripping "Ltd" to an empty string would make it match every other
   name stripped to empty. Codes are matched exactly and are **not** suffix-stripped: a
   code is an identifier, not a name, and is tried first.

2. **Exact after normalising → use the existing client, silently.** No note on the row.

3. **Nothing resembling it → create it.** Stored with the name **as typed in the sheet**,
   casing preserved — normalising is for comparing, never for storing. The row carries
   `import_batch_id`, which does two jobs: it puts the client inside that batch's undo, and
   it is what the "created by import, unreviewed" filter on the client list selects. The
   `code` is generated (first three letters of the first word, numbered on collision:
   NAT, then NAT2), which is a placeholder that wants attention — and attention is exactly
   what that filter exists to send.

4. **Similar but not identical → decide nothing.** The row is flagged in the validation
   preview with both names side by side and a per-row choice: use the existing client, or
   create a new one. Undecided rows are excluded from the import as firmly as refused ones,
   whether or not anybody looked at the screen. Without this, auto-creation *is* the
   three-spellings failure F29 was written to prevent.

**The similarity measure is trigram Jaccard — `|A ∩ B| / |A ∪ B|` over word-padded
character trigrams, the same thing Postgres `pg_trgm.similarity()` computes. The threshold
is 0.45.**

Trigrams rather than Levenshtein because they ignore word order and degrade gracefully
with length difference, and because matching pg_trgm's definition means this can move into
SQL later without the numbers shifting under the threshold. It runs in TypeScript for now
so F29's "validation is a pure function" property survives.

0.45 was calibrated against realistic client names rather than picked. Genuine variants
score from about 0.48 up — "Naturexpert Ayurvedic" against "Natureexpert Ayurvedic" is
0.88, "Aarav Carton" against "Aarav Cartons" 0.80, "Amrit Pharmaceuticals" against "Amrit
Pharma" 0.52, "Perfect Print Solutions" against "Perfect Prints LLP" 0.48. Unrelated names
score below about 0.12 — "Zenith Graphics" against "Ganesh Packaging" is 0.03. Nothing in
that sample lands in between, so the threshold sits in open space rather than on a cliff
and being slightly wrong either way changes no answer. It errs LOW deliberately: a name
sent to review that did not need it costs one click, and a name created that should have
matched costs a duplicate customer and a report split in two.

**A token-containment rule ignores the threshold entirely.** If one normalised name's words
are wholly contained in the other's, it goes to review whatever it scores. "Bharat Box"
against "Bharat Box Makers" scores 0.59 and "Ganesh Packaging" against "Ganesh Packaging
Industries" 0.61 — dragged down by the length difference however identical the shared part
is — and a name that is entirely a subset of another is the most likely duplicate shape
there is.

**A fifth outcome had to be invented: ambiguity.** If two live clients normalise to the
same string — "Acme Packaging" and "Acme Packaging Pvt Ltd" both on file — the row is
REFUSED with an instruction to use the client code, not resolved to whichever came back
first. Picking one is a coin toss that attaches real orders to the wrong customer and says
nothing about it. It is rare by construction, since the near-match rule is what stops such
a pair being created in the first place.

**Decisions are keyed by the normalised NAME, not by row.** That is what makes requirement
5 — two rows in one file normalising to the same name resolve to ONE client — a property
rather than a promise: there is one place to record the answer, so two spellings cannot
become two clients. The control is still rendered on every affected row, so the choice is
made where the row is; setting it on one row settles all of them.

**The preview screen runs `validateRows` itself, in the browser.** A decision changes the
verdict for every row sharing that name and the counts above the grid have to follow, which
otherwise means a round trip per click or a second copy of the rules in the component — and
the moment two copies exist, one is wrong. The upload action therefore returns the INPUTS
(rows, client list, dedupe keys) rather than a verdict. F30 is untouched and is what makes
this safe: confirm re-runs the same function on the server against freshly re-read lookups,
and only what that pass accepts is written. A decision naming a client that has since been
deleted falls back to review and stops its row.

**Undo removes the clients a batch created**, and only those. One it merely matched against
carries a null `import_batch_id` and survives — the same rule that protects a hand-typed
purchase order the batch attached an item to (F31). Clients are soft-deleted last, after
everything pointing at them has gone. Without this, auto-creation would be a one-way door
and "a whole batch can be reversed in one action" would quietly stop being true.

**`client.import_reviewed_at` / `import_reviewed_by` are separate from the batch id**, and
are what makes the filter mean something. The batch id is where the row came from and stays
true forever; reviewing is a thing that happened afterwards. Marking a client checked does
not clear the batch id, because that would silently take it out of an undo the Import
History screen is still offering.

**There is no design lookup to normalise.** The requirement asks for the same treatment on
design lookup by name; the importer's file format has no design column and the write path
never touches `design`, so there is nothing to apply it to. Recorded here so the absence
reads as checked rather than missed.


---

## G. Delegation (BMP Week 9)

The first module in this system that the **v1 spec does not describe at all**. It comes
from the Business Mastery Program rather than from `JSS_MIS_v1_SPEC.md`, and it is
orthogonal to the six build phases rather than jumping ahead of them — nothing in Phases
2–6 is pulled forward by it. Settled 25 Aug 2026, before any code was written.

Its whole output is one number per person: what fraction of the one-time tasks they were
given were finished on time. Every decision below exists to stop that number being
gameable, because a score that can be tidied is worse than no score — it is a false
assurance read aloud in a meeting.

**G1 — Delegation is for ONE-TIME tasks, and everyone is on it.** `delegation` is granted
to every role including FLOOR and OWNER. Accountability that skips the people at either end
of the org chart is not accountability. ADMIN may delegate to anyone; everybody else may
delegate only to themselves, which makes the module usable as a personal commitment log
without letting the org chart be rewritten from a form.

`delegation_scorecard` is ADMIN and OWNER only. It is a screen about people, and the people
on it should not have to discover their own number from over a colleague's shoulder.

**G2 — OWNER may write ONE table, three columns, on his own rows. This is a documented
exception to B2, not a softening of it.**

> **A second exception was added on 8 Sep 2026 — see K15.** The reasoning below is what K15
> argues from, and the cost this decision wrote down ("B2 stops being a sentence anybody can
> check in one place") is now larger by one.

B2 makes OWNER globally deny-write, enforced inside the audit wrapper so that a future
screen which forgets its guard still cannot let an OWNER write. Amit is OWNER and belongs
on the delegation scorecard, which requires him to mark his own tasks done. Three options
were on the table and the reasoning matters more than the choice:

| Option | Verdict |
|---|---|
| **(a) Narrow exception in the wrapper** | **Taken.** |
| (b) A second, non-OWNER account for him | Rejected — see below. |
| (c) He stays on paper | Rejected: a scorecard read aloud in a meeting that omits the most senior person in the room is a political instrument, not a factual one. |

**(b) looks like the conservative option and is not.** Leaving the wrapper untouched feels
safer, but a second account carries a whole ROLE's write surface — every table that role can
touch — to buy that appearance, where (a) grants three columns on rows already assigned to
him. It also breaks one-person-one-identity in the audit log, which E11 established this
system depends on: audit rows are read by username, and two accounts for one human means the
log and the scorecard both attribute his work to two people, or need a "these are the same
person" mapping that has to be maintained and can silently go wrong.

The exception is declared in `src/db/audit.ts`, beside B2 rather than inside the delegation
module, because a rule enforced in one file and excepted in another is a rule that quietly
stops being true. All four conditions are required together:

1. the table is `delegation_task` and nothing else;
2. the operation is UPDATE — `auditedInsert`, `auditedAppend`, `auditedSoftDelete` and
   `auditedRestore` all still refuse an OWNER outright;
3. the row's **stored** `assigned_to` is the actor, read from the database inside the
   transaction and never claimed by the caller;
4. every field written is in `SELF_WRITABLE_FIELDS` — `status`, `completed_at`,
   `blocker_note`. Not one of them: all of them, so a forbidden field cannot ride along
   beside an allowed one.

Condition 4 is the point of the whole module. `expected_date`, `task` and `assigned_to` are
not on the list, so the one person nobody can overrule still cannot move his own deadline,
reword his own task, or hand it to somebody else.

**Narrower than requested, in one respect.** The option as put was "may write rows where
`assigned_to` = self", which would include INSERT. It is UPDATE only, so Amit cannot create
a task for himself even though other non-admins can self-delegate. His tasks come from the
meeting rather than from himself, which is right for an accountability instrument; widening
it later is a one-line change.

**What this costs, written down because it is real.** B2 stops being a sentence anybody can
hold in their head: "OWNER never writes" becomes "OWNER never writes except one table, three
columns, own rows, update only". `audit.ts` — deliberately generic — now knows the name of a
business table. `audit_log` will contain rows authored by an OWNER, which surprises anyone
who internalised the old invariant. And a year from now, adding a field to
`SELF_WRITABLE_FIELDS` is a two-word edit that will look innocuous.

Only the last has a real mitigation, and it is `tests/delegation-owner.test.ts`: eleven
tests, eight of them negative, pinning every edge of the boundary. The exception is narrow
in FACT only for as long as those pass.

**G3 — Cancelling is not something the assignee can do, and cancelled tasks leave the
score.** These two rules hold together or not at all, and neither was in the original
requirement.

The requirement said the assignee may change `status`, and `Cancelled` is a status. If
cancelled tasks are excluded from the scorecard denominator, an assignee cancels whatever
they are about to miss and scores 100% — silently and completely. If cancelled tasks stay in
the denominator, a task genuinely withdrawn by the person who set it punishes the assignee
forever.

So: only `assigned_by` or ADMIN may cancel, and cancelled tasks are then safely excluded
from `assigned`. Cancelling is not progress on a task; it is withdrawal of the task, which
is the delegator's to decide. This is the same principle the module already rests on —
the person doing the work does not move the goalposts — applied to the case of removing
the goalpost entirely.

Removal (soft delete) is closed the same way and for the same reason, and neither is
available once a task is `Done`.

**G4 — Reassignment is the delegator's, never the assignee's, and never on a finished
task.** Changing `assigned_to` moves a task's whole history onto somebody else, so:

- the assignee may never do it, or anybody could shed a task they were about to miss;
- a `Done` task may not be reassigned by anyone, because its result is already scored and
  moving it would rewrite something that has been read out.

The audit trail requirement is met by the wrapper's existing whole-row before/after
snapshots, which name both people; `reassignmentsFor()` reads exactly those rows back so the
task screen shows the move as a sentence rather than as two JSON blobs to diff.

**The residual risk is stated rather than designed away.** A delegator CAN still move a late
open task off somebody. Refusing that would be worked around by cancel-and-recreate, which
loses the history entirely — so the protection is "the person being measured cannot do it",
and the audit row is what makes the rest visible. That is weaker than airtight and is
recorded here as such.

**G5 — There is deliberately no recurrence field, and this is a constraint against future
requests.** Recurring work belongs on a checklist, which is a different instrument. A
repeating task here either scores once — making the repetition pointless — or scores every
occurrence, drowning genuine one-time commitments under routine ticks. Either way the number
stops meaning what the meeting thinks it means.

Utkarsh asked explicitly to be pushed back on and shown this line if he later requests
recurrence. Treat it the way the section 10 non-negotiables are treated: a constraint set
against a future self, to be raised rather than quietly accommodated. He can still overrule
it; the point is that it is a decision rather than a drift.

**G6 — `days_late` freezes when a task is finished.** The view reads `completed_at` first,
so a completed task's lateness is a fact about the past and stops moving. Reading the clock
instead would make a job delivered two days late grow later every morning.

That ordering is why `delegation_completed_at_only_when_done` exists as a CHECK constraint:
a completion date left behind on a task moved back to In Progress would be read by the first
branch and freeze the task's lateness at a value that is no longer true. Moving off `Done`
therefore clears the date, and forgetting is an error rather than a quietly wrong score.

Early is not negative-late — `GREATEST(0, ...)` — because rewarding earliness pushes people
to pad their dates, which is the failure mode that makes an on-time percentage meaningless.

**G7 — The score is on-time over ASSIGNED, and is NULL rather than zero when there is
nothing to score.** Dividing by `done` would give somebody who completed one task on time
and abandoned nine a perfect 100%; finishing nothing has to score nothing.

`NULL` matters because this screen is read aloud. "No score yet" and "scored zero" are
different statements about a person, and the screen renders the null as an em dash rather
than as 0%.

**G8 — The scorecard has no interaction at all.** No filters, no sorting controls, no row
actions, and type larger than anywhere else in the app. Somebody projects it and talks
through it, and every control on the screen is a thing to click by accident while eight
people watch. It is ordered worst-score-first so the conversation starts where it needs to
rather than wherever the alphabet puts it.

**G11 — An action that removes the row the page is showing has to say where to go.**

Removing a task from its own screen returned a 404. `auditedSoftDelete` takes the row out of
`v_delegation_status`, the detail page reads that view, and the page calls `notFound()` on a
null — so the confirmation for removing something was an error page.

Withdrawing does NOT have this problem and deliberately does not redirect: a cancelled task
still exists and the screen can still show it, which is the whole distinction between the
two buttons (G3). Only removal makes the page unreachable. Both halves are pinned by tests
that assert what `getTask` can still find after each.

The fix follows the `redirectTo` convention already used by the design, PO and dispatch
forms: the action returns where to go and the component pushes there. Calling
next/navigation's `redirect()` inside the action was the obvious alternative and is a trap —
it works by throwing, and every action in this module is wrapped in a try/catch that would
swallow it and report a successful removal as a failure.

**The same defect exists on three Phase 2 screens** and is recorded in
[`BACKLOG.md`](BACKLOG.md) rather than fixed here, to keep this commit reviewable:
`/clients/[id]`, `/designs/[id]` and `/admin/users/[id]` all call `notFound()` on a missing
record while their remove actions return `ok()` with no redirect.

**G10 — An absent form field is null, not undefined, and that shipped as a bug.**

Every status change on My Tasks was silently refused. `FormData.get()` returns **null** for
a field the form did not render; zod's `.optional()` permits `undefined`, not null. The
status form renders the completion date only for Done and the blocker note only for Blocked,
so at least one of the two was always absent — and the schema rejected the whole payload
with "Invalid input" naming a field the person could not see on their screen.

Every test passed while that was true. The rules were tested by calling them with
hand-written objects, and a hand-written object is what the author already believes the form
posts, so it can only ever confirm the belief. The parse step between the browser and those
rules was the one thing nothing exercised.

Two changes, and the second matters more than the first:

1. `absentOrBlank()` in `validation.ts` normalises null and "" to undefined before the inner
   schema sees them. Everything reading an optional value out of a FormData goes through it.
2. `parseStatusPatch(formData)` moved OUT of the action and into `validation.ts`, purely so
   the form contract can be tested with a real `FormData`.
   `tests/delegation-form.test.ts` builds one with exactly the fields each status renders,
   and `tests/delegation-views.test.ts` runs the whole path — parse, rules, normalise,
   write — down to a row read back out of Postgres.

The general lesson is about where the seam was, not about zod: a boundary that converts
untyped input into typed input is the boundary most worth testing from the untyped side,
and it is the one that unit tests structurally cannot reach.

**G9 — The dashboard tile counts what is PENDING, with overdue underneath it.**

The first version showed overdue only, and appeared only when the count was above zero. The
reasoning was sound for an exception metric — a permanent "0 overdue tasks" trains people to
stop reading that corner of the screen — and it was the wrong metric. On any day when
nothing happened to be late, the module vanished from the dashboard entirely, so the one
screen everybody lands on said nothing at all about work they had been asked to do.

The tile now shows **pending** — Not Started, In Progress or Blocked — and is shown even at
zero, because pending is a WORKLOAD figure like "items in production" rather than an
exception. Nothing outstanding is a genuine and useful answer; an absent tile is not. The
overdue count rides underneath in red rather than colouring the number, because five pending
of which two are late is not five late tasks. The whole tile is the link, and it opens My
Tasks, which already defaults to exactly these.

Both numbers come from **one** query (`taskCountsFor`). Two separate counts against a moving
clock can straddle midnight IST and report more overdue than pending — a nonsense nobody
reports and everybody quietly stops trusting.

It is deliberately not a `MetricCard` with a phase placeholder: this module is built, so the
number is real. `MetricCard` grew an `href` for it, which spec 6.1 wants for the overdue and
at-risk tiles too when Phase 3 fills them in — and it refuses to link while a tile is still
a placeholder, since a link to an empty screen is worse than no link.


---

## H. Press runs — ganging (outside the v1 spec)

Roughly three to eight jobs a month are **ganged**: items from DIFFERENT clients printed
together on one plate to fill a sheet. The system could not represent that at all, so the
Item Tracker implied every job ran standalone — false about one job in twenty, and false in
the direction that makes the factory look simpler than it is.

Settled 26 Aug 2026, before any code.

**H1 — Ganging is a grouping ABOVE job cards, not a loosening below them.** `press_run` is a
new table and `job_card.press_run_id` is a nullable foreign key to it. `job_card.po_item_id`
is untouched and still NOT NULL: **one job card is still exactly one PO item.** What changes
is that several job cards may share a run.

This supersedes exactly one line of spec section 3 — *"No ganging across clients in v1"* —
and leaves the cardinality rule beside it (*"one job card = one PO item"*) exactly as
written. A test asserts `po_item_id` still points where it did after a card is ganged, so
the spine rule cannot be broken by the back door.

Nullable is the design, not a convenience: the overwhelming majority of job cards are not
ganged and must stay exactly as they are. A null means "printed on its own", which is both
the common case and the truth about every row that already exists. Nothing is backfilled.

**H2 — Three things this deliberately does NOT do.** All three were considered and excluded,
and the reasons are the point:

- **No cost splitting across clients.** The allocation rule — by ups, by area, by quantity —
  is genuinely unknown. Picking one here would be *inventing* a number rather than
  discovering it, and an invented cost is indistinguishable from a measured one once it is
  in a column. It belongs with the costing engine, which spec section 1 puts out of scope
  for v1 entirely.
- **No shared scheduling or capacity logic.** That is Phase 4 and it needs machine timings
  that do not exist — the same absence spec section 1 already names as the reason this
  system cannot produce utilisation or bottleneck detection.
- **No constraint that ganged job cards share a stage or move together.** They diverge
  legitimately the moment they come off the press: one goes to lamination, another straight
  to die-cut. A rule forcing them to move together would be wrong on the floor within a day,
  and rules that are wrong on the floor get worked around rather than reported.

**H3 — Cross-client is normal here, and there is NO guard against it.** This is the one place
in the system where two clients on one record is correct. Migration 0001's triggers refuse a
`dispatch_line` whose item belongs to another client, and an `invoice_line` likewise (C8) —
because on a challan a second client means somebody picked the wrong row. On a plate it is
the entire reason the plate exists.

So `press_run` has no client column, no cross-client trigger, and nothing on the run screen
is coloured to suggest a mixed client list is a problem. Written down because the
inconsistency with C8 is deliberate and looks exactly like an oversight: anybody "fixing" it
for consistency would be removing the feature.

**H4 — The badge counts the OTHERS on the plate.** "Ganged with 2 others", not "3 job cards
in this run" — the reader should not have to do the subtraction to learn what they wanted to
know. A run holding one card reports zero others and renders as a plain link to the run
rather than as "ganged with 0 others"; that state is real and transient, since somebody
starts a run and adds the second job a minute later.

**H5 — There is no run status, and "open" means recent.** The requirement said "pick an
existing open run", and `press_run` has no status column because a press run is a thing that
happened on a date rather than a thing that is open or closed. Rather than invent a
lifecycle nobody asked to maintain, the picker offers runs from the last 30 days, newest
first, and calls them *recent* on the screen. Older runs stay reachable by number from the
item they were printed with. A real open/closed distinction remains available as a later,
deliberate addition rather than something that arrived by implication.

**H6 — There is no job card screen to hang the action off, so it lives on the Item Tracker.**
Found while planning: nothing in the application creates a job card. Every reference to
`job_card` is a read, `job_planning` is Phase 4 and not in `BUILT`, and `getItemJobCards`
says so in its own comment — *"Job cards are created in Phase 4, so this returns nothing
today."*

Two consequences, both accepted knowingly. A job card screen was NOT built, because Phase
4 features are not built early. And **this feature is inert until Phase 4**: there are no job
cards to gang. It is shipped now because getting the schema shape right before the planning
board is written is worth more than the delay costs.

"Add to press run" therefore lives in the Item Tracker's job cards panel — the only place a
job card is visible today — gated to ADMIN and PLANNER. The Phase 4 planning board will call
the same server action.

Access follows that split: `press_run` is write for ADMIN and PLANNER, read for everybody
else, because the ganged badge links to the run and every role can see the Item Tracker. No
sidebar entry and no list screen, per the requirement — a minority case is reached from the
job it belongs to.

**H7 — A correlated subquery must not use drizzle's `${column}` interpolation, and a shipped
bug proved it.** Found by a failing test on the run picker's job count.

Drizzle qualifies a column reference inside a raw `sql` template only when the surrounding
query has more than one table in scope. In a single-table query it renders bare names, so

```
select count(*)::int from ${jobCard} where ${jobCard.pressRunId} = ${pressRun.id}
```

becomes `where "press_run_id" = "id"` — and inside `from "job_card"` **both** names resolve
to `job_card`. The subquery asks whether a job card's `press_run_id` equals its own `id`,
which is never true. No error, no warning, every count silently zero.

**The same shape had already shipped in `listImportBatches`**, where `liveItems` was
therefore 0 for every batch — and the Import History screen hides the Undo button when that
count is 0. So the batch undo, the entire safety net behind "a whole import can be reversed
in one action" (F31), was **unreachable from the UI** while the data and the action behind
it were perfectly correct. Both are now written with explicit table names and aliases, and
both have a test that fails if the correlation breaks again.

The general rule: in a correlated subquery, write the table names out. The interpolation is
convenient and its failure mode is a plausible number rather than an error.

**H8 — A ganged plate is ONE row on the floor-facing screens, and it has to be opened
before anything on it can be moved.**

Settled 2 Sep 2026, after job cards became creatable (J1) and ganging stopped being inert.

H1 through H7 built the DATA correctly and left the DISPLAY wrong. Preeti and Ajay saw
three disconnected rows on Stage Update for what is physically one trip through the press,
and nothing on the screen said the plate was shared. **Nothing about the data changes
here** — separate job cards, separate clients, separate stage histories, separate dispatch,
separate OTD, exactly as H1 built them. This is a grouping in the UI and nowhere else.

**Only a plate with two or more OPEN jobs collapses.** A run holding one live job is real
and transient — somebody starts a run and adds the second a minute later (H5) — and
collapsing it would add a click to reach a single item while protecting against nothing.

**Several stages are never shown as one.** If every job on the plate is at the same stage,
the collapsed row shows that pill. If they differ it reads *"Mixed — 3 stages"*. Showing
the earliest pill instead would assert exactly the thing H2 took care not to build: ganged
cards are under no constraint to share a stage, and they diverge the moment they come off
the press, one to lamination and another straight to die-cut.

**THE EXPANSION GATE, and the argument on both sides.** A collapsed run carries no
checkbox and no stage picker. The header's select-all covers only what is individually
tickable, so it cannot sweep up a plate nobody has opened.

*For the gate:* one click on a collapsed run would advance several DIFFERENT clients'
items, each with its own committed date feeding its own OTD. And `stage_event` is
append-only (C6, F1) — a correction is another append, so the wrong event stays in the
history permanently. **There is no undo.** One extra click before an irreversible,
multi-client write is cheap.

*Against it:* Preeti's real action after a print run IS "these three came off together,
mark them Printed". Adding friction to the single most common legitimate gang operation is
how a rule gets worked around, which is F2's own reasoning (*"a gate that is wrong for the
current month's real work is worse than a badge somebody learns to read"*) and H2's.

*Resolved by paying for the safety somewhere cheaper:* expansion is required, and an
expanded run carries a **"select all N in this run"** checkbox on its header. The common
case costs two clicks instead of one; the accidental multi-client advance becomes
impossible. The backward-move confirmation additionally names every client when a selection
spans more than one.

**Three details that are easy to get wrong and are therefore pinned by tests:**

- **The run inherits its most urgent member's position.** Rows arrive overdue-first, then
  nearest commitment, and a run takes the slot of its first member. Sorting runs by their
  own date would let a plate carrying an overdue job sink below fresh work.
- **A partly-delivered plate says so.** Stage Update lists open work only, so a run that
  carried three jobs shows two rows once one is delivered. The header reads *"2 of 3 jobs
  shown"* rather than claiming the plate held two.
- **Collapsing a run clears any selection inside it.** Otherwise the next bulk update
  would carry rows nobody can see.

**The phone gets the same rule and loses nothing.** Ajay's collapsed run card has no stage
control, which costs him nothing because that view has never had a bulk control to gate
(F27). Expanding reveals exactly the cards he would otherwise have scrolled past
separately.

**PHASE 4 MUST APPLY THE SAME COLLAPSE RULE. This is written down now so it is not missed
later.** The job planning board (spec 6.6) is the other screen that lists production work
for a human to act on in bulk, and it is the screen where ganging is actually decided. When
it is built:

- a plate must appear as one row there too, for the same reason it does here — three
  entries for one trip through the press is a false picture of the floor;
- the expansion gate applies unchanged, because assigning a planned date to several
  clients' jobs in one unexamined click has the same shape as advancing their stages;
- reuse `groupByPressRun`, `stageSummary` and `selectableIds` in
  `src/modules/stage-update/grouping.ts` rather than growing a second implementation. They
  are pure functions taking rows, not a screen's state, precisely so a second screen can
  call them.

The Item Tracker's ganged badge (H4) is untouched. It answers a different question — "was
this one item ganged?" — from the item's own page, where there is no bulk anything.


---

## I. Tooling register (outside the v1 spec)

The physical tooling the factory owns — plates, foil blocks, dies and embossing blocks.
Punit (ORDER_DESK) owns the register and logs everything. Not in `JSS_MIS_v1_SPEC.md`;
like Delegation (G) and press runs (H) it is orthogonal to the six build phases rather
than pulled forward from one.

Settled 27 Aug 2026, before any code.

**I1 — One table with a type discriminator, not four near-identical tables.** Every
question anybody actually asks of a piece of tooling is the same question for all four
kinds: where is it, what condition is it in, whose job is it for, what replaced it. Four
tables would mean four screens, four queries and four places to forget a filter — and the
first time somebody asks "what is in rack 3" the answer would need a union of all four.

**I2 — One number series per type, financial-year scoped.** PLT, FBL, DIE and EMB, all
through the shared allocator (C7), all taking their year from the tool's MADE date rather
than from today (F10) — a die cut in March belongs to that financial year whether it is
entered that week or a year later.

Worth recording that this cuts against the reasoning printed beside DSN in
`src/lib/numbering.ts`: that series is deliberately NOT year-scoped because *"a die or
plate design outlives any financial year"*, and a physical die outlives it more literally
still. Year-scoped anyway, as specified, and defensibly — `DIE-2026-0007` tells you roughly
when the die was cut, which is the first thing anybody asks about a worn tool. It is one
flag each to change if that reads wrong in practice.

**I3 — `client_id` is derived from the design by a database trigger, not by the action.**
The requirement says "derive from design when linked". Migration 0015 makes that true for
every writer, on the same reasoning as F11: a rule living only in TypeScript is a rule the
import script does not have and a psql session does not have at all. The symptom of missing
it is silent — a tool naming one client while pointing at another client's design, invisible
until the die is sent to the wrong customer.

The column is still STORED rather than always read through the design, because tooling with
no design can still belong to a client. Generic tooling for one customer is real, so the
column has to exist independently — and then the linked case has to be kept honest, which
is what the trigger does. It is a `BEFORE` trigger, so the row is never written wrong and
there is no second UPDATE to audit.

**I4 — "Which designs use it" can only ever be one design.** `tooling.design_id` is a
single nullable foreign key as specified, so a tool belongs to at most one design and the
detail screen shows at most one. Tooling genuinely shared between designs is NOT expressible
today and would need a junction table.

Recorded rather than quietly built: the requirement asks for "which designs use it" in the
plural, and the schema in the same requirement permits only the singular. Faithful to the
schema, and flagged so the gap is a known limit rather than a surprise.

**I5 — No issue/return workflow. `status` is a plain field somebody sets.** Explicitly
excluded: a checkout system is a daily-discipline burden nobody has agreed to carry, and a
half-kept one is worse than none because it still reads as authoritative. If tooling goes
to a vendor, Punit changes the status. There is no "issued to" person, no due-back date,
and no reconciliation — all three would be the beginning of the system that was refused.

**I6 — `colour` is not constrained to plates, though the form only offers it there.** The
requirement calls colour "meaningful for PLATE only", and a CHECK enforcing that was
considered and rejected: foil blocks have a foil colour, and a rule that is wrong on the
floor gets worked around rather than reported (H2's reasoning). So the field is hidden in
the form where it usually means nothing, the database stays permissive, and a value already
recorded on a non-plate is preserved rather than cleared.

**I7 — The four design columns are migrated and then DROPPED, in a three-step sequence
whose last step refuses to run early.**

`design.die_id`, `plate_id`, `die_status` and `plate_status` were free text answering the
same question the register now answers properly. Leaving both would be two sources of truth,
and the wrong one would always have been whichever nobody updated that week. So:

| Step | What |
|---|---|
| 0014, 0015 | create `tooling` and its client-derivation trigger |
| `npm run migrate:tooling` | dry run, then `-- --apply` |
| 0016 | drop the four columns |

**The ordering cannot be got wrong.** drizzle applies migrations in order, automatically, so
a plain `db:migrate` on a database that had not yet run the script would drop the only copy
of that data with no error and nothing to restore from. Migration 0016 therefore opens with
a `DO` block that counts live designs still holding die/plate text with no tooling row
against them, and raises — naming the script — if there are any. Verified in both directions
against the real database before shipping: it refuses while data is unmigrated, and passes
the moment the tooling row exists.

**TWO MISMATCHES BETWEEN THE OLD SHAPE AND THE NEW ONE, and neither is guessed.**

- `location` is NOT NULL and the design record has none. Migrated rows get the visible
  placeholder *"Not recorded — please update"* rather than a blank, which is impossible, or
  an invented rack, which is worse than either. This follows the same rule as A2: data
  nobody measured must not present itself as measured.
- The old vocabulary — Pending, Ordered, Received, Old, NA — is a PROCUREMENT state and does
  not map onto `condition` (what state the metal is in) or `status` (where it is). Guessing
  a mapping would put a value into an enum where it then reads as a fact somebody
  established. The original is preserved verbatim in `remarks` instead.

The PLAN is a pure function (`src/modules/tooling/migrate-from-design.ts`) so the dry run
and the apply compute the same thing from the same input — the report is not a separate
description of what the writer is believed to do. `scripts/migrate-tooling.ts` reads the
four columns by RAW SQL, because they are already gone from the schema file: the script is
the one thing in the repository that reads a pre-0016 shape, so it reaches past the schema
rather than holding the schema back. It stops working once 0016 has run, which is correct —
it has nothing left to do by then.

The `dieplate_status` Postgres TYPE is left in place and still declared in `enums.ts`.
Dropping a column does not drop its type, and removing the declaration would make
drizzle-kit emit a `DROP TYPE` as a side effect of tidying. It costs nothing where it is.

**I8 — The design screen shows the tooling attached to it, and that is what made the drop
possible.** Location and condition come back with each row, so nobody has to open a second
screen to learn where the die is kept — if they had to click through, the panel would have
failed at its only job. Shown to readers as well as writers: knowing where a die lives is
not an editing privilege.

**I9 — ORDER_DESK and ADMIN write; everybody else reads, and FLOOR reads it on a phone.**
Punit owns the register because he is the one who knows what a die is called and where it
lives. Ajay gets it read-only on mobile, which makes the register the second mobile-first
screen in the system after Stage Update — so the results have a card layout where location
is the largest thing on the card, rendered alongside the desktop table with CSS choosing
between them (F27's approach, and for F27's reason: server-rendered markup that does not
depend on a measurement cannot flash the wrong layout before hydrating).

Search covers tool number, name, LOCATION, client and design in one box (F24's reasoning),
with type, condition and status as separate filters — "show me everything Damaged" is a
browse rather than a search, and folding it into the box would match a tool whose remarks
merely mention the word.

**I10 — The register is called "Job Kitting". THAT IS A NAMING CHOICE AND NOTHING ELSE.**

The screen, the sidebar entry and the headings now read *Job Kitting*. The route is still
`/tooling`, the table is still `tooling`, and the resource key in the role matrix is still
`tooling`. Renaming a URL breaks every link anybody has saved and every bookmark on Punit's
phone; renaming the table is a migration that buys nothing. A label is the only thing that
changed.

**IT IS NOT THE KITTING GATE, AND THE TWO MUST NOT BE CONFLATED.** The Business Mastery
Program's kitting gate is the check that **material, plate, die and artwork are all ready
before a job starts** — a go/no-go on a specific job, on a specific day. This register is a
permanent inventory of physical tooling whose central question is *where is the die kept*.
The two overlap on the word and on nothing else:

| | Job Kitting (this register) | The kitting gate (not built) |
|---|---|---|
| Subject | a piece of metal that exists for years | one job, about to run |
| Question | where is it, what condition, what replaced it | is this job ready to start |
| Lifetime | permanent | answered once, per job card |
| Hangs off | `tooling` | would hang off `job_card` |

The gate is recorded in [`BACKLOG.md`](BACKLOG.md) as a future item and is **not built**.
This paragraph exists because the shared word is exactly the kind of thing that gets
"already done" ticked against it in six months by somebody reading a sidebar.

**Two columns added: `ink` and `pantone_no`,** both nullable text, neither constrained to
PLATE. The reasoning is I6's, unchanged: a CHECK restricting them would be wrong the first
time somebody records the ink a foil block runs with, and a rule that is wrong on the floor
gets worked around rather than reported. The form offers them for plates only; the database
stays permissive and preserves a value already recorded against another type.

`pantone_no` joins the search box; `ink` does not. A Pantone reference is an IDENTIFIER —
somebody holding a job sheet that says 485 C wants the plate carrying it, which is the same
lookup as a tool number. Ink is a description, and descriptions in the search box are what
make "Damaged" match a tool whose remarks merely mention the word.

**The provenance box was removed from the tool detail screen,** on request: client, design,
made date, vendor, cost, impressions used and last used. Two consequences follow and are
recorded rather than discovered later:

1. **Five of those fields are now write-only.** `made_date`, `vendor`, `cost`,
   `impressions_used` and `last_used_date` are still on the edit form and are no longer
   displayed anywhere. They can be entered and not read back. Nothing is lost from the
   database, and the form is one edit away from being trimmed to match if that is the
   intent.
2. **The tool → design and tool → client links are gone.** The relationship is now
   navigable in one direction only, from the design screen's panel (I8). Reaching a
   design from its die means going the other way round or searching for it.


---

## J. Job cards and the printed card

Nothing in the system created a `job_card`. Every reference to the table was a read, which
left press runs inert by their own admission (H6) and the Item Tracker's job cards panel
hidden behind a length check that was never true. This section is what changed and why.

Settled 2 Sep 2026, before any code.

**J1 — A job card is released by a person, not minted by a stage event.** The alternative
was a hook inside `updateStageAction` creating the card the first time an item reached a
production stage. It was considered properly and rejected for four reasons, each of which
is enough on its own:

- **The card carries fields a human has to supply.** Paper supply, plate supply, plate/job
  ID and machine are all on the printed sheet. A card created by a stage change is born
  with all four blank and *prints* blank, which is the outcome the whole feature exists to
  avoid.
- **It would mint numbered documents on a mis-click.** Stage Update has bulk select. One
  wrong click with eight rows ticked would allocate eight `JC-` numbers, and a number that
  has been issued cannot be quietly un-issued (C7).
- **Backward moves are deliberately legal (F4)** and no hook can tell rework from a
  legitimate split run. An item returning to MATERIAL_READY after a correction looks
  exactly like an item genuinely starting a second run.
- **It would name a stage CODE inside a write path.** Stages are ADMIN-editable
  configuration precisely so the factory's vocabulary can change without a migration (C3,
  F18). A rule keyed on `MATERIAL_READY` stops firing silently the day somebody renames it,
  and the symptom is cards that quietly stop appearing.

Spec 6.6 already makes creation a human act — *"Assign item → creates `job_card` with
`planned_date`"* — so an automatic trigger would also have contradicted the Phase 4 design
this is building toward. H6 predicted the shape: the planning board will call
`releaseJobCardAction` rather than growing a second write path.

**The cost is real and is accepted knowingly.** This is a new daily discipline, and
disciplines lapse. The mitigation is visibility rather than enforcement: the Item Tracker's
panel now renders even when empty and says "No job card yet", so an unreleased item is a
thing somebody can see rather than a thing they have to remember.

**J2 — `job_card` is its own resource, not part of `job_planning`.** ADMIN and **PLANNER**
write; ORDER_DESK, ACCOUNTS, OWNER and FLOOR read. Folding the grant into `job_planning`
would hand somebody the Phase 4 planning board as a side effect of letting them raise a
card, so the two stay separately grantable. Ajay reads it, because the sheet in his hand
names a card he may want to look up.

> **Amended by J14 (3 Sep 2026).** This decision originally gave ORDER_DESK **write**, on
> the reasoning that releasing a card was order-desk paperwork rather than scheduling. That
> was wrong about what the decision *is* — see J14. Punit now reads job cards and does not
> raise them. The half of J2 that still holds is the separate resource, and it holds for the
> other half of its original reason.

**J3 — A second card on the same item warns, and does not block.** Spec section 3 is
explicit that a PO item may have several job cards, for repeat runs and split runs, while
one card still covers exactly one item (H1). Refusing the second would break the case the
schema was built for, so `releaseJobCardAction` counts live cards and asks. The
acknowledgement rides on the submit button's own `name`/`value` rather than a
state-driven hidden input, for the reason F20 found on the PO form: a click submits before
React re-renders, so a state-driven flag arrives one submit late and the form asks the same
question twice.

`po_item_id` is untouched and still NOT NULL. A test asserts it after a second release, so
the spine rule cannot be loosened by the back door.

**J4 — Three fields exist to be filled in AFTER the card is printed, and the printed card
leaves them blank.** `final_qty`, `wastage_qty` and `execution_remarks` are written by hand
on the sheet at the press and typed back in afterwards, so the record is not only on paper.

The print therefore leaves those three boxes empty **even when the system already holds
values**. That looks like a bug and is the opposite of one: a card is printed before the
run, the numbers do not exist yet, and printing a previously-recorded figure onto a fresh
sheet would be putting the last run's quantity in front of the operator doing this one.

`final_qty` is not capped against `planned_qty`, in the form or the database. An over-run is
ordinary on a press, and a constraint refusing the true number would be answered by typing a
false one — the same reasoning that made a duplicate PO number a warning rather than a
constraint (F7). Both quantities are checked non-negative and nothing more.

**J5 — What the system does not know is printed as a rule to write on, never omitted.**
This is the whole convention of the sheet. Sheets-per-ream has no column anywhere in the
system; an item may legitimately have no design, so size, GSM and paper type may all be
unknown; paper and plate supply may not have been decided when the card was raised. Every
one of those prints as a ruled blank rather than disappearing, because **a missing line is a
question and a blank line is an instruction**. The floor has always written these in ink.

The fabrication checklist prints **every** stage with `is_process = true` (F18), with the
design's route ticked and the rest as empty boxes. Printing only the route would leave an
operator with nowhere to mark a process added on the day. `is_process` is what keeps
ENQUIRY, PO_RECEIVED, READY and DISPATCHED off the list: none of them is a thing that
happens to paper.

Per-process DETAIL — lamination matt or gloss, foiling gold or silver, die new or old — is
handwritten on the rule beside each line and is **not** captured in the database. Adding an
optional detail column to `design_process` was considered. The argument for it is better
than it first appears: matt-versus-gloss is a property of the DESIGN, not of the run, so it
would be typed once and reused rather than becoming a field nobody fills. Two things still
decided against it. `design_process` restores soft-deleted rows on re-add (F17), so a detail
string would silently resurrect stale text when a process is removed and put back. And if
this data is worth holding, its home is a design-level field beside `print_type` and
`no_of_colours`, not a per-process one. The signal to revisit is concrete: if the same word
is written on every card for a design, that is design data and we will know where to put it.

**J6 — The transcription writes three columns and nothing else.** The plan and the outcome
are separate forms and separate actions. Somebody entering a wastage figure a week after the
run must not post the machine and the planned quantity back with it, because the copy in
their browser may be older than the copy in the database. The alternative — one form for the
whole card — would make every late transcription a chance to silently revert a correction.

**J7 — The job card prints. The challan still does not. That is deliberate, and this is the
distinction.**

Phase 3 lists "challan print" and it has not been built, while this print surface — the
first in the system — was built for the job card instead. The rule separating them is not
about which is more important:

> **Print what is read by somebody who cannot open a screen.**

A challan is handled by Preeti, at a desk, with the system already open in front of her. If
she needs to know what is on it she looks at `/dispatch/[id]`. A job card is read by Ajay
and the machine operators, standing at a press, with no screen and no reason to have one —
so the sheet is not a convenience copy of the record, it *is* the record until somebody
transcribes it back (J4).

That rule also says the challan print is still owed: it goes out of the building with the
goods and the party's gatekeeper reads it, and that person has no screen either. It is Phase
3 work and stays Phase 3 work. **Built 8 Sep 2026 — see K14.** Section 7's instruction to treat print stylesheets as
first-class screens is now met by `src/app/(print)/`, which the challan will reuse rather
than reinvent.

---

### J8 to J11 — after the paper card was photographed

J5 said fabrication detail would be handwritten on a ruled blank, and gave reasons. A
photograph of the actual job card overturned all of them. **J5's per-process paragraph is
superseded by J8; the rest of J5 stands, and J4 is unchanged.**

**J8 — Fabrication is its own vocabulary, not a column on `design_process`.**

The plan was one detail field per `design_process` row: lamination matt-or-gloss, UV
spot-or-full. The paper card cannot be expressed that way, and the card is the thing being
replaced:

| The card lists | The stage table has |
|---|---|
| N. Lamination · Thermal · Silver Lamination | one `LAMINATION` |
| UV · Hybrid UV | one `UV` |
| Box Pasting (Plasma) · Box Pasting (Manual) · Lock Pasting · Side Pasting | one `PASTING` |
| Varnish · Embossing | **no stage at all** |

One row per stage cannot carry three laminations. So `stage` keeps answering *where is this
job* and a new `fabrication_option` vocabulary answers *what is done to it*. Neither is
derived from the other, because on this floor they are genuinely different questions —
which is the same reasoning F18 used to separate `is_process` from order lifecycle, taken
one step further.

Thirteen options, seeded from the card **verbatim**, in the card's own order. "N.
Lamination" is not expanded to "Normal Lamination": that is the likely reading and is
unconfirmed, and a guess printed on a floor document reads as a fact (A2). Binding —
Perfect, Side Stitch, Centre Stitch, Hard Bound — is on the card and is **excluded by
decision**.

A table rather than an enum, for C3's reason: the vocabulary belongs to this factory, and a
new finishing process should be a row rather than a migration and a deploy.

**Values are a child table, and that is load-bearing.** With them as rows, a selection
carries a COMPOSITE foreign key to `(value_id, option_id)`, so the database itself refuses
"Gold lamination" — for a psql session and an import script too, not only the form (F11). A
`text[]` column could only be checked by a trigger, which is more code enforcing the same
rule less directly. Same reasoning that turned `design.processes text[]` into a junction
table (C1).

**Where the value is decided is DATA, not a rule in code.** `fabrication_option.value_scope`
says Design, Run or None:

- **Design** — matt-or-gloss, gold-or-silver, full-or-spot. A property of the design, right
  every time it is ordered.
- **Run** — Hybrid UV, Embossing and Die, all of which ask *new or old*. That is a fact
  about THIS run. The design does not change between orders and the tooling does: a flag on
  the design would print "new die" on every card for the next three years. It lives on
  `job_card_fabrication`.
- **None** — Box Pasting (Manual), Lock Pasting, Side Pasting. A tick with no question.

**J9 — Re-adding a removed option starts EMPTY, and the schema is what guarantees it.**

The danger was named before it was built: `design_process` carries a FULL unique constraint
(F17), so a soft-deleted row stays visible to it and re-adding a removed process has to
RESTORE the old row. Put a value on a row with that behaviour and taking Foiling off a
design, then adding it back six months later, silently resurrects "Gold" — indistinguishable
on screen and in print from somebody having chosen it, on a job that is silver.

`design_fabrication` uses the **partial** unique index the rest of the schema uses (C5),
`WHERE deleted_at IS NULL`. A removed row is invisible to the constraint, so re-adding is a
genuine INSERT and the value starts empty. This needed no policy and no branch in the write
path: it is a property of the index, and a test asserts both halves — two rows for one
option on one design, the dead one still carrying its value, the live one carrying none.

An empty answer is a question somebody answers. A resurrected one is an answer nobody gave.

**J10 — Machine is a tick list, because the master already existed on paper.**

`job_card.machine_detail` was free text for two days, excused by there being no machine
master. The card disproved it: Machine Detail there is a printed tick list of the actual
presses. `machine` is now a seeded table and `job_card.machine_id` a foreign key.

Seeded with the two the card prints — SM-72 6 Colour and SM-72 2 Colour, both 20" x 28.5".
No others, because no others have been named and a press nobody named is a press that does
not exist (A2). Adding one is a row.

`machine_detail` is dropped in migration 0021, **the only destructive migration in this
project**. It is safe for a specific reason rather than a general one: the column was two
days old, reachable from one form shipped the same day, and had never existed on production.
The migration header says so and gives the query to check before it is ever run elsewhere.
`press_run.machine` is deliberately left as free text — a run records what a plate went on,
including presses that are no longer in the list.

**J11 — Everything the pen wrote is typed in. Exactly one band stays blank.**

The card's pen-written half — the Paper / Plates / Colour check list, the paper detail band,
and the job execution row — is now typed into the system when the card is made, and
**printed**. J5's convention of printing a ruled blank wherever the system did not know
something is withdrawn: a rule to write on means a fact living on paper only, which is what
this document exists to end. Where a value genuinely was not recorded, the sheet prints an
em dash, and the card's own screen warns before printing which fabrication answers are
missing.

**Final quantity, wastage and the run remark remain the only empty boxes on the page**, and
J4 is unchanged. They do not exist when the sheet goes out.

`job_card.paper_size` is NOT a duplicate of `design.job_size`, and the distinction matters:
the design holds the FINISHED size of the job, while the card holds the PARENT SHEET the run
prints on — 25" x 36" against a carton a fraction of that. Different facts about different
things, and the sheet is chosen per run out of whatever stock is in the building. That is
why it is typed rather than pulled from the design.

The check list is **recorded, not enforced**. Nothing refuses to print a card with all three
boxes clear, because the paper form never did either. It is the kitting gate in miniature,
and building the gate on top of it is a separate decision in `BACKLOG.md`.

**J12 — A released job card can be cancelled, held or removed. Until now it could be
none of those.**

`job_card_status` has carried five values since the schema was written — Planned, In
Process, On Hold, Completed, Cancelled — and **nothing in the application ever wrote the
column.** Every card released said `Planned` for the rest of its life, the Job Cards list's
"open only" filter excluded nothing, and a card raised by mistake was permanent.

That is worse than an omission, because J3 was built on the assumption it was not true. The
second-card warning exists to make an accidental release recoverable, and there was nothing
to recover it with.

**Cancel is the ordinary answer; removal is not.** The distinction is the one the tooling
register already draws between Scrapped and removed (I-series), and it holds for the same
reason:

| | Cancel | Remove |
|---|---|---|
| What it says | the card was raised and the job was dropped | the row should never have been typed |
| Frequency | normal — plans change, clients defer | rare |
| Number | kept | consumed, never reissued |
| History | stays | off every screen, row soft-deleted |

Cancel therefore sits in the status panel and **not** beside the destructive action. Putting
it next to Remove would make somebody hesitate over the safe answer and reach for the unsafe
one.

**A cancelled card stops counting toward the second-card warning.** A card raised and then
withdrawn did not run, and warning "this item already has a card" on the strength of one
somebody deliberately cancelled is how a warning stops being read (J3).

**Removal is refused in two cases, both because it would contradict something physical:**

- **Run figures are recorded against it.** Final quantity and wastage are the record of a
  press run, and the card being a mistake does not unhappen the run. Same shape as
  `removePoItemAction` refusing once anything has been dispatched (F21).
- **It is on a press run.** Removing it would shrink a plate under whoever is looking at the
  run screen. `removeJobCardFromRunAction` already exists and is one click, so the refusal
  names it (H6).

**Moving off On Hold clears the hold reason**, or a card reads as running while still
displaying why it was stopped — the rule F16 applies when a design moves off Approved. The
database already required the reason in the first place: `job_card_hold_reason_required` is
a CHECK, so the rule holds for a psql session too (F11), and the form's message is a
sentence rather than a constraint name.

**The number is never reissued in either case.** `JC-2026-0007` stays consumed after its
card is removed, because the sheet carrying it may already be lying on a press, and a second
card bearing a number somebody has seen on a different job is worse than a gap in the series
(C7).

**J13 — Removing a row redirects on the SERVER. The client-side push it replaces could
not work, and G11 was wrong about how to fix this.**

G11 diagnosed the bug correctly — a page that calls `notFound()` when its row is missing
will 404 the moment somebody removes that row from it — and prescribed the wrong remedy:
return a `redirectTo` in the action's result, and have a `useEffect` in the control push to
it. Every remove action in the system was written that way.

**It loses a race it cannot win.** A server action re-renders the current route as part of
its response. That render calls `notFound()` against a row that has just gone, and React
commits it before the effect that would have navigated away ever runs. Returning a
destination did not prevent the 404; it only made it shorter. Delegation had it worst,
because its `revalidate()` also revalidated `/delegation/<id>` — the page being removed
from — so the re-render was requested explicitly.

The fix is `redirect()` inside the action. G11 avoided it for a real reason: it works by
throwing, and every one of these actions has a `try/catch` that would have caught the throw
and reported the successful removal as a failure. **The answer to that is
`unstable_rethrow(error)` as the first line of the catch** — Next's own control-flow errors
pass through, and genuine errors are still handled. It is now the first line of every catch
in every action file, not only the removes, so a future `redirect()` or `notFound()` in any
of them cannot be swallowed.

**Eight actions converted**: client, design, user, PO item, delegation task, tooling, press
run and job card. The dead `useEffect` pushes are deleted rather than left — a pattern that
looks like it works is how the next person writes a ninth one.

**Create actions keep returning `redirectTo`, and that is not the same thing.** Navigating
to a row that was just created is a navigation to a page that exists; nothing re-renders a
missing row, and there is no race. Only removal had the problem.

**The confirmation survives the redirect** as `?removed=<message>`, which the app shell
turns into a toast (section 7 asks for a toast on save). `ActionToast` is mounted once in
`(app)/layout.tsx` rather than on each list a removal can land on: eight identical
six-line additions is seven chances to forget one, and the one forgotten would swallow the
message silently. It strips the parameter afterwards, so a refresh does not repeat the
toast and a shared link does not carry it.

**J14 — Raising a job card is a floor-planning decision, so it moved from Punit to
Preeti.**

`job_card` write is now ADMIN and PLANNER. ORDER_DESK reads. Nothing else about Punit's
role changes: design creation, PO capture and the Job Kitting register are all still his.

The reason is not "Preeti is more senior" or a tidier matrix. It is that the decision taken
at release is **whether this job runs on its own plate, or gets combined with another
client's small job onto one sheet.** Punit regularly has three or four hotel-amenity soap
wrappers from different clients that would each waste most of a sheet alone. Deciding to
gang them is a judgement about paper and plate cost and about what the press is doing that
day — floor planning, not order-desk paperwork. J2 read the act as "raising a document"
and missed what the document commits the factory to.

`job_card` and `press_run` therefore carry the SAME grant, which they did not have to
before. Ganging is now a choice made while raising a card (J15), so anybody who can raise
one must be able to create the run it goes on. A split grant would have produced a person
who can release a card and then cannot say what it runs with.

The transcription action moves with it. Whoever raises the card is who chases the sheet
back off the floor afterwards, and splitting those two across roles would leave the run
figures belonging to nobody.

**Punit does not lose sight of anything.** Read access covers the Job Cards list and every
card's detail, so he can still answer "has the card for this design been raised, and what
did it run?" — which is the question the order desk actually asks. What he cannot do is
decide the answer.

> **Amended by K11 (8 Sep 2026).** ACCOUNTS now also carries `job_card` and `press_run`
> write. J14's reasoning about WHAT the act is stands unchanged and is why the amendment
> had to grant both: Pradeep is now a third person who can decide that a job shares a
> sheet. What is no longer true is the implied "only Preeti plans the floor" — see K11.

**I11 — `Ordered` joins the tool status list, and `location` becomes nullable for that one
case.**

Punit creates the record when a plate or die is ORDERED from a vendor — status `Ordered`,
vendor filled, location genuinely unknown — and edits **the same row** to `In House` when it
arrives. **Receiving a tool is an edit, never a second record.** A second row would give one
physical die two numbers, and the number is written on the metal (C7): the shelf and the
register would disagree from the day it arrived.

`Ordered` sits FIRST in the enum, before `In House`, because that is where it comes in a
tool's life and enum order is what an `ORDER BY status` would follow.

**The blocker was `location`, and the fix is F8's shape.** The column was NOT NULL with a
CHECK refusing blanks, and the schema comment was emphatic: *"A blank location is the one
thing that makes this register useless."* That is right about a tool on a shelf and wrong
about one that has not arrived — which has no location, as a fact rather than as missing
data. Exactly the distinction F8 drew for a historical row's committed date.

So the column is nullable, and `tooling_location_present_unless_ordered` replaces the
blanket check: **required for every status except `Ordered`**. The useful consequence is
that the flow enforces itself — moving a row from `Ordered` to `In House` cannot be saved
until somebody says which rack it went on. Receiving a tool without recording where it went
is not a discipline anybody has to remember; it is a thing the database refuses.

**A null location is never rendered as a blank.** `locationLabel()` is one function used by
all six places a location appears — the register table, its phone card, the tool's own
screen, the design panel, the job card screen and the printed job card — and it reads *"On
order from Modern Dies"*. A blank on the one field this register exists to answer would say
"somebody forgot to type this" about the one case where nobody forgot (F8's fifth clause,
applied to a different column). Six copies of that decision would be five chances for one to
render an empty cell.

Sorting spells out `NULLS LAST`. Postgres puts nulls first ascending, so without it every
tool still on order would sit above the whole register — the trap F23 named.

**Vendor came back to the form for this.** It was removed with the rest of the provenance
block in I10, and without it "ordered from whom" cannot be recorded, which is most of what
the status is for. It is the only one of those five fields the actions write again; made
date, cost, impressions and last used are still not written by any action.

**This does not become a procurement workflow, and I5 still holds.** Nothing enforces
`Ordered → In House`, there is no expected date, no purchase order link and no
reconciliation. It is one more value on a field somebody sets by hand — which is all I5
ever permitted, and the reason it permitted it: a half-kept workflow is worse than none
because it still reads as authoritative.

**J15 — A ganged plate gets its own printed sheet, and the run owns what the jobs share.**

Punit regularly combines small jobs from different clients onto one sheet — three
hotel-amenity soap wrappers that would each waste most of a plate alone. Until now that
produced two or three job cards for one trip through the press, and the floor had to work
out for itself that they were the same sheet.

**NOTHING ABOUT OWNERSHIP CHANGES.** Each client's design is approved and tracked
separately, each item keeps its own job card, its own committed date and its own OTD. H1
through H7 stand exactly as built. This is one printed document over the top of them, and a
place to put the facts they share.

**`press_run` gains the sheet: paper, plate, supply and machine, plus one set of run
figures.** They are on the run rather than the cards because a ganged run has ONE of each by
definition, and holding them per card would let two cards on one plate disagree about what
they are printing on — the wrong one being whichever nobody updated, which is the failure I7
removed `design.die_id` to avoid.

**THE RESOLUTION RULE, AND IT ONLY GOES ONE WAY: when a card is on a run, the RUN wins.**
Not merged, not preferred-when-blank, not a fallback — any of those gives two answers to
"what am I printing on". A ganged card's own paper and plate columns go dormant; the card
screen says so and stops offering the inputs, and the card's own print resolves through the
run and labels the block *"Paper detail — from run PR-2026-0004"*. `resolvedSheet()` is the
only place that resolution happens, because a second copy is how the sheet somebody reads
stops matching the sheet somebody printed.

**What the run sheet prints, and why it is split that way:**

| | |
|---|---|
| Once, shared | the paper block, the plate and supply arrangement, the machine |
| Per job | client, item, quantity, and its **own** fabrication checklist with its own captured detail |
| Blank | one set of final quantity, wastage and remarks, plus ruled space for a per-client split |

The per-job fabrication is not a formality. H2 deliberately refused to make ganged cards
share a stage precisely because they diverge the moment they come off the press — one to
lamination, another straight to die-cut — and a sheet that printed one finishing list would
be asserting the thing the schema took care not to be true.

**The split is space on the page, not a form.** The press produced a number of sheets; how
that divides between the clients on it is a question that often does not need answering.
Where it does, somebody writes it on the sheet and types it into the run's remarks. Building
a split-quantity workflow nobody has asked to maintain is how a feature grows a form, and
the per-card figures are still there for anybody who wants to record it properly.

**Ganging moved to release time.** It was previously reachable only after a card existed,
from the Item Tracker's job cards panel — which was the only place a card was visible at all
(H6). But the decision is made AT release: Preeti looks at a small job and asks whether it
goes on its own plate. Asking afterwards means the card is raised standalone and then
corrected. The choice — its own sheet, an existing recent run, or a new one — is on the
release form and writes **in the same transaction as the card**, because a card that was
meant to join a plate and did not is worse than no card: it prints its own sheet and the
press gets two documents for one run.

**Individual job card printing is unchanged, and a one-member run reads as an ordinary
sheet.** This is additive. What did change is that a ganged card's screen offers the run
sheet as the primary print and says the run is the document the press works from — printing
both is the duplication this removes.

`press_run.machine` from H1 is left in place as free text, readable where a row predates
`machine_id`, and nothing writes it any more. Dropping it would be a second destructive
migration a day after 0021, for a column that costs nothing where it is.

`updateRunAction` and `RunDetailsForm` are removed, superseded by `updateRunSheetAction` and
`RunSheetForm`. Two forms writing overlapping halves of one row is how the halves stop
agreeing.

**J16 — A migration that USES a new enum value in the transaction that added it works on
the machine it was written on and nowhere else.**

Migration 0022 adds `Ordered` to `tool_status`. Migration 0023 gives `tooling` a CHECK
comparing `status = 'Ordered'`. Applied one at a time — which is how they were written,
because each was generated and run in turn — both succeed. Applied together, Postgres
refuses:

```
ERROR: unsafe use of new value "Ordered" of enum type tool_status
```

`drizzle-kit migrate` applies **every** pending migration in one transaction, so this fires
on any database more than one migration behind. That is every database except the one the
migrations were authored on. Production was three behind and failed — **silently**:
drizzle-kit exited 1 with the spinner still on screen and printed no error at all, which is
why it looked like nothing had happened rather than like a failure.

**The fix is to compare as text.** `status = 'Ordered'` casts the literal to the enum type,
which counts as using the value; `status::text = 'Ordered'` does not. The same trick is
already used in `searchTooling`, where it was adopted for a different reason — a filter
value from a URL should match nothing rather than throw an enum cast error. It turns out to
be the general answer.

0023 was **edited in place** rather than superseded by a new migration, because a new one
could not help: any database replaying 0022 and 0023 together would still hit the error
before reaching the fix. Every statement in it is now idempotent (`DROP CONSTRAINT IF
EXISTS`, `DROP NOT NULL`), so a database that already applied the old version re-runs it
harmlessly when the changed hash makes drizzle-kit treat it as pending. 0025 re-states the
constraint so the meta snapshot matches the edited file; without it every future
`db:generate` would emit the same diff forever.

**The general rule, which is not obvious and cost an afternoon:** a migration must be
correct when replayed from any earlier point, not merely when applied on top of the state
that happened to exist while it was written. Applying migrations one at a time during
development hides an entire class of ordering bug, and the first database to find it is
always production.

The reason it was findable at all is that the schema check in `/api/health` had been
extended two commits earlier — it named the three missing migrations instead of reporting a
confident `upToDate: true`.

---

**J17 — Two defects on Stage Update, both in the one layer that had no test.**
Reported from the live screen: bulk select appeared not to exist, and a backward move
appeared to be blocked. Neither was a regression from H8's press-run collapse — both date
from `c2c519a`, the original build of the screen, and H8 touched neither line.

*Bulk select was built and then quietly undone by the row dropdown.* The server action has
always taken an array of ids and written them in one transaction, and the toolbar has
always offered a stage for the whole selection. But every per-row "Move to" picker called
`setSelected(new Set([row.poItemId]))` — it REPLACED the selection with that single row.
Ticking five rows and then choosing a stage from one of their dropdowns, which is the
obvious way to use the screen, silently discarded four of them. The picker now ADDS to the
selection instead. A single-row move is unchanged, because adding to an empty selection is
selecting one.

*The backward-move confirmation could not submit anything.* The rule was right in every
layer that had a test — the action validates no direction (F26), `isBackwardMove()` only
decides when to warn, and the phone view submits straight through — but on the desktop the
confirm button sat inside a dialog, and a dialog is portalled to the end of the document.
A `type="submit"` button with no form around it **in the DOM** submits nothing, whatever
the React tree says. So a backward move could be selected, warned about and confirmed, and
then nothing happened at all: not a block, not an error, just silence, which is what
"blocked" looks like from the floor. The form now carries an id and the button names it.

**The general rule:** a submit button rendered inside a portal must name its form. The same
codebase gets this right in `quick-design-dialog.tsx` by putting the whole `<form>` inside
the dialog, which is the better shape when the form is only the dialog's own fields — here
the form wraps the entire grid, so naming is the only option.

Both defects survived review because nothing renders this component. The action is tested
against the real database, and the precedence and grouping rules are tested as pure
functions (F25, H8) — the three places the logic was already correct. Every defect here
lived in the DOM wiring between them, and the project has no jsdom and no
testing-library. That gap is recorded in `docs/BACKLOG.md` rather than closed here,
because adding a component-test stack is its own decision and not a bug fix.

---

**J18 — Paper is counted in the bundles the godown deals in, and both sheet figures are
shown.** The paper detail band asked for "sheets per ream", which is not how anybody on
the floor talks: they order five packets or three reams. It now asks for a QUANTITY and a
BUNDLE, and the bundle is an enum with fixed multipliers — Packet 100, Ream 500, Gross 144
— held in `src/modules/job-cards/paper.ts` and typed as `Record<PaperBundle, number>`, so
a fourth bundle cannot be added to the enum without a multiplier being added beside it.

`sheets_per_ream` was REMOVED rather than kept alongside. Two fields that each claim to say
how many sheets are in a ream can disagree, and the wrong one is always whichever nobody
updated — the failure I7 removed `design.die_id` to avoid and J15 moved the sheet onto the
run to avoid. The cost is real and accepted: mills that ship 480-sheet reams exist, and
until that is common enough to earn a field it goes in Paper remarks.

**A third field, `paper_parts`, is how many pieces each parent sheet is cut into.** Cutting
happens BEFORE printing — the parent sheet is cut down to press size — so the arithmetic
runs quantity × bundle = parent sheets, × parts = press sheets.

**BOTH FIGURES ARE SHOWN, equally weighted, and neither is stored.** They are different
facts for different people: parent sheets is what left the godown and is what costing and
any future IMS will need; press sheets is the run length the press and the cutter work to.
Showing only one leaves whoever needed the other doing the sum on a phone, which is the
habit the band exists to remove. Both are derived by `paperCount()` wherever they appear,
on non-negotiable 2's rule — a stored total is right until the first time somebody corrects
the quantity, and looks equally authoritative afterwards.

Quantity and bundle travel together or not at all. "5" with no bundle is not a fact, and it
is refused in three places on purpose: a check constraint (`job_card_paper_bundle_required`,
and the same on `press_run`) is what GUARANTEES it (non-negotiable 4), a zod refinement is
what returns a sentence instead of a database error, and the form says it inline while the
person can still fix it.

All three columns went on `press_run` as well as `job_card`, because a ganged card's paper
facts belong to the run (J15). One paper field behaving differently from the rest is
precisely the bug that rule exists to prevent, and `resolvedSheet()` carries them like
every other.

**`exec_size` and `exec_planning` were dropped from the Job Execution band.** The size on
that band duplicated the paper detail band's, and the planning note said what `planned_date`
and the fabrication answers already say. The columns were dropped rather than hidden —
there were no job cards and no press runs in any database when this landed, so nothing was
lost, and a hidden column is a dead end of the kind the audit closed in `773cfa6`.

**`exec_pantone` was added after No. of colours, and it is NOT `tooling.pantone_no`.** The
register's Pantone identifies a physical ink or plate item and is searchable because
somebody holding a job sheet needs to find the tool (I11). This one tells the press what to
mix for THIS run, and it has to print whether or not a tooling row exists — which, for most
cards, it does not. Two fields with one name would be worth arguing about; two facts that
happen to share a vocabulary are not.

The migration is split in two — `0026` drops, `0027` adds — because drizzle-kit cannot tell
a dropped column from a renamed one without being asked, and the answer it needs cannot be
given in a non-interactive shell. Two unambiguous migrations are also easier to read a year
from now than one that both drops and adds.

---

**J19 — A database error never reaches the screen; the action's own sentences still do.**
Releasing a job card against a database two migrations behind put this in front of the
person releasing it: the entire `insert into "job_card" (…) values ($1, $2, …)` statement,
followed by every bound parameter — the item id, the client id, the quantities. That is
drizzle's `error.message`, and every action in the system was returning it verbatim,
because they all ended `return fail(error instanceof Error ? error.message : "…")`.

Three things were wrong with it at once. It is unreadable — nobody on the floor can act on
two thousand characters of SQL. It is not actionable — the real cause, a column that does
not exist, is nowhere in what the reader sees. And it puts ROW VALUES on screen, in front
of whoever happens to be looking at it, which is a different and worse problem than being
merely unhelpful.

`actionError()` in `src/lib/action-error.ts` now stands between the catch and the screen.
The rule it encodes: **errors the application throws keep their message, errors the
database throws get one written for them.** The distinction matters, because the
application's own errors — "That item is no longer in the system", the permission
refusals — are the only messages in the system actually composed for a reader, and
rewriting those would be a loss.

A database error is recognised by a five-character SQLSTATE anywhere down the `cause`
chain, or by drizzle's own signature of carrying `query` and `params`. Five characters
exactly, because Node's errors carry codes too and `ECONNREFUSED` must not be reported as
a schema problem.

The schema-drift case (`42703`, `42P01`) is the one that names its detail, because it is the
one database error where the detail is what the reader acts on: it says WHICH column is
missing, and therefore which migration has not been run against whichever database this app
is pointed at. Nothing else quotes anything Postgres said. `detail` in particular contains
the offending row, which is exactly what must not be shown.

**The identifier comes from the message text, not from the `column` and `table` fields.**
Postgres leaves both empty for `42703` and `42P01` — they are populated for constraint
violations, not for parse-time resolution failures. The first version of this read those
fields and put *"it has no something this screen writes"* on screen: no column name, and
not a sentence. It shipped because the test asserted the boilerplate around the answer and
not the answer, which is the more useful lesson of the two. The message text for these two
codes is safe to quote precisely because it contains nothing but identifiers — `column
"paper_qty" of relation "job_card" does not exist` — and the test now asserts the column
name appears in what the reader sees.

The real error, statement and parameters and all, goes to `console.error` — the server log
is where it is useful and where it was missing.

The tests provoke genuine driver errors against the real database rather than hand-building
error objects, on the reasoning that the shape drizzle and the neon driver actually produce
IS the thing under test. A hand-made fake would keep passing after the driver changed its
error shape, which is precisely the moment this would start leaking again.

---

**J20 — Several job cards raised on one plate, in one submit. Still one card per item.**
Asked for as *"multiple items in a single job card"*. Two questions settled what it actually
was: do the items on one card move stage together (*"no, not necessarily"*), and does Stage
Update show one row or three (*"three only"*). Those two answers describe `press_run`
exactly — independent stages is H2, three rows is what three items with three stage
histories already produce — so a multi-item job card would have been a second
implementation of ganging under a different name, and the wrong one would always be
whichever nobody updated (I7, J15).

So the spine holds. `job_card.po_item_id` is still NOT NULL, one card still covers exactly
one PO item (spec section 3, H1), and each card keeps its own JC number, committed date,
stage history and OTD. What was actually missing was the RAISING: ganging was chosen one
card at a time, so five items on one plate meant five passes through the form and only the
first one created the run.

`releaseGangAction` writes the run and every card in ONE transaction, all or nothing. A
half-applied batch would leave a numbered plate holding some of the jobs it was meant to,
with both the PR and the JC numbers already burnt.

**Two or more, never one.** A plate holding a single job is an ordinary release and the
single form does it better — the same threshold H8 uses before it collapses a run on Stage
Update, and for the same reason: below two there is nothing to group and nothing to protect
against.

**One planned date for the whole plate, the run's.** One plate is one trip through the
press. There is deliberately no per-item date field to disagree with it.

**The sheet goes on the run and not on the cards.** J15's resolution rule only goes one
way, so writing paper or plate onto these cards as well would manufacture the second answer
to "what is this printing on" that the rule exists to prevent. A test asserts the cards'
own paper columns are null and that `resolvedSheet()` reports `fromRun`.

**What the form deliberately does NOT ask.** Fabrication answers, checklists, notes,
colours, Pantone — all absent. Per item there is exactly one field, the quantity, because
that is the only fact that genuinely differs. Five items' worth of everything else on one
screen would be worse than the five passes this replaces, which would make it a slower way
to do the thing it exists to speed up. Cards are raised here and edited individually after.

**J3 is asked once for the batch**, naming every item it applies to. Five separate
second-card questions is the tedium this removes. It warns and never blocks, because a
split or repeat run is legitimate.

The confirm button names its form. The dialog is portalled out of it, which is J17's bug
exactly, and this is the first new screen written after that was understood.

Items are re-read from `v_po_item_status` when the ids arrive in the URL, so a tab left
open while somebody dispatched one of them does not offer a job with nothing left to make.
The action checks again inside the transaction, which is where it actually matters.

---

**J21 — Three dead ends in job card release, found by looking for them.** None of the three
was the failure that prompted the search — that one is a production database two migrations
behind, and no amount of code fixes it — but the search was worth doing.

**A card ganged at release silently discarded the sheet somebody had just typed.** The form
offers paper, plate and machine at release, because at that moment the card is not on a run
yet and `gangedOn` is null. Tick "new run", save, and J15's resolution rule takes over: the
run wins, the run was created empty, and the card prints a blank paper block containing
none of what was entered. It saved, it reported success, and it lost the input.

The fix follows the rule rather than fighting it. Joining a NEW run moves the typed sheet
onto that run — it is the first job on the plate, so there is nothing to disagree with yet.
Joining an EXISTING run writes nothing to the card, and the form stops offering the fields
and says the run owns them, because a field that saves and is then ignored is worse than no
field. Only the `gangedOn` case was handled before; the two at-release cases were not.

**`/job-cards/new?items=abc` was a 500.** The ids arrive in a URL, and `po_item_id in
('abc')` against a uuid column does not return no rows — it throws `22P02`, which in a
server component is an unhandled error and Next's error page, not the "choose again"
message the caller already writes. `releasableItemsByIds()` now filters to well-formed ids
first, which makes its documented contract — *missing ids are simply absent from the
result* — true rather than aspirational.

**The same item could be put on one plate twice.** The picker holds a `Set` and cannot
produce it, but a hand-edited URL can, and the result is two numbered job cards for one
job. A JC number spent on a duplicate is not reclaimable, so the schema refuses it, and
duplicates collapse in the lookup for the same reason.

The general point, which is the reason to record all three together: every one of them sits
on a path that a test exercising the happy case walks straight past. Two of them are only
reachable through a URL somebody typed, and the third only fires when two features that
were correct on their own — the release form and J15's resolution rule — meet.

---

**J22 — The per-design route is removed, and F4 becomes one rule instead of three.**
`design_process` let a design declare which stages it actually passes through, and it sat
at the top of F4's precedence: the design's route first, `stage.applies_to` by job type
otherwise. In practice no design ever differed from its job type's default, so it was a
grid of checkboxes nobody ticked feeding a branch nothing took — and a screen full of
controls that do nothing teaches people to skim past controls that do.

**What goes:** the Route section on the design form, the Route column on the designs grid,
`design_process` and its table, `syncProcesses` and `unknownStages`, `listRouteStages`,
`getDesignProcesses`, and `routeCodes` on the Stage Update row and its query.

**What F4 becomes.** One source: `stage.applies_to` filtered by `po_item.job_type` (B4) —
the JOB's type, not the client's. `stageChoicesFor()` keeps returning TWO lists, because
that is F18 and F18 is untouched: the stages for this job type come first, everything else
follows under "Other stages", and nothing is ever removed. Preeti still has to move a job to
READY and DISPATCHED and neither is a step for either type. The `basis` field is gone, since
there is now only one basis to report, and `route` is renamed `forJobType` so the name says
what the list actually is.

**What deliberately stays: fabrication.** J8 separated the two vocabularies — the route
decided which STAGES a job passes through, `design_fabrication` decides what is DONE to it —
because the paper card lists three laminations, two UV lines and four pasting lines under
what the stage table calls three stages. That argument is the reason fabrication survives
and the route does not: fabrication carries information the stage table cannot express, and
the route only ever restated it.

The table is dropped rather than left in place. A table nothing can write to is the
unmaintained-data dead end this codebase keeps refusing — the same objection I5 raised to
tooling issue/return and the BACKLOG entry raises to a stock count nothing decrements. Dev
held zero designs and zero routes when this landed. Production could not be checked from
here; if any routes were recorded there they are gone, and every job now follows its job
type's default, which is what all of them were doing anyway.

`design_fabrication`'s partial unique index (F17) was documented by CONTRAST with
`design_process`'s full one. That contrast is now history rather than a live comparison, so
the comments say so instead of pointing at a table that is not there.

---

**J23 — BINDING is seeded, and the job card now covers the whole job rather than the press.**
0019 seeded the paper card's Fabrication Detail block verbatim — all thirteen options, both
columns — and recorded in its own header that BINDING was *"deliberately NOT seeded — out
of scope by decision."* That scope was wrong. The card follows a job to the end, and a
bound book that reaches the binder with no binding named is a question somebody has to walk
across the floor to ask, which is the class of question this system exists to remove.

Perfect, Side Stitch, Centre Stitch and Hard Bound, verbatim from the card.

**It is a fabrication option, not a band of its own.** The paper form draws BINDING as a
separate box above Fabrication Detail, and copying that layout into the schema would mean a
second mechanism holding four tick boxes — a second place to look, a second thing to render
on the print, a second write path. As an option it inherits everything already built: the
design picker, the printed line carrying its answer, the design/run scope split, the audit
wrapper.

**Design scope.** How a book is bound is a property of the product, decided once and reused
every order, exactly like lamination. It is not a fact about a particular run the way a die
or a hybrid UV plate is (J8's distinction), so it belongs to the design.

Sequence 140, after Side Pasting — binding is the last thing that happens to the job, and
the printed card's two columns fill in sequence order.

**0019 is NOT edited to correct its header.** Editing an applied migration changes its hash,
which makes drizzle-kit treat it as pending and re-run it, and 0019's inserts are not
idempotent — it would fail on a duplicate key. J16 edited 0023 in place precisely because
every statement in it had been made idempotent first. This entry supersedes that header
instead.

The new migration uses `WHERE NOT EXISTS` rather than `ON CONFLICT`, because the unique
index on `fabrication_option.code` is PARTIAL (C5) and `ON CONFLICT` only matches a partial
index when the statement repeats its predicate. NOT EXISTS says the same thing without
depending on that, and is replayable from any earlier point — J16's general rule.

---

**J24 — The job card answers the whole fabrication block, and wins where it disagrees with
the design.** J8 built two vocabularies and split them by `value_scope`: design-scope values
(gold or silver) on the design, run-scope values (new die or old) on the card, and WHICH
options were asked at all was the design's decision. The card only ever saw run-scope
options that a design had already ticked.

**That gate assumed designs are linked to purchase orders. In practice they are not.** An
item with no design got no fabrication block at all, so most cards reached the floor with no
finishing named — exactly the question this system exists to stop somebody walking across
the floor to ask. The card is the document that goes to the press; it has to be able to say
what happens to the job.

So the card now renders the whole block, all fourteen options, and answers them. The design
where one exists PRE-FILLS the card and is then a default rather than an answer.

**THIS DELIBERATELY ALLOWS TWO PLACES TO ANSWER ONE QUESTION**, which is the failure I7
deleted `design.die_id` over and J15's one-way resolution rule exists to prevent. It was put
as a choice with that named, and taken knowingly. The condition attached to it is that
nothing wins silently: `printedChecklist` returns `source` and `overridesDesign` on every
line, the card form marks each row "from the design", "set on this card", "added on this
card" or "removed on this card", and the card screen names every line where the two
disagree. A card may contradict its design; it may not do so quietly.

**`applies` is a new column because three states cannot be stored in two.** No row means the
card has no opinion and the design stands. A row with `applies` true means this job has the
process. A row with it false means it does NOT — the only way a card can turn off something
its design ticked. Without the column, "no opinion" and "explicitly off" are the same absent
row.

**The tick and the value fall through separately.** A card that turns Foiling on without
saying which, over a design that says Gold, prints Gold: the card overrode the tick and said
nothing about the value, so there is no disagreement and no warning. Only a card that
answers the same process DIFFERENTLY is flagged.

**An unticked option carries no value.** Turning Foiling back on must not silently
resurrect "Gold" — the same resurrection F17's partial index was introduced to stop.

**`hasDesign` is passed in rather than inferred.** An empty design map means either an item
with no design, which is most of them, or a design with nothing ticked, and only the caller
knows which. Inferring it made every ordinary card report itself as overriding a design that
does not exist, and a warning that fires on everything is one nobody reads. A test caught
that before it shipped.

**Three states out of two form arrays.** `fabricationSeenOptionId` carries every option the
form rendered and `fabricationOptionId` carries the ticked ones. Seen and ticked is "has
it"; seen and unticked is "does not"; never seen is no row at all — which is how a card
raised before this existed keeps deferring to its design instead of being silently emptied
by a form that never showed the block.

---

**J25 — A job card covers one or more PO items. This supersedes spec section 3's spine
rule.** *"One job card covers exactly ONE po_item"* is in the block headed "these are the
spine — do not deviate", and it is now deviated from deliberately. It was raised three
times before it was built, and pushed back on twice, on the grounds that a card grouping
several items is what a press run already is. It is recorded here that the objection was
made and overruled, and why the answer given makes it coherent rather than a duplicate of
ganging.

The need: a repeat of the same printing cost a whole new card — the same paper, plate,
machine, colours and fabrication typed again. Adding the second item to the card that
already describes the job is what the floor does on paper.

**WHAT MAKES IT NOT A PRESS RUN.** A press run groups CARDS that share one plate, each
still its own document with its own number. This groups ITEMS onto one document. The two
coexist: a card covering two items can itself sit on a run with three other cards. What was
asked and answered before building — items on one card do NOT move together, and Stage
Update shows one row per item — is what keeps them distinct rather than redundant.

**THE LOAD-BEARING HALF IS WHAT DID NOT MOVE.** Stage events, dispatch lines, committed
dates and OTD still hang off `po_item`. So items sharing a card keep their own stage
histories and diverge the moment they come off the press, one to lamination and another
straight to die-cut — which is the constraint H2 refused to impose on ganged cards, for the
same reason. The card says what is printed together. It does not merge what is owed
separately, and the card screen says so in words, because a shared card looks like a shared
deadline and is not one.

`planned_qty` moved onto `job_card_item` because a card covering three items has three of
them, and one column could only hold a total that agreed with none.

**Cross-client needs no new exception.** C8's guard is on dispatch lines and invoice lines,
which hang off the item, so a card carrying two clients' items breaks no document rule —
the same position a press run is in (H3).

**The migration backfills before it drops**, by hand, because drizzle-kit generates the
create and the drops with nothing in between. Without it every card in the system forgets
which job it is for. Soft-deleted cards are backfilled too: they keep their history
(non-negotiable 7) and a removed card that forgot its item is unreadable in the audit log.

**Adding and removing items is its own action and its own form.** A plan edit or a
transcription must never carry an item list with it — the same reason J6 keeps the run
figures separate, one submission quietly posting a stale copy of the other half.

**A card may never be left covering nothing.** That would be a numbered document describing
no job: it prints blank, shows an empty item column on the grid, and its number is already
spent. Removing the last item is removing the card, which has its own action that says so.

Adding an item RESTORES a soft-deleted row rather than inserting over it. The unique index
is partial (C5), so a removed row is invisible to it and a plain insert would succeed —
leaving two rows for one item on one card, one dead, and a quantity that depends on which
one a query reads first. That is F17's resurrection problem in the other direction.

**The printed card lists every item.** An operator who cannot see the second job will run
the quantity for the first. Each line carries its own committed date, since they are owed
separately however they are printed.

The refactor and the feature were committed separately: the first moves every read and
write onto the junction with no behaviour change, the second adds the controls. A raw-SQL
correlated subquery aliasing `job_card jc` survived the first sweep — grepping for the
drizzle column does not find hand-written SQL — and only the test suite caught it, which is
the same class of miss H7 documents.

---

**J26 — The owner sees everything, changes nothing, and delegates. Nobody delegates to
him.** Two changes, and they are one decision: what Amit can SEE, and which direction work
flows.

**Read on every operational screen.** The role had read on the dashboard, the item tracker,
job cards, press runs, tooling, AR and reports — and could not see purchase orders,
enquiries, quotations, designs, dispatch, invoices, receipts or the client master. The man
who runs the business could not see its orders or its dispatches, which made the role an
ornament. He now reads all of them.

**This does not touch B2.** OWNER stays globally deny-write, and that is enforced inside
the audit wrapper rather than by this matrix, so widening what he can SEE carries no write
risk whatsoever. The spec's original "Dashboard + Item Tracker" had already been widened
once by B1; this widens it again, on the same reasoning and with the same safety.

`admin` and `import` are deliberately still absent. They are operators' tools — user
accounts, stage configuration, loading a spreadsheet — rather than things to look at, and
read-only access to a workflow is a screen that cannot do the thing it exists for.

**G2 IS REVERSED, NOT WIDENED.** G2 let him mark his OWN tasks done, so that a scorecard
read aloud in a meeting did not omit the most senior person in the room. He now delegates
to anyone and nobody delegates to him, so he will not appear on the scorecard as an
assignee at all. That consequence was stated before this was built and accepted: the
scorecard measures the people work flows TO, which is what it was always for, and the
reason it needed him on it has gone rather than been ignored.

**What the audit wrapper now permits, and nothing else.** Still `delegation_task` only.
Insert, where `assigned_to` is not the actor — he cannot author his own accountability,
which is the half of G2 that survives. Update, where either the stored `assigned_to` is the
actor (the old self-write, kept for rows that predate this and unreachable for new ones) or
the stored `assigned_by` is the actor, in which case he may change the task, the date, the
level and cancel it.

The two field lists are the point. An assignee reports progress and cannot move the
goalposts. A delegator owns what the task is and when it is due and does NOT report on it —
`completed_at` and `blocker_note` are absent from the delegator list, so the one person who
cannot be overruled also cannot mark somebody else's work done. `assigned_to` is in neither
list, so no OWNER write can move a task to a different person; reassignment stays an ADMIN
action.

**"Nobody delegates to an owner" is enforced in three places, and that is deliberate.** The
delegation module reports it so the form can say so; the assignable-people list stops
offering him, so the question is never asked with a wrong answer in it; and a DATABASE
TRIGGER refuses it outright. The trigger is what makes it true for psql, an import script
and a screen that has not been written yet — non-negotiable 4's whole argument. It fires on
INSERT and on UPDATE OF `assigned_to`, because reassignment is the back door a create-only
check would have left standing, and a test proves both.

It is a trigger rather than a CHECK because the answer lives in another table: the task
stores a user id and the role is on `app_user`. Denormalising the role onto the task would
create a second copy that goes stale the day somebody's role changes — the failure I7
removed `design.die_id` over.

The rule is about the ROLE and not about Amit. An owner who can be assigned work from a
form is an org chart that anybody with the delegation screen can rewrite upwards.

> **Corrected 12 Sep 2026.** J26 changed the permission, the action, the audit wrapper and
> the trigger, and missed the one screen that gathers the input: the new-task page still
> gave everybody but ADMIN a list of exactly themselves. For the owner that was a form whose
> only choice was the one target every layer below refuses, so he could not delegate at
> all. The page now hands ADMIN and OWNER the assignable list, and the select defaults to
> the first name when the viewer is not in it. Four layers enforced the rule and the fifth
> asked the wrong question — which is the reason the rule is not enforced in the form.


---

## K1 to K5 — the enquiry register

Captured and built 8 Sep 2026, from a build spec Utkarsh wrote as "Phase 3, part 1 of 2".
Quotation screens are explicitly out of scope. `enquiry` and `quotation` have existed in the
schema since migration 0000 and were read by nothing; this is the first work that makes the
register real.

**K1 — `enquiry_source` is a TABLE, not an enum.**

The build spec asked for "source: enum, ADMIN-editable lookup". Those cannot both be true.
Changing a Postgres enum means `ALTER TYPE`, which means a migration and a deploy, so an
admin screen sitting over one would be offering an edit it cannot perform.

It follows `stage` instead — the pattern already established here for a list the factory
owns rather than the code, and the one non-negotiable 5 exists to protect. The day work
starts arriving through Instagram, that is a row somebody adds, not a release. Seeded with
the six the spec named: REFERRAL, EXISTING_CLIENT, WALK_IN, PHONE, INDIAMART, OTHER.

Sources are deactivated rather than deleted, for the same reason stages are: enquiries
already recorded against a source have to keep reading correctly after it stops being
offered on the form.

**K2 — Enum labels stay Title Case, against the spec's own wording.**

The spec wrote `OPEN`, `DROPPED`, `NO_RESPONSE`. Every Postgres enum in this system is Title
Case — `'Open'`, `'In Process'`, `'Planned'` — and `enquiry_status` already held
`'Open'/'Quoted'/'Won'/'Lost'` in production. UPPERCASE is used here for `stage.code`, which
is a text column in a table and not an enum at all.

Adding `'DROPPED'` beside `'Open'` would have left that one type permanently mixed, or else
forced a rename of four labels and the view that filters on them, to gain nothing. Title
Case throughout.

**K3 — `Dropped` is not `Lost`, and the difference is the number the register exists for.**

Lost means a competitor won the job, and it carries a required reason — `lost_reason` is now
an enum of seven values rather than free text, because the whole point of the field is to be
counted, and "we lose on price" is only knowable if PRICE is the same value every time.
`Unknown` is deliberately one of the seven: the alternative to an honest unknown is somebody
picking a plausible reason to get past the form, which poisons the count the field feeds.

Dropped means the enquiry stopped being one without anybody winning it — the client shelved
the product, or it was never real. Folding those into Lost would understate the win rate
against work actually competed for.

The old CHECK constraint tested for a non-blank string, which an enum cannot hold, so it was
rewritten rather than kept. THE RULE IS UNCHANGED and still lives in the database, not only
in the form (non-negotiable 4): no bulk update or script can produce a Lost enquiry with no
explanation.

**K4 — `client_required_date` must never become `committed_date`.**

The client's stated ask and what this factory commits to are different numbers, and OTD is
measured against the second one. Copying the ask into `po_item.committed_date` — even as a
default somebody can edit — would make the factory late against a date nobody here ever
agreed to. The column exists to be read, compared and argued with, never promoted.

**K5 — the rename is two migrations, and the reason generalises.**

`description` became `item_description` (and NOT NULL) and `expected_qty` became `qty`.
Logically one rename; shipped as 0033 (additive) and 0034 (subtractive).

drizzle-kit only offers rename detection through an interactive prompt, which cannot be
answered from a non-interactive shell. The first attempt was therefore a hand-written
`--custom` migration — and that is the trap worth recording: **a `--custom` migration does
not update the snapshot in `drizzle/meta`.** The DDL applied correctly, but drizzle's model
of the schema still described the old table, so the next `generate` would have produced a
migration trying to recreate everything. Splitting into an additive generate and a
subtractive one keeps both files machine-generated and both snapshots honest.

The split moves no data ONLY because the table was empty — 0 rows in development and 0 in
production, checked before either file was written. On a populated table this needs an
UPDATE between the two migrations, and 0034 would otherwise be dropping data.

**Two smaller things found on the way.**

`ALTER TYPE ... ADD VALUE` is allowed inside a transaction on PG12+, but the new label
cannot be USED in that same transaction. `v_enquiry_funnel` filters on `'Dropped'`, so it
compares `status::text` instead — the same fix as migration 0025, for the same reason.

The funnel view gained `dropped_count` and nothing else changed. Its status counts have
never summed to `enquiry_count` and still do not: an enquiry at `'Quoted'` is in none of
them, because `quoted_count` deliberately counts enquiries with a QUOTATION ROW attached
rather than ones somebody set to `'Quoted'`. Statuses drift; rows do not. Making the
statuses add up is a decision about a Phase 6 report that nothing reads yet, and was left
alone; adding `dropped_count` was not, because without it the new status would have been
invisible there rather than merely uncounted.

---

## K6 to K10 — the enquiry register's screens

Built 8 Sep 2026, on the schema from K1–K5. Three screens exactly, as specified: list,
form, detail. Quotation screens remain out of scope and nothing here scaffolds them.

**K6 — The list defaults to Open, and says so.**

Punit's question on any given morning is "what am I still owed an answer on", and burying
six live enquiries under two years of Won and Lost ones is the failure F22's open-only
default exists to prevent on the Item Tracker. The status filter offers `All` as a real
choice and a "Reset to open" link appears whenever any filter is active, because a grid
quietly showing a subset is the one thing a register must not be.

Every filter lives in the URL, on F22's reasoning: a filtered view is a link, the back
button behaves, and the dashboard tile points at `?status=Open` without a second mechanism
existing to express the same thing.

**K7 — The register is NOT ordered the way the production screens are.**

Item Tracker, Stage Update, Job Cards and Dispatch all share one ordering — overdue first,
then nearest committed date — deliberately, so that they cannot disagree about what is
urgent. This screen breaks that on purpose and sorts newest first.

An enquiry has no committed date. There is nothing for it to be late against, and borrowing
an urgency ordering built on a column it does not have would be theatre. What stands in for
pressure is `age_days`, computed from `today_ist()` so it does not drift by a day for most
of the Indian working day, and it is a sortable column rather than an order imposed on
everyone. Age is tinted amber past a week for Open and Quoted enquiries ONLY: a closed
enquiry's age is a historical fact, not a prompt, and within a quarter every row on the
register would otherwise be amber.

That threshold is a nudge and is explicitly NOT the dashboard's at-risk window, which is
configured in `app_setting` and measures a real commitment being missed. Nothing here has
been measured on the floor, so nothing here claims a target.

**K8 — No timeline on the detail screen.**

Specified, and worth recording why rather than only that. An enquiry has no stage events —
it is not a job yet and nothing about it passes through the factory. Reusing the Item
Tracker's timeline would render an empty rail implying a history the row does not have.

**K9 — Won prompts for a purchase order and never requires one.**

The link is written from the enquiry side onto `purchase_order.enquiry_id`, which has been
nullable since 0000. PO CAPTURE IS UNTOUCHED: no new required field, no changed validation,
no reordered form. Deepak's daily entry flow must not acquire a step because a register was
added upstream of it, and a repeat customer's PO legitimately has no enquiry behind it at
all — the majority of them do not.

Linking refuses a PO already claimed by another enquiry, and offers only POs belonging to
the enquiry's own client. Marking an enquiry Won with no PO is a normal, permanent state.

**K10 — Dropped is the way an enquiry goes away, not deletion.**

Removal exists for a row entered against the wrong client or duplicated, is soft only
(non-negotiable 7), and the confirmation says in as many words that an enquiry which simply
came to nothing should be set to Dropped instead. A deleted enquiry is a hole in the funnel
the register was built to measure.

**Where the lost-reason rule actually lives.** Three places, and each earns its keep. The
form renders the field only for Lost, so the question is asked exactly when it applies. The
zod schema refuses the payload and puts the message on that field, so the refusal lands
somewhere the person can act on. The `enquiry_lost_reason_required` CHECK refuses it in the
database, which is what makes it true for a script, an import, or a screen not yet written
— non-negotiable 4's whole argument.

The conditional rendering is also why `tests/enquiry-form.test.ts` posts REAL FormData
rather than hand-written objects. A field the form did not render is `null` from
`FormData.get()`, and zod's `.optional()` accepts `undefined` but refuses `null` — the trap
that silently rejected every delegation status change until it was found. A hand-written
test object cannot catch it, because it is shaped the way the author already believes the
form behaves.

**Permissions.** `enquiry` was already `write` for ADMIN and ORDER_DESK and `read` for
OWNER; PLANNER was ABSENT from the matrix entirely and is now `read` — Preeti quotes off
what came in and needs to see it, but an enquiry belongs to the order desk, because the
person who took the call is the person who knows what was said. B2 needs no special handling
here: the audit wrapper refuses an OWNER write outright, and its only carve-out is
delegation.

---

## K11 — Pradeep raises job cards, and therefore creates press runs

Asked for and applied 8 Sep 2026. Amends **J14**, which gave `job_card` write to ADMIN and
PLANNER only.

**Both resources moved, because J14 says they cannot move apart.** Ganging is a choice made
while raising a card (J15), so `job_card` and `press_run` carry the same grant — a split
would produce somebody who can release a card and then cannot say what it runs with.
Granting only `job_card`, which is what was originally asked for, would have recreated
exactly the gap J14 closed.

**What this actually hands over is a judgement, not a screen.** J14's argument is that
raising a card is not order-desk paperwork but a decision about whether a job runs on its
own plate or shares a sheet with another client's small job — a question about paper cost,
plate cost and what the press is doing that day. Three people can now make that call rather
than two. That is the thing to watch if two of them start raising cards for the same week's
work; nothing in the system stops them, and nothing detects it.

**It arrived as a request for "item tracker read and write".** Worth recording, because the
request and the change are not the same shape. `item_tracker` is never checked for write
anywhere in the codebase — ADMIN has carried `item_tracker: "write"` since Phase 1 and gains
nothing from it — so granting it would have read as a permission and changed no behaviour.
The capability actually wanted was reachable FROM the tracker: releasing a job card and
adding it to a press run, both gated on their own resources. Those are what changed.

ACCOUNTS also gained `stage_update: "write"` in the same session, on the reasoning that put
dispatch on the role under B1: he is already the person closing a delivery out. It is write
rather than read because both the Stage Update page and its action require write — there is
no read-only version of that screen to grant.

---

## K12 — a delivery may exceed the order

Asked for and applied 8 Sep 2026. **Amends spec 4.5**, which said
`SUM(dispatch_line.qty) per po_item <= po_item.ordered_qty`, and removes the two triggers
that enforced it.

An over-run is ordinary in an offset works. Extra sheets are printed to cover make-ready and
wastage, and when they come out clean the client is sent the lot. A system that refuses to
record what physically left the building makes the challan disagree with the gate register,
and the register is the thing that is actually true.

**No ceiling at all, not a wider one.** A tolerance was considered and rejected: it would
have been a percentage nobody has measured, applied to every client and every job, and the
first time it refused a genuine 12% over-run somebody would raise it — at which point it is
not a limit, it is a speed bump with a settings row. The form warns instead, which is the
same "warn, never block" this screen already applies to dispatching an item that has not
reached READY (F2).

**The cost is real and is stated rather than hidden.** A mistyped 10000 for 1000 is now
accepted, closes the order, and reaches OTD. The only defence is the form saying how far
over the number is before it is saved, in amber, naming the overage. That is a deliberate
trade, not an oversight — if it starts happening, the answer is a confirmation dialog at the
desk, not a rule in the database.

**What did NOT change, and this is the important half.** `pending_qty` is still
`ordered - dispatched`, still computed in the view and stored nowhere (non-negotiable 2). It
simply goes NEGATIVE, which is the honest reading. Every consumer was already written for
it and none needed touching:

- `po_item_recompute` closes an item on `dispatched >= ordered`, so an over-delivered item
  closes exactly as an exactly-delivered one does;
- `v_otd` takes `pending_qty <= 0 AND dispatched_qty > 0`, so it counts;
- the dispatch, stage-update, job-card and WIP worklists all filter `pending_qty > 0`, so it
  drops off them.

That is why the change is two dropped guards and no view edits. Flooring `pending_qty` at
zero would have been the tempting move and would have silently changed the meaning of every
one of those comparisons.

**Display resolves the sign; the arithmetic does not.** `formatPending` renders a negative
pending as `0 · 100 over` rather than `-100`, because a bare minus in a column headed
"Pending" reads as an error rather than as a hundred extra pieces delivered. Used on the PO
detail, the item detail and the challan lines.

**`dispatch_line_guard` survives; `dispatch_consumption_guard` does not.** The first still
enforces C8 — a line's item and its challan must belong to the same client, which two
individually valid foreign keys do not guarantee — and lost only its quantity check and the
`FOR UPDATE` lock that existed to serialise it. The second existed *only* for the ceiling:
0008 added it because excluding drafts made two challans "each individually valid, jointly
impossible", and jointly impossible is precisely what stopped being true. A guard whose
failure branch can no longer be reached is one somebody has to read and discount later, so
it was dropped rather than left standing.

Drafts still do not consume order quantity. That half of 0008 lives in the views and is
untouched, and a test now pins it directly rather than as a side effect of the guard.

**One inconsistency left deliberately.** The reverse guard from 0006 still refuses to lower
`ordered_qty` below what has already been dispatched. So an item can be over-delivered to
1100 against an order of 1000, but that order cannot then be revised down to 900. Nothing
about the change requires touching it, and the rule is defensible on its own terms — it is
noted here so the next person to meet it knows it was seen and left, not missed.

---

## K13 — the enquiry's client is typed, not chosen

Corrected 8 Sep 2026. The build spec's "Client matching" section asked for exactly this —
*"exact normalised match uses existing client, near-match flags for manual choice, no match
offers create-new inline"* — and the first cut of the form shipped a dropdown of existing
clients instead. This is that section, built.

**The dropdown was wrong about what an enquiry is.** Every other screen in the system deals
with work that already belongs to a client: a PO, a job card, a challan. An enquiry is the
one thing that routinely arrives from somebody who is not a client yet — a walk-in, an
IndiaMART lead, a referral from an architect — and a list of existing clients cannot express
any of them. Forcing one would mean either refusing to record the enquiry, or attaching it
to whichever existing client looked closest, which is worse.

**The matching is the importer's, reused and not reimplemented.** `normaliseClientName`,
`buildClientIndex` and `matchClient` are called directly, so "NATUREEXPERT AYURVEDIC PVT
LTD" and "Natureexpert Ayurvedic" resolve to one customer here exactly as they do in an
upload. That is what stops a free-text field doing the damage it usually does — one
customer, one row, however it was typed on the day. A second implementation of "are these
the same company" is a second answer to that question, and F31 already argued this once.

The four outcomes carry different behaviour, and the difference is the point:

- **matched** — used silently. An exact match after normalising is not a question worth
  asking.
- **review** — resembles existing clients. The candidates are named and a PERSON chooses, or
  confirms it is somebody new. Never guessed.
- **ambiguous** — two existing clients already normalise to the same thing. Only choosing is
  offered; creating a third is never the answer to a collision.
- **create** — nothing resembles it, and the form says plainly that saving makes a client.

**The server re-runs the match, and that is not belt-and-braces.** The picker resolves in
the browser against a client list loaded when the page was. Somebody else may have created
the same customer in the minutes since, and trusting the browser's answer is precisely how a
client master grows two rows for one customer. The action matches again inside the enquiry's
own transaction, against rows that transaction can see, and refuses `review`/`ambiguous`
rather than guessing — reaching those server-side means the browser's answer went stale.

Creating the client happens INSIDE that transaction, so a client conjured for an enquiry
that then fails to insert rolls back with it rather than being left behind.

**A known cost, recorded rather than solved.** A client created this way has a generated
code, no GSTIN and no address — an unfinished record, exactly like an import-created one.
But the client list's "created by import, unreviewed" filter keys off `import_batch_id`, and
these have none, so they do not appear in it. An enquiry that never converts therefore
leaves a client row nothing flags for review. Setting `import_batch_id` would be a lie;
giving `client` its own provenance column is the real fix and is a migration this change did
not need. Worth doing if the client master starts filling with prospects.

---

## K14 — the delivery challan prints

Built 8 Sep 2026, closing the item **J7** left open. Phase 3's last outstanding piece.

J7's rule is *"print what is read by somebody who cannot open a screen"*, and it is why the
job card printed first — Ajay reads that at a press. The same rule is what made this owed
rather than optional: the challan leaves the building with the goods, and the gatekeeper who
signs for them at the other end has no screen either. Preeti at her desk was never the
reader; that was the mistake in reading J7 as "the challan does not need printing".

**It is not a tax invoice and does not pretend to be.** Quantities only — no rates, no
amounts, no tax, even though `dispatch_line.rate` is right there. Rates belong to the invoice
(Phase 5), and a document carrying money while not being an invoice is exactly the sort of
thing that gets argued about at a gate. The sheet says so in a line of its own rather than
leaving somebody to decide what they are holding.

**A challan that has not been dispatched says so, loudly.** A draft has not left and a
cancelled one never did, and either printing as an ordinary challan is a piece of paper
asserting that goods moved when they did not. Both print — hiding the link would only mean
somebody prints the real one and annotates it by hand — but they carry an unmissable band at
the top. Paper outlives the screen it came from, which is the whole argument for putting the
status on the sheet rather than only in the UI.

**Two things are deliberately left blank rather than filled in.**

JSS's own GSTIN is not in the system, and a challan should carry the consignor's. A rule to
write on is printed instead. Inventing a plausible number on a document that goes to a
customer would be worse than a blank — it is the same rule that keeps unmeasured stage
targets labelled unverified (A2).

A consignee whose address the client master does not hold gets ruled lines too, for the same
reason: the gatekeeper needs the address either way, and a blank space invites nothing while
a rule invites a pen.

**The table pads to eight rows.** A short challan otherwise ends in ragged white space below
the last line, which is an invitation to add a line after the thing was signed.

**Against orders, plural.** The header names every distinct PO the lines are drawn from,
because a client's delivery routinely pulls items from more than one open order once a PO is
being delivered across several days — the same reason the PO column was added to the
dispatch screens in the first place.

The letterhead is the job card's, unchanged, including its own note that the phone, email and
ISO line on the reference stationery belong to another company and are not reproduced.

---

## K15 — anyone at a desk records an enquiry; only ADMIN and OWNER say who chases it

Asked for and applied 8 Sep 2026. Two changes that look like one.

**Raising an enquiry is now open to every desk role.** `enquiry` write is ADMIN,
ORDER_DESK, PLANNER and ACCOUNTS. The person who took the call is the person who knows what
was said, and a register only somebody else can write to is a register that gets kept on
paper instead — which is the thing this module exists to replace.

**FLOOR is deliberately not included.** Ajay is at a press with a phone, and spec 6.7 gives
him one screen on purpose: "a single stage dropdown, nothing else". Enquiry write would put
a nav entry and a form in front of him that he has no use for. "Everyone" here means
everyone at a desk.

**Deciding WHO CHASES an enquiry is a different act from recording one**, and it belongs to
ADMIN and OWNER. Everybody else raises enquiries owned by themselves and cannot hand them
on. That is not politeness — it is what stops `owner_user_id` drifting into "whoever edited
this last", which would make the field useless for the only question it answers.

Enforced on the server, not by the form. The control is omitted for roles that cannot assign
AND `resolveEnquiryOwner` drops any posted value from them, because a select that is not
rendered is not a permission and a posted field is a suggestion. On edit it falls back to
the owner ALREADY ON THE ROW rather than to the editor, so an order-desk edit to an enquiry
Amit assigned leaves his decision standing.

### This is the SECOND exception to B2, and that is the part worth arguing about

B2 makes OWNER globally deny-write, checked inside the audit wrapper so that a screen which
forgets its guard still cannot let an OWNER write. J26 carved out delegation, and wrote down
that it was "an exception to B2, not a softening of it".

This is the same act against a different table. Allocating work is the one thing an owner
does that is not running the business through somebody else's screen; J26 conceded that for
`delegation_task`, and saying who chases an enquiry is indistinguishable from it in kind.

**The carve-out is one field on one table.** `isOwnerEnquiryAssignment` permits an update to
`enquiry.owner_user_id` and refuses if ANY other key rides along — a partial match that
silently dropped the rest would be worse than a refusal, because the caller would believe
the whole update landed. `enquiry` stays `read` for OWNER in the matrix, so every other
route into the module refuses him: he cannot raise an enquiry, edit what it says, change its
status, link a PO or remove one. `assignEnquiryOwnerAction` asks for READ access and then
checks the narrower capability, which is why it is the only action here not guarded by
`requireAccess("enquiry", "write")`.

It is declared in `src/db/audit.ts` beside B2 and beside J26's exception, not inside the
enquiry module, for the reason J26 gives: a rule enforced in one file and excepted in
another is a rule that quietly stops being true.

**Unlike the delegation update, there is no `before` check.** Delegation verifies ownership
— you may touch your own task. There is no equivalent here: an owner may hand ANY enquiry to
anybody, which is what allocating work means. All the narrowness is in the field list.

**What this costs, and it is worth saying plainly because it is now the second time.** B2
was a sentence with one exception; it is now a sentence with two, and the second was easier
to add than the first, which is exactly how such rules erode. The field list is narrow in
FACT only while `tests/enquiry-owner.test.ts` passes — it pins both directions, and the half
that matters more is the one proving nothing else came along: status, item description,
quantity and required date are each refused on the very row the carve-out applies to, and so
is the owner field itself when anything is smuggled in beside it.

**Left alone deliberately.** `listOwnerOptions` still offers every active user, including
Amit, so an enquiry can be assigned to an OWNER. J26 forbids delegating a TASK upwards and
the same argument arguably applies, but nobody asked for it and inventing a restriction
would block a case that might be real. Worth revisiting if it ever gets used that way.

---

## K16 — the pending work sheet

Asked for and built 10 Sep 2026: "all the pending orders and their stages, and it can be
printed as well". The third print surface, after the job card (J7) and the challan (K14).

**No new query and no new view.** The Item Tracker already returns exactly these rows —
item, client, PO, ordered, pending, stage, committed — filtered to open work with quantity
still owed. This is a print surface over `searchItems`, not a report with its own definition
of "pending". A second definition is how two screens start disagreeing about what the
factory owes.

**It is therefore NOT the Phase 4 daily floor plan**, and the distinction matters for
phasing. The floor plan is tomorrow's jobs grouped by station and needs the planning board
to exist first. This is a print view of a Phase 2 screen that already shipped, which
completes that screen rather than pulling Phase 4 forward.

> **Extended by K17 (10 Sep 2026).** The two shapes became three group-by options with their
> own filter panel, and the sheet stopped borrowing the tracker's filters. Everything below
> about ordering, "not started", deactivated stages and the sheet stating its own filter
> still holds.

**Two shapes, both asked for, one set of rows.**

- `?group=stage` — a block per stage in the stage table's own sequence, with a count and a
  piece total per block. The walking-the-floor question: where is everything.
- `?group=urgency` — one flat table, overdue first then nearest committed date, with a stage
  column. The 6pm meeting question: what is late.

The grouping is a pure function over rows the tracker already returns, so the two shapes
cannot drift apart — they are one dataset arranged twice, not two reports. The shape lives
in the URL rather than in component state, so it survives a refresh and can be sent to
somebody (F22).

**Block order is the stage sequence, never the counts.** A supervisor reads the sheet
walking the floor in process order, and an order that changed with the counts would be
unreadable two days running. Stages holding nothing are omitted; a printed list of empty
headings is noise on a page somebody has to carry.

**"Not started" sorts FIRST.** Work nobody has picked up is what a pending-work sheet exists
to surface, and it is the block that would be least read if it sat after fourteen stages. It
is also deliberately not labelled "No stage", which reads as missing data rather than as a
real and interesting state.

**An item whose stage is no longer in the stage table is still listed**, under its raw code,
last. Reachable for real: a stage is deactivated after items have passed through it, and
`stage_event` is append-only (C6) so the history keeps pointing at it. A sheet headed "all
pending work" that quietly omitted some is the one thing it must not be, and a test pins it.

**The sheet says what produced it.** The print reads the same `q`, `all` and `risk`
parameters the tracker does, so one Print link covers everything, the overdue only, or a
single client — and the filter is printed on the paper. A filtered screen that does not say
so is bad; a filtered SHEET that does not say so is worse, because the paper outlives the
search box and nobody holding it can see what was typed. The row count, the piece total and
the overdue count are on it for the same reason.

**The 1000-row cap admits to itself.** `searchItems` takes a limit and this passes a
generous one, but a sheet that silently stopped at the cap would have a supervisor counting
pieces against the floor and finding them short with no explanation — the failure the
"2 of 3 jobs shown" line prevents on Stage Update (H8). Hitting the cap prints a boxed line
saying so.

**No colour, marked internal.** `print.css` is explicit black on white, so overdue is
carried by the words in the Due column — "12 days overdue", set bold — rather than by red,
which a laser printer drops to save ink. The header says "Internal — not for issue to a
customer", because the sheet carries every client's jobs on one page. A client-facing status
sheet would be a different document scoped to one client, and is deliberately not this.

---

## K17 — the pending work sheet becomes a report you build

Asked for and built 10 Sep 2026, extending **K16**. "We can add filter what type of data I
need for printing — select this this clients, this this month or date, this this stage, and
sort by option and group by option, then to be printed."

The sheet stops borrowing the Item Tracker's filters and gets its own panel: tick clients,
tick stages, set an ordered-between range, choose a group-by and a sort. The panel is
`print-hide`, so what comes out of the printer is the sheet alone.

**It narrows and never broadens.** Always open items with quantity still owed. A sheet
headed "Pending Work" that could be made to contain delivered jobs would be a sheet whose
title depended on what somebody ticked, so the tracker's include-everything toggle is
deliberately not carried over — only the search term travels from the tracker, because
`all` and `risk` have nothing to map onto here.

**The filters are SQL, not a browser-side sieve.** `searchItems` gained optional
`clientIds`, `stageCodes`, `poDateFrom`, `poDateTo` and `sort`; the tracker passes none of
them and builds exactly the query it always did. It matters that they are predicates: the
1000-row cap then takes the rows somebody actually asked for, whereas filtering after the
limit would print a subset of a subset with no way to tell.

**Sorting is in SQL for the same reason, and grouping never reorders.** The sort is applied
to the query, blocks preserve arrival order, and re-sorting inside a block would mean the
cap selected one thousand rows and the sheet printed a different ordering of them.

**Three group-by options: stage, client, month due.** A flat, ungrouped list was offered and
deliberately not chosen, so the sheet is always blocked. Group-by and sort-by are
independent — "group by client, sort by most urgent" gives a block per client with their
worst job at the top, which is the shape a client call actually needs.

**TWO DIFFERENT DATES, and this is the thing most likely to be misread.** The range filters
on **PO date** — when the order came in — while "month due" groups by **committed date**.
That is not an inconsistency: "orders taken in August, grouped by when they are due" is the
capacity question worth asking. Both are labelled on the sheet, the filter summary says
"ordered 1 Aug to 31 Aug" rather than a bare range, and the PO date is now a column so a
filtered report can be checked against its own rows.

**Grouping by client keys off `client_id`, never the name.** The importer can create two
clients with the same typed name (F32), and grouping by name would merge two customers'
work into one block — the one mistake this sheet must not make. A test pins it.

**"Not started" is tickable as a stage.** Its stage is NULL, which no `IN` list can match, so
the filter splits the sentinel out and ORs an `IS NULL` against the named stages. An item
nobody has started is exactly what somebody filters for, and it would have been unreachable
otherwise.

**Empty means all, and says so.** No clients ticked shows every client; the panel prints
"All clients" above the list rather than leaving an empty checklist reading as "nothing
selected, nothing shown".

**Under "month due", work with no committed date sorts LAST** — the opposite of "not
started", which sorts first under stage grouping. Deliberate: unstarted work is urgent by
omission, whereas an item with no commitment cannot be late (F8) and does not belong at the
top of a page about what is due.

---

## K18 — a client component may not import a VALUE from a server module

Found in production on 10 Sep 2026: `/items/print` died with "Application error: a
client-side exception has occurred" the moment it loaded. Nothing about the report was
wrong; the page could not start.

**What happened.** `report-filters.tsx` is `"use client"` and imported the `NO_STAGE`
sentinel from `modules/items/queries.ts`. That is a VALUE import, so the bundler pulled the
whole module into the browser bundle — and `items/queries` imports `@/db`, which imports
`src/lib/env.ts`, which validates `DATABASE_URL` and `AUTH_SECRET` **at import time** and
throws when they are absent. In a browser they are always absent, so the module threw before
React rendered anything.

Every other import in that file was `import type`, which TypeScript erases and which was
never the problem. One value import was enough.

**The build did not catch it and neither did the tests.** `next build` succeeded, typecheck
and lint were clean, and 34 test files passed — none of which load a page in a browser. The
signal was in the build output all along and was read past:

```
/items          4.04 kB    148 kB
/items/print   64.5 kB    216 kB      <- 64 kB for a filter panel
```

After the fix, 2.05 kB and 121 kB. **A client bundle far larger than the component justifies
is the symptom of server code being shipped**, and that number is worth a glance whenever a
new client component appears.

**The fix.** `src/modules/items/report-options.ts` holds what the panel and the query both
need — the sort keys, the group-by union, the `NO_STAGE` sentinel and the label maps — and
has **no imports at all**. `queries.ts` re-exports from it so server callers still have one
place to look.

**The general rule, which is the reason this is written down.** A `"use client"` file may
import types from anywhere, because types are erased. It may NOT import a value from any
module that transitively reaches `@/db` — and `env.ts` throwing at import time is what turns
that from bloat into a white screen.

**One instance of the lesser form is knowingly left standing.**
`modules/enquiries/validation.ts` value-imports `enquiryStatusEnum` from `@/db/schema`, and
three enquiry client components import the derived arrays from it. `@/db/schema` does NOT
reach `@/db` or `env.ts` — it only imports `drizzle-orm/pg-core` — so those pages work; they
just carry roughly 110 kB of the schema builder into the browser (`/enquiries` first load
259 kB against `/items` 148 kB).

It is not fixed by hardcoding the lists, which non-negotiable 5 forbids: the values must stay
derived from the schema. The fix is to read them on the server and pass them down as props,
which is a change to three components and their pages, and is worth doing when those screens
are next touched rather than inside a hotfix.

---

## K19 — the design master types its client, and ORDER_DESK owns the client list

Asked for on 10 Sep 2026: "the designer can also add client names". The Design Master
belongs to ORDER_DESK (spec 6.5), so the designer is Punit, and the design form had exactly
the dropdown of existing clients the enquiry form had before K13.

**A design is often the FIRST thing recorded for a customer.** Somebody sends artwork before
they send an order, so a list of existing clients cannot express the case the screen exists
for. It gets the same picker and the same matching as the enquiry register.

### The hole this uncovered, which mattered more than the request

**K13 had quietly broken A3.** The audit wrapper checks the actor's ROLE against write-ness
and refuses OWNER; it does not check the `client` resource. The resource guard lives on the
action, and `createEnquiryAction` guards on `enquiry: "write"`. So the moment the enquiry
picker could create a client, everybody with enquiry write could — ORDER_DESK, PLANNER and
ACCOUNTS — while A3 said ADMIN alone. That shipped to production unnoticed, and adding the
same picker to designs would have widened it rather than opened it.

**Creation is now gated on the `client` resource itself**, in one function both pickers call.
The matrix is the single source of truth again: ADMIN and ORDER_DESK create clients wherever
they are standing, PLANNER and ACCOUNTS are told to pick an existing one, and it reads the
same on the enquiry screen and the design screen because it is one rule rather than a
screen's opinion. Choosing an existing client is not creating one and is deliberately not
gated.

**ORDER_DESK gets FULL client write, not a create-only capability.** A narrower "may create,
may not edit" shape was offered and not taken. What that hands over is worth naming: renaming
or deactivating a client reaches every PO, challan and invoice already pointing at it. The
matrix now plainly says so rather than a screen quietly permitting half of it.

### One implementation, not two

`resolveClientId` moved to `src/modules/clients/resolve.ts` and both modules call it. A
second copy would be a second answer to "are these the same company" — the argument F31 made
when the importer's matcher was written, and the reason the matcher is called here rather
than reimplemented.

Creation happens INSIDE the caller's transaction, so a client conjured for a design that then
fails to insert rolls back with it, and the allocated design code is given back rather than
burnt.

### Smaller consequences

The picker now takes `canCreate` and says which case the person is in BEFORE the save —
"saving will create one" against "your role cannot create one" — because learning a
permission by being refused after typing is worse than a sentence under the box. The server
checks again regardless; the panel is the tidy version, not the rule.

`quickDesignSchema` keeps a REQUIRED `clientId`. The dialog is opened from PO capture where a
client is already chosen and posts it as a hidden field; inheriting the full form's now
optional id would have let a dialog with no client reach an insert against a NOT NULL column
and fail as a database error rather than as a sentence.

The "add a client first" empty state on `/designs/new` now shows only for somebody who cannot
create one. With the picker, an empty client master is no longer a dead end for ADMIN or
ORDER_DESK.

---

## K20 — the owner records an enquiry and adds a client

Asked for by Utkarsh on 12 Sep 2026: "owner can add enquiry and client".

**What changed.** OWNER may create an enquiry and create a client. That is the whole of
it: he cannot edit either, change an enquiry's status, link or unlink a PO, deactivate a
client, or remove anything. K15's one-field assignment stands. Every other role is
unchanged.

**Why it is defensible.** Amit takes calls. An enquiry he has to relay to a desk to be
typed is an enquiry recorded a day late or not at all, and a new customer on that call is
a client nobody else can add for him. Creating is the one write that cannot rewrite
anybody else's work — a row he adds is a row that did not exist, not a row somebody
else keyed and now finds changed — so it sits on the right side of the line B2 draws,
which is that the owner does not run the business through other people's screens.

**The matrix grew a level: `read` < `create` < `write`.** This is the structural decision
and the reason the change is not a one-liner. A two-level matrix cannot say "may add,
may not edit"; granting OWNER `write` would have rendered every edit control on every
enquiry and client screen, each of which the audit wrapper would then refuse — the exact
shape of the bug fixed this morning under J26, where the owner had the permission and a
form that could not use it. `can()` compares rank, so every existing `"write"` check
still means what it meant, and `"create"` is what the New-enquiry button, the Add-client
button, both create actions, and the typed-client-name resolver (`resolveClientId`) now
ask for. Nothing else asks for it.

**B2 now has three exceptions, declared in the same place.** `OWNER_CREATABLE_TABLES` in
`src/db/audit.ts` — `enquiry` and `client` — is checked by `auditedInsert` beside the J26
and K15 carve-outs. Updates and soft deletes are untouched, so the refusal on everything
that already exists is the same code path it was yesterday. The cost is the one J26 and
K15 each wrote down: the third exception is easier to add than the first, and this one is
a whole row rather than a field. `tests/owner-create.test.ts` pins both halves — the two
inserts work, the client resolver creates for him, and updates, deletes and inserts on
any other table are still refused. `tests/audit.test.ts` and `tests/delegation-owner.test.ts`
had pinned the general rule on `client` inserts; they now pin it on `app_user`, which
has no carve-out.

**What Amit sees.** "New enquiry" and "Add client" on the two lists; the enquiry form with
the "who chases it" select he already had under K15; a client form. Opening an enquiry or
a client he added shows the same read-only view he sees for everybody else's — creating
is not owning, and a client he keyed with a typo is corrected by the order desk, not by
him. That asymmetry is deliberate and is the point at which this stops being a widening
of B2 and starts being a repeal of it; if it turns out to be the wrong line, the change is
one more field list beside the other two, not a rethink.

---

## K20a — the capture form types the client, so the grant is usable

*23 Nov 2026 — Utkarsh: "preeti can create clients while making jobwork job cards". Then,
on seeing it: "I hope Preeti could now create inline clients and job work."*

**The grant alone did nothing on the screen it was for.** PLANNER went from `client: "read"`
to `client: "create"`, and `resolveClientId` reads the matrix rather than the form, so it
took effect on the enquiry and design screens at once. The PO/item capture form was not one
of those screens: it offered a `<select>` of existing clients, and a dropdown cannot express
a customer who is not in it. Preeti could create a client everywhere except the one place
job work is raised.

**What changed.** That select is now `ClientPicker` — the same panel the enquiry and design
screens use, with the importer's matcher behind it, so "NATUREEXPERT AYURVEDIC PVT LTD" and
"Natureexpert Ayurvedic" stay one customer however they are typed on the day. The create
action resolves the name inside its transaction, before the order, so a client created for
an order that then fails to insert rolls back with it instead of being left in the master.

Four things had to be decided along the way:

- **Capture types the client; EDITING still chooses one.** `createPoSchema` takes a name with
  an optional id. `poHeaderSchema`, which the edit form posts, still demands a uuid. Moving an
  existing order to a different customer is a choice among customers who exist, and a typed
  name there would let one misspelling invent a client and re-assign an order to it in a
  single action. A test pins both halves.
- **The duplicate-PO-number check needed a client that exists.** It asks whether this client
  has sent a PO numbered this before, which is unanswerable for a name nobody has entered —
  and a brand-new client has no POs to collide with. So it runs against
  `findExistingClientId()`, which matches live rows and **creates nothing**. Only an exact
  normalised match counts: a near match has no single customer to name, and a warning naming
  the wrong one is worse than no warning.
- **The form has to know WHICH client, not just post it.** A design belongs to one client and
  the repeat list is one client's history, so both are filtered on the resolved id. The picker
  reports it upward through an `onResolve` callback, along with `willCreate` — because a form
  that only knew "nothing resolved" could not tell a half-typed name from a genuinely new
  customer, who has no designs and no history and whose empty design list is correct rather
  than broken.
- **"There are no clients yet" now blocks only somebody who cannot fix it.** Both capture
  pages used to refuse unconditionally and send you to `/clients/new`. Whoever may create a
  client types the first one into the form itself.

`ClientResolutionError` moved into `src/modules/clients/resolve.ts`. It had been declared
privately in the enquiry and design actions, and the purchase order would have been a third
copy of a class whose whole job is to carry one sentence out of a transaction.

**What this does not do.** It does not make a design available for a client who does not
exist yet — the design select and its create button stay disabled until an id resolves, and
say why. A new client's first design is added after the order is saved. That is a real
sequence, not an oversight: a design row needs a `client_id` foreign key, and inventing one
before the order commits would mean creating the client outside the transaction that is
supposed to be able to roll it back.

---

## K20b — the item is added on the job card page, not on the way to it

*24 Nov 2026 — Utkarsh, after K20a shipped: "I wanted it while making Job Card."*

U1 had already put a LINK on `/job-cards/new` — "No PO yet? Add the item here" — pointing at
`/items/new?returnTo=job-card`, which saves the item and redirects back with it selected. That
answered the routing and not the request. A detour you have to come back from is not the same
as a form on the page, and job work is the case where it bites: the party is standing there
with their own board, and the person raising the card is being sent to the order desk's screen
to invent a customer first.

**The capture form is now embedded on the page**, in a collapsed panel under the item picker.
Open it, type the client — a name nobody has entered is the point — tick job work, fill the
item and its committed date, save, and the action's existing `returnTo=job-card` brings the
single new item straight back to the same page, selected.

- **It is `PoForm` in item mode, not a smaller copy.** That form's own header makes the
  argument this follows: the moment there are two forms that create an item, one of them stops
  requiring the committed date. Same validation, same job-work tick, same typed client (K20a).
- **It is a separate async component inside `Suspense`,** so the item picker is not waiting on
  four more queries to resolve. The picker is what the page is for, and the common case is that
  the panel is never opened.
- **It renders only for somebody who may create an order.** The link it replaces was shown to
  everybody who can raise a card, including roles that would have been refused on arrival —
  which is the small bug U1 left behind and this removes.

---

## K21 — a purchase order entered by mistake is removed, not cancelled

Asked for by Utkarsh on 12 Sep 2026, pointing at PO-2026-0015 (NAT, cancelled, ₹19,700,
nothing pending): "Delete this PO". There was no way to. The order desk could cancel an
order and could remove a single item, but a whole order keyed in error stayed on the list
as a cancelled row forever.

**Remove is the item rule applied to the whole order.** `removePurchaseOrderAction`
soft-deletes every item and then the header, in one transaction, so a failure part-way
leaves the order whole rather than half gone. It is refused if anything on the order has
been dispatched, for exactly the reason `removePoItemAction` refuses (I-series): the
challans would still say it went out. `removalBlockers()` in
`src/modules/purchase-orders/removal.ts` is that rule as a pure function, so the page can
explain the refusal before the button is pressed and a test can pin it without a session.
Status is deliberately not the test — a cancelled or closed item with nothing delivered is
no bar; a delivery is.

**Soft delete, as always (non-negotiable 7).** The rows stay, with `deleted_at` set and an
audit row each. Stage events and job-card lines on those items keep pointing at rows
nothing displays, which is the position the item action already took and is the correct
one: what happened, happened, and hiding an order does not unhappen the events under it.

**Cancel and Remove sit together on the order's page, and say which one you want.** Remove
is for a mistake; Cancel is for an order that was real and then dropped. The copy on both
panels says so, because the difference matters to the OTD number and not to the person
in a hurry.

**Why this was built rather than run.** The row is on production, which the laptop cannot
reach by design (DEPLOYMENT.md §1 — the dev branch has no purchase orders at all). A
one-off script pointed at production is the thing that section exists to prevent, and the
need is not one-off: the next mistaken PO would have raised the same question. A button
the order desk can press is the answer both times.

---

## K22 — each row on Stage Update goes to its own stage

Reported by Utkarsh on 12 Sep 2026: "I can't stage update individual items individually —
all items I select have to be updated to the same stage."

**What was wrong.** The desktop grid held a Set of ticked ids and ONE stage code for the
whole form. The dropdown at the end of each row looked like that row's control but was
not: choosing a stage there ticked the row and set the single shared stage, so picking
Printing on A and then Lamination on B silently moved A to Lamination too. The server
action matched — a list of ids and one `stageCode`. It was built to the letter of spec 6.7
("bulk select → set same stage for many rows at once") and the per-row picker had been
intended as a shortcut for starting a bulk selection. It read as a broken per-row control,
which is what it was.

**The shape now.** The form's state is a map of item → stage. A row's dropdown sets that
row's stage and nothing else. The toolbar select is "move all N selected to", which fills
every ticked row with the same stage; any row can then be changed on its own, and when the
ticked rows disagree the toolbar says "Several stages — see rows" rather than pretending
to a value. Update is off until every ticked row has a stage, and a line under the toolbar
says how many still need one — a dead button with no reason is a screen that has to be
worked out.

**The wire format is (item, stage) pairs.** `poItemId` and `stageCode` are repeated
fields paired positionally by `pairMoves()` in `src/modules/stage-update/moves.ts`, and
the phone card sends exactly one pair — so FLOOR's view is unchanged and both views go
through one function. A length mismatch refuses the batch outright rather than zipping to
the shorter list, because silently dropping the last row of a batch is the worst way this
could fail; the same item sent twice takes the last pick, which is what the person saw
when they pressed Update. Every target is checked before anything is written.

**Time and remarks stay shared across the batch.** Confirmed with Utkarsh. The 6pm update
is "here is what happened today", and per-row timestamps would triple the typing for a
case that hardly arises. If a row genuinely happened at a different time it is submitted
as its own batch.

**Backward moves are confirmed per row against that row's target (F4, F26).** The
dialog lists each item with its current stage and where it is going; the title names the
target when all the backward moves share one and asks plainly otherwise. Nothing about
the ganged-plate gate changes (H8): a collapsed run still offers no checkbox and no
picker, and expanding one reveals ordinary rows.

**What the screen says back** is grouped by target: "3 items moved — 2 to Printing, 1 to
Lamination." `describeMoves()` is the other half of the moves module, and
`tests/stage-moves.test.ts` pins both.

---

## L. Job planning — Phase 4's board (spec 6.6)

Built 14 Sep 2026. The first Phase 4 screen, in order: job cards (J) and press runs (H)
were its schema half and shipped earlier; this is the screen the 6pm meeting runs off.
Utkarsh approved the shape below before anything was written, and chose to leave the
Hindi stage names blank (L3).

## L1 — the board plans JOB CARDS, not PO items

> **Superseded by M1 (15 Sep 2026)** the day after it shipped. Utkarsh: *"We can plan the
> jobs without the job cards, because sometimes job cards are made on the same day."* The
> reasoning below was sound about the release form and wrong about the factory. Kept as
> written, because M1 is only legible against it.

Spec 6.6 says *"Assign item → creates `job_card` with `planned_date`"*. That was written
before J1 made a card a document a person releases with paper, plate and machine detail,
before J14 moved that act to the planner, and before J25 let one card cover several
items. The release form has a dozen fields. The 6pm meeting is twenty jobs in fifteen
minutes; it is not where a dozen fields get typed twenty times.

**So a row on the board is a card, and "assign" writes one column.** `planCardsAction`
touches `planned_date` and nothing else — deliberately not a second way of editing the
card, on J6's reasoning about a stale copy of one form overwriting a correction made on
another. Paper, plate and machine stay on the card's own plan form.

**Left panel: cards that need a day.** Open cards (Planned / In Process / On Hold) with
quantity still owed and *either* no planned date *or* a planned date that has passed. The
second half is what keeps the board honest: a card planned for yesterday and still open
has **slipped**, the meeting's first question is what happened to it, and it is shown
with its old date in amber rather than quietly re-listed as new. Urgency is the most
urgent covered item — earliest committed date, overdue if any is — read from
`v_po_item_status`, so the board's red and amber are the tracker's red and amber
(non-negotiables 1 and 2 hold; nothing here recomputes a stage or a pending quantity).
Ordered overdue-first, then nearest commitment, like every worklist in the system.

**Right panel: one day, grouped by station**, defaulting to tomorrow because that is the
question the meeting is answering. The day lives in the URL (F22), so the board can be
refreshed, sent, or printed without losing its place. A seven-day strip shows what each
day already holds. The only control is "take off", which clears the date and returns the
card to the left; a card that needs a different day is taken off and planned again — two
clicks, one code path, no second form. A day that has passed is a record, not a plan,
and has no controls.

**Items with no card cannot be planned from here** — there is nothing to date. They are
counted under the left panel ("N open items have no job card yet") and the release
screen is linked. The alternative, a quick-release from the board that mints a card with
only a date on it, was rejected: it would put twenty blank cards a night into the JC
series, and J11's "the screen says what is missing rather than the schema refusing" is
about one card somebody is looking at, not a batch nobody is.

**Access is the matrix as it stood.** PLANNER and ADMIN write, OWNER reads with no
controls (B2). ACCOUNTS raises cards (K11) and does not get the board — `job_card` and
`job_planning` are separate resources precisely so that one does not imply the other
(J2). Widening is one line if Utkarsh asks.

## L2 — the station is the card's current stage, and nothing is stored for it

> **Superseded by M2 (15 Sep 2026).** The station is now chosen at planning time and
> stored on the plan line. The H8 paragraph at the end of this decision still holds.

Spec 6.6 groups tomorrow "by stage/station" and there is no station table. Two readings
were offered:

- **Derived:** the station is the first covered item's current stage. The stage table is
  the factory's own vocabulary for where work is, ADMIN edits it, and its names, colours
  and (now) Hindi come from the database and nowhere else — non-negotiable 5 by
  construction. Nothing stored, nothing to go stale, nothing extra to type at the meeting.
- **Chosen:** a `planned_stage` picked per card at assignment, defaulting to the current
  stage. More truthful about intent — "tomorrow this goes to lamination" — and more
  typing, plus a column and a migration.

**Derived was chosen, and its cost is stated.** A card planned from a pre-production
stage (Approved, Material Ready) is listed under that stage with its machine on the row,
rather than under the press it will go to. On the floor plan those blocks come first in
sequence order, which is also where "jobs starting tomorrow" belong, so the sheet still
reads. If the meeting finds the grouping wrong, the chosen station is the upgrade and it
is a column and a select, not a redesign — recorded in the backlog.

`groupByStation` in `src/modules/planning/floor-plan.ts` is one pure function used by
both the right panel and the printed sheet, on K16's reasoning: one dataset arranged
once, so the paper cannot disagree with the screen it was printed from.

**H8 applies unchanged, as that decision said it must.** A ganged plate is one row on the
board; it carries no checkbox until opened; the open header carries "select all N in this
run"; collapsing clears ticks inside; a hidden (searched-away) row is dropped from the
selection. The plate-grouping helpers in `src/modules/stage-update/grouping.ts` were made
generic over the row type rather than copied — `groupByPressRun`, `stageSummary`,
`clientsOn`, `selectableRows`, `filterGroupsBy` — and Stage Update's own behaviour and
tests are untouched. `selectableIds` remains for it as a thin wrapper.

## L3 — a Hindi name per stage, blank until somebody who knows it types it

The floor plan toggles English / Hindi (Devanagari). Job names, client codes and card
numbers print as typed. Stage names come from the stage table, so a Hindi map inside the
component was never an option (non-negotiable 5): `stage.name_hi` was added, nullable,
editable on Admin › Stages, with every reader falling back to `name` when it is null.
Migration 0036 is additive — migrate first, then deploy.

**Not backfilled, at Utkarsh's direction.** The factory's own word for each stage is not
something the build can vouch for, and a guessed translation on the sheet the floor works
from would be a placeholder presenting as a fact (A2). Until Preeti types them, a Hindi
sheet prints English stage names — "English on a Hindi sheet", never a gap.

**The fixed words on the sheet — headings and column labels — are the build's own
Hindi**, in a dictionary in `floor-plan.ts`. They are ordinary words (काम, ग्राहक, मशीन,
मात्रा) but nobody at the factory has read them yet, and the screen above the Hindi sheet
says so. Correct them in that file if the floor reads them differently.

## L4 — a whole plate moves with its cards, only when all of them move

A press run has its own `run_date`; its member cards have `planned_date`. Planning all
the cards on a run for Wednesday while the run still says Tuesday is a sheet that
disagrees with itself, so when **every** live card on a run is in the selection, the
run's date is written to match, in the same transaction, and the message says so ("1
plate moved with them"). When only some are selected the run is left alone and the board
shows the gap — moving the run because one of its three jobs was planned would silently
re-date two other clients' jobs, which is the accident the expansion gate exists to
prevent. Clearing dates never touches the run: `run_date` is NOT NULL, and "not planned"
is a statement about the cards, not the plate. `runsMovedWith()` is the pure rule;
`tests/planning.test.ts` pins it.

## L5 — today's dispatch on the dashboard

> **Amended by M3 (15 Sep 2026).** The list is now the hand-picked dispatch plan; the
> "committed for today" count survives as a hint beside it. The draft-challan and
> `dispatch_date` reasoning below still holds.

Asked for as "everyday's dispatch to be showed in the dashboard itself". Three readings
were offered — what went out today, what was due today, or both — and both was chosen.

**Two facts, kept apart in one panel.** What went out is today's challans, each with its
client, first item, item count and pieces, linking to the challan for roles with the
Dispatch grant. What was promised is the count of open items committed for today, with
how many of those are **not yet READY** — read from the view's own `is_at_risk`, which is
true for an open item committed inside the window and not at READY or DISPATCHED, and
today is always inside the window because its floor is zero. Reading the flag rather than
naming the stage keeps the READY rule in exactly one place.

**A Draft challan dated today is listed, marked, and kept out of the totals.** Drafts
consume nothing in the views (F22) and are excluded from every quantity figure elsewhere,
but a challan somebody is halfway through typing at 5pm is part of the answer to "what is
going out today". Cancelled ones are simply gone. The date is the challan's
`dispatch_date` in IST — the date OTD reads (F3) — not when it was typed.

"Committed for today" links to the Item Tracker with a new `risk=due-today` filter, which
is `days_to_committed = 0` from the view — the same mechanism the overdue and at-risk
tiles already use, in the neutral tone because due today is a fact about the calendar
and some of those items are READY and going out tonight.


---

## M. Job planning, second shape — items, a queue, and a hand-picked dispatch list

Rebuilt 15 Sep 2026, one day after section L, on three facts Utkarsh gave about how the
factory actually plans:

> "We can plan the jobs without the job cards, because sometimes job cards are made on the
> same day. We can change our plan anytime, if any other job comes in urgent the next job
> goes next. We can customize everyday's dispatch manually."

Each sentence killed one assumption in L. Nothing in L had been pushed, so the four board
commits were replaced rather than patched; the `stage.name_hi` column (L3) and the plate
gate (H8) carried over unchanged.

## M1 — the board plans PO ITEMS; a job card is shown, never required

L1 planned job cards because the release form has a dozen fields and the meeting is not
where they get typed. That was right about the form and wrong about the sequence: at JSS
the card is often raised on the morning the job runs, so a board that could only date an
existing card left most of the meeting's work unplannable.

**A plan line is `plan_entry`: an item, a day, and what happens to it that day.** New
table, migration 0037 (additive). Kind is `Production` (with a station) or `Dispatch`
(without). Rows are soft-deleted (non-negotiable 7), so taking a job off the plan is a
removal that stays in the audit log.

**Storing the plan does not touch non-negotiables 1 and 2.** The plan is a human decision
with no other source — there is nothing to derive it from — and everything that
*describes* the item on a plan line (stage, pending quantity, urgency) is still read from
`v_po_item_status` at render time. The line stores only what the meeting decided.

**The left panel is every open item with quantity owed**, most urgent first, in the order
every worklist uses. Each row shows its latest live card when it has one and says "no card
yet" when it has not, and carries chips for the days it is already planned on (from today
forward), so "this is on Tuesday's press list" is visible without opening Tuesday.

**A card released for a planned item is born with the day the meeting chose.**
`/job-cards/new` prefills `planned_date` from the item's next production plan line.
`job_card.planned_date` itself is unchanged — it is the date printed on the card — and the
board no longer writes it.

**Items that have been delivered or closed since they were planned stay on the day**,
dimmed and labelled. A plan is a record of what was decided; a line that vanishes because
the job shipped early is a plan that lies about what the meeting said.

## M2 — the station is chosen when the job is planned, and the day is a queue

**Chosen, not derived.** L2 derived the station from the card's current stage and accepted
that a job planned from Material Ready would be listed under Material Ready. That was
the wrong trade: the meeting's decision *is* "this goes to the Komori tomorrow", and a
board that cannot record it is recording something else. `plan_entry.stage_code` is that
decision (a foreign key to the stage's immutable code, like `stage_event`), with an
optional `machine_id` for the press. The board's station picker defaults to where the
ticked items currently are when they agree, and is otherwise left for the person — a
default that is right most of the time and a blank when it would be a guess.

The check constraint `plan_entry_kind_stage` makes a Production line without a station,
or a Dispatch line with one, impossible at the database rather than only in the form.

**"The next job goes next."** Order within a day and kind is `sequence`, and the right
panel is the queue: up, down, put first, push to the next day, take off. `reorder()` is
the pure rule and only the positions that change are written, so putting the second job
first writes two rows, not twenty. Pushing a line lands it at the end of the target day;
if the same item is already on that day at that station the pushed line is simply removed,
because two lines saying the same thing is not a plan.

**One item may be on one day at several stations** — printed in the morning, laminated
after — and on several days at the same station. The partial unique index
`plan_entry_key` on (day, kind, item, station) is what stops the *same* line twice; the
add action skips a duplicate and counts it rather than refusing the batch.

**The printed floor plan is the queue.** A numbered list per station in the meeting's
order, with the job's *current* stage beside it so the floor knows where to fetch it from,
and the dispatch list as the last block. `groupByStation` is one function for the screen
and the sheet (K16's reasoning). The plate gate (H8) applies to the left panel exactly as
it did in L.

## M3 — the day's dispatch is a list the meeting writes, ticked off by the challan

L5 derived "due today" from committed dates. Utkarsh: *"We can customize everyday's
dispatch manually."* A Dispatch plan line is an item and a quantity — defaulting to the
pending quantity when added, edited for a partial — in the meeting's order.

**The challan is the tick.** The dashboard reads each line against the Dispatched (not
Draft, not Cancelled — F22) challan lines for that item dated today and says *gone*,
*400 of 600*, or *not yet*. Nobody marks a line done; a list that has to be maintained
separately from the challans is a list that drifts from them by lunchtime.

**The list never writes a challan, and can be changed at any time.** Utkarsh, later the
same day: *"It should not change the database of dispatch, that day's dispatch can be
modified anytime."* Both hold. The planning actions write `plan_entry` and nothing else —
`dispatch` and `dispatch_line` are only ever *read*, to say what has gone — and the
challan is still made on the Dispatch screen exactly as before. And the past-day lock
that applies to a production plan (a record of what the floor was told) does not apply to
the dispatch list: it is editable on any day, including days already gone.

**"Committed for today" survives as a hint** beside the list, in the neutral tone. A job
promised for today that is on nobody's list is worth a glance, and the count costs
nothing. The `risk=due-today` tracker filter from L5 stays for the same reason.

## M4 — what was kept from L, and what the rebuild cost

Kept: the Hindi stage names (L3), the sheet's EN/HI dictionary, the whole-plate gate
(H8) on the left panel, the day-in-the-URL rule (F22), the seven-day strip, the dashboard
panel's challan list and draft handling. Dropped: `planCardsAction`, the "slipped" state
(a plan line for a past day is now simply history, visible by paging back), and L4's
run-date coupling — a plan line is about an item, not a plate, and the run's own date is
the run sheet's business.

The cost was one day's work replaced. It was cheap because the four L commits were local
and the migration for the part that survived (0036) was separate from the part that did
not. The lesson is recorded in the working memory rather than here: plan features around
a light, re-orderable decision on items, and attach cards and dates when they exist.

## M5 — "Dispatched this month" is for ADMIN and OWNER only

Asked 16 Sep 2026: *"Who all can see dispatched this month?"* — everyone with a dashboard,
because spec 6.1 listed no role for it. Utkarsh: *"No, only admin and owner could see it."*

The tile is a rupee figure, and the value of a month's output is the business's number,
not the desk's. It is now rendered — and its query run — only for ADMIN and OWNER. This
is a role check in the page rather than a resource in the matrix, because no resource
fits: ACCOUNTS holds `ar_ledger` and `reports` and is deliberately excluded. The other
tiles are unchanged; the "Today's dispatch" panel (M3) carries pieces and items, not
money, and stays visible to every dashboard role.

## N. Items before their purchase order, and repeats

Asked 18 Sep 2026:

> "I can add an item and make Job Cards without PO because sometimes PO comes late so I can
> add the PO number later on if needed. And it can show as an Item and I can link the item
> to PO afterwards. Sometimes Dispatch also happens without PO so take care of that as
> well."

and, in the same conversation:

> "If there are any repeat orders, I should get a list of current orders so I can add the
> new Qty to them."

## N1 — an item without a PO is an item under an order whose number is blank

**The schema already held this.** `purchase_order.po_no` has been nullable since 0000 and
the capture form has always accepted it empty, so an order with no client number, items
under it, job cards released and challans dispatched was possible from day one. What did
not exist was the vocabulary — nothing said which orders were still owed a document — and
the way back: when the PO arrived under its own record, the item could not join it.

**`po_item.purchase_order_id` stays NOT NULL. Considered and rejected:** an item with no
parent order. Twenty files join through that column; the dispatch trigger reads the
client off the order; `v_po_item_status`, `v_otd` and the status recompute all go through
it; and the client would have to be copied onto `po_item` — a second home for a fact the
schema was built to hold once. Too much surface for a solo maintainer, for a case the
existing shape already covers.

**"PO awaited" is derived, not stored.** Migration 0038 adds `po_awaited` to
`v_po_item_status`: no client PO number, and not imported. The import exclusion matters —
a paper-book job with no number recorded is not waiting for one, and labelling it as such
would send somebody to look for a document that never existed. A flag column was the
alternative and was rejected on the usual grounds: it would be right until the day somebody
typed the number and forgot the flag. The two reads that do not go through the view
(`listPurchaseOrders`, `getPurchaseOrder`) use one exported SQL fragment with the same
expression, and the migration's comment points at it.

**Grey, deliberately.** Red and amber are late and at risk (section 7). An item whose PO
has not come is neither; the work is on schedule and the paperwork is following, which at
JSS is the ordinary order of things. The marker exists so nobody looks up a client PO
number that does not exist yet, not to make anybody chase one. Utkarsh chose the wording
"PO awaited" over "No PO".

**Two ways the PO catches up, and the item's page offers both.** The common case is that
the document covers exactly what was added: the number is typed on the order's page, and
that is the whole of linking. The other case is that the PO was captured separately or
covers items added on different days under different placeholders: the item is MOVED onto
it. `moveItemToPurchaseOrderAction` updates `purchase_order_id` through the audit wrapper
and nothing else — stage events, job cards, dispatch lines and plan entries all reference
the item's id and follow it. A move is therefore permitted after dispatch, which is exactly
the case this exists for. If the order it left is empty and was itself PO awaited, it is
removed (K21's soft delete); an emptied REAL order is left standing and named in the
message, because a PO with a number on it is a document and somebody should decide.

**The database guards the move (non-negotiable 4), on two counts.** A BEFORE trigger
refuses a move to another client's order: `dispatch_line_guard` checked client agreement
when each LINE was written, not when the item under it later changes parent, so without
this a cross-client move would undo C8 with no trigger ever objecting. An AFTER trigger
recomputes the status of BOTH orders — `recompute_for_po_item` follows the item's foreign
key to its new parent and would leave the old one computed over items it no longer has.
Both are triggers rather than calls for the 0006 reason: a recompute the application has
to remember is one it will forget.

**Dispatch needed nothing structural.** Lines reference the item, the client-match trigger
reads the client off whatever order the item is on, and the picker reads
`v_po_item_status`. The dispatch form, the challan page and the printed challan carry the
marker; the sheet prints "PO-2026-0042 (PO awaited)" against the order because the sheet
is what the client's gate reads, and a bare internal number they have never seen is a
phone call.

**Order date.** An item added without a PO carries the day it was added as `po_date`; it
dates the PO_RECEIVED stage event and is replaced by the real PO date when the number is
recorded. Confirmed with Utkarsh.

**Entry point.** "Add item" on the Item Tracker, gated on `purchase_order` write rather
than `item_tracker`: whoever adds an item is doing the order desk's job, and the tracker's
readers are not given a way to create work from the screen that reports it. It is the
capture form in a second mode, not a second form — the moment there are two, one of them
stops requiring the committed date (F8).

## N2 — a repeat is a new item pre-filled from an open one, never a bigger old one

The request was to "add the new Qty" to a current order. Raising `ordered_qty` on the
existing item was pushed back on and Utkarsh agreed:

- the new lot has its own committed date, and one row cannot hold two (non-negotiable 6) —
  measured against the old date, OTD would be quietly wrong about the new promise;
- the old item's `ordered_qty` is what its PO said, and changing it would make the record
  disagree with the paper;
- when the late PO for the new lot arrives, there would be nothing to move onto it.

**So the capture form shows the chosen client's OPEN items** — still owed quantity, from
`v_po_item_status`, the same definition every other screen uses — and "Repeat" adds a new
row with the design, name and rate carried over, job type set to `Repeat`, and the remark
"Repeat of ITM-…". Quantity and committed date are left empty on purpose. Open items only,
at Utkarsh's direction: what a client ordered last year is reachable through the design
picker; this list answers what they are running now and want more of.

> **Superseded by N3 (28 Sep 2026).** Every item is repeatable now, whatever its status.
> The rest of this entry — a repeat is a new row, never a bigger old one — still holds
> when the row is CREATED. Folding two existing rows together afterwards is N4, which
> Utkarsh asked for knowing it discards one of the two promised dates.

**Where the quantities do add up is the floor, not the order.** Two lots of one printing
share a design, and since J25 a job card covers several items, so both can run on one card
and one plate without either order record lying about what the client asked for.

## N3 — every item is repeatable, not only the open ones

Utkarsh asked whether the repeat list only offers open items, and said to let all orders
come into it. It did, and now it does not: `listRepeatableItemOptions` returns every item
regardless of status, Closed and Cancelled included, newest order first.

N2's reasoning for the narrow list was that "what a client ordered last year is reachable
through the design picker". That was the weak part of it. The design picker carries the
DESIGN across and nothing else — not the item's name, not its rate — so repeating an old
job through it meant retyping what the system already knew. And a client re-orders a
carton that was delivered and closed months ago far more often than one still on the
floor, which is the common case the list was excluding.

**Cancelled items are offered too.** A cancelled order that comes back is an ordinary
thing; hiding it would send somebody to retype it. Each row carries its status, so a
delivered or cancelled item reads as one rather than looking live.

**The list needed a search box the moment it stopped being short.** A long-standing client
has hundreds of items, and an unfiltered table is the scrolling problem P6 had just fixed
on the store's forms. The panel filters by item name, code, design code, PO number and
status, renders the 25 most recent, and says how many more matched.

**The matching rule is now shared.** `matchesEveryTerm` in `src/lib/search.ts` was already
the database-side rule — every term must match something, any field, so typing more always
narrows. `queryWords` and `matchesQuery` beside it are the same rule for a list already in
the browser, which is what the material picker (P6) and this panel both need. Both halves
live in one file so they cannot drift into two different ideas of what search means.

**What did not change is N2's actual holding**: a repeat is a new row with its own
quantity and its own committed date, and the item it repeats is not touched. Widening
which items can be repeated says nothing about whether repeating one may edit it. It may
not.

## N4 — same-named items on one PO can be folded into one

Utkarsh asked for items sharing a name on a purchase order to become one item. He was
shown what it costs — one row holds one committed date, so folding 5,000 due 5 Oct into
4,000 due 15 Nov leaves one promise recorded and one gone, and OTD then measures the whole
9,000 against whichever survived — and chose it anyway. **This is a deliberate exception to
N2, not a reversal of it**: N2 governs what happens when a repeat is CREATED (still a new
row, always), and N4 governs folding rows that already exist.

So the job was to make it deliberate rather than to prevent it. Three things do that:

- **The date is chosen, never inferred.** When the group's dates differ the panel makes
  somebody pick, spells out that the other is not recorded anywhere afterwards, and the
  action refuses a merge that does not name one. Picking silently — earliest, or the
  survivor's — would be the system quietly deciding which promise to keep.
- **Nothing dispatched may be merged.** The same rule removal has (K21) and for the same
  reason: the absorbed item is soft-deleted, and a live `dispatch_line` pointing at a row
  nothing displays leaves a challan saying goods went out with nothing to read it against.
  The panel names the blocking items rather than hiding the group.
- **The survivor carries the record.** Its remark gains a line naming each item folded in
  and its quantity, so the 9,000 reads back as the 5,000 and the 4,000 it came from. The
  audit log has the rest — the UPDATE and the SOFT_DELETE are both in it.

**Stage events are NOT repointed.** They are append-only (C6), so moving them would mean
updating rows the database refuses to update. They stay against their own item, which is
soft-deleted — exactly the state an item's events are in when it is removed today.

**Grouping is on the name trimmed and case-folded**, because "Mono Carton" and "mono
carton " are the same thing typed twice, which is the case this exists for. Cancelled
items are left out so they neither group nor block. The survivor is the lowest item code,
which is the one entered first. `tests/same-name-groups.test.ts` pins all of it.

## O. Material stock — the IMS, and paper on the job card

Asked 19 Sep 2026, after the "IMS Jss the print zone" Google Sheet was read:

> "I need you to make the IMS from this sheet and there are papers as well, so I need you to
> do something that while making the job card you can select from the paper and GSM and
> there could be like if a job needs 300GSM, 290GSM can also work so we can add that as
> well."

**Why this is not the exclusion the backlog recorded.** BACKLOG.md and spec section 1 kept
inventory out of scope until "job-linked material issue" existed, on the argument that a
stock count nothing decrements is right on the day it is typed and wrong every day after.
The request itself supplies the link: paper chosen on the job card, and issued against it.
The objection was to a bare count, not to a store; this build is the store with the link,
and the backlog entry is superseded rather than overruled. Phases 5 and 6 remain unbuilt
and untouched.

Answers Utkarsh gave, and what each one decided (O1–O7 below): tolerance as a setting, not a
substitutes list; stock moves manually, never on release; batches kept, oldest first;
ADMIN and PLANNER write, plus a new DATA_ENTRY role; paper only on the job card; the design
links to its usual paper; the sheet's opening figures are correct as they stand.

## O1 — the sheet's shape is kept: SKU scheme, categories, types, batches

**SKU codes are the sheet's own** — `P-SBS-001`, `CH-SOL-116` — category code, type code,
running number. Every existing code imports unchanged, because the codes are on labels and
in people's heads. New SKUs are allocated `max + 1` under the prefix, under an advisory
lock, counting removed rows too: a removed code must not be reissued for a different item
while a challan somewhere still names it. Category and type are fixed after creation for
the same reason — they *are* the code.

**Category codes come from the SKUs, not the config tab.** The sheet's CFG_CODES said
Coating = `C`; the labels say `CO`. The labels are the record. The importer takes, for each
category, the segment its items' SKUs actually start with, and consults the config only for
a category no item uses yet. Ceta and Powder, which the config never coded, are `CET` and
`POW` because that is what their SKUs say.

**Categories and types are tables, not enums** (C3), and a type is deliberately not tied to
a category: the sheet lists them as two independent vocabularies and "Coating" appears in
both. `material_category` and `material_type` are seeded by the importer, not the
migration, because they are the store's vocabulary rather than the system's.

**Batches, as the sheet had them since 31 July.** A GRN brings lines in; each line is a
batch; issues and adjustments point at a batch, not a material. An opening balance is a
batch with no GRN — which is exactly what the sheet called it. `qty_received` is the only
quantity stored.

## O2 — the paper picker: a tolerance, nearest first, the planner chooses

"If a job needs 300 GSM, 290 can also work." Two ways to say that were offered: a
substitutes list per paper, or a tolerance. Utkarsh chose the tolerance.

**A percentage, in `app_setting`, default 5%.** A percentage rather than a fixed number of
GSM because ±10 is generous on 100 GSM art paper and nothing on 400 GSM board. It sits on
the settings screen beside the at-risk window and is read by `getGsmTolerancePct()`.

**The picker on the release form narrows by type, size and GSM and lists what the store
has within the window, NEAREST FIRST.** Exact match pinned to the top; on a tie the heavier
sheet first, being the safer substitute on a press; each row shows sheets on hand. "Use"
fills the card's size, GSM and finish from the master and records `job_card.material_id`.
The three text columns keep their names and stay editable, so a card for a paper the store
does not hold — party-supplied, say — is still just typed, exactly as before. The ordering
is a pure function (`nearestGsm`) with tests; the screen only applies it.

**GSM is a number in the master.** The sheet had "330Gsm" as text; a distance needs
arithmetic. The importer parses the digits out.

**A card on a press run does not carry a material.** The run owns the sheet (J15) and has
no material column. Recorded in BACKLOG rather than built, because ganging is a few jobs a
month and the run's own paper band is free text today.

## O3 — stock moves when a person says so, never when a card is released

Asked whether stock should move at release or after the run; Utkarsh: "manually for now."

So choosing a paper on the card DOES NOT ISSUE IT. What the card's page offers is the issue
**pre-filled**: the paper the card names, the parent-sheet count from `paperCount()` — J18's
"what left the godown" figure, reserved for exactly this — and the card itself as
`job_card_id`. Somebody presses the button. That keeps the link the backlog insisted on
(every issue against a card is listed on the card's page) without the system deciding on
its own that paper has left a shelf it cannot see.

**Oldest batch first is the default, not the rule.** The issue form preselects the oldest
batch with stock and shows the others; picking another is a decision, not a fight.

**An issue cannot take a batch below zero**, and the database says so (0039). Unlike a
challan (K12) there is no honest over-run in a store: paper that is not there cannot leave
it. The refusal names the batch and what is left and says to record an adjustment first,
which is the only way a drifted count is corrected — a signed row with a reason, never an
edit of a number. Removing a mistaken issue is a soft delete; the view stops counting it
and the material is back.

## O4 — remaining and closing stock are views; the reorder figures are typed

`v_material_batch_stock` (received − issued + adjustments, per batch) and
`v_material_stock` (per material: closing stock, open batches, reorder level = 80% of max,
days remaining at the typed consumption rate, and a never-null `needs_reorder`) are the
only definitions. Nothing stores a stock figure. Non-negotiable 2, applied to the store.

**Average daily consumption, lead time, MOQ, max level and in-transit are typed**, from the
sheet, on the material's edit form. In-transit in particular is a hand figure because there
is no purchase-order-to-vendor workflow for it to derive from; the GRN form reminds the
person to clear it. Days remaining is null, not infinite, when consumption is unknown.
There is no vendor ordering workflow; the list flags what needs ordering and stops there.

## O5 — who touches the store, and the DATA_ENTRY role

ADMIN and PLANNER write (the planner picks paper for a card and records its issue). OWNER
reads. **DATA_ENTRY is new**: `material` write and `dashboard` read, nothing else, landing
on `/materials`. A person whose job is typing receipts has no reason to see enquiries or the
AR ledger, and a role that can only reach the store is a role that can only damage the
store. The enum value is added by 0039; the first such user is created from the admin
screen after the deploy (Postgres will not use a new enum value in the transaction that
adds it, and nothing in the migration does).

**Paper only on the job card.** The picker offers the Paper category. Ink, chemicals and
the rest are issued from the store's own screen to a department, as the sheet did.

## O6 — the design names its usual paper

`design.material_id`, nullable, chosen on the design form from the store. The job card's
picker starts with it selected on a card that has no paper yet. The older free-text `gsm`
and `paper_type` columns stay for designs that predate the master; dropping them is a
deploy-first migration for later, in BACKLOG. Nothing is reserved by the link.

## O7 — the import: what is on the shelf, not what happened to it

`scripts/import-materials.ts` reads an `.xlsx` of the sheet (pulled from Drive by the
connector, kept in `data/` so the exact file loaded is on record) and writes, through the
audit wrapper as SYSTEM: categories and types, the 424 materials, the 57 GRNs, and the
batches that still hold stock. Where the sheet had already issued from a batch, ONE
reconciling adjustment brings the batch to the sheet's remaining, and its remark says so.
After writing, the script compares the view's closing stock with the sheet's, SKU by SKU,
and rolls back on any difference.

**Exhausted batches and the issue/adjustment history are not imported.** They stay in the
sheet. The store starts from what is on the shelf on 19 Sep 2026, which Utkarsh confirmed
as correct — so, unlike the stage targets (A2) and the tooling seed, these figures are NOT
marked unverified: they were verified by the one person who could.

**Idempotent** on SKU, GRN number and batch number, so a fresh download a week later is the
same command. One batch was skipped and reported: `GRN-260814-135007-L3`, 720 sheets of
"Duplex 31.5x41.5 250Gsm Gray Back" under SKU `P-DUP-995`, which has no row in the item
master. It is loaded by adding the material and re-running.

## P. The store, rebuilt to the sheet's own rules

Section O built the store from the sheet's `Paper Batches` tab and shipped it on 19 Sep
2026. On 20 Sep Utkarsh looked at a varnish: the app said 45 kg, the store had 20. His
instruction was to study the whole sheet — every tab — and update the system to it. This
section records what that study found and what changed. Section O's decisions stand except
where a numbered item below says otherwise.

**What the sheet is.** Twenty-seven tabs, but one record: `InOut (Manual)`, one row per
movement since 28 Jan 2026 — SKU, In or Out, date, quantity, department, remark, sometimes
a job name. The `IMS` tab's Closing Stock is exactly that ledger's running sum, checked for
all 424 SKUs. `Paper Batches` and its issue and adjustment tabs are a batch layer added on
31 July that was only partly kept: receipts and count corrections got a batch row, most
issues went only to the ledger. On 33 SKUs the two disagreed, and O7 had loaded the wrong
one. Utkarsh: "Current stock is correct in the IMS sheet."

## P1 — the ledger is the record, replayed into batches

`scripts/import-materials.ts` now reads the ledger and nothing from the batch tabs.
`replayLedger()` (src/modules/materials/ledger.ts, pure, tested) turns it into the store's
shape: every In is a batch, every Out is one or more issues taken oldest-first, rows the
store marked "adj", "adjustment", "correction" or "Stock Count Correction" become count
corrections. After writing, every SKU's closing stock in the view is compared with the
ledger's running sum and the load rolls back on any difference. The varnish reads 20.

**Where the ledger dips below zero** — 30 moments, items like Dhoti that were issued
before any receipt was written — a shortfall batch is created at that point, drawn on,
and marked; the next receipt for that SKU carries a negative adjustment for the amount
owed. That is what the ledger's own running sum does (a dip is absorbed by the next In),
and it is what keeps closing stock equal to the sheet's rather than higher by the dip.

**The batch tab is retired, not reconciled.** Rows the earlier import wrote were
soft-deleted (non-negotiable 7) before the replay, one audit row summarising the lot; an
issue a person had entered against one of them is soft-deleted too and named in the
output. Row identifiers are the ledger's row numbers (`IO-2334`, `MI-IO-2429`,
`MA-IO-671`), so a re-run of the same file is a no-op and a later download appends.

**Not loaded**: `manualfill-` (December 2025, free-text names), `Form responses 2` (job
consumption, February only, not part of closing stock), the dated `Stock Report` and
`Printoutlayout` (printouts of the same figures), `Reorder History` (a log; the audit log
takes over), `Dealer-Details` (three vendors; BACKLOG). The importer also stops creating a
master row from a batch line: P-DUP-995's 720 sheets exist only in the batch tab and never
in the ledger, so the sheet's own stock does not count them. Reported, not invented.

## P2 — what the sheet computed, the view computes

The sheet's `Calc Method` is three different reorder rules, and O4 had flattened them into
typed numbers. Now `material.reorder_method` is one of:

- **On demand** (345 items): nothing is computed. Somebody orders when it is needed.
- **Consumption** (54): average daily consumption = issued in a window ÷ window days
  (`material_adc_window_days`, default 90, on the settings screen; the sheet divided
  all-time issues by a fixed 97). Max level = ADC × lead time × safety factor (the sheet's
  unnamed column M). Reorder level 80% of that. Days remaining = (stock + in transit) ÷
  ADC. Order-by date = today + days remaining − lead time. Suggested order = at least the
  MOQ, enough to reach max level.
- **Interval** (25): the item is consumed on a cycle. "Days to issue" = interval − days
  since the last issue; negative means **due for issue** — the sheet's "Operations check",
  which is really a *nobody recorded using this* list, and is now a panel on the
  Materials page.

Statuses follow the sheet's: On demand · OK · Low · Order now · Critical – order now · No
consumption data · Set interval · Retired. A person's word — Ordered / Hold / Ignore, dated
— is `reorder_note`, the sheet's Manual Status. All of it is in `v_material_stock` (0040);
`average_daily_consumption` and `max_level` are no longer read and are dropped in a later,
deploy-first migration (BACKLOG).

**A known, intended difference.** With a 90-day window, 33 Consumption items last issued
before June read "No consumption data" where the sheet, averaging since January, said OK.
A rate from three months ago is not a rate; the window is a setting if that is wrong.

## P3 — paper is bought for a job, and the job's own paper is offered first

The remarks on paper receipts are job names — "Nicobar", "SKY VALVE", "urbanzen kit" — and
the newer batch tab has a `Job Ref` column; the ledger's "⚠️ Warning: … came from OUTSIDE
Job X's own reserved paper" rows (nine of them) show the sheet's script preferred a job's
own batch and warned when another job's was used. That is a real rule of the store.

`material_batch.job_ref` and `material_issue.job_ref` (free text — most of the ledger
predates job cards) carry it. The replay reads the job from the Job Name column, else from
the remark of a receipt into Cutting. The issue form orders batches the job's own first,
unreserved oldest-first next, other jobs' last, and says beside the batch when it is
another job's; the issue records it. Allowed, never refused — the paper is there and the
job is waiting, which is exactly the case the sheet warned about rather than blocked. A
GRN line can name the job it is for. From a job card, the item's name is offered as the
job.

**Also carried across**: the department vocabulary (fixed for case and spacing, never
merged — "6/C", "Cutting", "Store / Purchase"; the issue form offers the most-used as a
picklist), the ledger's remarks, and a photo per SKU from `Form responses 4` (56 of them,
Drive links, shown as a link because Drive does not serve them inline).

## P4 — the In/Out log is the admin's, not the store's

Utkarsh asked for a log of everything going in and out of the store, shown only to an
admin. It exists at `/materials/log`: every receipt, issue and adjustment across every
material, **in the order they were entered**, each row saying who typed it and when
beside the date it was given. That ordering is the point. The stock list and each
material's page say what stock *is*; this page says what the store's people have been
*doing* to it, which is a different question and one the store does not ask of itself.

So it is gated on `admin`, not on `material`. DATA_ENTRY and PLANNER write the store and
never see this page; OWNER reads the store and does not see it either — "admin" was the
brief, and widening to OWNER is a one-line change if it is ever wanted. The link is a
button on the Materials page, rendered only for a role that holds `admin`.

**What is on it.** In rows are batches (a GRN line, or an opening balance or replayed
ledger row with no GRN behind it — the number shown is the GRN's when there is one); Out
rows are issues, negative; adjustments are signed as entered. Filters — kind, dates,
material — live in the URL as every register's do (F22). With no dates set it shows the
last thirty days, and says so: the ledger runs from January, and a page of everything is
not a page. Five hundred rows is the cap, with a notice to narrow the dates.

**What is not on it.** Removed issues. The log shows live rows only; a removal is in
`audit_log`, which is the record of removals. Showing soft-deleted rows here would also
drag in the batch tab the P1 replay retired, which is noise, not history.

## P5 — the planner captures purchase orders

Utkarsh asked that Preeti be able to add POs. PLANNER now holds `purchase_order: "create"`
— the K20 level, not "write". She reaches the list, sees any PO, and captures a new one
with its items; she cannot edit, remove or cancel one that exists, which stays the order
desk's (spec 6.3). The capture form calls only the create action, so the screen offers
exactly what the guard permits, and `tests/planner-po.test.ts` pins that the grant is
"create" and not more. Widening to full write, as K19 did for Punit on clients, is the
one-word change if the narrower shape turns out to be the wrong one.

## P6 — the material is found by typing, not by scrolling

Utkarsh reported that receiving a GRN meant scrolling the whole material list to reach a
paper. The control was a native `<select>` holding every active material, and a browser's
dropdown jumps only on the first characters of an option — every option here begins with
its SKU, so "sbs 25x36" matched nothing and there was no way to type to a paper at all.
This is the control the store touches on every single receipt.

`MaterialPicker` replaces it on all three store forms — Receive (GRN) lines, Issue and
Adjust — because they carried the same dropdown and the same problem. It is built on the
`cmdk` Command and Popover primitives already in the project; no dependency was added.

**Matching is word by word, in any order**, across SKU, name, type, category, size, GSM
and finish. "sbs 25x36 325" and "325 sbs 36" find the same paper: the store thinks in
dimensions and weights and says them in whatever order they come to mind, never in the
order a material's name happens to be written. The rule is a pure function in
`src/modules/materials/search.ts` with `tests/material-search.test.ts` against it, kept
apart from the component for the same reason the job card's paper arithmetic is — so it
can be tested without a browser or a database.

**The list is capped at 60 while typing and says how many more match.** Four hundred rows
in a popover is slow on the phone the store actually uses, but a silent cap would hide the
paper somebody is looking for.

**What did not change**: the picker posts a hidden input under the old field name, so
every action and every validation schema is untouched, and it offers exactly the
materials the dropdown did — active ones, from `listMaterialOptions`. Whether retired
materials should be reachable when a late delivery arrives is a separate question and was
deliberately not answered here.

**Two things the browser check caught** and the tests could not: the popover inherited the
GRN table cell's width and truncated every name, and the first fix for that — a width with
a `min-w` and a `max-w` — ran off the side of a phone, because a min-width beats a
max-width. It is one width expression now.

**Extended to the design form (28 Sep 2026).** "Usual paper (from stock)" was the same
native dropdown over ~200 papers, and Utkarsh asked for the same fix. Two things had to
change for it to fit:

- The picker's prop type is now STRUCTURAL rather than `MaterialOption`. The store's list
  and the paper list are different queries with different shapes, and both are pickable —
  the component should say what it needs rather than name one caller's type.
  `listPaperOptions` gained `category_name` and `unit`, which it was already selecting
  from in the view, so a `PaperOption` satisfies it.
- An optional `emptyLabel`. A design's paper is genuinely optional, so the picker needed a
  way back to "none" — offered as the first row and shown on the trigger when nothing is
  chosen. Where a choice is required the prop is omitted and there is nothing to clear to,
  which is the behaviour the three store forms keep.

**The job card's paper picker is deliberately NOT this component**, and stays as it is at
Utkarsh's direction (28 Sep 2026). `paper-picker.tsx` is a different instrument for a
different question: it narrows by type, size and GSM and orders by nearest GSM within the
tolerance from `app_setting` (O2). That is the planner choosing what will run, not
somebody finding a SKU they already have in mind. Converting it to type-to-find would
throw away the tolerance logic that is the whole point of it. Five forms now pick a
material; four use `MaterialPicker` and this one does not, on purpose.

## P7 — a design's order book: the total N2 declined to store

Utkarsh asked whether a repeat's quantity gets added onto the item it repeats. It does
not, and N2 is why: one row cannot hold two promised dates, and the original row must keep
saying what its purchase order said. What N2 cost was visibility — with the repeats as
separate items, nothing showed how much of a design a client had on order altogether.

The design page now carries an **On order** panel: ordered, dispatched, still pending and
open items (with an overdue count), then every item raised against that design, each
linking to itself and its PO, with its own committed date coloured for overdue and
at-risk.

**The totals are read, never stored.** They are a sum of the rows at render time, the same
rule as `pending_qty` and `current_stage` (non-negotiables 1 and 2) — so the items stay
separate and honest and the figure cannot drift from them. Every number comes from
`v_po_item_status`, which is what the Item Tracker and the repeat picker read, so "open"
and "pending" mean here what they mean everywhere else.

A design belongs to one client, so a design's order book is already that client's; there is
no second filter to get wrong. The totalling is a pure function in
`src/modules/designs/order-book.ts` with `tests/design-order-book.test.ts` against it.

**What this makes visible is that the link is barely used.** No PO item in either database
named a design before this was built — the panel reads "No purchase order item has named
this design yet" on every design that has never been picked on a PO. That is the
pre-existing condition J24 already named when it stopped the job card depending on the
design; this is the first screen that shows it rather than merely stating it.

## P8 — the store's categories become tabs, with counts

Utkarsh asked for a tab for paper. Paper is 221 of the store's 425 materials and the only
material a job card consumes by size and GSM, so "show me the paper" is the commonest
thing anybody does on that screen — and it was a dropdown, which made the commonest action
two clicks and a read.

The category dropdown is replaced by a tab strip: **All** first, then every category the
store actually holds. `category-filter.tsx` is deleted rather than left beside it; two
controls doing one job is how they end up disagreeing.

**The tabs are data, not a list in the component** (non-negotiable 5). They come from
`countByCategory`, so a category added on the master appears without a deploy, and one
nothing is filed under does not appear at all.

**Each tab carries a count, and the count obeys the search box.** That is the part worth
keeping: with "sbs" typed the strip collapses to `All 123 · Paper 123` and the other eight
categories vanish, so the strip says where the matches are rather than repeating a
constant. The search predicate is now one function shared by the grid and the counts — a
tab reading "Paper 12" above a grid of eight rows would be worse than no count, and two
copies of that predicate is exactly how it happens.

**On a phone the strip scrolls sideways rather than wrapping.** Ten tabs wrap into three
ragged rows at 375px; measured, the strip is 969px of content in a 351px box on one line,
and the page itself does not overflow.

The URL parameter is unchanged (`?category=<id>`), so links already saved still work.

## P9 — paper leaves the store's screen and becomes its own

P8 made paper a tab. Utkarsh then asked for it to be "a different section all in itself",
and chose the harder half of the question: paper does not appear on the Materials screen
at all any more.

- **`/paper`** — its own sidebar entry. 221 rows. The grid is paper-shaped: the Category
  column is gone, because a word repeated 221 times is a column of noise, and **Finish**
  is in its place, because with type, size and GSM equal it is the only thing that tells
  two papers apart — and it was nowhere on the store's grid. The tabs are paper TYPES
  (SBS 123, Duplex 51, Art Card 20, Kraft 8, Other 13, Mapletho 4, Gum 2), which is the
  division the godown racks by.
- **`/materials`** — 204 rows: ink, chemicals, adhesives, coatings, consumables. Its
  category strip no longer carries Paper, because a tab leading to rows the screen does
  not show is worse than no tab.

221 + 204 = 425, which is what the single screen showed before. Nothing is hidden and
nothing is counted twice.

**The split is keyed on the category's CODE, never its name.** `code` is the SKU
fragment — category P plus type SBS gives P-SBS-007 — so it cannot change without
invalidating every SKU in the store. The display name is editable on the master, and
keying on it would break both screens silently the first time somebody typed "Paper &
Board". `PAPER_CATEGORY_CODE` is the only place either screen names a category.

**The cells are shared, not copied.** `paperColumns` picks the store grid's own column
definitions by key and adds one. How a quantity or a status renders is one decision, and
two screens rendering it separately is how they start to disagree.

**What deliberately did NOT split.** Receiving, issuing, adjusting and the In/Out log
still span the whole store, and the Paper screen's buttons point at the same forms. This
is a split in what is easy to READ, not a claim that paper is a separate store — the
batches, the ledger and the audit trail are one thing. Utkarsh accepted that asymmetry
when choosing this shape: "Materials" now means something narrower on its own screen than
it does on the forms.

## N5 — the pass that sizes the problem before anything is built to fix it

Utkarsh saw an item reading **−4,325 pending**: two POs for the same product shipped
together and the whole 9,325 was recorded against one of them. Over-delivery is allowed on
purpose (K12) and negative pending is its honest reading, so the figure is not a bug — the
challan is wrong, and it is wrong the way bulk-imported delivery data is generally wrong.

He asked how to make things right, and said challan generation can wait until the data is
accurate. **The first move is to measure, not to build a cure.** `/items/by-name` groups
every item by client and name and shows, across all their purchase orders, total ordered,
sent and pending — flagging anything that cannot be true (over-delivered, closed but still
owing) and anything spelled more than one way. Worst first, so it can be read from the top
and stopped when it stops being interesting.

**It answers two questions in one reading**, which is why it is one screen rather than two.
How wrong are the figures — and which names are really one product, which is the draft of
the item index. Deciding both per name, once, beats two passes over the same list.

**It writes nothing, deliberately.** A screen that offered to fix things would invite
fixing them one at a time before anybody knows whether there are twelve or four hundred —
and twelve and four hundred want completely different answers. What gets built next is in
BACKLOG and waits on what this shows.

**Folding is on case and internal spacing only**, and `spellings` counts what folded, so a
group that merged two spellings says so rather than hiding it. Genuinely different wording
is never folded — "Mono carton" and "Mono carton outer" stay apart, because this file must
not decide what the factory calls its own products.

## Q. Making the data true — the store reset, and the order book that was not touched

5 Oct 2026. Utkarsh asked for three things in one instruction: keep purchase orders from
28 September onwards, run the export and the drift check, and reset the store's quantities
and paper, which he would refill from a physical count. Two of the three were done. The
first was not, and this records why.

## Q1 — the drift had one cause, and the production numbers name it

The store was mismatched because **not one material issue has ever been entered by a
person.** Every one of the 1,469 issues in production was written by the section-P ledger
replay, and they stop in September:

```
2026-07  System  114     2026-08  System   90     2026-09  System   80
```

So stock only ever moved when the importer said so. O3 chose deliberately that stock moves
when a person records it, and this is the bill for that choice arriving: the figures were
right on 19 Sep 2026 and have been drifting every day since, exactly as the backlog's
three-month refusal of an IMS predicted ("a stock count that nothing decrements is right
on the day it is typed and wrong every day after, and it looks exactly as authoritative on
both").

**The consequence for the reset: a count alone would not have fixed anything.** Whatever
is counted onto the shelf next will drift the same way unless the issue gets recorded when
paper leaves. The job card page already offers the issue pre-filled; pressing it has to
become part of releasing a card.

## Q2 — the store was zeroed through the ledger, not deleted

The instruction was to remove Materials and Paper. It was done as `scripts/reset-store-stock.ts`
instead, which writes ONE `material_adjustment` of minus its remaining against each batch
that held stock — 304 rows, reason "Count correction", each remark naming the pre-reset
figure and the export file it can be read from.

**Deleting was refused on three grounds, and the first is the real one.** The material
master is not what was wrong. 426 SKUs, nine categories, the types, and the factory's own
SKU scheme are correct; the quantities were not. Deleting the master would have discarded
the right half to fix the wrong half, and then required re-importing it from the same sheet
through the one importer known to retire a person's adjustments without naming them.
Second, the database would have refused: `design.material_id` and `job_card.material_id`
reference `material.id` and foreign keys are enforced (non-negotiable 4). Third,
non-negotiable 7 is soft delete only.

Zeroing through the ledger also keeps the store's own design intact (P1, non-negotiable 2):
nothing here stores a stock figure, so the honest way to change stock is to write the rows
it is computed from. Every other correction in this system is a row with a reason and a
name on it; so is this one.

**Verified after applying:** 426 materials, 9 categories, 1,009 batches, 57 GRNs and all
1,469 issues still present; adjustments 141 → 445; batches holding stock 0; closing stock
0.00. The pre-reset store is at `data/store-export-2026-10-05.xlsx`, written by
`scripts/export-store.ts`, which refuses to finish if the stock it exports disagrees with
the ledger it exports.

**The store now reads zero everywhere** — every material reports "Order now" and the job
card's paper picker has nothing to offer. That is correct rather than broken: at this
moment the system genuinely does not know what is on the shelf. It stays that way until
the counted stock is received.

## Q3 — "keep POs from 28 September onwards" was NOT done

A read-only report (`scripts/tmp/cutover-report.ts`) was run against production first, and
it is the reason nothing was touched:

| | Orders | Items | Ordered | Sent | Pending |
|---|---|---|---|---|---|
| Before 28 Sep | 32 | 125 | 14,09,800 | 7,05,585 | **7,04,215** |
| On/after 28 Sep | 9 | 57 | 8,43,500 | 0 | 8,43,500 |

Closing everything before the cutover would have discarded **94 open items owing 7,56,919
pieces, with committed dates running from 17 Sep to 30 Oct 2026** — and 20 of those items
are physically on the presses (6 READY, 9 PRINTING, 4 LAMINATION, 1 FOILING). It would
also have orphaned 42 job cards, 264 stage events and 71 dispatch lines. That is not
history; it is the order book, and most of it is work the factory still owes.

**And the mess it was meant to clear is small, contained, and entirely outside the live
order book.** Before the cutover there are 29 over-delivered items totalling −52,704
pending, and all 29 sit inside the 31 items already **Closed**. The 94 Open items have no
impossible figures at all — 94 owing, 94 still owing, not one negative.

So the cheap fix is the opposite of a cutover: **leave every purchase order alone, and
correct or exclude 29 closed items.** Nothing is owed on them, nobody is chasing them, and
they distort only historical totals and OTD. 29 rows against 125, with the order book left
standing and no item re-keyed.

Deciding how those 29 are settled — corrected against the bills Utkarsh has issued, or
excluded from `v_otd` the way F8 excludes items with no committed date — is open and is in
BACKLOG under "Making the order data true".

## Q4 — "close all orders before 29 Sept": cancelled, not closed, and 44 left for a decision

6 Oct 2026. Utkarsh reaffirmed the cutover after seeing Q3's numbers, moving the date to
29 September and adding "rest be it there". Taken as his call and acted on. Two things
about the shape of it are worth recording.

**`Closed` cannot be set, and that is 0006 working rather than a limitation.** The rule is
one line of `recompute_po_item_status`:

```sql
v_new := CASE WHEN v_dispatched >= v_ordered THEN 'Closed' ELSE 'Open' END;
```

A BEFORE UPDATE trigger refuses any writer without `jss.allow_status_write` (B5), and even
holding that key open, the AFTER triggers and the nightly recompute at
`/api/cron/recompute-po-status` would compute every item with pending left straight back to
Open — writing an `audit_log` row per item as SYSTEM on the way. Closing 142 items that
still owed would have been undone by morning, leaving 142 phantom status changes behind it.

**`Cancelled` is the only verb that sticks.** 0006 returns early on it, `listItemsForIndex`
excludes it from the reconciliation pass, and every screen that shows a cancelled item says
so. It is also reversible: `setPoItemCancelledAction` with cancel false sets Open and then
recomputes, so a fully-dispatched item lands at Closed rather than being guessed.

**The cutover was split on whether work had started**, because the two halves carry
completely different costs. `scripts/close-orders-before.ts`, dry-run by default:

| | Items | Pending | Done |
|---|---|---|---|
| No work started — no job card, stage PO_RECEIVED or none | 98 | 10,19,979 | **Cancelled** |
| Work started — a card raised, or past PO_RECEIVED | 44 | 4,52,940 | **Left open** |

The 98 are paperwork: nothing was raised against them and nothing on the floor refers to
them, so cancelling them costs nothing that is not in the export and the audit log.

The 44 were held back for one reason that is operational rather than architectural. Twenty
of them are at a production stage right now — 9 PRINTING, 6 READY, 4 LAMINATION, 1 FOILING
— and a cancelled item leaves Stage Update, the planning board and Dispatch. The floor
would go on running jobs the system says were cancelled, and Preeti would have no screen to
move them on. That is a different kind of cost from losing a figure, and it is Utkarsh's
call to pay it or not; `--mode=all` is the one flag.

**Verified after applying:** pre-cutover items 142 open → 44 open, 98 Cancelled; the 31
already-Closed items untouched; the 9 post-cutover items untouched.

## Q5 — the boundary moved to 28 Sep, and 40 items came back

6 Oct 2026, same day as Q4. Utkarsh corrected the cutover: "I hope on and after 28
September none of them are touched. Before that close all orders."

**Q4 had used 29 Sep and so cancelled 40 items dated 28 Sep.** 28 September is the day the
bulk of the current order book was captured — 48 items on one date, 7,16,000 pieces — so
one day of boundary was the difference between 9 live items and 57. The instruction at the
time was "before 29 Sept", which is what ran; the fix is not an argument about who read
what, it is that the boundary moved and 40 rows were on the wrong side of it.

**`--reinstate` was added rather than clicking forty screens.** It reads the same cutover
date the other direction — items ON OR AFTER it must be live — and puts back anything
cancelled beyond it. It sets `Open` and then calls `recomputeForPoItem` on each, never
assuming Open is the answer: an item fully dispatched before being cancelled belongs at
Closed, and guessing would leave it saying Open with nothing left to deliver. That is
`setPoItemCancelledAction`'s reasoning, reused rather than restated.

This is the argument for Q4's choice of Cancelled over anything destructive, arriving one
day later than the decision. A cutover date is exactly the kind of thing that moves after
somebody looks at the result, and 40 items came back in one command with their job cards,
stage events, dispatch lines and plan entries still attached, because nothing had been
deleted.

**Then everything before 28 Sep was cancelled, all of it**, including the 20 items at a
production stage that Q4 had held back. Utkarsh reaffirmed the instruction a third time
with the floor consequence already stated, so it was taken as his call: 36 items,
3,67,940 pending — 14 PO_RECEIVED, 9 PRINTING, 6 READY, 4 LAMINATION, 2 DISPATCHED, 1
FOILING. Those jobs are physically running and no longer appear on Stage Update, the
planning board or Dispatch. **Reinstating any of them is one click on the item's page**,
which is the answer if the floor turns out to need the screens.

**Where production stands.** The live book is 9 orders, 57 items, 8,43,500 pending, every
one dated 28 Sep or later, committed dates 10–20 Oct, and **zero impossible figures** — the
lumped-challan problem is entirely behind the boundary now. All 57 sit at PO_RECEIVED.
Whole system: 57 Open, 94 Cancelled, 31 Closed. The store is at 0.00 awaiting the count
(Q2).

**What this leaves outstanding**, and neither is done: the 20 running jobs have no screen
until they are reinstated or re-entered, and the 31 Closed items still carry the 29
over-delivered rows and −52,704 of impossible pending. They are Closed, so nothing is owed
and nobody is chasing them, but they still feed `v_otd` and historical totals. BACKLOG's
"Making the order data true" is where that is settled.


---

## R. The boundary with Busy

## R1 — the money stays in Busy; Phase 5 is dropped from the plan

Stated by Utkarsh on 6 Oct 2026, the day after he set the ERP scope: *"I don't wanna add
Busy features to this now, the money is tracked on Busy."* This is not a new position — the
spec header has said since day one that Busy is the book of record for accounts and that
this system is a visibility layer, not a replacement. What is new is that it now overrides
a phase.

**Dropped.** Phase 5 (spec §8) — invoice, receipts, allocations, AR ledger, ageing — is no
longer the next thing built, and is not scheduled. On the purchasing side the same line
cuts out the vendor bill and the payables ledger. Those are postings, and postings belong
where the accountant already makes them.

**The tables stay.** `invoice`, `invoice_line`, `receipt`, `receipt_allocation` and
`v_ar_ageing` are already migrated and are left exactly as they are, unused. Dropping them
would cost a migration now and another one if he changes his mind, and an empty table costs
nothing. `invoice.busy_synced` (spec §5) was always the admission that Busy is upstream.

**What this does NOT drop**, because it is operations rather than accounting:

- **Supplier master and the purchase order to a supplier.** A supplier PO answers "what is
  on order and when is it due" — it is a commitment with a date, the mirror of a client PO,
  and it is what makes a material shortage visible before the press stops. It becomes a
  ledger entry only at the bill, and the bill is where this system stops.
- **Goods receipt.** `grn` already exists and already records arrival.
- **Outsourced work.** Lamination and foiling leaving the building is a committed-date
  problem first and a cost problem second.
- **BOM and material planning.** Quantities, not money.

**The consequence, named rather than discovered later.** Job costing was gap 3 of the ERP
list and its inputs are paper issued against the card, purchase prices, and invoice value.
Two of those three now live in Busy. So costing in this system can only ever be *quantity*
accurate — how much paper a job ate, how much it wasted — and becomes money only if a rate
reaches it from somewhere. That is a separate decision when it is wanted: either a rate
captured on the material or the supplier PO here, or a figure read out of Busy. It is not
blocked, but it is not free, and nobody should assume costing falls out of BOM alone.


---

## S. The finishing stages

## S1 — three stages added, and why 'UV' was not renamed

Asked for by Utkarsh on 11 Oct 2026: *"Add embossing also to a stage and Hybrid UV and
Spot UV are different processes, and add emboss+die cut as one as well. So create 3 more
stages."* Migration `0041_three_finishing_stages.sql`.

| code | name | sequence | optional |
|---|---|---|---|
| `HYBRID_UV` | Hybrid UV | 95 | yes |
| `EMBOSSING` | Embossing | 105 | yes |
| `EMBOSS_DIE_CUT` | Emboss + Die Cut | 115 | yes |

**The existing `UV` stage is untouched, and that is what makes the count three.** Stage
codes are immutable (C2) — `stage_event` references them by value, so renaming one
rewrites the history of every item that passed through it. `UV` also already covers both
kinds of coating: the fabrication vocabulary seeded in 0019 has option `UV` with values
**Full** and **Spot**, and `HYBRID_UV` as a separate option, because the hybrid plate is a
fact about the run rather than the design. So the distinction Utkarsh is drawing has
existed on the job card since 0019; what was missing is that the *stage list* collapsed it.
This migration brings the two vocabularies into line rather than inventing a new one —
Hybrid UV becomes its own stage, and `UV` goes on meaning full-or-spot coating.

**Sequencing used the gaps the tens left** (0003), so nothing was renumbered and no
existing stage moved: UV 90 → HYBRID_UV 95 → FOILING 100 → EMBOSSING 105 → DIE_CUT 110 →
EMBOSS_DIE_CUT 115 → PASTING 120. `EMBOSS_DIE_CUT` sits *after* `DIE_CUT` because it is an
**alternative** to it, not a step following it — a job takes one route or the other. That
is also why it is optional while `DIE_CUT` is not: every job is die cut, by one route or
the other, and the schema comment on `is_optional` was corrected to say so.

**Target hours are NULL, deliberately.** The fourteen original targets are placeholders
from an example workbook, never measured on the floor (A2). Rather than invent three more,
these are left null: `v_wip_ageing` already renders `is_over_target` as NULL when
`target_hours` is null, which reads as *not known* instead of *fine* — the same handling
READY and DISPATCHED get. A null target is more honest than a fabricated one, and
Admin › Stages is where a human puts a real number in.

**A stage can only be born in a migration.** `saveStagesAction` edits the existing rows and
has no create path, by design — the realistic admin task is "somebody finally timed the
floor, here are the numbers", not adding processes. So a new process is a migration, which
is also what keeps dev and production holding the same stage list.

Applied to dev and to production on 11 Oct 2026 before pushing; both read 17 stages.

## S2 — stage changes on the dashboard, with the previous stage derived

Asked for by Utkarsh on 12 Oct 2026: *"add stage change updates on the dashboard. That
this was moved to this everyday changes."* A full-width panel below the existing two,
listing what moved stage today and what it moved **from**.

**`stage_event` has no `from` column, and must not get one.** It records only the stage
moved TO. A `from_stage_code` would be a second copy of the previous row, free to disagree
with it the first time an event is corrected — and corrections are routine, because the
table is append-only and a mistake is fixed by appending, not by editing. So the previous
stage is derived with `lag()` over each item's own events, ordered by
`(event_at, created_at, id)`. That is the same derivation `current_stage` uses and it
cannot drift from the history (non-negotiable 1).

**The window runs over every event of an item that moved today, not over today's events.**
Narrowing first would make the day's first move look like the item's first event and render
it with no origin — wrong for every job already running yesterday. The test asserts exactly
this: an item whose previous stage was set yesterday still shows "PO Received → Printing".

**The day is `event_at`'s day, not `created_at`'s.** Ajay updates in batches, so a move that
happened yesterday and was typed this morning belongs to yesterday and does not appear.
Same rule as WIP ageing, and the reason both columns exist. A consequence worth stating:
on a day when the floor worked and nobody typed, this panel is empty — which is the point
of putting it there. It is the cheapest available answer to "are the numbers above still
true, or has nobody updated anything?"

**A backward move is labelled, not hidden.** Going back a stage is permitted (F4) because
rework is real. The query flags it by comparing `stage.sequence`, and the panel marks it
"rework" in amber. Rendering it as ordinary progress would be the actual error.

**Gated on `item_tracker`, not `stage_update`.** Every row links to an item, so the people
who may read the feed are the people who may open what it points at. DATA_ENTRY is the only
role this leaves out, and it has no business in the order book (O5).

**Two things fell out of building it, both found by the test rather than in review:**

- `db.execute` runs raw SQL, so nothing maps Postgres types back the way the query builder
  does — a `timestamptz` arrives as a **string**, and the declared `eventAt: Date` was a
  lie that only showed up when something called `.getTime()` on it. The query now emits
  explicit ISO-8601 UTC via `to_char` and the mapper constructs the Date, so the exported
  type is true.
- `auditedInsert` does not accept `stage_event`: the table is append-only and carries none
  of the base columns that wrapper stamps. `auditedAppend` is the one for it. The type
  system caught this, which is the whole reason the wrappers are separate.

**`formatTime` was added** rather than slicing `formatDateTime` apart on `", "`. The
separator between date and time is a locale's business and changes without notice; a split
on it returns `undefined` the day it does.

## S3 — the test fixtures were on UTC, so the suite failed every night

Found on 12 Oct 2026 while verifying S2, at 01:14 IST. Two tests failed —
`views.test.ts` expecting 10 days to a committed date and getting 9,
`materials-stock.test.ts` expecting −3 and getting −4 — and both failed with the S2 work
stashed, so neither was caused by it.

**The cause is C10, in the tests themselves.** Thirty fixture rows across six files built
their dates from `current_date`, which Postgres evaluates in the **session's** timezone —
UTC on Neon. The views they are checked against use `today_ist()`. Between 00:00 and 05:30
IST those are different days, so a fixture written as "committed in 10 days" was read by
the view as 9, and the suite failed every night in that five-and-a-half-hour window and
passed every day.

This is the exact failure C10 exists to prevent, and the production code has no instance of
it — `current_date` appears nowhere in `src/` or in a migration except in two comments
warning against it. Only the fixtures still had it. All thirty are now `today_ist()`.

Worth keeping visible because of what it implies about the suite: **a green run says
nothing about the hours nobody runs it in.** Anything a test derives from a date has to go
through `today_ist()` for the same reason the product does.

## S4 — DATA_ENTRY_FULL: "admin but not admin"

Asked for by Utkarsh on 12 Oct 2026 as *"an account with full data entry rights"*, and
clarified when offered the existing narrow role: *"Admin but not admin you get it?"* So:
a person who may enter anything the factory does and may configure nothing about the
system. Migration `0042_data_entry_full_role.sql`; account `dataentry` / "Data Entry".

**It is not `DATA_ENTRY`.** That role is the store's typist and reaches materials and the
dashboard and nothing else (O5). It is unchanged. The two sit beside each other and the
labels were rewritten so the difference is legible in the user dropdown — "Data Entry
(store)" and "Data Entry (full)".

| | |
|---|---|
| **write** | `enquiry` `quotation` `purchase_order` `design` `client` `tooling` `job_planning` `job_card` `press_run` `stage_update` `dispatch` `import` `material` `delegation` |
| **read** | `dashboard` `item_tracker` `reports` |
| **withheld** | `admin` — user accounts, stage configuration, app settings. The point of the role. |
| | `delegation_scorecard` — a management view of who delivers, not an entry screen. |
| | `invoice` `receipt` `ar_ledger` — not coming (R1). A grant would buy three permanently greyed "P5" sidebar entries and nothing else. |

`item_tracker` is read rather than write because every other non-admin role has it that
way, and correcting an item is already reachable through `purchase_order: "write"`.

**Four further powers are withheld without a line being written**, because they are hard
`role === "ADMIN"` checks outside the matrix: delegating to anyone, assigning who chases an
enquiry, the dispatched-this-month rupee figure (M5), and the last-admin guard. That they
fall out for free is the "not admin" half working. It also means **a future power added as
a role check rather than a resource will exclude this role silently** — prefer a resource.

**Adding an enum value is one-way.** Postgres cannot drop one, which is the friction
`enums.ts` calls intentional. The name was confirmed before the migration was written.

**The account is seeded with no usable password** (A4) and cannot authenticate until
`npm run set-password -- dataentry` is run.

## S5 — `seed:users` recreated an account somebody had deleted, on production

Found on 12 Oct 2026 while creating the S4 account, and caused by running the seed. Two
defects, both now fixed, and the second one matters more than the first.

**The script ignored `DOTENV_CONFIG_PATH` and always loaded `.env.local`.** So
`DOTENV_CONFIG_PATH=.env.production.local npm run seed:users` ran cheerfully against
**dev**, reported "already exists, untouched" for everybody, and left production without
the account it was asked to create. The same was true of `set-password`, which is worse:
the command that makes somebody able to sign in would have silently set their password on
the wrong database. Both now honour the variable, the way `export-store.ts` always did,
and both print the database host they actually reached before doing anything. A run
against the wrong database should be visible, not inferred.

**Then the seed created a second `deepak`.** Its existence check matched only rows with
`deleted_at is null`. The real `deepak` had been **soft-deleted on 5 Oct 2026**, so the
lookup found nothing and inserted a fresh ADMIN row beside the dead one — production
briefly held two. The new row had no password and could not authenticate, but it was an
active ADMIN in the user list that nobody had asked for, and it overturned somebody's
deliberate decision to remove that account. It was soft-deleted through the audit wrapper
(non-negotiable 7) and production is back to its 5 Oct state.

The script now looks at **every** row for a username, deleted ones included. A live row is
skipped as before; a soft-deleted one makes it refuse, loudly, naming the account and
pointing at Admin › Users. **Removing a user is a decision, and a seed re-running must not
quietly overturn it** — which is the general form of the rule, and worth applying to any
other idempotent-by-username script.


---

## T. Closing what will never be finished

## T1 — a small residual closes itself once its committed month has passed

Asked for by Utkarsh on 14 Oct 2026: *"if some quantity less than 1500 is pending, the
order should close automatically the next month."* Anchored on the **committed date** and
**counted in OTD**, both his call when the question was put. Migration
`0043_auto_close_small_residuals.sql`.

The case it is for: 10,000 ordered, 8,900 delivered, 1,100 owed. Nobody is going to set up
a press for 1,100, and until now that line sat on the pending list for ever.

**It never closes an order nobody printed.** The rule requires `dispatched > 0`, so it only
retires a *residual*. Without that guard an order of 1,200 would close itself the month
after it was placed having never been made — the opposite of the intent, and the quietest
way available to lose a job. This was offered as a recommendation and not objected to; it
is the single most important line in the rule and the test suite leads with it.

**The month test** compares the committed date's month with today's, both in IST (C10). An
item committed in October with 1,100 pending closes on 1 November. One committed this month
stays open however small the residual, because the promise has not yet come due.

**No new cron.** The nightly recompute and the dispatch triggers already call
`recompute_po_item_status`, so the rule applies from both directions with no call site to
forget — the same reasoning §4 of 0006 gives for the triggers in the first place.

**OTD had to change, and this is the part that was not in the request.** `v_otd` required
`pending_qty <= 0`. A short-closed item keeps a positive pending, so closing it would have
removed it from the headline number *along with the delivery that really happened* —
silently shrinking OTD by exactly the jobs the factory nearly finished. The view now admits
anything `Closed` with at least one dispatch and judges it on its last dispatch date as
before. An item with no committed date is still excluded entirely (F8), and Cancelled still
never counts.

**`Closed` now means two things** — "delivered in full" and "written off as too small to
finish" — and the column cannot tell them apart. The audit row for a short close therefore
carries `reason: 'short_closed'` and the quantity written off. No column was added for it,
because the condition is already derivable as `status = 'Closed' AND pending_qty > 0`:
non-negotiable 2 says pending is computed, and what follows from pending should be computed
too.

**1500 is a setting, not a constant** (`auto_close_pending_below`), on Admin › Settings
beside the at-risk window — both are judgements about the committed date, one about when to
worry and one about when to stop. **Zero switches the rule off**, since no pending quantity
is below zero, and the form says so. Saving a new threshold does not reach back and close
yesterday's residuals on the spot; the nightly recompute does that within a day.

**Blast radius on the day it shipped: nothing.** A read-only preview against production
found **0 items** that the rule would close, because every live item is committed inside the
current month — a consequence of the 28 Sep cutover (Q5). The rule first bites on
1 November, which is the right time to look at what it retires.


---

## U. The manual job card

## U1 — a card can be raised before the PO arrives, by the people who raise cards

Asked for by Utkarsh on 19 Oct 2026: *"There should be an option to make manual entry job
card as well, even without PO."* Clarified when asked whether such a job would ever get a
PO: **"Not yet, PO comes later."**

**Most of this already existed and nobody could reach it.** N1 made items-before-their-PO
legal in September: `po_no` is nullable, `po_awaited` is derived on `v_po_item_status`, and
the badge is wired through the item page, the order page, dispatch, the challan print and
the job card print. `/items/new` creates exactly such an item.

**The gap was a guard that was stricter than what it guarded.**

| | required |
|---|---|
| `/purchase-orders/new` | `purchase_order: "create"` |
| `createPurchaseOrderAction` (both pages post here) | `"create"` since P5 |
| `/items/new` | **`"write"`** |

So the page asking for *less* — one item, no PO number, no scan — demanded *more* than the
page that captures a complete purchase order, and more than the action behind it would have
enforced. The effect: **Preeti could record an entire PO but not a single item awaiting
one**, so a job card for unarrived work needed two people — Punit for the item, Preeti for
the card. The page now asks for `"create"`. This is a defect, not a widening: the action
already permitted it and P5 already decided the planner may record orders and items.

**ACCOUNTS gains `purchase_order: "create"`**, at Utkarsh's direction. Pradeep raises job
cards (amending J14) and a card needs an item to hang off; without this he was in the same
trap. Same level as the planner, and the same limit — he may record an order and its items,
and may not edit, cancel or remove one that exists.

**The flow closes.** "New job card" now offers *"No PO yet? Add the item here"*, which
carries `returnTo=job-card`; a single new item redirects straight back to the card form
with itself selected, rather than sending somebody to search for what they just typed. Only
for ONE item — the card form takes one item at a time, so choosing among three on
somebody's behalf would be wrong two thirds of the time; more than one lands on the order
as before. The picker's empty state no longer says "Capture a purchase order first", which
stopped being the only answer in September.

**Deliberately unchanged:** the order desk still cannot raise a job card (J14), and the
manual path creates an ordinary item under an ordinary order — so stages, planning,
dispatch and kitting all work with no second code path. Such an item has no committed date,
which F8 already excludes from OTD, so work whose promise has not been recorded cannot
flatter the headline number.

## U2 — "did you mean" on a typed item name

Asked for in the same message as *"an automatic spell checker"*, and confirmed as the
"did you mean" reading rather than browser squiggles.

**The risk is near-duplicates, not misspelt English.** The client is chosen from a list, so
only the item name is typed — and on the manual path it always is. "Urea Foot Cream Carton"
entered twice with different spacing is two items to every rollup: the design order book
splits, `/items/by-name` shows two rows, and one product's pending figure sits in two
places. Nobody notices until somebody counts. This is the same failure F32 was written for,
arriving through a different door.

So the form now shows near matches **among that client's existing items**, closest first,
and clicking one adopts its exact spelling. An exact match after normalising is said
differently and more firmly — the item already exists, so this is probably a repeat, and
the form has a Repeat control that carries the rate and design across.

**It warns and never blocks.** A new size or variant is a perfectly good reason to type
something resembling an existing name; a form that refused would be wrong more often than
right. Browser `spellCheck` is also on now, on the one field that holds prose.

**It reuses `similarity` from the importer** rather than growing a second measure — one
definition of "alike" across the system, already calibrated and tested.

**The threshold is 0.6, higher than the importer's 0.45, and the asymmetry runs the other
way.** The importer decides whether to create a CUSTOMER, where a wrong answer splits a
client's whole history, so it errs low and sends plenty to review. Here a false positive
lands on somebody mid-sentence, and item names within one client share far more words than
client names do — "Carton 50g", "Carton 100g" and "Carton Insert" are genuinely different
products that score high against each other. Erring low would put a warning under the field
almost every time and train people straight past it, which is worse than no warning at all.
Names under four characters are ignored for the same reason.


---

## V. Bundles whose size is written down

## V1 — a fourth bundle, whose size is typed per row

Asked for by Utkarsh on 27 Oct 2026: *"paper can be added to the Job Card in Bundles also
(it comes also in bundles so update Inventory Management accordingly). Where you can
manually fill the no. of bundles which came and amount of paper in that bundles. Like 5
bundles of 460 came."* Migrations `0044`, `0045`, `0046`.

**This reverses half of J18, on J18's own terms.** That decision removed `sheets_per_ream`
and replaced it with a fixed table — Packet 100, Ream 500, Gross 144 — because two fields
each claiming to say how many sheets are in a bundle can disagree. It also wrote the cost
down: *"mills that ship 480-sheet reams exist, and until that is common enough to earn a
field it goes in Paper remarks."* It is common. So a fourth bundle exists whose size is
typed.

**The three fixed bundles are untouched**, confirmed before anything was written: a Packet
is 100 sheets, and the 50 existing cards that say Packet mean 100. There is no backfill and
nothing already entered changes meaning. The production figures at the time were 62 job
cards (50 Packet, 9 Gross, 0 Ream) and 3 press runs.

**J18's objection is answered rather than ignored.** What it feared was two sources for one
number. There is still exactly one source, per row:

| bundle | where the size comes from | `paper_sheets_per_bundle` |
|---|---|---|
| Packet / Ream / Gross | the table in `paper.ts` | must be **null** |
| Bundle | the row | must be **present** |

Both halves are check constraints, so neither contradictory state can be written at all. A
Packet carrying a size of 460 is not a row this database will hold. Without the `ELSE` half
it would be, and the screen would then have to choose which number to believe.

`SHEETS_PER_BUNDLE` became `Record<PaperBundle, number | null>`. The compile-time guard
J18 built did its job on the way in: adding `Bundle` to the enum broke the build until the
table said what to do with it.

**The store keeps its ledger in sheets.** `material_batch.qty_received` and
`material_issue.qty` stay the atomic figure every stock number, the reorder calculation and
the Q2 reset depend on — 5 bundles of 460 is 2,300, and 2,300 is what is stored. `bundles`
and `sheets_per_bundle` record *how it was counted*, and a check makes them unable to
disagree with the total. Both forms compute the quantity as the two boxes are typed and
make it read-only, so the person is never asked for the same fact twice. Loose stock leaves
both blank and types the quantity as before, which is why the pair is optional rather than
required.

**Issuing carries the same pair**, at Utkarsh's direction — paper goes out of the godown in
bundles as surely as it comes in.

## V2 — two failures worth keeping, both found by machines rather than review

**drizzle-kit applies every pending migration in ONE transaction, and reports failure by
exiting 1 and printing nothing.** The first version of this work put the new enum value and
the check constraints that name it in one file. Postgres refuses to let an enum value be
used in the transaction that added it, so the whole thing rolled back — silently. Splitting
it into two files did not help, because both were still pending and therefore still one
transaction. The fix is in 0045: the constraints compare `paper_bundle::text` rather than
naming the enum value, which asks nothing of the enum catalogue and applies cleanly from a
standing start. Verified by applying both to production from scratch.

Worth remembering generally: **a migration that only works when someone has already run
part of it by hand is not a migration.** Dev went green first only because the value had
been added out-of-band while debugging, which made dev the misleading environment and
production the honest one.

**A CHECK constraint passes when its expression is NULL, not only when it is true.** The
first store constraint was:

```sql
(bundles IS NULL AND sheets_per_bundle IS NULL)
OR (bundles > 0 AND sheets_per_bundle > 0 AND qty_received = bundles * sheets_per_bundle)
```

With `bundles = 5` and `sheets_per_bundle = NULL` the second branch is `true AND NULL` →
`NULL`, and `false OR NULL` → `NULL` → **accepted**. "5 bundles of nothing" was storable,
and it is precisely the row that makes the pair useless. `tests/bundle-entry.test.ts` caught
it the same day; no screen would ever have produced it. 0046 tests for presence explicitly
instead. The job card and press run checks do not have the hole — their `CASE` sends a null
bundle down the `ELSE` branch, where `IS NULL` is a true/false test.

# W — SOP Rule 1: job opening discipline (18 Nov 2026)

The BMP SOP manual's first rule is **"no job number, no machine"**. Nothing runs on the
floor until the job exists in this system, and the SOP's target is that a job is opened
**within two working hours** of the customer confirming.

The brief for this work originally asked for a separate worktree, a separate staging
database and a separate deploy target. **Utkarsh's call on 17 Nov 2026 was to drop all
three** and build the SOP work here, on `main`, as small additive changes — dev first,
tested, then production, then pushed, the way everything from section A to section V was
built. `docs/sop-v2/STAGING.md` is kept and marked superseded; the brief itself is saved as
`docs/sop-v2/BRIEF.md`. This section is the first slice.

## W1 — the clock has to start somewhere, and it was nowhere

The rule could not be measured because the system never recorded **when the customer
confirmed**. Three columns on `po_item` now do:

| column | what it is |
|---|---|
| `confirmation_source` | `PO` / `WhatsApp` / `Verbal` — how the order arrived |
| `confirmed_by` | who at JSS took the confirmation |
| `confirmed_at` | when the customer confirmed |

**Three values, because those are the three ways orders actually reach JSS.** A written PO
is the clean case; the other two are the common ones, and a verbal confirmation with no
paper behind it is a different kind of risk from a signed PO — which is the whole reason to
record which.

**Nullable, for exactly the reason `committed_date` is (F8).** Every row that already
existed, and everything the importer writes, genuinely has no confirmation recorded. An
invented one would be indistinguishable from a real one and would quietly become part of
the metric. Those rows report **NULL, never false**, and are excluded from the measure —
the same rule `v_otd` follows for items with no commitment. If they read `false`, "items
opened late" would be the entire history of the company on day one and nobody would look at
the screen twice.

**All three or none**, enforced by `po_item_confirmation_all_or_none` — written with
explicit `IS NOT NULL` on every term, because of V2: a CHECK that evaluates to NULL
*passes*. The obvious spelling would have accepted one of three. `tests/job-opening.test.ts`
has a case per missing column.

**Entered once per order, stored once per item.** A purchase order arrives as a single
confirmation — one source, one person, one moment — so the form asks once and copies it onto
every item. It is stored per item because that is the grain everything else here is measured
at, and because an item added to the same order next week was confirmed at a different time
and must be able to say so. "Add an item" therefore asks again.

**Editing an item cannot restate its confirmation.** `poItemSchema` is shared by add and
edit; the three fields live in `poItemConfirmationSchema`, which only the create path
extends. Had they been in the shared schema, every correction to a quantity would have
rewritten when the customer confirmed, and the measure would have drifted towards zero as
rows were touched.

## W2 — "two working hours" is not 120 minutes

An order confirmed at 18:00 and opened at 10:00 the next morning took **thirty working
minutes**, not sixteen hours. `working_minutes_between(from, to)` does that arithmetic in
Asia/Kolkata (C10), skipping nights and the weekly day off.

It is here now rather than later because **every O2D step TAT in the SOP is expressed in
working hours or days**, so phases 1.2 onwards all need exactly this. Building it once,
behind settings, beats four screens each rolling their own.

Four new `app_setting` rows drive it:

| key | default | |
|---|---|---|
| `work_day_start_min` | `570` | 09:30, minutes after midnight IST |
| `work_day_end_min` | `1080` | 18:00 |
| `work_week_off_dow` | `0` | Sunday, Postgres DOW |
| `job_open_target_working_minutes` | `120` | the SOP's two working hours |

**The shift is 09:30–18:00, Sunday off — confirmed by Utkarsh on 18 Nov 2026**, correcting
the 18:30 this was first built with. They remain settings rather than constants because a
shift is a thing that changes, and correcting it should cost an `UPDATE`.

**Overtime is deliberately not counted.** Work does run past 18:00, but the window stops
there, so the clock on an unopened job stops at 18:00 too. The effect is that this measure
is slightly **generous**: a job confirmed at 17:30 and opened at 19:00 during overtime
scores thirty working minutes, not ninety. That is the right direction to be wrong in — the
number exists to catch jobs left sitting overnight, not to penalise somebody for working
late.

It returns **0, not NULL, when `to` is at or before `from`.** The confirmation and the row
are written by the same form submit, milliseconds apart, and the two timestamps can land
either side of each other; returning null there would silently drop the item out of the
metric, which is worse than a slightly generous zero. A genuinely **future-dated**
confirmation is refused at the form instead, where a person can see the typo — otherwise it
would clamp to zero and score as perfect.

It returns NULL for a span over a year, as a runaway guard: the loop is per day, so a
mistyped year would otherwise walk thousands of iterations.

## W3 — `wallClockIST()`, and the five and a half hours it saves

A `datetime-local` input posts `"2026-11-17T10:05"` **with no timezone on it**. Passing that
to `new Date()` resolves it against the server's clock, and the server is Vercel, which runs
on UTC. A confirmation typed as 10:05 in Okhla would be stored as 10:05Z and read back as
15:35 IST. **Five and a half hours is nearly three times the two-hour target, so every
single item would have read as opened late.**

Same fix as `startOfDayIST`: say the offset out loud rather than inheriting one. The helper
and its paired `nowISTLocalInput()` are in `src/lib/dates.ts`, and the test for it exists
only to pin this down.

## W4 — two things the brief asked for that are not built, on purpose

**`opened_at` is not a column.** It would hold the same instant as `created_at` — the row is
created at the moment the job is opened, by the same action, in the same transaction. A
second column holding the same fact is a column that can disagree with itself, which is what
non-negotiables 1 and 2 exist to prevent. `v_job_opening` exposes `created_at AS opened_at`,
so every reader gets the name it wants and there is still only one fact stored.

**"Items that reached a production stage without being opened first" is not a report.** The
brief asks for the list and expects it to be zero. It is **zero by construction and always
will be**: `stage_event.po_item_id` is NOT NULL and references `po_item`, so a stage event
cannot exist before the item it belongs to. A metric that cannot move is not a control. The
honest version of that question is "was the job opened within target", which `v_job_opening`
answers, and later "did it reach a machine before full kit was complete" (phase 1.3), which
is a real gate with a real number behind it.

## W5 — known gap: a confirmation cannot be corrected

There is **no screen that edits a confirmation once saved**. A mistyped time is permanent
for now. That is a real hole — one wrong entry is one permanently wrong row in the measure —
and it is written down here rather than papered over. The fix, when it comes, is a separate
audited action with a reason, not a field on the item edit form, for the drift reason in W1.

## W6 — what did not change

No existing view was redefined, no trigger touched, no row updated. `v_po_item_status`,
`v_otd` and the other eight views are untouched, so **every number on every existing screen
reads the same after 0047 as before it**. The only writes the migration performs are the
four `app_setting` rows.

`v_job_opening` is the eleventh view.

---

# X — closing a job by hand (migration 0048)

Asked for by Utkarsh on 18 Nov 2026: *"There should be an option to manually close a job as
well, if needed only by the DEO and admin and owner"*, and fenced the same day: *"only
closable after a month of PO Date"*.

## X1 — Closed is not Cancelled, and both have to exist

| | meaning | counts as |
|---|---|---|
| **Cancelled** | the order went away — it never happened | nothing owed, nothing delivered |
| **Closed by hand** | we delivered what we are going to deliver; the balance is written off | the job happened, short |

Cancel already existed. The gap was the other case, which is the common one: a client
takes 7,600 of 10,000 and the season ends. Cancelling it would say JSS never had the order;
leaving it Open makes it chase itself on the overdue list forever. Three columns on
`po_item` record the third answer:

| column | what it is |
|---|---|
| `closed_manually_at` | when the decision was taken |
| `closed_by` | who took it |
| `close_reason` | why, in a sentence |

**All three or none** (`po_item_manual_close_all_or_none`), with explicit `IS NULL` /
`IS NOT NULL` on every term — the V2 lesson again, that a CHECK evaluating to NULL *passes*.
Plus `po_item_close_reason_not_blank`, because a required field satisfied by the space bar is
not required.

## X2 — a manual close would have un-closed itself overnight

This is the part that was not obvious and is the reason the feature is more than a column.

`status` is derived (B5). `recompute_po_item_status()` runs from AFTER triggers on
`dispatch_line`, `dispatch` and `po_item.ordered_qty`, and again in the nightly sweep. It
returns early for `'Cancelled'` **and nothing else**. So an item set to `'Closed'` by hand
while `pending_qty > 0` would be recomputed back to `'Open'` — overnight at the latest, with
no audit row anybody would think to read, and the job would reappear on the overdue list as
if nobody had decided anything.

So the close is stored as a **fact**, and the recompute reads it. `status` stays derived; it
is now derived from the dispatched quantity *and* this fact, which is exactly what
`'Cancelled'` has always been. The two sanctioned writers are unchanged, and this action
never touches `status` at all.

`tests/manual-close.test.ts` pins it with *"does not flip the job back to Open when run
again"* — the one assertion that would have failed silently in production.

## X3 — the trigger the tests found

A first draft had the server action call `recomputeForPoItem()` itself. All 22 tests that
asserted on the three *columns* passed; six that asserted on the resulting **status** failed.
Writing the columns triggered no recompute — the action was papering over a missing trigger,
and any second entry point (a script, a correction at psql, an import) would have stored a
close that changed nothing visible.

`po_item_manual_close_recompute_trg` now does it, mirroring `po_item_qty_recompute` (0006)
exactly, and the explicit call is gone. `src/db/po-status.ts` already said why: the recompute
*"needs no help from here at all… there is no call site to forget"*. **Asserting on the
derived answer rather than the stored input is what found this.**

## X4 — the fence: 30 days after the PO date

`manual_close_min_days_after_po`, default **30** — Utkarsh's "a month", as an `app_setting`
so it is correctable without a deploy.

Without a fence, "close" is a way to make a job that is going badly stop appearing on the
overdue list on the day it starts going badly. A month means the job has had a real life
first.

**Enforced by a trigger, not by the form.** `po_item_manual_close_guard_trg` refuses the
write whatever asks for it. The form checks the same rule first only so the person is told
*which date to come back on* — a plpgsql `RAISE` arrives as SQLSTATE `P0001`, which
`action-error.ts` has no sentence for, so the trigger alone would show a generic failure.
Both read the same setting through `app_setting_int`, so they cannot drift apart. A second
trigger refuses a job **created** already closed, which is how the fence would otherwise be
sidestepped.

Reopening is never fenced.

## X5 — OWNER, and the fourth exception to B2

"The DEO and admin and owner" maps to **ADMIN, DATA_ENTRY_FULL, OWNER**.

**DEO is `DATA_ENTRY_FULL`, not `DATA_ENTRY`.** The latter is the store's typist — materials
and the dashboard, no `purchase_order` access of any kind (O5). A close granted to it would
be a button on a screen the role cannot open.

**OWNER is the real change.** B2 makes him read-only *everywhere*, enforced at the audit
wrapper rather than in the matrix, so a screen that forgets its guard still cannot let him
write. This is the **fourth** documented exception, declared in `src/db/audit.ts` beside the
other three for the reason that file gives: *a rule enforced in one file and excepted in
another is a rule that quietly stops being true.* It is also the first to reach the order
book.

Defensible on the same reasoning as the other three: accepting a shortfall is a commercial
write-off — we will not print the remainder and will not bill for it — and that is Amit Sir's
decision more than anyone's.

The boundary is narrow. Two shapes only: all three columns set with `closed_by` **being the
actor himself**, or all three cleared. Any other key in the same update refuses the whole
update, so it cannot carry a quantity, a rate or a committed date along with it. Insert, soft
delete and restore still refuse him outright.

**`purchase_order` stays `read` for OWNER.** The grant is a role list plus the wrapper
exception, deliberately *not* a resource — widening the matrix to reach one button would hand
him the whole order book. `JOB_CLOSE_ROLES` lives in `src/auth/roles.ts` and both the page and
the action import it, so a button is never offered to somebody the wrapper will refuse.

## X6 — the item page is now read-guarded

`/purchase-orders/[id]/items/[itemId]` required `purchase_order: "write"`, so OWNER could see
a PO and every item on it but not an item's own page — an inconsistency with J26, which gave
him read on every operational screen. It is now `read`, with the edit form and the
cancel/remove controls behind `canWrite`.

**Nothing is newly exposed.** Every role that can read `purchase_order` already sees all of
this on the PO page; this is the same data on a narrower screen.

## X7 — the gap: OTD and a closed job — FIXED, AND THIS ENTRY WAS WRONG

> **Superseded by section AA (19 Nov 2026), which also corrects it.** Kept rather than
> rewritten, because what it got wrong is worth seeing.

**What this entry claimed:** that `v_otd` admits only items with `pending_qty <= 0`, so a
manually closed job with a shortfall is absent from on-time delivery altogether.

**That was read off `v_otd` as migration 0002 defined it, and it is not true of the view as
it stands.** 0043 — the T1 auto-close — had already added `OR status = 'Closed'` to the
filter. I asserted the old definition twice before checking the current one.

The real position was two narrower faults, and **both flattered OTD rather than hiding
things from it**:

1. the filter also demanded `dispatched_qty > 0`, so a job closed with **nothing** delivered
   was absent — the one genuine exploit;
2. `on_time` was `last_dispatch_date <= committed_date`, so a **short delivery could score
   as on time** — send 9,000 of 10,000 before the promised date, short-close the rest, and
   the order counted as delivered on time.

A job that was merely **late** was never helped by closing it: `last_dispatch_date <=
committed_date` is already false. The lesson is the plain one — a derived definition has to be
read at its newest migration, not its first. Fixed in section AA.

## X8 — what did not change

No existing column, view, trigger or screen changed behaviour. `v_po_item_status`, `v_otd`
and the other nine views are untouched. `recompute_po_item_status` gained a branch and is
otherwise character for character what 0043 established — the Cancelled early return, the
T1 residual rule, the audit row and the write lock all intact. The importer does not write
these columns, so every imported row has them null, which is correct: nobody has closed
those jobs.

## X9 — closing a job from the tracker, and from the item's own page

*25 Nov 2026 — Utkarsh: "I need close job option in item tracker as well and item menu."*

X put the control on one screen: an item's page **under its purchase order**. That is two
clicks from either screen anybody actually looks at an item on, and it is the wrong two
clicks — the Item Tracker is where somebody sees forty rows and recognises the three that
are never going to be finished. The decision was reachable only from the place you would
already have had to know to go.

It is now in both places:

- **The tracker** has a row menu for the three roles that may close a job, opening a dialog
  with the write-off stated in pieces and the reason box.
- **The item's own page** (`/items/[id]`) renders the same `PoItemCloseControl` the order's
  copy does, beside the PO controls.

**No bulk close**, and the reason is not caution about the write. `close_reason` is per item
and required. A bulk close would either take one sentence to cover several jobs — a sentence
that explains none of them — or ask for several in one dialog, which is the dialog nobody
finishes. Each one is its own decision, typed once, read back at review.

**The fence is now SQL, shared, instead of a query.** Three places ask whether a job is old
enough (X4): the item page, the tracker row, and the action. Two of them ask it over
different relations — `purchase_order.po_date` and `v_po_item_status`'s copy of it — so
`manualCloseFence()` returns the expressions and both call sites embed them. It is
deliberately not computed in TypeScript: `today_ist()` and
`manual_close_min_days_after_po` both live in the database, and a JS copy of "PO date plus
thirty days" is the second definition C10 exists to prevent. `tests/manual-close.test.ts`
pins that the two relations give the same answer for the same item, **including after the
setting is changed**, which is the case a hand-written copy would quietly fail.

**What the menu will not offer.** A fully delivered item has no balance to write off; a
cancelled one was never delivered at all; one inside the waiting period is told the date
instead of given a box. All three are read off the row the table already has — which is why
`v_po_item_status.closed_manually_at` matters here: `status` says "Closed" for both a
person's close and a full delivery, and only the first can be reopened. The action and the
0048 trigger check every one of these again.

The close action now also revalidates `/items` and `/items/[id]`. It revalidated only the
order's page, which was right when the order's page was the only way in — and would have
left a row reading Closed on the screen you had just reopened it from.

---

---

# Y — ups on the job card (migration 0049)

Asked for by Utkarsh on 19 Nov 2026: *"add an option to add Number of ups in the job card"*.

## Y1 — the third link in a chain that stopped two short

J18 gave the card two derived figures and stopped:

```
parent sheets = bundles × sheets-per-bundle    what leaves the godown
press sheets  = parent sheets × parts          the run length
```

Nothing said how many **cartons** come off that run, because the pieces printed on one press
sheet was never recorded. So the question planning actually asks — *will this run make
enough?* — could not be answered from the card at all. It was done on a phone, against
`ordered_qty`, by whoever remembered the layout.

```
pieces = press sheets × ups
```

With `ups` the chain runs from the godown shelf to the order. One integer column on
`job_card`; `pieces` is **derived** by `paperCount()` wherever it is shown, like the other two
totals, on non-negotiable 2's rule.

The concept was already named in this file without being recordable: **H2** rules out cost
splitting across a gang because *"the allocation rule — by ups, by area, by quantity — is
genuinely unknown."* Ups was something the system talked about and could not state.

## Y2 — null means not recorded, and specifically not 1

Every card entered before this genuinely has no ups. Defaulting them to 1 would assert that
every existing job was single-up, and the pieces figure would then be a confident wrong
answer on exactly the rows nobody has checked. `pieces` reports **null** instead, and the
screen says "enter ups to see this".

This is F8's rule, and the same one `v_job_opening` follows in reporting NULL rather than
false for an unrecorded confirmation (W1).

Note the asymmetry with `parts`, which *does* default to 1: **uncut is a real and ordinary
state of a sheet. There is no such thing as a sheet with no ups.** Zero and negative are
treated as typos and report null rather than a piece count of zero, which would read like a
finished answer. `job_card_ups_positive` refuses them at the database too.

## Y3 — ups is not a property of the sheet, and that decided three things

`resolvedSheet()` answers "what is this card printing **on**", and when a card is ganged the
run wins — one way, no merging (J15/I7). Ups does not belong in it: **four cartons ganged onto
one plate have four different ups.** Reading it off the run would print the same piece count
on every card of a gang, and the wrong one.

Three consequences, all of them the data model answering a design question:

1. **Not on `press_run`.** `job_card.press_run_id` already points a card at its run, so the
   run can read the card's ups rather than hold a second copy that can disagree. The shared
   `PaperQuantity` control takes ups as an *optional* input; the run sheet omits it and is
   unchanged — no empty box, no field with nowhere to store it.
2. **Not on the bulk release form.** That form's paper band writes to the `press_run`, and one
   shared ups box across the cards it raises would be wrong *in principle*, not merely
   unwired. It was built, then reverted for this reason.
3. **Asked for separately on a ganged card.** The card form hides the whole paper band when
   the sheet is the run's — but it now shows a lone **Ups** field in that case, or a ganged
   card could never record one.

## Y4 — where it appears

On the card form (in the paper band, or on its own when ganged), on the card detail screen as
a third figure, and on the **printed card** — which already had a five-column grid with three
slots filled, so Ups and Pieces went into the two that were standing empty. The operator reads
them beside parent sheets, parts and press sheets.

## Y5 — what was considered and not built

**A "short of the order" warning beside the pieces figure.** Built, then removed before it
shipped. `job_card_item.planned_qty` may legitimately be less than `ordered_qty` when a run is
split, so comparing pieces against the order would have cried "short" on every deliberately
split run — a false-alarm generator, and not something that was asked for.

**`design.ups`**, which is the purist's home since ups is a property of the layout. `design`
has no rows and is on the SOP brief's hide list, so putting it there would be putting it
nowhere. If designs are ever revived, this is the decision to revisit.

## Y6 — what did not change

One nullable column and one CHECK. No view, no trigger, no existing column and no existing
row. Every card entered so far reads exactly as it did, with the new figure blank. The press
run and its sheet are untouched. `paperCount()` gained an optional input and a third output;
its two existing outputs are unchanged, which `tests/paper-count.test.ts` asserts directly.

---

# Z — job work (migration 0050)

Asked for by Utkarsh on 19 Nov 2026: *"add an option to create job card for job work as
well"*. Asked what job work should be in the MIS, he chose **a job number marked as job
work** over a card floating free.

## Z1 — job work is an order, not the absence of one

`job_card_item.po_item_id` is NOT NULL, and `po_item` is the spine: stages, status, pending
quantity, the Item Tracker and OTD all hang off it. A card with no item would appear on no
screen and be measured by nothing.

SOP Rule 1 says the same thing in the factory's own words — *"every job — PO, verbal, **job
work** — is opened in MIS before anything else."* So job work gets a client, a job number and
a quantity like any order, and then an ordinary job card. Nothing about the card had to
change.

## Z2 — what was actually missing was not a label

The system already let a job be raised before its PO arrived (U1). `po_awaited` means *"no PO
number, and a person typed this rather than importing it"* (N1) — a **prompt to go and fetch
the document**.

**For job work there is no document and never will be.** Without a marker, a job-work order
would sit in the Item Tracker asking for a PO for as long as it existed — and the only way to
silence it would be to type a PO number that does not exist, which is worse than the nag.

So the fix went into the `po_awaited` expression itself rather than into screens that
remember to special-case it:

```
po_awaited = po_no IS NULL AND import_batch_id IS NULL AND is_job_work = false
```

That expression exists in two places — `v_po_item_status` and `poAwaitedSql` in the
purchase-orders module — and the comment on the latter already said they change together.
They did.

## Z3 — on the order, and NOT NULL DEFAULT false

**On `purchase_order`, not `po_item`.** Job work is a fact about the arrangement with the
client — they sent material and asked for a process — not about one carton. `po_awaited` is
computed from the same table, so both are decided by one row rather than by a join that could
disagree.

**`NOT NULL DEFAULT false`, which is the opposite call from `ups` (Y2) and the confirmation
columns (W1), deliberately.** Those record something that was never observed about existing
rows, where a default would invent data. Here the default is a *fact*: no order has ever been
job work, because until now nobody could say so. So every existing row is correctly false and
nothing is being asserted that was not checked.

**It says nothing about money.** Busy remains the book of record (SOP brief rule 5). This
column carries no rate, no process charge and no GST treatment — only "no PO is coming".

## Z4 — CREATE OR REPLACE, so no view was dropped

Changing `po_awaited` meant touching `v_po_item_status`, which `v_otd`, `v_wip_ageing` and
`v_client_summary` all select from. Postgres permits changing a view's **expressions** and
**appending** to its column list in place, so `CREATE OR REPLACE` with `is_job_work` added
**last** did it without dropping anything — the same move 0038 made, for the same reason.
All four views were queried after the migration and all four still resolve.

`is_job_work` is exposed on the view so screens read one definition instead of joining back
to `purchase_order` and re-deriving it.

## Z5 — the badge replaces "PO awaited" rather than joining it

`JobWork` sits beside `PoAwaited` in the same file, grey for the same reason: section 7
reserves red and amber for late and at risk, and job work is an ordinary kind of order, not a
problem.

**The two can never show together** — `po_awaited` is false for job work by the definition
above, which `tests/job-work.test.ts` asserts directly. That is what lets a screen render one
or the other without deciding a precedence.

## Z6 — where it can be set, and the trap that was caught

A native checkbox posting `"on"`, parsed as `z.literal("on").optional()` — the convention the
job card's three checklist ticks already use, so the action never guesses which shape it holds.
An unticked box posts **nothing at all**, so absent is coerced to `false` at the write.

It appears on the capture form in **both** modes: a client can send material with a PO as
easily as without one, so it is a fact about the arrangement rather than a consequence of
having no document. In item mode it also rewrites the PO block — "None — job work" instead of
the PO-awaited pill and its "record the number when it arrives" note.

**It had to go on the header EDIT form too, and this is the trap.** That form posts the whole
header. Without the box carrying `po.isJobWork` as its default, saving any other field would
have posted no `isJobWork` at all and quietly turned a job-work order back into one that gets
chased for a PO. `getPurchaseOrder` now reads the column for exactly that reason.

## Z7 — not built

**No separate number series.** Job work takes an ordinary `ITM-` job number, which is the
point of Z1: it is a job like any other.

**The badge is on the PO detail page only.** `PoAwaited` renders on nine surfaces; `JobWork`
renders on one. The important half is already everywhere, because it is the *absence* of the
PO-awaited nag, which comes from the view and therefore holds on every screen. The remaining
eight are presentation and need `is_job_work` plumbed into their queries.

## Z9 — `paperSupplyBy` defaults to `Party` on job work

Asked for by Utkarsh on 19 Nov 2026, after Z7 had left it out.

`SupplySelect` carried a standing argument against defaulting this field at all:

> Blank is the honest default. Neither is a safe guess, and whichever was picked would be
> PRINTED on the sheet the floor works from as though somebody had decided it.

That objection is about guessing **without information**. Here there is information: "job
work" means the client sent the material in, so `Party` is carried by a fact somebody already
entered on the order. The comment in that component now records the exception beside the rule
rather than being quietly contradicted by it.

**The rule is three-way, and it lives in `src/modules/job-cards/supply.ts` as a pure
function** — extracted for the reason `paperCount()` was (F25/J18): a rule about when a
default is honest is far easier to settle against a test than against a rendered dropdown.

1. **A stored answer always wins.** Somebody decided it; nothing overrides it.
2. **Releasing a card for job work offers `Party`**, with a hint saying why, changeable
   before saving.
3. **Everything else is blank.**

**Why `mode` is part of it, and the whole reason the function exists rather than an inline
`??`.** On an *existing* job-work card whose supply was never recorded, rule 1 finds nothing
and rule 2 would fire — so opening that card and saving any other field would write `Party`
into a column nobody had answered. **That is the backfill W1 and Y2 both refuse, arriving
through a form instead of through a migration.** Restricting it to release is the fix, and
`tests/job-work.test.ts` pins it in both directions, including the empty-string case.

**`plateSupplyBy` is still blank on job work**, deliberately: a client who sends board has
said nothing about who makes the plate.

`is_job_work` is read by `getItemStatus` and the three `releasable*` queries — all of them
release paths — and reaches the form as one prop.

## Z8 — what did not change

No existing row changed meaning: `po_awaited` is false for job work, and job work is false
everywhere, so every number on every screen reads exactly as it did. OTD is untouched. No
trigger, no function, no other view and no existing column changed. The job card, its forms
and its printed sheet are untouched — job work needed nothing from them.

---

# AA — OTD sees a job closed by hand (migration 0051)

Asked for by Utkarsh on 19 Nov 2026: *"fix the OTD thing too"*.

## AA1 — first, what X7 got wrong

X7 said a manually closed job disappears from OTD. **It does not.** That was read off
`v_otd` as 0002 wrote it; 0043 had already added `OR status = 'Closed'`. The actual faults
were narrower, and both **flattered** the number:

| | fault | effect |
|---|---|---|
| 1 | the filter also demanded `dispatched_qty > 0` | a job closed with **nothing** delivered was absent from the measure entirely |
| 2 | `on_time` was `last_dispatch_date <= committed_date` | a **short** delivery could score as **on time** |

Fault 1 is the genuine exploit: close it before the first challan and OTD never knew it
existed. Fault 2 is subtler and arguably worse — not a disappearance but a false success.

And a job that is simply **late** was never helped by closing it, because
`last_dispatch_date <= committed_date` is already false. The gap was never "late jobs
vanish"; it was "undelivered jobs vanish, and short ones can pass".

**The lesson:** a derived definition has to be read at its newest migration, not its first.
`v_otd` is defined in 0002, redefined in 0006, redefined again in 0043.

## AA2 — the rule now

- A short-closed job is **admitted whether or not anything was dispatched.**
- A short-closed job is **never on time.** The whole premise of `fulfilment_date` is *"the
  date by which the whole ordered quantity had left"*, and for a short close it never did.
- Its fulfilment date is **the day it was closed.**

That last one needed a definition that covers both kinds of ending, and there is one: **the
date the order stopped being owed.** For a completed item that is the day the last piece
left — which is what `last_dispatch_date` already meant. For a short close nothing more was
ever going to leave, so it is the day somebody said so. Converted at Asia/Kolkata (C10), or
a close entered in the evening would land on the previous day.

A `settled` CTE writes that date **once**, because it feeds `fulfilment_date`, `days_late`,
`lead_time_days` and `fulfilment_month`, and four copies of a CASE is how one of them ends
up different from the other three.

## AA3 — T1 keeps its scoring, deliberately

The auto-close (0043) is untouched. A residual under 1,500 whose committed month has passed
still retires itself, and if the bulk went out on time that order **still counts on time**.

Three reasons: it was Utkarsh's deliberate decision; it is tightly fenced where a manual
close is not; and rescoring it here would rewrite history for orders already retired under a
rule nobody has changed. The two are told apart by `closed_manually_at`, which only a
person's close ever sets — `tests/manual-close.test.ts` pins both sides, including a T1
residual that must still read on time.

## AA4 — F8 is kept

An item with no committed date is **still excluded**. There is nothing to be late against,
and a short close must not invent a promise that was never made. Note this is not a loophole:
such an item was never in OTD to begin with.

## AA5 — the acceptance check holds by construction

The SOP brief requires that *"OTD in `v_otd` is unchanged by the migration itself"*.

Every new term is guarded by `closed_manually_at IS NOT NULL`, and **no row anywhere has
that set** — nothing has ever been closed by hand, on dev or on production. So `v_otd`
returns exactly the rows it returned before 0051. That is an argument from the shape of the
change, not a measurement, and it is the stronger of the two.

## AA6 — how it was done without dropping anything

`v_po_item_status` gains `closed_manually_at`, appended **last**, so `CREATE OR REPLACE`
works in place — the third time that move has been used (0038, 0050, here).

`v_otd` changes only **expressions and its WHERE**; its column names, order and types are
identical, which is what lets it be replaced in place too. Verified after applying: all
fourteen columns in the same positions with the same types, and `v_otd`, `v_po_item_status`,
`v_wip_ageing` and `v_client_summary` all still resolve.

## AA7 — what this does not do

It does not change any dashboard tile, query or screen. OTD is read from `v_otd` everywhere,
so every consumer picked the change up with no code change at all — which is the point of
the measure living in a view.

It also does not weight the shortfall. A job short by 50 pieces and one short by 5,000 both
score as not on time. A "substantially delivered" threshold would be a number nobody has
measured, and H2's objection applies: an invented figure is indistinguishable from a measured
one once it is in a column.

---

# BB — going back: down migrations, and the promotion of W–AA to production

Utkarsh, 20 Nov 2026: *"migrate production"*. Before that could happen, rule 7 of the SOP
brief asked for something that did not exist: *"a reversible migration exists (up and down)"*.
Section BB is what was built to satisfy it, and what the promotion actually proved.

## BB1 — drizzle-kit has no down, so the journal row is half the job

drizzle-kit applies forward only and records what it applied as the **SHA-256 of the
migration file**. Reversing the schema without deleting that row leaves a database that is
missing the columns and that `db:migrate` reports as **up to date** — broken in a way neither
direction repairs.

So `scripts/migrate-down.ts` does both in one transaction: run `drizzle/down/<tag>.down.sql`,
then `DELETE FROM drizzle.__drizzle_migrations WHERE hash = $1`. It refuses a database that is
not the dev branch unless given `--yes`, refuses a migration whose journal row is absent, and
has `--dry-run`, which runs the whole thing against real data and rolls back.

## BB2 — the down files are hand-written, because a generated one would be a lie

Four of the five restore a **view or a function to the definition an earlier migration left**,
and the only place that definition exists is that migration. 0051's down restores
`v_po_item_status` to 0050's text and `v_otd` to 0043's; 0050's restores the view to 0038's;
0048's restores `recompute_po_item_status` to 0043's. Each file names its source.

## BB3 — CREATE OR REPLACE cannot take a column away, so going down drops the chain

The move that made the forward migrations cheap — append a column, replace the view in place —
has no mirror image. Postgres lets `CREATE OR REPLACE VIEW` change expressions and **append**
columns; it will not remove one. The down files therefore `DROP VIEW v_po_item_status CASCADE`
and rebuild all four: the view itself, `v_otd`, `v_wip_ageing` and `v_client_summary`. The
last two are collateral of the cascade, rebuilt unchanged from 0002 and 0008.

This is why the down files must run **newest first**. 0048 cannot drop `closed_manually_at`
while 0051's view still selects it.

## BB4 — going down is lossy, and each file says so before it does it

Every down except 0051's destroys the only copy of something: confirmations (0047), manual
closes (0048), ups figures (0049), which orders are job work (0050). Each raises a `NOTICE`
counting the rows it is about to strip, and its header names the query to keep the list with.

0048's is the one to read twice. It does not reopen the items it de-closes — `status` still
reads `Closed` until something recomputes it, and the next recompute, no longer knowing about
manual closes, will reopen any that are still short. Correct for the old rules, and a visible
change on the floor.

On Neon the better rollback is usually a branch from a point in time, which loses nothing.
These files are for the case where data written since the migration has to be kept and only
the schema goes back.

## BB5 — the promotion was rehearsed on production and rolled back

Before applying anything, all five up files and then all five down files were run against the
**production database inside a single transaction that always rolls back**. That is the only
place the batch can be proved, because drizzle applies all five in one transaction and dev had
them applied one at a time, days apart.

It proved, on real data: the batch applies (31 statements, 2.8 s); the ten views return
identical rows on the columns they already had; `v_otd` reads 49 of 100 before and after; no
existing row is updated or deleted and no audit row is written; and the down files restore
the schema **exactly** — 731 columns, 503 constraints, 148 indexes, 20 functions, 35 triggers,
10 views, 31 enum types and 4 settings all byte-identical afterwards.

The acceptance checks in section 4 of the brief are answered by that run, not by argument.

## BB6 — one measurement needed explaining, and it was the clock

After the real migration, `v_wip_ageing`'s whole-row checksum had moved. Its **definition is
byte-identical** before and after, and the checksum moves on its own every few seconds with
no migration involved: `hours_in_stage` is derived from `now()` for all 102 rows. The
in-transaction rehearsal, where `now()` is frozen at transaction start, showed it unchanged.

Worth recording because a checksum over a view containing `now()` is not a fixed quantity, and
reading one as evidence of a change is a mistake that looks exactly like a finding.

## BB7 — the health endpoint's expectation list had stopped at 0040

`src/app/api/health/route.ts` carries a list of things each migration should have left behind,
so `schema.upToDate` can answer "is this database behind the code talking to it". Its own
header warns that forgetting to extend it is worse than never having had it, having already
happened once at 0009.

It had happened again: the list stopped at 0040 while eleven migrations shipped, so production
would have reported `upToDate: true` while missing all five of W–AA. Entries for 0041–0051 are
now in, newest first. Two of them are shaped by what the check has to distinguish: 0046 reads
the **text** of `material_batch_bundles_agree` for `IS NULL`, because 0045 created a
constraint of the same name and checking that it merely exists cannot tell them apart; and
0048 checks for the recompute **trigger** rather than the columns, because columns without the
trigger is the dangerous half-state.

## BB8 — what was promoted, and what was not

Migrations 0047–0051 are on production as of 20 Nov 2026. The **code is not deployed**:
`origin/main` is still a commit behind and nothing has been pushed. That order is deliberate
and is what `docs/DEPLOYMENT.md` prescribes for an additive batch — migrate first, deploy
second, so the running build finds its columns already there rather than selecting ones that
do not exist yet.

Nothing in the old build reads the new columns, and nothing parses view rows strictly, so the
live site is unaffected until the deploy.

---

# CC — petty cash: the office tin

Asked for by Utkarsh on 20 Nov 2026: *"Add a daily petty cash entry record and calculation
visible only to accountant, owner and admin(of course). No one else, and only accountant and
owner can add data or remove data from it"*.

Two standing rules had to be settled before a line was written, and both were put to him
rather than decided: R1 says the money stays in Busy, and B2 says the OWNER never writes.
CC1 and CC2 are his answers.

## CC1 — why this does not break R1

R1 dropped invoices, receipts, AR and the vendor bill, quoting him: *"I don't wanna add Busy
features to this now, the money is tracked on Busy."* Its stated reason is that **postings
belong where the accountant already makes them**, and its carve-outs were all "operations
rather than accounting — quantities, not money".

A petty cash book is unambiguously a cash ledger, so on its face this is the first money
ledger in the system and R1 should refuse it. The question that decides it is not
philosophical: **does Pradeep also post petty cash in Busy?** If he did, there would be two
books for the same tin and no way to say which is right, which is precisely the harm R1
exists to prevent.

Asked directly, Utkarsh's answer was no. The tin was a notebook. So this is not a second
copy of a Busy ledger, it is the first copy of something that had no ledger at all, and R1's
reason does not reach it.

**What that costs, stated rather than discovered.** R1 is no longer "no money in this
system"; it is "no money in this system except the tin". If petty cash is ever switched on in
Busy, this module becomes the thing R1 forbids on the day that happens, and the right move
then is a Busy voucher reference per entry — the `invoice.busy_synced` pattern — not two
books. That was offered and declined, correctly, since there is nothing to reconcile against
yet.

**Still not built, and still not wanted:** GST, a vendor ledger, any link to an invoice, and
the bank side. The module answers "how much is in the tin and where did the rest go" and
stops.

## CC2 — the FIFTH exception to B2, and the first that is not field-level

B2 is "OWNER is read-only everywhere", enforced in `src/db/audit.ts` at the choke point. Its
four existing exceptions are all narrow field lists: his own delegated task's status, one
column on `enquiry`, inserting an `enquiry` or a `client`, and the three manual-close columns
on `po_item`.

He was offered three widths and chose the widest knowingly: **an OWNER may add and void any
petty cash entry, including Pradeep's.**

**Why not self-only**, which is the shape of every other exception here. The tin is Amit's
money and two people keep the book — he hands cash out, Pradeep spends it and writes it up. A
carve-out limited to rows he created would leave him looking at a figure he knows is wrong
and unable to touch it, and correcting the book is the first thing anybody does with a cash
book. Self-only would have been tidier in the wrapper and useless in the office.

**Why the width is nevertheless bounded, and this is the load-bearing part.** There is
nothing else on this table to grant, because **the module has no update path at all** — no
action, no form, no server function edits a petty cash row. So "an OWNER may write
petty_cash" cannot mean changing an amount after the fact. It means insert, void and un-void,
which is exactly what the three call sites allow.

`auditedUpdate` is deliberately **not** given this exception. The day somebody adds an edit
form, the wrapper refuses the OWNER until this entry has been read and a decision made on
purpose. `tests/petty-cash.test.ts` pins that refusal, and it is the test that should go red.

**What this costs.** B2 was "OWNER never writes, except these narrow field lists". It is now
"OWNER never writes, except these narrow field lists, and one whole table". That is a real
weakening of the rule and the honest thing is to write it here rather than let the list grow
quietly.

## CC3 — the admin sees the tin and cannot post to it

*"visible only to accountant, owner and admin(of course). No one else, and only accountant
and owner can add data or remove data"* — so `petty_cash` is `write` for ACCOUNTS and OWNER
and `read` for ADMIN.

That makes it the only resource where ADMIN is held back from a screen it can open. It is the
right reading: the admin is Utkarsh, operations, and the tin is not operations. He audits it;
he does not post to it. Not unprecedented either — `delegation_scorecard` is already `read`
for ADMIN.

The remaining five roles have no entry for the resource at all, which is what makes the
screen **invisible** rather than merely locked: `NAV` renders from the same matrix
`requireAccess` enforces, so a PLANNER gets no sidebar link and `/forbidden` on the URL.

## CC4 — fixed heads, not free text

His choice, and the reason is arithmetic rather than tidiness: **a month cannot be totalled
by head if the head is typed.** "Conveyance", "conveyence" and "auto" are three heads to a
database and one to a person, and `v_petty_cash_head_month` would be useless within a
fortnight.

Seven heads are seeded — Conveyance, Food & tea, Loading & labour, Courier & postage,
Stationery, Repairs & consumables, Other. `OTHER` exists because the alternative to an escape
hatch is somebody filing a courier under conveyance, and a head that is wrong is worse than
one that is vague.

**A table, not a `pgEnum`**, for the same reason stages are a table: this list grows when the
factory's spending changes, and growing an enum needs a migration while growing a table needs
a row. Heads are deactivated by soft delete, so an old entry's head still reads.

## CC5 — no balance column, and no opening float either

`petty_cash_balance_on(date)` is the single definition of what is in the tin;
`v_petty_cash_day` builds the sheet from it, and the screen's own two figures call it
directly. Non-negotiable 2's reasoning applied to money: a stored closing balance is right
the day it is written and wrong the first time somebody voids an entry or backdates one, and
it looks equally authoritative on both days.

**There is also no opening-float setting**, which was the obvious second place for the
starting figure to be wrong. The book starts empty and **the first top-up IS the float**. One
fewer thing to configure, and the first row of the book explains itself.

The function is O(n) per call and the view calls it twice per day with entries, so a month's
history is sixty scans of a table that will hold a few thousand rows in its lifetime. That
trade was taken on purpose: one definition over a faster one, on a table whose size is
bounded by how often somebody opens a cash tin.

## CC6 — "remove" means void, and the sheet shows it

He asked for the ability to *remove* data. Non-negotiable 7 is soft-delete-only, and in a
cash book that is more than a convention: a deleted entry would make "the closing balance
changed and nobody knows why" a thing that can happen.

So a voided entry stays on the sheet, struck through, with who voided it, and leaves the
balance. Voided entries are listed under the day's entries rather than hidden — a cash book
that conceals its corrections is the thing a cash book exists not to be.

Un-void exists for the same reason the manual close has a reopen: a mis-void with no way back
is a worse trap than the mis-void. Both actions refuse the no-op case — voiding something
already voided would move `deleted_at` to now and quietly rewrite when the void happened.

## CC7 — what the database refuses, and the one thing it will not

Refused, with an explicit `IS NULL` / `IS NOT NULL` on every term of the pairing CHECK (the
0046 lesson — a CHECK passes when its expression is NULL):

| | why |
|---|---|
| money out with no head | it would vanish from the by-head total, the one figure this exists to produce |
| money in **with** a head | a top-up is not a spend, and would pollute that total |
| zero or a negative amount | zero is not a movement; a negative is a direction typed in the wrong box |
| a blank or whitespace purpose | a row nobody can account for in a month is the thing this table is for |
| an entry dated tomorrow | a typo that lands in a day nobody looks at until it is wrong |

The future-date rule is a **trigger, not a CHECK**: `today_ist()` is not immutable and
Postgres refuses a CHECK that calls a non-immutable function. It belongs in the database
anyway — the form says it too, and the form is not the only way in.

**What is NOT refused is an overdrawn tin.** Blocking a negative closing balance would mean
computing the running balance on every insert, and it would still be wrong the moment
somebody backdated an entry behind one already saved. So it is **shown**, in red, as "the
book says the tin is overdrawn — an entry is missing, usually a top-up nobody wrote down".
The same choice `client.credit_limit` made: warn, never block.

A per-entry cap of ₹1,00,000 is a limit on what a **typo** can do, not on what the factory
may spend. Petty cash is tea, autos and loading; an entry two orders of magnitude out is a
stray keypress. A genuinely large payment is not petty cash and belongs in Busy.

## CC8 — the day the cash moved, not the day it was typed

`entry_date` is a date the person types, and the sheet is keyed on it. `created_at` answers a
different question and must never be used for a balance.

This is the same fact the dashboard's stage panel was corrected for on 12 Oct 2026: entries
in this factory are written up the next morning. So the form defaults to **the date of the
sheet being looked at**, not to today — somebody writing up Monday on Tuesday opens Monday's
sheet and types, and making them correct the date on every row is how entries end up on the
wrong day.

## CC9 — offered and not taken

Both were put to him and declined, so they are recorded here rather than built:

- **A physical cash count per day** — "counted in the tin: ₹X", with the difference against
  the book. This is the thing that makes a cash book honest rather than a list of claims, and
  it is the first thing to add if the closing balance ever starts being argued with.
- **A link from an entry to a job card or PO item** — ₹200 auto to deliver JC-123. R1 noted
  that costing in this system can only be quantity-accurate; this would have been the first
  money input to a job. Not wanted yet.

Also not built: a screen to manage the heads. The seven are seeded and a new one needs a
migration or a hand-written row for now. Added to `docs/BACKLOG.md`.

## CC10 — the month shows both sides of the tin

*23 Nov 2026 — Utkarsh: "In the petty cash, there was an input as well, paid for right? I
want that also to be visible."*

He was right, and it was a hole rather than a design choice. The day's sheet always showed
both directions — opening, in, out, closing, and an `In` row in the table. The **month**
block did not: it reads `v_petty_cash_head_month`, which is `Out`-only **by construction**,
because a top-up has no head to group by (CC2's fixed-head list is what makes that view
possible at all). So a top-up was visible on its own day and then vanished, and November
read as money leaving a tin nothing had ever gone into.

Fixed without a migration. `monthTopUps()` lists the month's `In` entries and the month
block now has two columns — **cash in** on the left, **cash out by head** on the right —
with a sentence under them giving in, out, and the difference.

Two choices inside that:

- **The top-ups are listed, not totalled.** A month holds a handful of them, each a specific
  handover from a specific person on a specific day. A single figure cannot be checked
  against anything; four dated rows can, and each date links to that day's sheet. The by-head
  table answers "what is eating the cash"; this answers "where did the cash come from", and
  that question wants the rows.
- **The difference is not called a balance.** In minus out for the month is not what is in
  the tin — the tin carried something over from last month. What is in it now is the closing
  figure at the top of the page, which comes from `petty_cash_balance_on()` and remains the
  only definition of a balance anywhere in this module (CC4).

The totals are summed from the rows shown beside them, the same property `daySheet` keeps:
what the screen lists is what the screen adds up.

## DD1 — why costing is in this system at all, and what keeps it inside R1

*5 Dec 2026 — Utkarsh pasted the factory's own "JSS Costing Sheet — Complete Plugin
Documentation" and asked: "Can we add this to costing. (only visible to owner, accounts and
admin and all can write as well)".*

R1 is the rule that keeps this system out of money: Busy is the book of record, and no
invoices, GST, e-way bills, receipts or AR ledgers get built here. Costing looks like it
cuts against that and does not, for the same reason petty cash did not (CC1):

**A costing happens BEFORE anything exists for Busy to record.** There is no order, no job,
no delivery and no invoice. It is an estimate of what a job will take to make, and a price
offered on the strength of it. Busy records what was billed; this records what was quoted.
Those are different documents with different readers, and the factory already keeps the
second one — on a sheet, by hand, with the rulebook Utkarsh pasted as the method.

What keeps the boundary visible, rather than merely argued:

- **No GST anywhere.** Utkarsh, in the same breath: *"no GST right now it willl go in the
  bill."* The quotation says prices are exclusive of GST and shows no tax figure. There is
  no tax column, no HSN, no tax rate stored and none computed.
- **No posting, no ledger, no AR.** A costing has no effect on anything downstream — not an
  order, not an item, not a stage, not a dispatch. It produces a document.
- **No payment, no receipt.** What happens after a customer says yes is Busy's.

## DD2 — the SIXTH exception to B2, and the widest one yet

B2 is "OWNER is read-only everywhere", enforced at the audit wrapper rather than in the
screens. The exceptions, in the order they were cut:

| | what | how wide |
|---|---|---|
| G2/J26 | `delegation_task` | field lists, and he may not be delegated to |
| K15 | `enquiry.owner_user_id` | one column |
| K20 | insert into `enquiry` and `client` | insert only, no update |
| X | the three manual-close columns on `po_item` | three columns, `closed_by` must be him |
| CC2 | `petty_cash` | a whole table — but one with **no update path at all** |
| **DD2** | **`costing_sheet`** | **a whole table, update included** |

This is the first exception that lets an OWNER change a number on a row that already exists,
and it should be read as the real weakening it is rather than as one more row in a table.
Utkarsh asked for it in those words — *"owner, accounts and admin and all can write as
well"* — and the argument for it is not deference:

**B2 exists to protect history.** An owner who edits operational records destroys the trail
the records are for: a stage event moved, an order re-dated, a confirmation reattributed.
A costing is not a record of what happened. It is a proposal about what to charge, made
before anything happens, and **the margin on it is the one number in this system that is his
to choose and nobody else's**. Refusing him a write here would protect no history at all;
it would mean the owner of the business cannot price a job without asking an employee to
type it for him.

Three things bound it, none of them in the wrapper:

1. **An approved sheet is immutable to everybody**, him included.
   `updateCostingAction` refuses any sheet whose status is `Approved`, and
   `costing_sheet_quotation_paired` will not let a quotation number exist on a row that is
   not approved. So the wide write is a write over **drafts**.
2. **Nothing downstream moves.** See DD1.
3. **R1 is untouched.** No amount from a costing reaches a ledger.

`tests/costing-roles.test.ts` pins all of it, including the test that exists to stop the
others passing for the wrong reason: an OWNER insert into `job_card` must still throw.

## DD3 — nothing computed is stored, and the rates are stored anyway

The two halves of this look contradictory and are the same rule applied honestly.

**No computed amount is stored.** Not a line, not a subtotal, not the total, not the cost per
piece, not the selling price. `costing_sheet` holds inputs; `computeCosting()` derives
everything from them on every read. This is non-negotiable 2 applied to money — the same
argument that keeps `pending_qty` off `po_item`. A stored total is a second definition of
the arithmetic, and the first time it disagrees with the engine nobody can say which one is
the costing.

**The rates ARE stored, as a `jsonb` snapshot on each sheet.** A rate is not derived from
anything; it is a fact about what was agreed on the day, like `confirmed_at` or a petty cash
amount. Freezing it is what makes the sheet re-derivable *forever*: correct the paper rate
tomorrow and every costing already taken still computes exactly the figure the customer was
quoted. Without the snapshot, a quotation would silently re-price itself six months later,
which is worse than having no quotation.

**Amended by DD10.** `ratesOf()` used to spread the rulebook's figures underneath the
snapshot so the engine always had a complete set. It no longer does: a rate nobody typed stays
absent and the engine asks for it. The `₹NaN` risk that the spread was guarding against is now
handled where it should have been in the first place — `readRate()` refuses an absent, non-finite
or non-positive rate and the head is not costed.

## DD4 — paper has no rate master, by instruction

*Asked who should maintain the rate master, Utkarsh: "Paper rates are custom (Should be put
in everytime while taking out costing)."*

**Extended to every rate by DD10 later the same day.** What follows was written when paper was
the only typed rate; the reasoning is unchanged and now applies to all twenty-two.

So there is **no default paper rate anywhere** — not in `DEFAULT_RATES`, not in
`app_setting`, not as a placeholder on the form. The box is empty every time, including when
an old costing is being copied. The engine refuses to cost paper without one and reports it
as missing rather than reaching for a number.

The rulebook's worked example uses ₹85/kg for SBS. That figure is recorded **here**, as what
the rulebook said, and is deliberately not a rate this system will ever apply.

The other twenty-one rates were the B3 settings pattern: `RULEBOOK_RATES` in
`src/modules/costing/rates.ts` as the code default, with the `costing_*` rows in `app_setting`
as the override, so a figure could be corrected without a deploy while what the default *is*
stayed in a file with a diff attached. **DD10 kept that machinery and stopped it feeding the
calculation** — it now feeds the hint under each box. They are still parsed in TypeScript
rather than through `app_setting_int()` because three of them are not integers: spot UV is
₹1.25 a sheet, the foiling running charge ₹1.50, the foiling area factor 2.5.

**Every one of those twenty-one figures is UNVERIFIED.** They are what the rulebook states.
None has been checked against a supplier bill or a completed job, and the rulebook itself
says to confirm a rate against the job in front of you. The `app_setting` descriptions say
so, row by row.

## DD5 — a blank box is a question, not a zero

The distinction the whole module turns on: `undefined` means **nobody has said** and `0`
means **somebody has said there is nothing to charge**. A job with no die charge and a job
whose die nobody has priced are not the same job, and a system that priced them the same
would be producing confident wrong numbers — the only kind of costing error that reaches a
customer.

So, in four places:

- **The form** pre-fills nothing and defaults nothing. No `z.coerce.number()` appears in
  `validation.ts`, because `Number("")` is 0.
- **The columns** are nullable wherever the rulebook's safeguard table says "ask", and are
  *not* `default(0)`.
- **The conversion** (`toInput()`) maps null to `undefined`. A single `?? 0` in that function
  would undo the whole chain, which is why `tests/costing-roles.test.ts` asserts it directly.
- **The engine** reports what it lacks in `missing` and `unresolved`, and the sheet prints
  that list as the rulebook's third status.

The one deliberate exception is the **spot UV frame**, which is a `select` with a blank
option rather than a checkbox. A checkbox has two states and that question has three; an
unticked box would answer it with a silent "no" and drop ₹1,000 off a quotation.

## DD6 — three statuses, two of them stored

The rulebook has DRAFT, NOT FINAL — INPUTS REQUIRED, and APPROVED. `costing_status` has two
values.

"Not final" is not a decision anybody takes — it is the engine observing that an input is
still outstanding. Storing it would create a row that can claim to be complete while the
engine says it is not, which is the same mistake as storing a total. The screen computes it:
`missing`, `unresolved` or `conflicts` non-empty means not final, and that is also exactly
what `approveCostingAction` refuses on.

**There is no un-approve.** Approval allocates the `QT` number, and a quotation number must
always refer to the same figures — two quotations printed as QT-2026-0004 with different
prices is a mistake discovered by a customer. A wrong approval is **voided** (the sheet
stays, with its numbers, marked voided) and a corrected costing is taken fresh. This is the
one place in the system where "no way back" is accepted on purpose, and the way back is a new
document rather than an edit.

`CST` is a new series and `QT` is the one that has existed since Phase 2 with nothing issuing
it. They are separate because most costings never become a quotation — a job is priced and
the customer does not go ahead — and one series for both would make the quotation numbers
gappy in a way nobody could explain.

## DD7 — what the quotation carries, and what it must not

*Utkarsh: "Cost, price and a quotation document, but that doc shouldn't have everything, just
final cost after margin (no GST right now it willl go in the bill) and the specifications of
that job and should have JSS letterhead(in the doc). Take reference of any quotation document
online."*

On it: the letterhead, the quotation number and date, who it is for, the job and its
specification, the quantity, the total price, and the rate that works out at per piece.

The **rate per piece** went on unasked — he asked for the final cost after margin, which is the
total. I put it there because that is the figure a customer compares against another printer's
quote, and dividing by the quantity is the first thing they would do anyway. Put to him with the
offer to take it off, and on 5 Dec 2026: **"Yes keep both."** So it stays, and it is still the
only derived figure the customer sees — nothing about cost, margin or profit follows it onto the
page.

Off it, each for its own reason:

- **The component breakdown.** Not left off for tidiness — the breakdown *is* the factory's
  cost structure. Paper, plates, lamination and labour line by line tells a customer what the
  margin is and what to argue about.
- **The cost, the margin and the profit.** The same reason, more so.
- **GST.** DD1.
- **A GSTIN, a phone number, an email and the ISO line.** The system holds no GSTIN, and the
  contact details on the reference stationery belong to a *different company* — printing them
  would send a JSS customer to somebody else. Ruled lines or nothing, never invented.
- **Validity, payment and delivery terms as stated facts.** Nobody has said what JSS's are. A
  quotation that commits the factory to terms it never agreed is worse than one with a line
  to write them on, so they are ruled lines.

**ONE THING WAS ADDED THAT HE DID NOT ASK FOR, and it is one line to remove**: the rate per
piece, shown above the total when the good finished quantity is known. A quotation for 15,200
cartons as a single lump sum is not something a customer can compare, and the figure is
derived from the *price* rather than the cost — the same number they would get dividing it
themselves. It divides by the **good finished quantity**, never by sheets × ups, so it is a
rate for pieces that will actually exist. Printed to four decimals, because a carton rate is
₹2.5673 and rounding it to the paisa moves the total by rupees over fifteen thousand pieces.

A draft or a voided costing printed from this route says **"not a quotation"** in a band
across the top, the same reasoning as the challan's draft band: paper outlives the screen it
came from, and a price the factory has not agreed must not be able to leave the building
looking like one it has.

## DD8 — the letterhead is one component now

The quotation would have been the **sixth** copy of the mark, the company name and the Okhla
address: the job card, the challan, the press run, the floor plan and the pending-work list
each carried their own. Six copies of an address is six chances for one of them to be the old
one, and the two comments that matter most were already drifting — the ones explaining what
must *not* be printed (the other company's phone and ISO line; a GSTIN nobody holds).

`src/components/brand/print-letterhead.tsx` holds the left block of every print header and
nothing else. Each document keeps its own title, number and dates on the right, because those
differ in shape sheet to sheet and a component with seven slots would be harder to read than
the markup it replaced. What is shared is what must never differ.

`variant="internal"` is the floor plan and the pending-work list: those say "internal — not
for issue to a customer" **instead of** the address, because printing the company's postal
address on an internal working list invites it being handed over as a document.

## DD9 — what is in the rulebook and is not built

Recorded here rather than built, and in `docs/BACKLOG.md`:

- **A screen for the rate master.** The twenty-one rates are `app_setting` rows and changing
  one needs a hand-written row today. Deliberate for now: these figures are unverified, and
  a screen that makes them easy to change is worth less than knowing which of them has never
  been checked.
- **Copying an old costing as the start of a new one.** The obvious next convenience, and it
  needs one decision first: the paper rate must *not* copy (DD4), and probably the die charge
  and freight should not either.
- **A link from a costing to the order it became.** The costing has no `po_item_id` and the
  order has no costing reference. That link is what would eventually answer "did we make
  money on this job", which needs actual consumption against the estimate — the thing R1
  notes this system can only do by quantity.
- **Paper in kg, and the paper the store actually holds.** The paper line is computed from
  sheet size, GSM and a typed rate; it does not look at `material` or at what a sheet of that
  size and GSM last cost. Joining the two is how the typed rate would eventually get
  cross-checked.

## DD10 — every rate is typed on the costing, for now

*5 Dec 2026, after seeing the first worked sheet — Utkarsh: "Okay listen, it should just
calculate and give the rates above. But for final calculation rates should be entered manually
for now, we can change it afterwards."*

Asked which figure he meant, he chose **each component rate**. So the engine keeps every
formula in the rulebook and stops supplying the numbers: printing, plates, spot UV and its
frame, die cutting, embossing and its polymer, both foiling rates and both pasting rates are
now typed on the costing that uses them — exactly as the paper rate already was under DD4.

**Then, minutes later: "No, the fixed divisors should be pre entered unless changed."** He was
right and the correction is recorded in full below, under *the split he drew*. The seven
divisors arrive in the box already filled in; every rupee rate still arrives blank.

**Why he is right, which is worth writing down because it undoes a design I had just
finished.** I told him in the same breath that all twenty-one seeded figures are *unverified*:
they came out of his rulebook, and I had checked none of them against a supplier bill or a
finished job. A system that applies unverified rates produces confident prices nobody has
grounds for, and it produces them *silently* — the sheet would have looked exactly as
authoritative on the day a figure was wrong as on the day it was right. Typing the rate is the
act of confirming it. The engine's whole discipline was already "never invent a number, say
what you want instead" (DD5); this applies that discipline to the one class of number that was
exempt from it.

**What changed, mechanically:**

- `computeCosting()` takes `CostingRateEntries` — a **partial** set — instead of a complete
  `CostingRates`. Every rate read goes through `readRate()`, which returns either a value or
  the sentence to put in `missing`. A head whose rate is absent is **not costed** and is named.
- `ratesOf()` no longer fills anything in from the rulebook (see the amendment in DD3).
- The snapshot holds **only what was typed**. `{}` is a legitimate value.
- The rate box sits **beside the thing it prices** — the printing rates in the printing block,
  the divisors in the surface block — not in a wall of twenty-one at the bottom. That is what
  makes "a job with no foiling is never asked for a foiling rate" fall out of the layout rather
  than needing logic, and the engine already only asks about heads that apply.
- `DEFAULT_RATES` is renamed **`RULEBOOK_RATES`**, because a constant called "default" that is
  never applied to anything is a trap for the next reader.

**A rate of zero is refused; a charge of zero is accepted.** These look like the same rule and
are opposites. An existing die genuinely costs ₹0 and the sheet prints "Existing die, ₹0
confirmed". A plate rate of ₹0 is a box somebody half-filled, and costing four plates at
nothing because of it is precisely the silent wrong number this change is about. `readRate()`
treats absent, non-numeric, non-finite and `<= 0` as the same answer: there is no rate.

**The master is kept, and demoted to a suggestion — for prices.** The twenty-one `costing_*`
settings still exist and `loadSuggestedRates()` still reads them. For a rupee rate the form
prints the figure **under** the box — "the rulebook says 250 — unverified" — rather than inside
it, and the distinction is the point: a hint has to be read and typed, while a prefilled value
gets accepted without being looked at. For a divisor the same figure goes **into** the box. So
the master still drives both, and correcting either is a settings change rather than a deploy.

Keeping the rows also means **"we can change it afterwards" is one change** in
`createCostingAction`, and nothing already quoted moves when it happens, because every sheet
carries its own snapshot.

### The split he drew

*"No, the fixed divisors should be pre entered unless changed."*

I had treated all twenty-one figures as one kind of thing. They are two, and the line between
them is not about trust — it is about what sort of number each one is:

| | what it is | on the form |
|---|---|---|
| the 7 **divisors** — matte, gloss, silver, thermal, hybrid UV, varnish, full UV | how the process converts a sheet's AREA into money: `25″ × 36″ ÷ 175`. It comes from the machine and the material, and a supplier changing a price does not move it | **prefilled**, and typed over when a job differs |
| the 14 **rupee rates** — printing ×2, plates ×3, die cutting, spot UV ×2, foiling ×2, embossing ×2, pasting ×2 | what the factory charges or pays THIS MONTH. Exactly the figures that drift, and the ones never checked against a bill | **blank**; typing one is how it gets confirmed |

Asking somebody to retype `175` on every costing is asking them to re-derive a constant, and
the predictable result is a typo in a figure nobody was thinking about — which is a worse
failure than the one DD10 set out to prevent, because at least an unconfirmed price is reported
as unconfirmed.

**`foilingAreaFactor` is NOT prefilled**, and it is the one a reader will expect to find in the
set: `foiled L × W × 2.5` is dimensionally a divisor's twin. It is out because the rulebook says
its basis is confirmed per job — put to him as the one judgement call in the split, and confirmed
on 5 Dec 2026 ("Yes keep both"). One line to move if a job ever shows that reading to be wrong.

**Prefilled is not fixed.** The box is an ordinary editable box, what is in it at submit lands in
that sheet's own snapshot like any other rate, and a typed value always wins over the master when
the sheet is reopened — otherwise a divisor somebody had deliberately changed would quietly
revert to standard on the next edit.

**The rates are now saved on edit, which reverses what I wrote three hours earlier.** When they
came from the master, refreshing them on edit would have silently re-priced a job at today's
figures, so the snapshot was deliberately left alone. Now they are boxes the person is looking
at, and leaving them alone would mean a rate they just corrected had no effect. The property
that matters is unchanged: a correction affects **that sheet and no other**.

**The cost.** A repeat job means retyping six or seven rates. That is the friction he accepted
with "for now", and the right fix is the copy-an-old-costing feature already in `BACKLOG.md` —
which must copy the rates and **must not** copy the paper rate, the die charge or the freight.

*See [DD11](#dd11--a-screen-can-be-built-and-not-yet-released-and-the-nav-has-to-know): the
costing screens were held back from the sidebar for part of 5 Dec 2026, until 0053 was promoted.*

## DD11 — a screen can be built and not yet released, and the nav has to know

*5 Dec 2026, minutes after section DD was pushed to `main`.*

Costing was committed with `"costing"` in `BUILT`, and `main` deploys. 0053 was applied on the
dev branch only, so for a few minutes the production sidebar offered OWNER, ACCOUNTS and ADMIN a
Costing link into a database with no `costing_sheet` — where, as the comment in `health/route.ts`
already said in so many words, the first page load throws.

Nothing was damaged. The page fails on its first read, so there was no write, no partial row and
no bad figure; the exposure was a broken screen in front of the three people who most need to
trust the system. Asked which way to close it, Utkarsh chose to **hide the link** rather than
promote, which is the right call twice over: promotion is his word for a phase, and neither of us
has yet looked at a single costing screen with our eyes.

**The mistake was in `BUILT`'s definition, not in forgetting to update it.** It read "screens
that exist right now", and every test pinned it to the filesystem — an entry is built exactly
when its `page.tsx` exists. That rule is why the store never shipped a live route with a dead
link again, and it is also quietly wrong: a page's existence is a fact about the repository,
while reaching it is a fact about **the database this code is talking to**. Those two agree on
every screen built before a migration gap opened between dev and production, which is why it
took until section DD to notice.

So `BUILT` keeps its filesystem rule and gains one named exception, `AWAITING_MIGRATION`:

- a member must have a nav entry and a page on disk — otherwise it is simply not built and
  belongs in neither set;
- a member must NOT be in `BUILT`;
- the commit that promotes its migration moves it into `BUILT` and deletes it from here.

All three are tested, because the failure this set invites is the opposite of the one it fixes: a
resource left held back after its migration is promoted is a finished screen nobody can reach
from the sidebar, and nothing else in the suite would say a word about it.

**The sidebar says which kind of inert it is.** An unbuilt entry has always rendered as a dimmed
`<span>` with no link — the right behaviour, reused here unchanged — but its tooltip read "Built
in Phase 7", which for a held-back entry is a lie to the one person who hovers it wondering where
Costing went. Held back now reads *"Ready, waiting to be released on this database."*

**What this does not fix.** A typed `/costing` URL still reaches the page on production and still
throws. Hiding the link is the right half of the fix; promoting 0053 is the whole one. What makes
the half acceptable in the meantime is that the failure is a read on the first query — there is
no state for it to leave behind.

**The lesson, stated so the next module gets it for free:** a commit that adds a screen and a
migration has **two** release steps, and pushing the code is only the first. Until the migration
is promoted, the screen is held back. The cost of remembering that is one line in a set; the cost
of forgetting it is a 500 on a live screen.

### How it actually ended, the same afternoon

The hold-back was committed and not yet pushed when Utkarsh hit the error himself and asked which
way to close it. He chose **promote**, which made the hold-back moot within the hour — so the set
above was written, used once, and emptied on the same day. It stays anyway, and the round trip is
pinned by a test, because the gap it covers is structural: every module whose first commit carries
a migration opens it again.

**What promotion was gated on, and what the gate actually said.** The brief wants the section 4
acceptance checks against a production snapshot, and `scripts/rehearse-migrations.ts` is that
check — it applies the batch to the real production database inside one transaction, compares, and
always rolls back. On 5 Dec 2026 against `ep-wispy-dawn`, with 0053 the only pending migration:

- all 13 existing views returned identical rows before and after, on the columns they already had;
- not one existing row was written and **not one audit row** appeared — 5,968 before, 5,968 after,
  newest audit timestamp unmoved;
- the batch added 52 columns, 11 constraints, 5 enums, 2 partial unique indexes, 1 trigger and the
  21 settings, and nothing else;
- the down file restored the schema **exactly** — 793 columns, 533 constraints, 156 indexes, 26
  functions, 41 triggers, 13 views, 33 enums, 9 settings, all identical;
- and the views read the same again after the down.

Then 0053 was applied for real and `/api/health` answered `ok: true`, `upToDate: true`.

**The order of events is worth keeping, because it is the wrong order.** The rehearsal that
qualified this migration ran AFTER the code was already live and 500ing, not before. It passed,
and the promotion was clean, and none of that makes the sequence correct: the acceptance check is
cheap, it runs against production without touching it, and running it before the push would have
made the whole incident visible as a missing migration rather than as a broken screen. It takes
about three seconds. Run it first.

## DD12 — two sizes, and one kind of special plate

*Utkarsh, 5 Dec 2026, hours after costing went live: "Metallic/UV/LED is the same thing. And add
an option for job size as well. (Lamination, Hybrid UV, Spot UV will take that size only)."*

### The plate categories were always one thing

0053 carried three plate categories — normal, metallic, UV — and three rates, and gave metallic
and UV **₹350 each**. The rulebook had been saying they were the same process without noticing,
and the only thing the split bought was the chance to put six colours in two boxes and read the
sheet as though two different things had happened. So `colours_metallic` and `colours_uv` become
one count, and the two settings become `costing_plating_metallic_uv`.

**Printing type is untouched**, and that is not an oversight. 'Normal' and 'LED/UV' stay two
values and the form keeps asking, because a job can be LED/UV printed whatever its plates are and
₹1,000 against ₹3,000 per 1,000 sheets is far too large a gap to infer from a colour count.

### Two sizes where there was one

0053 stored only the paper sheet, and the form said so in as many words — *"Sheet size is the
PAPER sheet, not the carton"* — because there was no carton size to offer. Now there is, and they
are different facts: paper is bought and printed by the sheet, a coating is charged on the piece.

| head | costs on |
|---|---|
| paper | the **sheet** (× gsm ÷ 3100), unchanged |
| lamination, varnish, hybrid UV, full UV | the **job** (÷ divisor, × costing sheets) |
| spot UV | **neither** — flat ₹1.25 a sheet |
| foiling | its own foiled area, as before |

**Three things were asked rather than inferred, and all three could have gone the other way.**

1. **Spot UV.** He named it, but it has never been an area formula — it is ₹1.25 a sheet, and
   ₹1.25 cannot be converted into a divisor. Asked whether it should become one, he kept it flat.
   So a spot-UV job records and prints the carton size and does not cost on it.
2. **The quantity.** The area moved to the job; the multiplier stayed **sheets**, on his word.
   This is the big one: on a 4-up job, `× pieces` would be four times `× sheets`. It means a
   coating line reads "job 10″ × 8″ ÷ 300 = ₹0.27 a sheet × 5,000", which looks dimensionally
   odd written out and is what the factory charges.
3. **Varnish and full UV**, which he had not named. They are the same kind of coating as the
   three he did, so leaving them on the sheet would have put two formulas on one screen dividing
   two different areas. Asked, he moved them too. Paper is now the only head left on the sheet.

**Nullable, and not required by any constraint.** A job with no coating never needs a carton
size, and a draft saved half-filled must still save. The requirement bites in the engine, which
refuses to cost a coating while the size is absent — the same mechanism that has always refused to
cost paper with no paper rate.

**What IS constrained is both-or-neither**, in the database and in the form. One dimension typed
reads to the engine as no size at all, so every coating would go uncosted while the box that *is*
filled in makes the screen look answered. That is the quiet kind of wrong.

**The new failure mode, and the test that pins it.** Before this, every coating divided a size
that was always present, so none could be absent. Now one can — and a coating costed on a missing
size would come out at **₹0.00 and read as a confirmed answer**, which is the single thing this
engine exists to refuse. Hence `requireJobArea()`, which asks **once** however many coatings want
it: four identical lines is a list people stop reading, and then they stop reading the one that
mattered.

### Why this was cheap, and why it was checked first

One costing sheet existed, a Draft, with zero in both colour columns, and nothing had ever been
Approved — so no quotation number had been issued and no figure a customer had seen depended on
either change. Counted on both branches before the migration was written, not assumed.

**The merge is not fully reversible and 0054's down file says so.** Splitting a merged count back
into metallic and UV is impossible; the down puts the whole count in metallic, which is exact for
every row that existed and a guess for anything typed after. The plate *cost* survives the round
trip even where the category does not, because 0053 priced both at ₹350.

**0053 was not rewritten.** Its header still describes the coatings as costing on the sheet, which
is what 0053 did. An applied migration is a record of what happened, not a description of the
current schema — and editing one changes its hash, which on a migration now applied to production
would mean rolling back and re-applying on two databases to correct a comment. 0054 carries the
new table.

### The lesson from DD11, applied this time

A commit that adds a screen and a migration has two release steps. 0054 is worse than 0053 in one
respect: it is **breaking in both directions**. Old code selects `colours_metallic`, which 0054
drops; new code selects `colours_metallic_uv`, which does not exist until 0054 runs. There is no
window where either half works alone, so the code and the migration have to land together — and
`/api/health` now carries an expectation that fails loudly if they ever do not.

## DD13 — the form asks about the job, not about the rulebook

*Utkarsh, 5 Dec 2026: "Make it a bit easier to use, like less complicated."*

He is right, and the number says so. The costing form rendered **all twenty-one rate boxes on
every costing**, whatever the job was. A plain four-colour printed carton — no coating, no foil,
no die, no pasting — faced seventeen boxes it would never use, each with a sentence underneath
about an unverified figure from the rulebook. That is not a form somebody reads. It is a form
somebody scrolls past, and the one box that mattered got scrolled past with it.

Which is worth saying plainly, because the twenty-one boxes came from DD10 and DD10 was right:
every price is typed on the costing that uses it. The mistake was not asking for the rates. It
was asking for all of them at once, on a form that already knew which processes the job had.

**Tick the process, its rate appears beside it.** Nothing else changed — not the arithmetic, not
a rate, not a column.

| what is on screen | before | after, plain printed job | after, laminated and die-cut carton |
|---|---|---|---|
| rate boxes | 21 | 2 | 5 |

The rules, each one a question the engine was going to ask anyway:

- **lamination** shows the ONE divisor its finish uses, not all four
- **varnish, hybrid UV, full UV, spot UV** show their rate when ticked
- **printing** shows the rate for the type chosen, and a plate rate only for a colour category
  the job has a count in
- **foiling** hides its four measurement boxes and both rates until the job is foiled
- **die cutting** and **embossing** likewise, and the polymer count with them
- **pasting** shows the side rate for Side, the lock rate for Lock, the manual charge for Manual
- **the spot UV frame question** appears only on a spot-UV job

**NOTHING IS REMOVED, and that distinction is the whole design.** Every rate is one tick away,
and the tick is the question that decides whether the rate matters. This is the non-negotiable
about hiding rather than dropping, applied to a form rather than a module.

**Both printing rates used to show at once on purpose** — the comment said so: the type can be
changed after the rates are typed, and asking again would be worse. That reasoning only held
while the form could not react. Now the box follows the type as it changes, which is better than
keeping both on screen forever.

**The state is a mirror, and only drives what is on screen.** The inputs keep their
`defaultValue` and the form still posts in one piece; `useState` tracks the selects and
checkboxes purely to decide what renders. A mirror can drift from the thing it reflects, and what
makes that safe here is that **nothing is derived from it** — not a submitted value, not an
amount. The engine recomputes everything from the posted form, as it always has.

**A hidden box posts nothing, which is the behaviour we want.** A rate for a process the job does
not use should not be in that sheet's snapshot. Checked rather than assumed: `colourCount` reads
an absent box as 0, `triState` reads it as "nobody has said", and a charge field reads it as
unconfirmed — so hiding them changes no parse. Untick a process on an existing costing and its
rate leaves the snapshot, which is correct: the sheet no longer uses it.

**One line of explanation, said once at the top**, because the failure mode of a form that
shrinks is somebody hunting for the foiling rate on a job that is not foiled.

**What this does NOT fix.** The form is still long — the job, paper and quantity, printing,
surface, foiling, die, pasting, charges, margin, notes. Shortening it further means deciding
which questions a costing can be taken without, and that is a conversation about the rulebook
rather than about layout.

## DD14 — the sheet is cut into parts, and DD12 was wrong

*Utkarsh, 5 Dec 2026, after 0054 was already live: "Whatever it is so, just saying, that the paper
size comes big suppose 25x36, it gets divided into parts according to job size. And that part has
number of Ups per piece. Did you get it"*

He was telling me how the factory works, not asking for a feature, and it exposed a wrong model
that I had already deployed. **DD12 is superseded.**

### Three sizes, not two

| | | drives |
|---|---|---|
| the **sheet** | 25″ × 36″, as bought | **paper, and nothing else** |
| the **part** | cut from the sheet for this job, say 12.5″ × 18″. Runs on the press | printing, all four coatings, spot UV, die cutting, embossing, side pasting |
| the **carton** | 10″ × 8″, what was ordered | the quotation's specification. Costed on by **nothing** |

And the quantities chain from it: `sheets` is what paper is bought by and where the 3,300 rounding
slab applies; `parts = sheets × partsPerSheet` is what the press runs; `pieces = parts × ups` is
what is delivered.

**Ups is per PART.** That is the half of his sentence that costs money. The old code read ups as
pieces per sheet, so a 25 × 36 cut four ways with 2 ups to a part came out at two cartons a sheet
instead of eight — a factor of four, landing on lock pasting and on cost per piece.

### What was wrong in production, and for how long

Between 0054 going live and this, printing, die cutting, embossing and side pasting all multiplied
**full sheets**. On a job whose sheet is cut four ways they were a **quarter** of the true figure.
The four coatings divided the carton's area instead of the part's. **Nothing had been approved and
no quotation number had been issued**, so no customer saw any of it — checked on the production
database, not assumed.

### Parts per sheet is 1 by default, and that is what makes it safe

One part to a sheet is the identity: `parts === sheets`, and every figure in the engine is what it
was. So the draft row that predates 0055 keeps costing exactly as it did, and — more usefully —
the rulebook's own worked examples, which assume the job runs on the whole sheet, are *still the
tests of the arithmetic*. `PART_AS_SHEET` in the engine tests is not a contrivance to keep old
numbers green; it is the identity case, and that ₹25,600 of silver lamination falls out of it
unchanged is the evidence DD14 did not break anything.

There is a pleasing check in the other direction too: the 28 × 40 sheet cut four ways into 14 × 20
parts laminates at ₹25,600 as well — four parts of a quarter the area cost what one whole sheet
costs. The arithmetic is self-consistent, which it would not be if the quantity and the area had
moved independently.

### It is typed, not calculated

`floor(25 ÷ 12.5) × floor(36 ÷ 18)` is 4 and would be right surprisingly often. It ignores grain
direction and gripper margin, so it is confidently wrong on exactly the jobs where the answer is
not obvious — and a confidently wrong number is the only kind of costing error that reaches a
customer. Offered the choice, Utkarsh picked a typed box.

### A worse bug found on the way: DD12's job size never reached the database

The row builder in `actions.ts` lists every column by hand, and 0054 never added its two lines. So
the job size box I shipped that morning wrote **NULL every time** and did nothing at all.

Nothing caught it, and the reasons are worth keeping:

- **tsc cannot.** An absent column in a Drizzle insert is a legal partial insert, not a type error.
- **No test went from a parsed form to a stored row and back.** The form tests stop at the parse,
  the engine tests start from a typed input, and the two never met.

So `tests/costing-roles.test.ts` now has *"every size the form offers survives the round trip"* —
it inserts a costing with all six measurements, asserts each column holds what was typed, asserts
`toInput` hands them to the engine, and asserts the database refuses half a size and zero parts.
The measurement list is spelled out, so adding a box to the form without wiring it through fails
there.

**The lesson is about where I stopped checking.** Both DD12 bugs — the wrong model and the dead
column — would have been caught by one person taking one costing and looking at the result. I had
written "nobody has looked at this" at the end of every message that day and then kept building on
top of it anyway. A green suite is evidence about the code I wrote, not about the model being
right, and 953 tests said nothing about either failure.

---

## DD15 — Somebody looked at a costing, and the engine was right about the thing it was accused of

**5 Dec 2026.** The first costing anybody read on screen was audited line by line against the
rulebook and came back with four findings, under the heading *"the application is mixing up sheets,
parts, ups and finished pieces… this is not just a display issue; it is affecting the actual
costing."* The job: a 25″ × 30″ sheet at 380 gsm, cut into two 25″ × 15″ parts, one carton to a
part, 1,100 sheets, four normal plates, gloss lamination, lock pasting.

Every line on that screen reconstructs exactly from the stored row. Here is what each finding
turned out to be.

### Printing at ₹4,400 and die cutting at ₹1,320 — real, and not the engine

Both were right by a factor of two, and the factor came from the **rates typed on that costing**:
₹2,000 per 1,000 for printing and ₹600 for die cutting, against master figures of ₹1,000 and ₹300.
`RULEBOOK_RATES` already held 1000 and 300, migration 0053 already seeded `'1000'` and `'300'`, and
the box on the form already said *"The rulebook says 1,000 — unverified. Type what applies."* The
engine used what it was given, faithfully, and the costing came out ₹2,860 heavy.

So nothing in the arithmetic needed changing — but the audit is right that this must not be
invisible. **Typing a rate is still the act of confirming it (DD10); what was missing is that
afterwards a confirmed figure and a slipped finger looked identical.** Now `rateDeviations()`
compares a sheet's frozen rates against the master figures as of now, and anything more than 25%
away is named on the sheet and warned about live under the box on the form.

It **warns and never blocks**, at Utkarsh's instruction. A job genuinely priced at double has to be
typeable without asking anybody's permission, so a deviation has no bearing on whether a costing is
final or can be approved. The 25% is a judgement, not a measured figure: it clears a job priced a
little differently (₹1,200 against ₹1,000) and catches the mistakes that cost money — a doubling, a
halving, a dropped or extra zero. **When somebody has measured how far real JSS rates spread from
the standard, `RATE_DEVIATION` is the one number to change.**

### "1 UP vs 2 UP" — the display, not the calculation

The specification read **"1 up · 2,200 from the costing quantity"** on a job of 1,100 sheets, and
1 × 1,100 is not 2,200, so the audit read it as the engine contradicting itself. It was not: pieces
are parts × ups and 1,100 × 2 × 1 = 2,200. **The × 2 parts was missing from the string.** Lock
pasting was worse — it printed its own working as `(1,100 sheets × 1 ups)` beside 2,200 pieces, so
the one line on the sheet that shows its own derivation showed one that does not produce its own
number.

Both now spell out the whole chain: `1,100 sheets × 2 parts × 1 ups = 2,200 pieces`. The rates
inside a basis string are grouped too (`₹2,000 per 1,000`, which used to read `₹2000`).

**This is the finding that matters most, and it is not a cosmetic one.** The basis column is the
entire reason this screen exists — a costing is an argument about money that somebody disputes six
months later with a calculator — and a breakdown whose arithmetic does not close is worth less than
no breakdown, because it spends the reader's trust before they get to the total.

### "Keep gross and good pieces separate" — already built, and the screen hid it

`costingPieces` (2,200, what ran) and `goodFinishedQty` (2,000, what came out) are separate
columns; lock pasting bills the gross and cost per piece divides by the good and says *"over 2,000
good pieces"*. Nothing to change. The audit could not tell from the screen, for the same reason as
above.

### Printing and die cutting on parts, not sheets — asked, and DD14 stands

The audit's own prescription was *"never multiply printing charges by parts or ups"* — printing and
die cutting on the 1,100 costing sheets, not the 2,200 parts. That reverses DD14, which was
Utkarsh's own correction that morning, so it was put back to him rather than acted on: **does the
press run the whole sheet once, or each part separately?** His answer, 5 Dec 2026: *"Parts — the
press runs parts."* On this job the two models differ by ₹1,430.

Worth recording that **lamination cannot settle this and looked like it could.** 25 × 15 × 2 parts
and 25 × 30 × 1 sheet are the same area by construction, so an area-based head gives the identical
figure either way. Only the per-1,000 heads — printing, die cutting, embossing, side pasting —
distinguish the two models at all.

### Two things fixed that the audit's last point was pointing at

*"Incomplete or unconfirmed inputs should never produce an apparently approved costing"*:

- **A cleared rate came back.** `entered ?? (prefill ? suggestion : undefined)` could not tell
  "never typed" from "deliberately cleared", and clearing a divisor is the only way to say nobody
  has priced this yet. So a costing left not-final waiting on the laminator's figure showed the
  standard number again on reopen, and the next save wrote it in. A new costing prefills; a saved
  one now shows exactly what it holds.
- **Approving could spend two quotation numbers.** The status check sat outside the transaction that
  allocates QT, and the update inside was unconditional, so a double click allocated twice and the
  second overwrote the first — a permanent gap in the series, possibly against a quotation already
  printed. The row is now locked `FOR UPDATE` and the status re-read inside, before the counter
  moves.

Nothing had been approved and no quotation existed, so none of this reached a customer.

### What this says about how the module was verified

Three wrong things shipped on 4–5 December under a green suite, and **every one of them was found
by a person reading a costing sheet, not by a test.** 965 tests passed on the lock-pasting line
that claimed 1,100 × 1 = 2,200, because no test had ever asserted a basis string. The regression
block in `tests/costing-engine.test.ts` is now built on this exact job — the first real one — and
asserts the working as well as the amount.

`tests/costing-guards.test.ts` is new and reads source text rather than behaviour, which is weaker
on purpose and says so: a cross-transaction race cannot be observed from inside the single
rolled-back transaction every other test runs in, and the form's prefill rule lives in a React
component with no renderer wired up. Both bugs were ordering mistakes with no type error and no
failing test, so a brittle guard that fails loudly beats nothing.

---

## DD16 — It is the quantity being quoted

**6 Dec 2026.** *"it's the quantity being quoted."*

The field was called `good_finished_qty` and the whole module described it as **what actually came
out good** — the engine divided by it rather than by sheets × ups precisely so that spoilage landed
on the cost per piece, and the rulebook's own example quotes 15,200 against 16,000 theoretical.
Then approval was made to require it, because cost per piece and the quotation's rate per piece
both depend on it.

**Those two cannot both be true.** Approval is the act that issues the quotation, and a quotation
is priced before a sheet is printed. So every quotation forced somebody to type a number for good
output that did not exist yet — and on the first costing anybody read, that number was 2,000
against 2,200 gross, which reads like a measured 9% spoilage and was a guess. The arithmetic was
never wrong; the word on the form was, and a guess under a label saying "measured" is worse than a
blank.

Asked which it was, Utkarsh answered that it is the quantity being quoted — which it had been all
along: it is what the customer is buying, it is what the per-piece rate divides by, and it is a
figure the person taking the enquiry knows on the day.

### What changed

- **Migration 0056 renames the column** `good_finished_qty` → `quoted_qty`. Postgres rewrote the
  CHECK expression in `costing_sheet_counts_positive` to follow it; verified on dev, and the
  constraint keeps its name because it was never column-specific.
- **It moved from `unresolved` to `missing`.** The two lists mean different things — `missing` is
  an input the rulebook says to ask for, `unresolved` is a head that applies but has no confirmed
  amount. A quantity to quote is an input. It only sat in the other list while the field claimed to
  be a measurement.
- **Every label says it**: *"Quantity being quoted"* on the form, *"Quantity quoted"* on the sheet,
  cost per piece now reads *"over 2,000 pieces quoted"* rather than *"good pieces"*.
- **A health expectation of its own**, because a rename is the one shape of migration that breaks
  in BOTH directions and so has no safe deploy order (below).

### Why rename the column rather than redescribe it

A column called `good_finished_qty` that means the quoted quantity is the same class of fault as
DD12's dead job-size column and DD14's ups-per-sheet: **a name that quietly disagrees with the
arithmetic, found by a person reading a screen and not by any test.** Both of those cost real
money. A rename is also the most reversible migration there is — no data moves, and the down file
is exact rather than a reconstruction, which is rare in this project.

And the name is wanted: **the actual good output is a column worth having**, and it has to be able
to be called this when it arrives. It is not a costing field — a costing is taken before the job
exists — so it belongs with the job card and dispatch. Written up in BACKLOG.

### A rename has no safe deploy order, and that is worth stating plainly

Every other migration here has been safe to apply before the code that needs it: an added column
is ignored by old code. A rename is not. Migrate first and the live site's old code selects
`good_finished_qty`, which is gone. Push first and the new code selects `quoted_qty`, which does
not exist yet. **Either way the costing screens 500 for the length of the gap.**

For this change the gap is the minute or two between the migration and Vercel finishing a deploy,
and it falls on screens only Utkarsh has used — nothing is approved and no quotation exists. That
is proportionate, and it is his call rather than mine, so neither half was done here. The
alternative, if a window is ever unacceptable: add the new column and backfill, deploy code that
reads the new one, then drop the old one in a third step. Three deploys to avoid two minutes.

The health route now names which side the database is on, so if the window goes wrong the answer
is one line of JSON rather than a digest in a Vercel log.

## P10 — a narrower list is not a narrower store

Utkarsh, on the Receive material screen: the item name is so long that the Bundles × sheets
boxes get hidden, and the picker should show only the papers. Then, on the Paper screen: the
dashboard should show only the paper that is actually available.

Three decisions came out of it, and one of them is a refusal.

**The line stopped being a table.** The Lines grid asked for 18rem of Material, then 10rem of
For job and 10rem of Remarks, inside an `overflow-x-auto`. The longest paper name in the store
runs to 48 characters — `Pvc Silver Metallised 20X30 120Gsm Release paper` — so the row was
always wider than the page and the two numeric columns sat off the right-hand edge. The store
was typing bundle counts into boxes it could not see, on the screen it uses most.

The material cell now truncates rather than forcing the row wide, and below `md` the line is not
a row at all: every field gets its label and its own line. A seven-field row cannot be read on a
phone by any arrangement of column widths, and the store works on a phone. Every input kept its
`name`, so the action and the validation did not change.

**The picker scopes what is LISTED and nothing else.** Asked for papers only, the honest answer
was no, with the store's own history as the argument: of the 1,295 batches ever received,
**656 are not paper** — ink 196, chemical 155, miscellaneous 93, adhesive 78, lamination 57,
coating 55, powder and ceta 22. There is one GRN form in the system. A picker that genuinely
removed those rows would make more than half of all receiving impossible, to tidy a list.

So `MaterialPicker` takes an optional `scope`: it OPENS on paper (218 rows rather than 409), with
a Paper / All materials toggle carrying both counts, and **typing searches the whole store
regardless**. Matches outside the scope appear below the others under a heading that says they
are outside it, each carrying its category. Typing "nova nol" on the paper-scoped picker finds
the chemical, not an empty list. Utkarsh asked for exactly this when he said it should "show
suggestions as well while typing".

The invariant worth naming: the scope is applied to `matches`, AFTER the search, never before it.
Filtering first is the version of this change that quietly breaks ink receiving, and
`tests/materials-availability.test.ts` fails if the order is swapped.

**The paper screen defaults to what is there, and keeps what is not one tap away.** 218 active
papers, 113 with stock, 105 at zero — so almost half the grid was empty racks. `/paper` now opens
on in-stock, with an Out of stock chip showing its count, composing with the type tabs and the
search box.

What was NOT done is hide the zero rows outright. `/paper` is the only screen in the system that
says a paper needs ordering: the grid sorts `needs_reorder` first and the line above it counts
them, and there is no material-purchasing screen anywhere else — `/purchase-orders` is the
customer PO module. A paper at zero is precisely the one somebody has to buy. Hidden behind a
filter nobody knows is on, the screen would be at its least useful exactly when it mattered.

For the same reason **"N below reorder level" counts both halves.** Counted off the visible half
it would have read "4 below reorder level" above a screen hiding eleven more, and the hidden ones
are the likeliest to be below their level, being the ones at zero. `countAvailability` therefore
takes no availability filter, by design.

**Zero is a number, not an absence.** The question behind all of this was whether a paper at zero
was being filtered out somewhere. It was not: nothing in this path has ever filtered on stock, and
`v_material_stock` LEFT JOINs the batch figures and coalesces them, so a paper nobody has ever
received is a row saying 0. That is now a test rather than a reading of the SQL — including the
case where stock reached zero by being issued away, which must not be treated differently from
never having arrived, because the store does not treat them differently. If that view ever became
an inner join, every never-received paper would disappear from the receive picker: the one screen
where it is needed, because receiving is how it stops being zero.

`listStock` defaults to every row, so `/materials` and every other caller behave as before. The
issue, adjust and design pickers pass no scope and are unchanged.

---

## P11 — a probe that asks the data cannot answer about the schema

8 Dec 2026. Fixing the backlog item recorded two days earlier, found while confirming migration
0056 had reached production.

`checkSchema()` decided every expectation the same way: run the query, met if at least one row
came back. Right for the catalogue queries most of the list is written as, and wrong for three of
them. `select "quoted_qty" from costing_sheet limit 1` conflates two answers that have nothing to
do with each other — **the column is not there**, which throws, and that is the case the list
exists to catch; and **the table has no rows yet**, which succeeds and returns nothing, and says
nothing at all about the schema.

So on any database with no costings, `/api/health` answered `upToDate: false` and named three
migrations with a hint to run `npm run db:migrate` — against a database that was already fully
migrated. The same class of fault as the stale list the comment at the top of
`SCHEMA_EXPECTATIONS` was written about, inverted: not a confident all-clear on a database that is
behind, but a confident alarm on one that is fine. It was not firing on production only because
the audited draft happens to sit on `costing_sheet`; it was firing on the dev branch the whole
time, and a fresh database is the first place anybody would meet it.

**The fix is to stop asking the data.** Those three probes are now
`select "col" from costing_sheet where false` and carry `expect: "selectable"`, a third value
beside `present` and `absent`. Postgres resolves column names before it executes anything, so a
missing column still throws while a present one returns zero rows and no opinion — the probe tests
exactly what the deployed code does, a real select of real quoted identifiers, and needs no data
to exist. `checkSchema` reads a `selectable` expectation as met by having got that far, and
deliberately does not look at the row count.

The two expectations that genuinely mean "there is at least one row of this" — the costing rate
settings, the BINDING option, the three finishing stages — keep `present`, which now says what it
means rather than being the one reading available.

**The list moved out of the route, to `src/db/schema-expectations.ts`.** Not tidying: a Next.js
route file cannot export anything a test can reach, and a list that has now been wrong twice in
two opposite directions has to be testable. `checkSchema` also takes an optional runner, which is
the seam the tests use.

`tests/health-schema.test.ts` proves four things, and four of its five tests fail against the code
as it stood this morning:

- `checkSchema()` returns nothing against the dev branch, which is fully migrated and has no
  costing rows. That is the false alarm itself, as a test.
- Against an empty `costing_sheet` — created in a scratch schema and put in front of the real one
  with `set local search_path`, inside the usual rolled-back transaction — nothing is reported.
- Against one built without `quoted_qty`, **exactly** `0056_costing_quoted_qty` is reported. A
  data-independent check that had quietly stopped checking would pass the test above and fail this
  one.
- No probe in the list uses `limit 1`, so the shape that caused this cannot come back unnoticed.

Each probe runs in its own savepoint in the tests, because one transaction does not behave like
the pool: in production a probe that throws is local to its connection, while inside a transaction
the first error aborts everything after it and one missing column would read as thirty-six.

What this does **not** fix is the failure the header comment warns about — a list that stops being
extended. No test can catch that; only the habit. The first test above at least proves every entry
currently in it is satisfiable by a database that is migrated.

---

## P12 — a dashboard that looks like a system, and still refuses to invent a number

8 Dec 2026. Utkarsh brought in two screenshots of ECERP, a packaged manufacturing ERP, and asked
for "a dashboard and system like this", then "these type of panels … make it look like a proper
system". **Not for production: built on the `dashboard-redesign` branch to be looked at first.**

### What was copied, and what was not

The screenshot's numbers are a product shot — 1,248 job orders, 96.8% OTD, +12.6% on everything.
The layout was worth taking. The figures were not, and the rule the dashboard was built on holds:
**every tile is either real or honestly empty.** Three things in that picture have no data behind
them here, and all three were left out or replaced rather than filled with something plausible.

**No target line on the output chart.** Theirs draws one above the bars. Nothing in this system
records a target for anything, so that line could only come from a number somebody made up — and
it would be the single most believable thing on the screen. The bars are actuals: pieces on
issued challans, six months, current month drawn lighter because on the 8th it is eight days
against thirty. When targets are typed in, `OutputBars` is where the line goes.

**No product-wise donut.** Theirs splits output by Carton Box / Label / Corrugated. No product
type exists on `design` or `po_item` — `print_type` is there and empty — so the slice names would
have had to be invented too. Adding the field is in BACKLOG; it needs a migration, a form and
somebody backfilling every design before the chart means anything.

**No percentages on store consumption.** Theirs reads "Paper 54.2%", which can only be arrived at
by adding sheets to kilos to litres. Computed honestly against this store the answer is **99.6%
paper** — true, and worthless, because a sheet is a small thing and there are a great many of
them. So `materialConsumption` returns each category in its OWN units and the bars are scaled
against the largest row. The panel compares sizes and never claims they are shares of one total.

### The order book, which is the donut that survived

`po_item.status` is Open / Closed / Cancelled (B5) — it answers "is anything still owed" and
nothing about where the work is. Split on it alone, a job halfway through printing sits in the
same slice as one nobody has looked at. So `orderSplit` cuts the open half again on
`stage.is_process`, the same flag `workloadCounts` uses: **delivered / in production / not
started / cancelled**. A slice with no rows is not drawn and not listed — "Cancelled 0%" invites
the reader to wonder what they are missing.

`delivered` is Closed, not `dispatched_qty > 0`. An item that went out short is still owed.

### The sidebar: one column, collapsible, and the selected row lifted

**A two-level rail was built first and thrown away.** The screenshot's rail holds ten modules,
icon above label, because submenus hang off them; this system has twenty screens, which stacked
that way come to about 1,300 pixels. So it became a dark 76px rail of the eight groups plus a
second column for the screens of the one you were in. Utkarsh looked at it and said the side
panel was fine as it was — make it nicer, make it collapsible, and lift the selected tab. He was
right: the rail cost a click to reach any screen outside the current module, in a factory where
people go from Item Tracker to Materials and back all day. One column, polished, is the answer.

What the polish actually is:

- **The selected row is LIFTED, not tinted.** `bg-background` with `shadow-sm` and a hairline
  ring, so it reads as a card standing above a recessed column. The active row is the one state
  on this screen that has to be findable without reading anything, and a second shade of grey
  was not doing it.
- **Group headings carry their icon**, which is also what makes the collapsed state legible.
- **Collapsed is 60px of icons**, with the group headings becoming their icon beside a rule.
  Twenty icons in one undivided column is a list nobody can scan; the groups are the only thing
  that makes it readable at that width. Every row keeps its label as a `title`.
- **Sticky, full height.** It used to scroll away with the page, so on the dashboard — the
  longest screen in the system — you had to scroll back up to go anywhere.

**The collapsed state is a cookie, not localStorage,** and that is the whole reason the
component is split the way it is. The server layout reads the cookie and renders the sidebar
already narrow; localStorage cannot be read on the server, so it could only ever correct the
width after the paint. The name lives in its own plain module rather than in the `"use client"`
file — a server component importing a value from a client module gets a client reference proxy,
not the string, so `cookies().get(…)` looked up a name that did not exist and silently rendered
the sidebar open for somebody who had collapsed it.

**The toggle is in the header, not at the foot of the column.** It read better at the bottom and
sat exactly where Next's dev indicator floats: unclickable on every developer's screen and fine
on everybody else's, which is the worst way for a control to be broken.

Icons went onto all eight metric cards too, and **the accent follows the tone**: overdue red,
at-risk amber, on-time green, everything else house indigo. A tile whose number turns red gets a
red icon. Letting the two disagree would teach people that colour on this screen means nothing,
and cost us the one place it does.

The mobile drawer is unchanged and never collapses. A drawer is already a deliberate act, and an
icons-only drawer would be a puzzle on the screen with the least context.

### Demo data, and why it is labelled twice over

The dev branch held one purchase-order item and no dispatches, so every tile rendered a zero and
the screen could not be judged. `scripts/seed-demo-dashboard.ts` writes eight clients, 56 orders,
168 items and 117 challans across seven months.

**It is invented and says so in every row a person can read** — clients coded `DEMO-…` and named
"… (DEMO)", orders `DEMO/PO/…`, challans `DEMO/CH/…`, and "DEMO DATA — invented, not a real
item." on each item. `--undo` takes out exactly what it put in. It refuses any database but the
dev branch, which matters more than usual: the teardown has to switch off the append-only trigger
on `stage_event` for two statements (0001 calls raw DELETE a deliberate escape hatch for repair
work done outside the app — this is that, consciously).

**No figure on any screen fed by it means anything about JSS.**

### What was not built

A financial-year selector, because nothing filters by financial year and a selector that changes
nothing is the worst kind of chrome. A Quality module, which ECERP has and this system does not.
And Finance stays what it was — Busy is the book of record (brief rule 5), so the Accounts group
is Petty Cash plus three dimmed Phase 5 entries, exactly as before.

---

## P13 — on-time delivery, week by week, on a page nobody has to be sent

**8 Dec 2026.** Utkarsh: "And track on time delivery weekly and give reports weekly."

OTD already existed as one number on the dashboard — a rolling 30 days against the 30 before it.
That is the right shape for a headline and the wrong shape for steering: a rolling window never
closes, so there is no moment at which a week is finished and can be reviewed, and a bad fortnight
inside a good month is invisible. Weekly gives the factory a unit that ends.

### One source, or the two numbers will disagree

Everything on `/reports/weekly` reads `v_otd`, the same view behind the dashboard tile. Nothing on
the page decides whether a delivery was late; the view decides, once, under the IST rule from 0002.
A second definition written into a report module is how a Monday meeting ends up arguing about
which screen is right, and the honest answer would have been "neither, they measure different
things".

The consequence is inherited for free: items with no committed date are excluded (F8), because
there was no promise to miss, and cancelled items are excluded. Neither rule is restated in the
report, and the tests deliberately do not re-assert them.

### Monday to Sunday, by fulfilment date

A week is `date_trunc('week', …)`, which is ISO — Monday start. A delivery falls in the week of its
**fulfilment date**, the dispatch that completed the item, not the week it was ordered or promised.

### Decisions the data could not make for us

**It opens on the last complete week, not the running one.** A report headed "this week", read on
a Tuesday, is two days of data wearing the authority of seven, and it is the first figure anybody
looks at. The running week is still drawn — it is real — but it is the lighter bar, it is labelled
"still running", and it is not what the page opens on.

**A week with no deliveries shows a dash, not 0%.** Zero per cent is a claim that the factory
delivered late. Nothing delivered is a different fact and sometimes a more serious one. This is the
same rule the 30-day tile already follows.

**The bars are on a fixed 0–100 scale**, not scaled to the best week in the window. A relative
scale would redraw 61% as a full-height bar during a bad quarter, and a flat run of poor weeks
would read as success.

**No colour threshold.** A bar that turns green above some line requires somebody to set the line,
and nobody at JSS has. Same reason the output chart has no target line (P12). Every finished bar
is one colour.

**The misses are the point, not the percentage.** The page carries the list of items that missed —
client, quantity, committed date, delivered date, days late, worst first. "72%" tells a meeting the
week was poor; the list tells it which six jobs made it poor and whose they were, which is the
conversation the number exists to start.

### `reports_otd` is its own Resource

`reports` is the Phase 6 module and stays dimmed. This is one screen that exists now. They could not
share a Resource, because `BUILT` is keyed by Resource and `tests/nav-built.test.ts` pins membership
to whether the page is on disk — one built screen and one unbuilt one under one key cannot both be
answered correctly. Grants mirror `reports` exactly: ADMIN write, ACCOUNTS, OWNER and DATA_ENTRY_FULL
read. **PLANNER and ORDER_DESK cannot see it**, which follows `reports`.

I put it to Utkarsh that this may be wrong for a delivery report, since the planner is the person
whose week it describes. **8 Dec 2026, Utkarsh: "Nah, its okay, let them not open the weekly MIS."**
So the exclusion is deliberate, not inherited by accident: the weekly report is a management view,
and the people who run the floor get their work from the planning board and the item tracker, not
from a scorecard of themselves.

### Weekly reports are not sent anywhere

Utkarsh chose the page over an emailed digest, and it is the right order: there is no mail provider
in this project at all, and adding one means an account, an API key and a recipient list before a
single line of report code earns its keep. The scheduling half already exists — `vercel.json` runs
one cron — so when a provider is picked, the work is the provider and the sending, not the timing.
In BACKLOG.

---

## P14 — artwork approval is a history, not a field

**8 Dec 2026.** Utkarsh: "In the designs and job kitting section make it more efficient. Like for
Artwork Approval it should automatically calculate the time from when sent to approved, it should
have option of hold, reject as well."

A turnaround cannot be calculated from the columns that existed. `design` carried
`approval_status`, `approved_at` and `approved_by` — the end of the story and nothing of the
beginning. There was no send date anywhere, so "time from when sent to approved" had no first
term, and adding a `sent_at` column would have given one term that the second re-send overwrites.

### Two timestamps or a log

I put both to Utkarsh. Two columns are a smaller change and answer the question he asked, once.
They cannot answer it twice: artwork at JSS goes out, comes back with a correction, goes out again,
and the thing worth knowing after three rounds is not the last gap but all of them — how many
rounds this client takes, and which of them are the client's time rather than ours. **He chose the
log.** `design_approval_event`, one row per thing that happened: Sent, Approved, Rejected, On Hold,
Reopened.

### Append-only, like every other event in this system

The table takes the `forbid_mutation()` trigger from 0001, the same one behind `stage_event` and
`audit_log`. An approval history that can be edited after the fact is not a history; it is a
field with extra steps. Corrections are made by appending — Reopened, then a fresh Send.

Rejecting and holding **require a reason**, enforced by a CHECK rather than by the form, so the
rule survives a psql session and an import (F11). Approving does not: "yes" needs no explanation,
and a required box on the happy path gets fed a full stop.

### What a round is, and why two sends do not make two

`foldRounds` is pure, exported and tested without a database, because it holds the only piece of
reasoning anybody will argue about. A round opens on a Send and closes on the next decision. **Two
sends with no decision between them are one round**, timed from the last of them: artwork re-sent
because the first mail bounced did not give the client two chances to answer, and timing from the
first would bill us for our own mail server.

**A decision with no send before it gets no duration at all.** The 0057 backfill produces exactly
this — every design already approved, whose send date nobody ever recorded — and so does an
approval somebody enters without having pressed Send. It is a real decision and it appears in the
history; what it has no claim to is a number. The panel shows a dash, which is the honest answer,
and never a zero.

### The clock is three figures, and the screen names what it is measuring

Out with the client (or the last turnaround, once closed), the total across every round, and how
many times it has gone out. The status line says "Awaiting client" rather than "Pending" whenever
a round is open, because those are different facts and only one of them is somebody's to chase.

### The buttons depend on where it is

A design nobody has sent cannot be approved by a client, so the only button offered is Send. Once
it is out, the three answers appear. The alternative — six buttons always — is how somebody
approves artwork that was never sent, and then the history says a client answered a mail that was
never written.

### Hold is not Reject

Rejected means the artwork is wrong. On Hold means nobody has said. They were one state before
this, which is why "the client has gone quiet" and "the batch code sits over the fold" looked
identical on a screen. `On Hold` is a fourth value on `approval_status`; a Postgres enum value
cannot be removed, so the down file resets held designs to Pending and leaves the value behind —
recorded here so nobody is surprised by it later.

### A client component may not import a module that imports `@/db`

The panel died on "Invalid environment. DATABASE_URL: expected string, received undefined" the
first time it imported `foldRounds` from the server module. Split into `approval-types.ts` (pure)
and `approval.ts` (queries, re-exporting the pure half). **This is the second time this exact bug
has been built in this project** — the first was `sidebar-cookie.ts`. What a module imports is part
of its contract, not an implementation detail, and the rule is now written at the top of the pure
file.

### The submitter's name and value are not reliable here

One form with four `<Button type="submit" name="kind" value="…">` delivered an empty `kind` and the
action refused every decision. Whatever the cause in this React and Next version, a daily workflow
is not the place to find out: it is now one `<form>` per decision with the kind in a hidden input
and the reason in React state, which every browser that has ever existed sends correctly.

---

## P15 — job kitting stops being a whereabouts register and becomes a procurement one

**8 Dec 2026.** Utkarsh: "And in job kitting it should have when ordered, when received, rest i
think location and all should be removed. Reference from other systems."

The register was built to answer "where is the die". It now answers "is the die here yet".

`ordered_date` and `received_date`, both optional, with a CHECK that one cannot precede the other.
Both optional is the point: an old die in the racks was never ordered through anything, and a tool
on order has not arrived. Neither is missing data.

Neither date is tied to `status`. The obvious rule — a received tool is not "Ordered" — is wrong
the moment somebody fills the arrival date before changing the dropdown, which is the normal order
of events when both sit on one form (I6). The register would start refusing the save that records
good news.

### The list leads with what somebody has to chase

Sorted on `(ordered_date is not null and received_date is null) desc`, then oldest order first.
The first version sorted on the arrival date alone, which floated every die that has sat in the
rack since before the register existed — neither date, nothing outstanding — above the tools
somebody has to ring a vendor about. A chase list whose top is furniture is not a chase list.

### Six columns were dropped, and this is the exception to non-negotiable 7

Non-negotiable 7 says nothing is deleted: modules we stop using are hidden behind feature flags or
role permissions. **Utkarsh overrode it for these six**, and I asked twice before doing it.

Dropped: `location`, `size`, `colour`, `ink`, `pantone_no`, `replaces_tool_id`.

I put it to him that hiding and dropping give an identical screen, that the dev branch has no
tooling rows but production is not readable from here, and that dropping is the one of the two
that cannot be undone by editing a component. **His answer, in full: "Drop them for real."** The
migration header carries both confirmations, and the promotion step carries a `\copy` of the six
columns to a file before the drop runs — the down migration restores the structure, never the data.

**The replacement chain went with `replaces_tool_id`.** `replacementChain` walked a tool's
predecessors; there is nothing left to walk. The visited-set guard against a cycle is gone with it,
and the comment explaining why it existed is kept where the function was, so the next person to add
a self-reference reads it first.

### Dropping a column is a change to the health probe, and the probe caught it

`SCHEMA_EXPECTATIONS` (P11) held two entries about columns 0058 removes: `tooling.pantone_no` from
0018, and `tooling.location is nullable` from 0023. Both were written as "must be present", so the
moment the migration ran, `/api/health` would have reported a fully migrated database as two
migrations behind — a confident false alarm, which is the exact failure P11 was built to end.

The pantone entry is inverted to `expect: "absent"` rather than deleted, so a database that never
ran 0058 still says so. The 0023 entry is deleted outright and replaced by `tooling.location is
gone`: two entries about one column, one wanting it present and one wanting it absent, is a list
no database can satisfy. `0057` and `0058` added four new entries between them, including the
`On Hold` enum value, which is the half of 0057 a partly applied migration is likeliest to skip.

**The rule this confirms: a migration that DROPS something has to be read back through the whole
expectations list, not appended to.** `tests/health-schema.test.ts` runs `checkSchema()` against
the real dev database and is what failed; without it the first sign would have been the health
endpoint lying after promotion.

### The printed job card no longer tells the floor where the die is

Worth stating plainly because it is a loss, not a tidy-up. I8 put the location on the printed job
card so somebody sent to fetch a die had the rack on the sheet in their hand. That line now reads
whether the tool has arrived. The floor gets its racks from the people who work there, as it did
before this system existed; the sheet answers whether the job can run.

---

## P16 — "are you sure" is a sentence about consequences, not a browser dialog

**8 Dec 2026.** Utkarsh: "And for cancel Design or remove design, it should have a warning after
clicking are you sure?"

Removing a design had no confirmation at all. Removing a tool had `window.confirm()`, which renders
as a grey box with the site's hostname at the top and no room to say what will actually happen.

`ConfirmButton` (Radix `AlertDialog`, already in the `radix-ui` package — no new dependency) puts
the real submit button inside the dialog and inside the form, so `useFormStatus` still reports
pending and the button still disables itself mid-save.

**Each dialog names the thing and says what changes.** Removing a design names the job, says the
route goes with it and the approval history with that, and points at Retire as the thing most
people actually want. A dialog that only says "Are you sure?" trains people to click yes.

**Reinstate is not confirmed.** It is the undo for Retire, and asking twice to undo something is
noise. Retire is confirmed because it changes what the PO capture screen offers, which is a change
somebody else notices before the person who made it does.

---

## CC11 — the tin stops refusing real money

**15 Dec 2026.** Utkarsh: *"Can't enter cash more than 1L, and it is showing some money in tin
but not getting subtracted or added."*

Those are one fault, not two. `MAX_ENTRY_AMOUNT = 100_000` in the validation module refused any
entry over a lakh. A refused entry never reaches the table, so the balance never moved — and from
the screen that reads as the tin ignoring you, not as a rule being applied. The second sentence is
what the first sentence looks like from the outside.

### The figure was invented here and never measured

CC's own note called it "not a limit on what the factory may spend — a limit on what a TYPO can
do". That reasoning is sound; the number was a guess, written by me, against no observation of
what the tin actually sees. A float handed over by Amit Sir and a large loading bill both clear a
lakh. Checked before changing anything: nothing below the form objects — the column is
`numeric(14,2)`, the only CHECK is `amount > 0`, and a ₹2,00,000 top-up inserted straight into the
table moved the closing balance to ₹2,02,370 exactly as it should.

### Warn, never block — which this module had already decided twice

Migration 0052 refuses to block an overdrawn tin and shows it in red instead, on the grounds that
the system does not know enough about the factory's day to be the thing that says no.
`client.credit_limit` made the same call before it. A hard cap on the amount was the one place
this module did the opposite, and it was the one place a person hit a wall.

So there are two numbers now, doing different jobs:

- **`LARGE_ENTRY_AMOUNT` (₹2,50,000)** — above this the form asks "is that right?", names the
  figure, and takes yes for an answer. This catches the stray keypress, which is all the old cap
  was ever really for.
- **`MAX_ENTRY_AMOUNT` (₹10,00,000)** — an absolute ceiling far above anything a tin does, so a
  genuinely nonsensical figure still cannot reach the column.

A test pins `LARGE < MAX`, because if they ever cross then every large entry is refused outright
again and the confirm dialog becomes dead code.

### The threshold was set twice, and the second time by looking

It shipped on 15 Dec at **₹25,000, which was another guess**, and it was wrong in the same way the
lakh had been. Reading the live tin on 18 Dec settled it: 65 entries, and **salary runs through
petty cash** — ₹40,000 on the 14th, ₹2,00,000 on the 12th — against a day-to-day of ₹120 nasta and
₹200 diesel. At ₹25,000 the dialog would have fired on every salary top-up, and a dialog that
appears during ordinary work is one people learn to click through without reading, which is how
the real one gets missed. Utkarsh chose ₹2,50,000 from those figures: just above the largest
handover the tin has actually seen.

**`MAX` is still unverified** and says so in the source — an order-of-magnitude guard, not an
observation.

**CC's claim that "a genuine large payment is not petty cash and belongs in Busy" is not how the
factory works.** That was my assumption, written into section CC and never checked, and the tin
does not share it. Salary moves through it routinely.

### The cap did not just block work — it bent the record

Found on production, 18 Dec, and left alone deliberately. Two entries dated 12 Dec:

```
In  ₹1,00,000  "For Salary 2 Lac-1"
In  ₹1,00,000  "For Salary 2 Lac-2"
```

One ₹2,00,000 handover, split into two rows of exactly the cap value, named `-1` and `-2` by
whoever typed them so the pair could be read back as one. The largest entry in the entire tin was
exactly ₹1,00,000, because nothing larger could be entered.

Put to Utkarsh with the options — leave it, a checklist for staff, or a correction run against
production. **18 Dec, he chose to leave it.** The balance is already right: two halves total the
same as one handover, and the purpose text says plainly what happened. There is no edit path by
design (CC2), so "correcting" it would mean voiding both and re-entering, which trades a readable
pair of rows for two struck-through rows and a third — more noise in the book, for nothing the
arithmetic needs.

### The amount is now the one controlled field

The form has to know what was typed to decide whether to ask about it. It also has to keep it:
React empties an uncontrolled form once the action returns, success **or** failure, so the figure
somebody is being asked to check would have vanished as they were asked. On a refusal it is kept
deliberately; on success it is cleared by an effect, because otherwise the one controlled field
would be the only thing left on screen — the previous entry's amount sitting in an otherwise blank
form, one keypress from being banked twice.

### Three smaller things found in the same read

- **A ₹ sign in the amount was refused.** Commas and spaces were stripped and the rupee sign was
  not, so a figure copied off a bill failed with a message about commas. The strip pattern is now
  exported as `AMOUNT_NOISE` and the form reads what was typed through the same regex the server
  does, so the two cannot drift into disagreeing about whether an entry is large.
- **"Voided on this day" was not what that list showed.** `entriesOn` selects by `entry_date`, so
  it is every entry *dated* that day which is currently voided, whenever the voiding happened. Now
  headed "Voided entries dated this day".
- **The month block said "so far" over finished months.** Said of a closed month that quietly
  suggests more is coming. Now only on the month in progress.

And `recentDays()` was removed: exported, never called, never run against real data.

### What was checked and found correct

Worth recording, because the report was about the balance and the balance is not where the fault
was. Four days of movements were driven through the real query layer on the dev branch: the days
chained correctly, voiding a ₹1,200 entry moved every later closing balance by exactly ₹1,200,
restoring put it back, and the month's by-head total and top-up list both followed. Nine realistic
form shapes parsed exactly as designed. **The arithmetic was never wrong.** A cap was stopping the
entries from being made.

---

## P17 — work sent outside, and whether it came back

Utkarsh, 21 Dec 2026: *"Please add sent outside for work time/date/qty/where, and received when,
that too. What else can be added."*

### What was missing

`grn` recorded goods arriving from a vendor. **Nothing recorded goods leaving.** Sheets go out for
lamination, UV, foiling or pasting on a paper challan and come back days later, and between those
two moments the system had nothing at all to say — not where they were, not how many went, not
whether the same number returned.

A second, smaller gap was already half-admitted in the schema: `tool_status` has carried
`'With Vendor'` since the tooling register was built, which is a *status* with no history behind it.
It cannot say since when, to whom, or whether the die came back. Same fault `approval_status` had
before P14.

### The three choices that carry the weight

**It hangs off `po_item`, not `job_card`.** `stage_event` does, and `job_card_item` says why
outright: the items on one card "diverge the moment they come off the press, one to lamination and
another straight to die-cut". A consignment sent out IS one of those divergences. Hanging it off the
card would force two items that went to different vendors on different days to share a row.

**Returns are a HISTORY, not a `received_date` column.** Ten thousand sheets go for lamination; six
thousand come back Tuesday, three thousand nine hundred Thursday, and a hundred never come back at
all. One date column cannot hold that — the Tuesday delivery would either overwrite the Thursday one
or block it, and the hundred missing sheets stay invisible either way. Partial returns are not an
edge case in outside job work; they are the normal shape of it. This is 0057's lesson applied
before the fact rather than after it.

**The shortfall is computed, never typed.** `v_job_work_outstanding` derives received, balance, days
out and overdue from the rows. A typed "wastage" column would be a second opinion about a number the
rows already know, and the two would disagree within a month.

### What was deliberately left out

**No money, by decision.** Rule 5 makes Busy the book of record for accounts. Asked whether a rate
per unit (for costing) or the vendor's bill amount (for reconciliation) belonged here, Utkarsh chose
**neither**. The register holds the vendor's challan *number* so a clerk can find the paperwork, and
not one figure of money. What outside work costs is Busy's answer alone, and there is no second copy
of it.

**No dies.** Put to Utkarsh whether the register should cover tooling going out too, given
`'With Vendor'`. He chose **job material only for now** (21 Dec 2026). The die case is in BACKLOG
rather than half-built here.

**No "close" button.** Closed is computed from whether the receipts add up. A button saying
otherwise would let somebody close a consignment that is 200 sheets short and lose exactly the fact
this register exists to surface.

**No edit.** A challan has left the building. The quantity on it is what the vendor received, and
editing it afterwards would make the register disagree with the piece of paper in the vendor's hand
— the one copy neither of us controls. A receipt typed wrong is voided and re-entered, which leaves
both figures on the record.

### Two things shown rather than hidden

**A negative balance.** If more comes back than went out, `balance_qty` goes negative and the screen
says so in red. The view does not clamp it with `GREATEST(…, 0)`. The usual cause is a slipped key
or two consignments returned on one challan, and that is precisely the mistake worth finding —
burying it would defeat the register.

**A voided return.** It stays in the history, struck through. The wrong figure is part of the record
of how the right one came to be there, exactly as a voided petty cash entry is.

### The vendor master

`grn.vendor` has been free text since the store was built, which was defensible there — "a text
column that is honest about being a note beats a foreign key to a table that does not exist" — but
it cannot answer a question, and outside job work is all questions: who is slowest, what is out with
Shree right now, which laminator loses the most sheets. In free text, "Shree Lamination", "Shri
Laminations" and "shree lam" are three vendors forever. Utkarsh chose a proper master
(21 Dec 2026).

**`grn.vendor` is NOT migrated onto it.** That is a backfill over a table with real rows in it, and
bundling one into a feature migration is how a quiet destructive mistake happens. BACKLOG records it.

### "Job work" already meant something else, and this nearly destroyed a file

**The feature is `job_work_out` everywhere — route, resource key, module, components, tables — and
that is not tidiness.** "Job work" means two opposite movements in this factory, and both are normal
Indian usage:

- **Section Z** — the *client* sends their own material and asks for a process, so no PO is ever
  coming. That is `purchase_order.is_job_work`, and it says nothing about anything leaving.
- **Section P17** — *we* send material out to a vendor for a process and want it back.

They share a name and nothing else. Writing this as plain "job work" **overwrote
`tests/job-work.test.ts`**, 220 lines covering section Z's `po_awaited` behaviour, and it was caught
only because `git status` reported the file as modified rather than new. It was restored from HEAD
and this feature renamed around it.

Two consequences kept deliberately. The warning is written at the top of both test files and on the
schema, because the next person to add anything called "job work" will hit the same fork. And the
user-facing label is **"Sent Outside"**, not "Job Work", so the sidebar never asks anybody to hold
both meanings at once.

### Who may use it

`job_work_out` **mirrors `stage_update`** in the role matrix, because a consignment sent out is a stage
happening somewhere else: whoever may record that a job reached lamination may record that it went
to a laminator. PLANNER, FLOOR, ACCOUNTS, ADMIN and DATA_ENTRY_FULL write; OWNER reads.

ORDER_DESK is the one genuine judgement call, and it **reads**. Punit owns the tooling register and
the vendors on it, so he may well want to send a consignment himself — but he has no `stage_update`
either, and inventing a difference between the two on his behalf is worse than matching them and
being corrected. One line in `roles.ts` if it is wrong.

### The GST clock, which is NOT built

Worth recording because it came up and was deliberately not acted on. Under the job-work provisions,
inputs not returned within **one year** are treated as a supply, with input tax credit reversed plus
interest — and **moulds, dies, jigs and fixtures are exempt from that clock entirely**. The register
already records everything the clock would need (`sent_at`, and whether it is back), so a days-out
flag would be cheap.

It is not built, for two reasons. Dies are off this register by decision, which removes the half of
the rule that matters most here; and the sources disagree on the section numbering, so **this is my
reading of the rule and not advice** — it wants a word with the CA before anything in the system
implies a tax consequence. Nothing here computes or displays a tax figure, which keeps rule 5 intact.

### Unverified

`MAX_QTY` is **10,000,000** and is a guard against a slipped key, not a measured ceiling. It is
labelled unverified in the source and sits deliberately far above anything this factory sends
anywhere. CC11 is the reason for that caution: a cap invented as a typo guard refused real money for
weeks and bent the record around itself. If this one ever refuses a real consignment it is wrong by
the same mistake, and it is one line.

---

## P18 — chasing work that is out (22 Dec 2026)

Utkarsh, on the Sent Outside register: *"It should give follow up updates as well timely."*

### What was actually missing

P17 could say a consignment was **late**. It could not say whether anyone had done anything about
it. From the screen, a consignment nobody had touched in three weeks looked exactly like one chased
this morning — both merely "overdue". The register listed facts and asked for nothing.

### The three load-bearing choices

**A chase is a history, not a field.** `job_work_followup` holds one row per call: when it was made,
what they said, and the new date they gave if they gave one. This is the third time in this project
that a status turned out to need a history — artwork approval in P14 and job returns in P17 were the
first two — and the test is always the same: does the thing happen more than once? A laminator gets
rung four times about one consignment, and "last chased" alone throws away the three calls that
explain why.

**The promise moves; the slippage stays readable.** `promised_back` on the newest follow-up that
carries one supersedes `job_work_out.expected_back` as the date lateness is measured against. A
vendor who promised Tuesday, was rung on Wednesday and then promised Friday is due on **Friday**.
The original date stays exactly where it was and `is_overdue` still reports against it, unchanged
from 0059 — so "promised 14 Dec, now says 23 Dec, promised 3 times" survives on the screen. Only
what the chase list acts on moves.

**`needs_chase` is not "overdue and nobody rang".** It is computed in the view across four states
that look alike from outside:

| state | chased? | due date | chase due? |
|---|---|---|---|
| never rung, past the window | no | sent + window | **yes** |
| rung, no answer | yes, recently | unchanged | no — for the window's length |
| rung, promised a future date | yes | the promise | no |
| rung, promised a date that has passed | yes | the passed promise | **yes** |

So recording a chase quietens it, a promise quietens it until the promised day arrives, and an
unanswered call buys only the window's worth of silence. A vendor who keeps promising keeps
reappearing, which is the behaviour the feature exists for.

### The window is a SETTING, and that is the point

`job_work_chase_after_days` defaults to **7** and is **UNVERIFIED** — my estimate, not a
measurement. Nobody has said how long a laminator may reasonably sit on a consignment.

It is a row in `app_setting` rather than a constant **because of CC11**. A cap invented as a typo
guard refused real money for weeks; the threshold that replaced it was invented too, and was only
right once Utkarsh gave a measured figure. The lesson taken here is not "ask more questions" but
"make the guess cheap to correct": ADMIN changes it in Admin → Settings, the view reads it through
`app_setting_int()`, and the register, the chase list and the dashboard tile all move together. The
fallback is baked into SQL and TypeScript identically, so a missing row degrades the same way in
both — the arrangement `getAtRiskWindowDays` established.

Zero is allowed and means "chase everything from the day it leaves".

### Append-only, unlike the receipts beside it

`job_work_receipt` is soft-deletable; `job_work_followup` is not, and the distinction is the one
P17 already drew. A receipt carries a **quantity**, and there is no "record the opposite" for 400
sheets that were really 4,000 — so a void that leaves the wrong figure visible and struck through is
the honest correction. A follow-up records that a **conversation** happened. The remedy for a wrong
one is the remedy for a wrong stage event: record what really happened next. So it follows
`stage_event` and `design_approval_event`, under the same `forbid_mutation()` trigger.

### A bug the database caught and TypeScript could not

The first version of the view compared `last_promise_at = last_chased_at`. On a consignment that had
been rung but never given a date, `last_promise_at` is NULL, `NULL = timestamp` is NULL, and the
whole OR chain evaluated to NULL — so `needs_chase` came back neither true nor false, and the screen
would have rendered nothing at all for exactly the state the feature was built to surface. A probe
against the real dev database found it; nothing in the type system would have, because the column is
typed `boolean` and Postgres happily returns NULL for it. It is now `IS NOT DISTINCT FROM`, and
`tests/job-work-followup.test.ts` asserts the raw column is **not null** rather than only that it is
false, which is the assertion that would have failed.

### What is deliberately not here

**No notification.** Nothing is emailed, messaged or pushed, because this system has no outbound
channel and building one for this would be a bigger decision than the feature. "Timely" is served
by the figure appearing where people already look: the register opens with it, and the dashboard
carries a tile. The tile **hides at zero**, unlike the pending-tasks tile beside it — "nothing to
chase" is the normal state of a good week, and a permanent 0 trains people to stop reading the row.

**No automatic chasing.** The cron that recomputes PO status could equally mark consignments as
chased on a schedule; it does not, because a follow-up asserts that somebody spoke to somebody, and
a row the system wrote itself would be a lie of exactly the kind this table exists to prevent.

**No edit and no void**, per the append-only choice above.

### Unverified

`job_work_chase_after_days` = **7 days**, as above. The one figure in this feature that is mine
rather than the factory's.

---

## P19 — job work coming in, and chasing the party for payment (22 Dec 2026)

Utkarsh: *"make another full section for job work that comes in, what process, what party, another
database for the job work party. The payment follow ups for that and all."*

Four answers were given before any code was written, and three of them changed the design.

### "Job work" now means three things in this system

Read this before adding a fourth, because two of them have already collided once:

| | what it is |
|---|---|
| `purchase_order.is_job_work` (0050, section Z) | an **order** with no PO coming. A fact about paperwork. |
| `job_work_out` (0059, P17) | **we** send material to a vendor for a process and want it back. |
| `job_work_in` (0061, P19) | a **party** sends material to us for a process and wants it back. |

The flag and the new table overlap and are **deliberately not merged**. One says "no PO is coming
for this order"; the other says "their goods are physically on our floor". Related, not the same.
Merging them is the two-things-one-name trap that nearly destroyed a test file in P17.

### One party list with a flag, not a second party table

Utkarsh asked for a separate party list and I put the trade-off to him: `client` already carries
GSTIN, address, contacts and payment terms, and a company that does both regular printing and job
work would become **two rows that nothing can total**. He chose one list. `client.does_job_work` is
the whole of it.

The flag is a **convenience, not a gate**. The party picker shows job-work parties first and then
everybody else, because the first load from a new party arrives before anybody thinks to tick a
box — and the accountant's screen lists any party with job work outstanding whether or not somebody
remembered. A party appearing there unflagged is labelled as such rather than silently inconsistent.

### Dates and references only — no amount anywhere

This is the decision that kept rule 5 intact, and it was Utkarsh's. Asked whether payment tracking
should carry figures, he chose dates and references.

So `job_work_in` holds `billed_on`, `bill_ref`, `paid_on`, `payment_ref` and **nothing else about
money**. The due date is `billed_on + client.payment_terms_days`, computed in the view. That is what
makes *"24 days past terms"* answerable **without this system ever holding a rupee figure that could
disagree with Busy**. A test asserts that no column in the table contains `amount`, `rate`, `value`,
`total`, `taxable` or `gst` — not as a style check, but as the record of why it must not.

Both halves of a pair arrive together or not at all, by CHECK: a bill number with no date is half a
record no screen can report on honestly. A payment cannot exist without a bill, because money
against no invoice is Busy's business.

### The chase is against the party, not the bill

*"it should show on accountant screen which party to follow up for payments."*

`client_payment_followup` is keyed to the **client**, and `v_job_work_party_dues` is one row per
party. One phone call settles everything a party owes; a list of bills would make somebody ring the
same accounts department three times or — far likelier — log one call against one bill and leave the
other two looking unchased.

`needs_payment_chase` reuses the four-state logic P18 established for vendors, because chasing is
chasing. **And it reuses the bug too, in the sense that it was written to avoid it**: the comparison
is `IS NOT DISTINCT FROM`, not `=`, so a party rung but never given a date returns false rather than
NULL. A test asserts on the raw column, because a NULL reaches TypeScript as falsy and every
`toBe(false)` in the suite would pass while the screen showed nothing.

### Why a party appears, and when it leaves

It appears if it has an overdue bill, an unpaid bill, finished-and-unbilled work, or material still
here. The last two are **not debts** — nothing is owed until a bill exists, and the view does not
call for a call — but "finished and nobody raised the invoice" is the state most likely to be
forgotten, so it is counted rather than hidden. It also sits on the register screen, because the
person who sent the material back is the person who knows the job is done.

A party leaves the screen entirely once everything is billed and paid.

### Three resources, not one

`job_work_in` (the register), `job_work_billing` (bill, payment, chase) and `job_work_party` (the
flag). Three because they are three jobs done by different people: the floor records material
arriving, Pradeep bills and chases it, and flagging a party is a one-column edit.

**Pradeep may add and flag a party himself**, by decision. He had `client: "read"` and could not
have flagged a party he was about to bill. The one-line version would have been granting him
`client: "write"` — which would also have handed him the power to rename a client and change their
payment terms, neither of which was asked for. `job_work_party` covers the one column.

`job_work_in` mirrors `job_work_out` exactly, which means **ORDER_DESK reads and does not write**.
That is the same judgement flagged in P17 and left consistent rather than guessed twice. If Punit is
the one taking a party's material in at the gate, it is one line.

### Their material does not flow through job cards and stages

By decision. Pushing somebody else's goods through the production spine would mean inventing a
`po_item` for material that was never ordered, and that spine assumes an order underneath it. The
register is self-contained, like Sent Outside. The `description` is typed rather than picked for the
same reason — their material has no item code here.

### Unverified

`payment_chase_after_days` = **7 days**, an estimate, tunable in Admin → Settings and labelled as an
estimate on that screen. **Separate from `job_work_chase_after_days`** on purpose: how long you
leave a laminator alone and how long you leave an accounts department alone are different
judgements, and one setting serving both would mean neither could be tuned honestly.

`MAX_QTY` = 10,000,000, copied from the outward register, still a typo guard rather than a
measurement.

---

## 0062 — the party master, many processes, and a job card (22 Dec 2026)

Three asks in one breath, hours after P19 shipped:

> "The job work should be able to have a job card as well"
> "the party shouldn't be existing clients please, make a separate for the inwards job work"
> "multiple processes can also be done for job work"

Two of them reverse decisions recorded earlier the same evening. Both reversals are his, both were
made with the trade-off in front of him, and both are written here as decisions rather than left to
look like drift.

### Which "job work" — the question that had to be asked

"Job work" names three things in this system and two of them have collided once already. Asked
which one needed a card, Utkarsh confirmed **job work coming IN**. Worth recording why the question
was not rhetorical: **section Z job work already has job cards and has had all along** —
`supply.ts` even defaults paper supply to "Party" when releasing a card for one. Had that been his
meaning, the answer would have been a bug hunt, not a feature.

### A separate party master, reversing the flag

0061 put job-work parties on `client` behind `does_job_work`, because a company doing both regular
printing and job work would otherwise be two rows that nothing can total. That trade-off was put to
him and he chose one list; three hours later he chose the other way.

**The cost is unchanged and is the cost he accepted:** a party who is also a client is two records,
and no screen adds their printing to their job work. `job_work_party` is a leaner table than
`client` on purpose — no credit limit, no client type, no enquiry history, no importer provenance,
because a party sends material and gets billed and those columns would be present and forever null.

What went with the flag: the tick on the client screen, the `★` sorting in the party picker, and
the "not flagged as job-work" badge on the accountant's screen. With a master, every row on that
screen is a party by definition.

**Nothing was at risk.** Checked read-only on both databases before a line was written:
`job_work_in` 0 rows, returns 0, chases 0, flagged clients 0, no `JWI` series row. The register had
shipped three hours earlier and nobody had used it, which is the only reason these tables were
dropped and rebuilt rather than altered around their contents.

### Many processes

`job_work_in.stage_code` became `job_work_in_process`, one row per process, with a `seq` for the
order the floor works them in. The column was **dropped rather than kept beside the new table**:
two answers to one question, and every screen would have to choose which to believe.

`seq` is nullable, because a process added halfway through — "they also want it pasted" — often has
no agreed position, and defaulting it to 1 would assert a sequence nobody decided (the F8 rule).
A test pins that a null `seq` sorts *after* the stated ones rather than jumping to the front.

Soft-deletable, unlike the payment chase log: a process added in error is a wrong statement about
what we are doing, not a record of something that happened.

### A job card for a party's material — the spine rule bends, once

This reverses 0061's reasoning, and the reversal is instructive. 0061 said a party's material must
stay out of job cards because a card for goods nobody ordered would mean inventing a `po_item`,
which pollutes every order report, the on-time measure and the client summary.

**That was right about the method and wrong about the conclusion.** The floor still needs a sheet
of paper telling it what to do with a party's board. So `job_card_item.po_item_id` became nullable,
a `job_work_in_id` was added beside it, and a CHECK requires **exactly one**: a card line is either
a line of an order or a consignment from a party, never both and never neither. The CHECK was
tested both ways before anything was built on it.

**Why every existing report is safe, and why that is structural rather than careful:**
`v_po_item_status` and the four views behind it reach `job_card_item` and `stage_event` through
`po_item_id`. A row whose `po_item_id` is NULL does not match those joins, so it is invisible to
on-time delivery, the client summary and job opening **by construction** — not because each query
was updated. A test asserts the leak count is zero, so that if somebody later makes those joins
outer, the suite says what they have let into the OTD numbers.

### Card only, no stages — a real limit, said out loud

Asked how far a consignment should go into the production spine, Utkarsh chose **card only**.
`stage_event.po_item_id` therefore stays NOT NULL, and that is checked as a POSITIVE health
expectation rather than left implicit.

**The consequence, stated rather than discovered:** one of these cards cannot be moved through
Stage Update, and will not appear on the planning board. Progress stays on the register's own
arrived and returned dates. A test asserts that a stage event with no PO item is still refused.

### What `job_work_party` means as a resource changed

It was one boolean on the client record, which is why ORDER_DESK and DATA_ENTRY_FULL held it as
`write` — barring a role with `client: "write"` from ticking a box on that same record would have
been incoherent. It is now a master of its own, so ORDER_DESK drops to `read`: the order desk looks
parties up, and the people who bill them maintain the list. DATA_ENTRY_FULL keeps `write`, because
a party's lorry arriving before anybody has set them up is exactly the case that role exists for.
ACCOUNTS keeps `write` — Pradeep may still add a party himself, which was his own decision.

---

## The attach control, and the 404 that 0062 shipped with (22 Dec 2026)

> "add the button to put a consignment on a card"

0062 gave `job_card_item` a second anchor, a CHECK requiring exactly one, seven
tests and two server actions. It gave nobody a way to reach any of it. This is
the control, and finding where to put it turned up a bug that had been live on
production for a few hours.

### THE BUG: a job-work card could not be fetched at all

`getJobCard` inner-joined `job_card_item → po_item → purchase_order → client`.
A card line anchored to a consignment has `po_item_id IS NULL`, so that chain
matched nothing and the query returned **no row**. `/job-cards/[id]` would have
404'd and the printed sheet with it — on exactly the card the feature exists to
create.

**Nothing caught it, and nothing could have.** Every test, the health probe and
the production verification all passed, because none of them could create such a
card: there was no button. The rules were right and unreachable, and a rule
nobody can reach is not yet a feature. A test now creates one and fetches it.

The fix is a left join, and everything downstream of `po_item` is nullable in
`JobCardDetail` as a result. That is the type talking honestly about a shape the
database already permitted. A `nulls last` in the ordering keeps a MIXED card —
some PO items, some consignments — printing its PO header whatever order things
were attached in; without it, attaching the consignment first would silently
cost the card its client band, which is the case the second new test covers.

### The printed sheet gets a different band, not the same band with blanks

A card with no order behind it has no client, no item code, no purchase order
and no committed date. Printing the ordinary band with four empty cells reads as
**missing data** rather than as work of a different kind, and an operator would
go looking for what is not there. So a job-work card prints its own band — party,
their challan, what arrived, the process, the quantity received — and every card
carrying a consignment also gets a block saying the material is not ours, with
"Return their material on our challan when the process is done. Do not issue it
to stock."

Quantities printed are what ARRIVED, not what was ordered, because nobody
ordered it.

### Said out loud where it will be read

Both the attach form and the card screen state that a job-work card does not
reach Stage Update or the planning board. Utkarsh chose "card only, no stages";
a limit recorded only in a commit message is a limit somebody discovers at the
press.

Only OPEN cards are offered. Attaching work to a Completed or Cancelled card is
a way of losing it.

### A pre-existing behaviour this surfaced, verified rather than assumed

Removing a card's last line makes `getJobCard` return null, so `/job-cards/[id]`
404s while the card record itself survives. A probe confirmed **the same happens
to an ordinary PO-item card** — a card has always been defined by its items, so
this predates 0062 and is not something the second anchor introduced. A test now
asserts it, so that whoever changes those semantics can see which screens change
with them. Changing them is a separate decision and is in BACKLOG, not folded in
here.

### Paper reservations

`jobRef` on the material-issue screen was the item's name, which a job-work card
does not have. It falls back to the card number rather than an empty string: that
field is matched against reservations, and a blank would match everything
reserved under no name at all.

---

## "Make it work like an ERP system" — masters from the field that needs them (23 Dec 2026)

> "How do you even add the party in this? And how do you pick multiple processes.
> Make it work like an ERP System please"

Two questions with the same answer, and the answer was that I had shipped
controls nobody could find or operate. Both faults are recorded here rather than
quietly fixed, because each had passed tests, typecheck, lint and a production
verification: none of those can tell you a control is undiscoverable.

### 1. Adding a party meant abandoning what you were typing

The form existed — at the BOTTOM of a different screen, below the whole party
list. So a clerk recording material that had just arrived, who found the party
missing from the dropdown, had to leave the arrival form, go to Job Work
Parties, scroll past every existing party, fill in eleven fields, come back and
retype everything. With a lorry at the gate.

**The fix is the idiom he already knows.** In Busy and Tally you create a master
from inside the voucher, in the field that wants it. So the party box now has a
**+ New** beside it: name, optionally phone and payment terms, and the party is
created and selected without the form being left. Everything else about a party
— GSTIN, address, contact, notes — waits for the party's own screen, because
none of it is needed to record that material arrived.

**The code is allotted, not typed.** `JWP-0001`, from a new number series. The
full form still takes a code somebody chose, since a code staff recognise is
worth having, but demanding one at the gate makes a person invent a naming
scheme while a driver waits. `JWP` is deliberately **not year-scoped**, unlike
`JWI`: a document rightly restarts each April, a company does not, and `JWP-0001`
must still mean the same party in 2031. A test pins that, because the difference
is one boolean and invisible until the first April.

The party screen also got an **+ Add a party** link in its header pointing at
the form that was always there. That is the cheap half of the fix. The real half
is that the screen is no longer on the path at all when somebody is in a hurry.

### 2. The process picker needed a Ctrl-click nobody discovers

It was `<select multiple>`. It LOOKS like an ordinary dropdown, and clicking a
second process silently replaces the first. Somebody who had not been told the
trick could not record two processes at all — on the feature whose entire point,
three hours earlier, was "multiple processes can also be done for job work".

Now they are **tick boxes**, numbered as they are ticked, with the sequence
shown back as it builds: `Lamination → Pasting`.

**The order is carried by hidden inputs, not by the checkboxes.** Checkboxes
submit in DOM order, so reading their state would have thrown away the order
somebody chose and made laminate-then-paste identical to paste-then-laminate.
Two tests pin it, one per direction.

One thing the change COST, and it is why a test was added for it: the old
multi-select carried `required`, which the browser enforced. Tick boxes cannot,
so the schema is now the only thing standing between an empty tick list and a
consignment nobody knows what to do with.

### 3. The processes were frozen the moment you pressed save

`addProcessAction` and `removeProcessAction` shipped with 0062 and nothing
rendered them. "They also want it pasted" is an ordinary thing for a party to
say three days in, and a system that cannot take that amendment sends the work
back onto paper — which is the whole thing this is meant to replace.

Each consignment still in the building now lists its processes with a way to add
and remove. The NEXT number in the sequence is offered as the default position,
because a process added later is usually done last, but it stays editable and
may be left blank — recording "no agreed position" rather than asserting one.
Amendable only while the material is here: once it has all gone back, the list
is a record of what was done.

### What this did NOT do

The same two faults almost certainly exist elsewhere. Every other master in the
system — clients, materials, machines, vendors — is still created only on its
own screen, and "One form, one way" (per-field errors, a shared Field, required
marks derived from the schemas) is still unbuilt in BACKLOG from 8 Dec. This
change fixed the path somebody was actually standing on. It is not a system-wide
answer, and should not be read as one.

---

## CC12 — the Job Work In server error, and "+ New" on the other masters

23 Dec 2026. Utkarsh: "Apply the + New treatment to the other masters too also
fix server error."

### The server error

`cardsForPicker` hand-typed `status in ('Planned', 'Released', 'On Hold')` into
a raw ``sql`` `` template. **'Released' is not a `job_card_status.`** The real
values are Planned, In Process, On Hold, Completed, Cancelled. Postgres rejected
the whole statement, so the function threw on every call — and because the Job
Work In page calls it for anyone with write access, that page was a server error
for ADMIN, PLANNER, ACCOUNTS, FLOOR and DATA_ENTRY_FULL.

**Nothing caught it and nothing could have.** 1,155 tests, typecheck, lint and
the production health probe all passed. A ``sql`` `` template is a string as far
as tsc is concerned, and `cardsForPicker` had **no test of any kind** — it was
written and shipped without ever being executed.

Three things changed, in increasing order of how much they matter:

1. The query is rewritten through the Drizzle query builder. `inArray(jobCard.status, …)` makes the same mistake a **compile error**.
2. `OPEN_JOB_CARD_STATUSES` is exported from `job-cards/queries` and imported wherever "open cards" is meant. The second copy of the list was the wrong one; now there is one copy.
3. **`tests/queries-smoke.test.ts`** calls every query that can be called with no arguments and asserts it does not throw. It proves nothing about whether an answer is *right* — that is what the real tests are for — but a query that cannot run at all can no longer reach production unnoticed. Verified by reintroducing a broken predicate and watching it fail, naming the function.

The smoke test lists `items` explicitly with the call the screen makes, rather
than exempting the module: "items has no zero-arg query" would otherwise read as
"items is covered", which is exactly the silent pass the test exists to refuse.

### Redirects were being swallowed in four modules

Found while chasing the above. `requireAccess()` signs an expired or
unauthorised session out by calling `redirect()`, and **`redirect()` works by
throwing**. `job-work-in`, `job-work-out`, `petty-cash` and `enquiries` had not
one `unstable_rethrow` between them across 30 catch blocks, so an expired
session showed a flat "could not do that" on the screen the person was already
stuck on, with no way to tell it from a real refusal. All 30 now rethrow.

### "+ New" on the other masters

The pattern is Busy's and Tally's: **make the master from the field that needs
it.** `QuickAddPanel` in `components/ui/quick-add.tsx` now holds the plumbing —
the separate `<form>` (a form inside a form is invalid HTML and browsers drop
the inner one), the effect keyed on the state object rather than on the callback
parents recreate each render, and rendering `message` as well as `error`.

What it deliberately does **not** do is decide the minimum fields. That is a
judgement per master, and burying it in a shared component is how a shared
component starts lying about one of its callers.

| Master | Where | Decision |
|---|---|---|
| Job work party | Arrival form | Done 22 Dec |
| **Material** | **Goods receipt** | **Built.** Four fields: name, unit, category, type |
| **Vendor (job work out)** | **Send Out** | **Built.** Name, phone |
| Client | PO, enquiry, design | **Already done, and better.** `ClientPicker` is a typed field with fuzzy matching that creates on the fly (K20a) |
| Machine | — | **Not built.** No create action and no master screen anywhere; see BACKLOG |

**Materials: the receipt only, not issue or adjustment.** You cannot issue or
adjust a material you have never received, so a `+ New` on those screens would
make a row with no stock and look as though it had worked. The receipt is where
a material legitimately enters.

**The material quick-add asks for the unit and never defaults it.** A wrong unit
does not fail — it silently records 500 kilos as 500 sheets, and every later
quantity inherits that. The SKU is built from the category and type codes, so
neither of those can be guessed either.

**The vendor quick-add reuses `addVendorAction`.** It only needed to hand the new
row's id back, which the master screen ignores. A second write path for the same
table is how two sets of rules start disagreeing about what a vendor is.

**The receipt's panel remembers which line asked.** With four lines typed,
landing a new material in the wrong row is worse than not selecting at all,
because it silently changes a line somebody had already finished.

Two things tsc caught in the row handed back to the picker, both worth recording
because neither would have failed loudly: `closingStock` is a **string** (the
column is numeric and Drizzle hands numerics back as strings), and `unit` had to
be the enum union rather than `string`. Nothing in that row is invented — a
material created a second ago genuinely has no size, gsm or finish, and
genuinely has no stock.

The Send Out form's "no vendors yet, add one below" early return is gone. It
used to mean leaving the screen; the panel is now on it, so an empty list is a
prompt rather than a dead end.

---

## CC13 — a job card of its own for job work, on the JWC series

24 Dec 2026. Utkarsh: "Can the job work has a different job card?" It could
not. 0062 made `job_card_item` able to anchor to a consignment instead of a PO
item, and the printed sheet has had its own band since 22 Dec — but **every path
that created a card started from a PO item**, so a party's material could only
ever ride on a card raised for somebody's order.

His three answers decided the shape:

### 1. Its own series

`JWC`, year-scoped and padded to 4 exactly like `JC`, so the two read as
siblings: `JWC-2026-0001` beside `JC-2026-0001`. Job work is countable apart
from production that way, and the number tells the floor what kind of job it is
holding before they read a word of it.

Both series land in `job_card.jc_no`, which is **unique text and parses
nothing** — checked across the whole codebase, the only match for a `JC-` prefix
was a comment about search debouncing. So they cannot collide and no existing
screen, filter or search needed changing. A test pins that they stay apart, stay
consecutive within themselves, and restart in a new financial year.

### 2. "Just for record and for the floor"

So **no machine, no paper spec, no plate, no press run** — none of those are
true of a card that never reaches a press schedule. One optional field: a
*wanted by* date. It stays because a sheet saying "by Thursday" earns its place,
and because the JWC number's financial year comes from the card's own date
exactly as JC's does (F10).

`planned_qty` is set to **what arrived**, because that is what the floor is being
asked to process; the printed band reads it as "To run".

### 3. Card only, no stages

Confirmed again. `stage_event.po_item_id` is still NOT NULL, so one of these
cards cannot be moved through Stage Update and will not appear on the planning
board. The screen says so **before** the card is raised.

### No migration

`job_card` requires nothing but `jc_no`; `job_card_item` nothing but a card and
exactly one anchor. `planned_date`, `machine_id` and `planned_qty` are all
already nullable. **The table has been able to hold one of these cards since
0062 — nothing ever made one.**

### A permission I had widened by accident, now narrowed

Found while choosing the guard for the new action. **FLOOR may write
`job_work_in` but only READ `job_card`.** `attachToCardAction` and
`detachFromCardAction` shipped on 22 Dec gated on `job_work_in` write alone —
which handed FLOOR the power to add lines to job cards and take them off again,
changing what a card prints, when they cannot create or alter a card anywhere
else in the system.

All three actions now require **both** resources. That takes away something
FLOOR has had for two days, which is a real change and is recorded here rather
than left in a diff: it was a leak I introduced, and the floor *reads* these
cards — Utkarsh's own words for what the card is for — rather than raising them.
The screen hides the controls to match, because a button that redirects to
/forbidden is a worse way to learn a permission than not seeing it. Three tests
pin the role matrix so the day somebody loosens `job_card` for FLOOR it is a
decision rather than a side effect.

**If the floor should be able to raise these cards, say so and it is one line** —
but it should be a decision, which is why it is written down instead of guessed.

### What is deliberately still possible

A consignment can still be put on a production card, and a second consignment
can be put on an existing JWC card — two consignments from one party on one
sheet is a real thing. Raising its own card is now offered first, because it is
the ordinary case; attaching to somebody else's is the exception below it.

---

## CC14 — the office writes job work, labour records it

24 Dec 2026. Asked whether "all the roles should have read and write access"
really meant all of them, Utkarsh: **"by floor if you mean labour, then no."**
And on the payment follow-ups: keep them with accounts.

### What changed

| Role | Before | After |
|---|---|---|
| ORDER_DESK | read on the registers and the party list | **write** on `job_work_in`, `job_work_party`, `job_work_out`. `job_card` stays **read** |
| PLANNER | read on the party list | **write** on `job_work_party` |
| Everything else | — | unchanged |

**A party's lorry arrives at the gate and it is the client-facing desk that
deals with them.** Reading the register while being unable to record what turned
up was the wrong shape, and it had been raised three times from P17 onward
without being decided. It is decided now.

**`job_card` stays read for ORDER_DESK and FLOOR.** A card is an instruction to
the floor; the desk does not issue one and labour does not raise one. That
boundary is the one thing this change does not touch.

**Payment follow-ups stayed with ACCOUNTS and ADMIN**, OWNER reading. Chasing a
party for money stays with the person who actually does it. That is now pinned
by a test naming every role that must *not* have it.

### The same mistake, found twice in one evening

A control shown on one resource while its action checks another.

1. **The job-card controls**, found while choosing the guard for CC13: attach
   and detach were gated on `job_work_in` write when they are `job_card` writes.
2. **The "+ New" party button**, found immediately after: it was shown to
   anyone with `job_work_in` write, but `quickAddPartyAction` checks
   `job_work_party` — which **FLOOR does not have**. So labour was being offered
   a button that redirects to /forbidden.

Both are now gated on what the action actually requires. To stop a third, every
job-work action was mapped against the resources it checks and compared with
what each screen gates on — all four screens now agree with their actions:

```
job-work-in       job_work_in, job_card, job_work_party, job_work_billing
job-work-parties  job_work_party
job-work-out      job_work_out
dues              job_work_billing
```

The lesson, written down because it has now cost two bugs: **`requireAccess` in
an action and `can()` on the screen must name the same resource.** A screen that
offers what the server will refuse teaches a permission by failure, which is the
worst way to learn one.

### Still outstanding, unchanged by this

DATA_ENTRY has no job-work access at all and was left that way — it is the
deliberately limited account. OWNER reads everything and writes nothing, which
is what an owner's account is for.

---

## CC15 — the sidebar reads like an ERP

29 Dec 2026. Utkarsh: **"I need you to rearrange the side bar, and UI so it
looks like a proper ERP."** Asked what that meant, he chose to hide the inert
entries and to take the work as far as the page headers, stopping short of the
forms.

### What was actually wrong, measured

| | Before | After |
|---|---|---|
| Sidebar entries | 29, **5 of them inert** | 24, all live |
| Groups | 8, none collapsible | 10, foldable, state remembered |
| Breadcrumbs | none | every screen, from the sidebar itself |
| Hand-written back links | ~32, three capitalisations | 0 |
| Heading styles | **3** (`page-title`, `text-xl`, `text-2xl`) | 1 |

### The grouping

The single clearest reason to rearrange: **the four job-work screens were split
across two groups.** Sent Outside and Job Work In sat under Production because
that is where they fall in the day — right for two screens, wrong once the
other two landed under Accounts. One subject, two headings, and the two halves
are mirror images, so anybody hunting for one would reach for the other and
then not find it where they looked. They are now one **Job work** group.

Also: **Orders had grown to eight entries covering two different jobs** —
winning work, and preparing it. Split into **Sales** and **Pre-press**.
**Clients moved out of Setup into Sales**, because a client master is not
configuration; it is what the order desk opens twenty times a day, and filing
it beside Admin put the most-used master in the least-visited group.
**Accountability → Tasks** and **Insight → Reports**, the words people use.

A test pins the three groupings that carry a decision — job work together,
clients with sales, no group over six entries — and deliberately does not pin
the headings, because renaming one should not fail a suite.

### The five that went

Quotations, Invoices, Receipts, AR Ledger, Reports were dimmed and inert, on
the reasoning that the shape of the finished system is useful to see. Three of
them are the money screens Busy owns, so on the current plan they are **never
getting built**. The roadmap is in BACKLOG.md, which is where a roadmap goes.
`tests/nav-built.test.ts` now fails if any nav entry is neither built nor
explicitly held back, so adding a screen to the sidebar before it exists is
loud rather than quiet.

### Folding, and where the state lives

Groups fold, and `jss_nav_shut` remembers which — **read on the server**, like
the collapse cookie before it, so ten groups do not paint themselves open and
then shut four under the cursor. It stores what is **shut**, not what is open:
a group added next year is in nobody's cookie, so it arrives visible rather
than hidden from every existing user. It stores **keys, not headings**, because
two headings were renamed in this very commit and a renamed heading must not
silently reopen a group somebody shut.

**The group you are standing in is never folded**, whatever the cookie says.
Otherwise the one row that tells you where you are is the one row you cannot
see, and a highlighted "Stage Update" inside a shut-looking heading reads as a
bug. Folding is desktop-sidebar only — not the icon rail, where a heading is a
14px icon with nothing clickable, and not the mobile drawer, where a fold set
on a phone would be waiting on the desktop through the same cookie.

### Breadcrumbs in the layout, not the page header

The first design put the trail inside `PageHeader`. That was wrong: it would
have meant all sixty-two pages had to adopt the component before a trail
appeared anywhere, **and the pages least likely to be converted are exactly the
odd ones where knowing where you are matters most**. The trail now renders once
in the layout and every page has it, converted or not.

It is built from `navPlace`, which resolves a URL to its sidebar group and
entry by **longest prefix** — so /purchase-orders/import is Import from Excel
and not Purchase Orders, and /delegation/scorecard is the Scorecard and not My
Tasks. The crumbs read the sidebar rather than repeating it, which matters
because two headings were renamed and four screens changed group on the same
afternoon; a page naming its own trail would have been wrong by evening.

### The regression a sweep caught and reading would not have

Removing the thirty-two back links was safe only because every page now has a
trail. **One page did not**: `/press-runs/[id]` has no sidebar entry and
nothing prefixes it, so it rendered no crumbs and, with its back link gone, had
**no way out at all**. A sweep of all sixty-two routes against `navPlace` found
it in a second.

`LINKED_ONLY` in nav.ts maps it under the Item Tracker — a trail without a row,
which is right for a thing you open rather than a register you browse. The
sweep is now a permanent test, because the next screen reached only by a link
has the same hole and nothing else in the suite would say so. `/forbidden` is
the one allowed exception: an error page has no place in a hierarchy.

### Four links that stayed, reshaped

A back link to a specific **record** carries what a breadcrumb cannot: a
costing sheet number, a PO number, the item a job card was raised against. Four
of those stayed, with the arrow dropped so they no longer compete with the
breadcrumb as the way back, and moved beside the title where the rest of each
screen's inline matter already lives.

### Not done, and why

The forms are untouched — Utkarsh stopped the scope short of them. Per-field
error messages and schema-derived required marks are still in BACKLOG from
8 Dec. The petty cash date pager keeps its arrows, which are a pager and not
navigation.

**Nobody has clicked any of this.** The trail resolution, the fold cookie and
the grouping decisions are covered by tests and the production build compiles
every route, but whether a ten-group folding sidebar is pleasant to use is not
something a test can say.


## CC16 — the job card is the way onto the phone (30 Dec 2026)

Utkarsh, 30 Dec: *"yes, write it in backlog and build the QR job card"*, after an audit
of the production database that he asked for.

**THE MEASUREMENT THIS COMES FROM.** 2.1 stage events per item. Of 925 events, 436 are
PO_RECEIVED and 194 DISPATCHED — two thirds of all production tracking is the two ends.
Ajay (FLOOR) has made **one write since August**; stage updates are being typed in the
office after the fact by Preeti and Anushka. So the middle of the process is invisible,
and the biggest lateness bucket (90 items 8–30 days late) has nothing in it that could
explain itself.

**THE CHOICE.** Not a floor app, not a device per machine, not training. The card is
already printed and already in the operator's hand with its number in 13pt. A QR on it
opens `/stage-update?card=JC-2026-0042` — the screen that already exists, narrowed to
that card's lines. One shared phone at the press is the whole deployment.

**WHAT IT REUSES RATHER THAN REBUILDS.** The stage update screen, its stage picker, its
precedence rules, its gang collapsing and its append-only event writing are all
untouched. The feature is a filter and four sentences.

### Decisions inside it

- **The URL carries the CARD NUMBER, not the row id.** The number is already on the
  sheet in large type, so when a camera will not focus it can be typed into the same
  screen by hand. A QR whose fallback is "find an admin" is not a fallback. It also
  keeps internal ids off the shop floor.
- **Matched case-insensitively and trimmed.** The number arrives scanned, pasted, or
  typed on a phone keyboard that capitalises. `jc-2026-0001` is not a different card.
- **No QR on a consignment-only card.** A card raised over a party's material has no
  stages at all by the 29 Dec decision. A code leading to a screen that can only say
  "nothing to update here" is worse than no code: the operator scans, is refused, and
  stops trusting the square.
- **FOUR ANSWERS THAT MUST NOT COLLAPSE**, which is the whole of `scan.ts`:
  `not-found`, `no-stages`, `done`, `ok`. All but the last show no rows, and they mean
  entirely different things. Told the wrong one, an operator either hunts for a screen
  that does not exist or believes a delivered job is still owed. `not-found` keeps the
  full grid on purpose — somebody holding a card this system does not know still has a
  job to update, and a dead end is the one outcome that guarantees he goes back to paper.
- **Gang counts are computed from what is on screen.** Counting a plate's members across
  the whole order book would print "3 jobs on this plate" beside a row that is the only
  one the operator can see.
- **The origin comes from the request headers, not an env var.** Correct on localhost,
  on jss-mis.vercel.app and on whatever domain follows, with nothing to configure and
  nothing to forget. There is no APP_URL in this project and this does not add one.

### The dependency

`qrcode-svg`, **zero runtime dependencies**. The obvious alternative, `qrcode`, pulls in
`yargs` — a CLI argument parser — and `pngjs`, for a server-rendered SVG that needs
neither.

**Not an image service.** `api.qrserver.com/?data=…` is one line and no dependency. It
would also send every job card number this factory prints to a third party, and would
print a broken box whenever the press room's internet is down — which is exactly when
somebody is holding the card.

`join: true` merges the modules into one `<path>`. Measured on a real card URL: joined,
one rect and one path, 23 KB; unjoined, **548 rects and 87 KB**, all of which the print
driver then rasterises. Error correction M (~15% recovery) rather than L, because a job
card lives in a press room and picks up ink, oil and folds. 100px ≈ 26mm printed, about
0.9mm a module — readable at arm's length in press-room light, which a tidier 15mm
square is not.

### Verified

20 tests. The four-way classification is exhaustively covered because it is pure.
`cardByNumber` is executed against the real database rather than typechecked —
`cardsForPicker` shipped on 22 Dec having never been run, with an enum value that does
not exist, and took Job Work In down for five of eight roles. The test looks a card up
rather than hard-coding JC-2026-0001, so reseeding dev does not fail it for a reason
that is not a bug.

Production build compiles; **the print route's client bundle is unchanged at 514 B**,
because the SVG is generated on the server and nothing went to the browser.

**NOT VERIFIED: nobody has scanned one.** The symbol was rendered and inspected and is
well formed, but whether a particular phone reads a particular printed card at a
particular press is not something a test can answer. The first real scan is the test.

### What this does not fix

Entry is now easier. It is still **optional**. The data appears when stage entry becomes
a gate — an item that cannot be dispatched without a printing event — and that is a
decision somebody at JSS enforces, not a thing this repository can contain.


## CC17 — a job can be closed at any time, and Pradeep can close it (30 Dec 2026)

Utkarsh, 30 Dec 2026: *"to close a job manually, you don't have to wait 30 days,
Anushka, Pradeep and Admin can close the job manually anytime with proper reasoning."*

**THIS REVERSES HIS OWN INSTRUCTION OF 18 NOV 2026** — *"only closable after a month of
PO Date"* — which is what X and migration 0048 were built from. Recorded plainly so the
next reader does not take 0048's reasoning as still standing.

### A CORRECTION I OWE HIM, AND THE SECOND TIME THIS MISTAKE HAS BEEN MADE

Before building, Utkarsh was asked whether a short-closed job should count as late in
OTD, on the strength of this, quoted from 0048's header:

> v_otd admits only items with pending_qty <= 0, so a manually closed job carrying a
> shortfall is absent from on-time delivery altogether — neither on time nor late…
> Closing an old late job therefore still improves OTD without a delivery changing.

**That is stale and it was quoted as current.** Migration **0051** (19 Nov 2026, *"fix
the OTD thing too"*) fixed it six weeks ago. Read off the live production view on
30 Dec:

```sql
WHERE (pending_qty <= 0 OR status = 'Closed')
  AND (dispatched_qty > 0 OR closed_manually_at IS NOT NULL)
...
CASE WHEN short_closed THEN false ELSE settled_on <= committed_date END AS on_time
```

So a short-closed job **is** admitted whether or not anything was dispatched, **can
never score on time**, and is dated the day it was closed. Closing a late job books a
late delivery; it does not hide one.

**0051's own header is a correction of the identical error**, made at X7 from the same
source. That makes this the second time a stale comment in 0048 has been read as the
current state of the view — which is the real lesson: 0048's header was never updated
when 0051 superseded it, and it reads authoritative.

**What this changes about the decision.** Utkarsh chose "leave OTD as it is". That is
the correct outcome — `v_otd` is untouched — but for the opposite reason to the one he
was given. The protection he was told he would be giving up has been in place since
19 November. **Removing the fence is safer than he was told**, not riskier. A new test,
`"scores a job closed the day it was raised as late, not as absent"`, makes the
correction executable rather than a comment; that case was unreachable before 0063,
because a job under thirty days old could not be closed at all.

### What 0063 does

- Drops `po_item_manual_close_guard_trg` and `po_item_manual_close_guard()`.
- Deletes the `manual_close_min_days_after_po` setting row.
- Keeps `po_item_manual_close_insert_guard_trg` — **a job still cannot be born
  closed**. That is a different rule that happened to ship alongside the fence: it
  exists so a close is always an act somebody took with an audit row behind it. Only
  its message changes, since it quoted a number of days that no longer means anything.

**Removed, not set to zero.** A fence always satisfied is a rule the code goes on
explaining, three screens go on computing an "earliest closable date" for, and Admin
goes on offering a setting for — all for nobody. That is the same dead machinery as a
search box disabled for a phase that already shipped. The down file restores the
function, the trigger and the setting exactly.

### Who may close

`JOB_CLOSE_ROLES` becomes **ADMIN, DATA_ENTRY_FULL (Anushka), ACCOUNTS (Pradeep),
OWNER (Amit)**.

Pradeep needed no matrix change: he already has `purchase_order: "create"`, which
clears the guard's `read` check, and the audit layer refuses only an OWNER. That is a
chain of three facts in three files, so there is a test that **executes** an ACCOUNTS
close and reopen rather than reasoning about it.

**Amit kept.** He is not in Utkarsh's sentence. He was granted this on 18 Nov, and the
sentence names who may close rather than who may not — confirmed with Utkarsh on
30 Dec before leaving it in place. Taking a power away silently would have been the
worse reading.

The set is pinned in both directions, because roles.ts warns that a power expressed as
a role list rather than a resource excludes future roles silently. The exclusion test
is what makes that silence audible.

### What has NOT changed

**A reason is still required** — `closeReasonSchema`, minimum ten characters, refusing
whitespace and single tokens — and who closed it and when are still recorded against
the actor. Utkarsh's words were "anytime **with proper reasoning**", and the second
half was already built. Reopening is still available and still clears all three
columns together.

## CC19 — a residual retires on its share of the order, not just its count (31 Dec 2026)

Utkarsh: *"If an item is owed below 10% of its original quantity, it should be
closed automatically."*

**There was already a rule, and this does not replace it.** 0043 (14 Oct 2026,
his own request) closes a part-delivered item whose balance is under a flat
1,500 pieces once its committed month has passed. It has fired 12 times; 11
items are short-closed on production today. Asked whether 10% should replace it,
stand beside it, or both hold, he chose **both must hold**, and added that
**manual closing stays as it is**.

### Why a flat number alone is mis-calibrated

Measured on production the same day, not assumed. Order sizes run **700 to
108,000 pieces against a median of 5,000**, so one threshold cannot fit both
ends. For **84 of 96** open items 10% is stricter than 1,500; for **11** it is
more generous.

Three real items were one day from being written off by the flat rule alone:

| Item | Ordered | Owed | Share |
|---|---|---|---|
| ITM-2026-00373 | 1,000 | 290 | **29%** |
| ITM-2026-00355 | 3,000 | 1,000 | **33%** |
| ITM-2026-00379 | 5,000 | 1,105 | **22%** |

Abandoning a third of an order because the balance happens to be under 1,500
pieces is not what 0043 was for. And at the other end, 10% of a 108,000-piece
order is **10,800 pieces** — which is why the flat cap stays as the ceiling
rather than being removed. Neither test works alone.

### The month wait is gone

His call: *"close on quantity alone."* 0043 held a balance open until its
committed month had passed. Dropping it means the rule fires on the dispatch
that takes the balance under the line, and no longer depends on a committed date
existing at all. Two tests that asserted the opposite were rewritten.

### 10% excludes 0043's own founding example, by one point

0043's header reads: *"10,000 ordered, 8,900 delivered, 1,100 still owed. That
1,100 is never going to be printed."* **That residual is 11%.** It no longer
retires itself.

This is pinned by a test of its own and named in the Admin help text, because
the alternative is somebody noticing months later that jobs stopped closing. The
threshold is a setting — 15 would readmit it — and 0065 added the form to change
it, which 0043 never did for its own number.

### What it closed on production

Four items, **2,565 pieces** in total: 120 of 4,500 twice (3%), 970 of 10,000
(10%) and 1,355 of 20,000 (7%). Three of the four score **on time** in v_otd
(delivered before the committed date, only the tail never run), so OTD moved
from 73/216 to 76/220.

### The boundary is strict, and two tests were built on it

"Owed below 10%" is read as strictly below. **1,000 of 10,000 is at 10%, not
below it, so it stays open**; 999 goes. The piece threshold has always been
strict in the same way (`pending < 1500`), so the pair are consistent.

This surfaced as two failures in `manual-close.test.ts`, both dispatching 9,000
of 10,000 — a residual of exactly 1,000. Neither was testing the auto-close:
one was about a manual short close scoring late, the other about an auto-closed
residual keeping its old scoring. **Both had silently depended on the flat rule
firing** to put the item into `v_otd` at all, since v_otd admits a part-delivered
item only once something has closed it. Changed to 9,200 — an 800 residual, 8% —
so each is about what it names again, and the boundary itself is now pinned by
its own test.

That is the third set of tests this session found to be passing for a reason
other than the one in its name.

### A hazard created and recorded rather than fixed

Auto-close leaves `closed_manually_at` NULL, so it is not "manual" — which means
**an item a person reopens can be auto-closed again at once** if its balance is
under both thresholds, and with the month wait gone there is no delay to save
it. Nobody has ever reopened a manually closed job (0 in the audit log), so no
suppression column was invented for a case that has not happened. But CC17 has
just given Pradeep the power to close and removed the thirty-day fence, so this
is about to become reachable. In BACKLOG.

## CC19a — the nightly recompute has never run (31 Dec 2026)

Found while answering the question *why is ITM-2026-00304 still open?* — 20,000
ordered, 1,355 owed, committed 25 November, satisfying every clause of the flat
rule and still Open.

**`CRON_SECRET` was never set in Vercel.** The handler fails closed on purpose,
so `/api/cron/recompute-po-status` has returned **503 every night since it was
written**. Confirmed without knowing the secret: an unauthenticated request
returns 503 (unset) rather than 401 (set but wrong).

So the on-write triggers have been carrying the whole system. Anything that
becomes true through the **passage of time** rather than a write — which is
exactly what the month wait made this rule depend on — has never been noticed.
The rule fired 12 times only because a dispatch happened to touch those items.

**Sequencing this mattered.** Today is 31 December. Had the secret been set
while the old rule was still deployed, the first successful run on 1 January
would have written off **seven** items — including all three of the small-order
cases above, at 33%, 29% and 22%. The migration had to land first. It is not
enough that each step is safe on its own.

## CC20 — the dispatch note, and two coatings nobody has a rate for

**31 Dec 2026.** Utkarsh: *"I also need a full challan generator for anything
that goes out. Keep it different from Dispatch. Dispatch shouldn't have challan
in the first place. I don't even know why you have that."* Then, on being told
why it was there: *"Busy issues the challan, remove it from Dispatch."* Then,
asked what the dispatch's own number should be called instead: **DN — Dispatch
Note**, and **rename all of them in place**. Busy's number is to be recorded as
a new field that may be **filled in later**.

Separately, in the same sitting: *"Add HSL Coating and Primer cost as well
(optional) in costing which will be added manually."*

### Why Dispatch had a challan at all

K14, 8 Sep 2026, on the rule *print what is read by somebody who cannot open a
screen*. The argument was that goods leave with the paper and the person
signing for them at the other end has no screen. It printed quantities only,
no rates, said on its face that it was not a tax invoice, and left GSTIN blank.
So it never broke rule 5 on money. **What it did duplicate was Busy's
document**, and that is a fact about the office that no amount of reading the
code could have established — only Utkarsh could say it.

### What changed

| | Before | After |
|---|---|---|
| The dispatch's own number | `CH-2026-0077` | `DN-2026-0077` |
| What it means | a document this system issued | this system's record that a delivery happened |
| Busy's challan | nowhere | `dispatch.busy_challan_no`, optional |
| Printed delivery challan | `/dispatch/[id]/print` | **deleted** |

**The number series carries straight across.** 0066 renames the `CH` row in
`number_series` rather than starting a new one, so `DN-2026-0127` follows
`CH-2026-0126` and no number is ever issued twice. 126 of production's 127
dispatches were rewritten in place.

**One row was left exactly as it stands: `"77"`**, imported 18 Apr 2026. Nobody
knows whether 77 was Busy's challan, the client's, or the office's own
counting, so the rewrite is guarded by `~ '^CH-[0-9]{4}-[0-9]+$'` and that row
does not match it. Dev's 117 `DEMO/CH/...` fixtures are left alone by the same
guard.

**Busy's challan number is nullable, and that is load-bearing.** Goods leave
before the paperwork is raised. A dispatch that could not be recorded until
somebody had Busy's number would carry a later `dispatch_date` than the day the
lorry actually left — and that date is what OTD is measured on. Requiring the
field would have quietly made the on-time figure worse than the factory is.

### What deleting the print page turned up

The print page was the **only** reader of six client fields that both dispatch
queries select: GSTIN, two address lines, city, state and pincode. They were
being fetched on every dispatch list load and every dispatch detail load for a
page that no longer exists. Removed. This is the kind of thing only deleting a
file finds — nothing types-errors when a `select` returns a column nobody uses.

### HSL coating and primer: amounts, not rates

Built on **PVC**, not on lamination, and the difference is the whole design.
Lamination and varnish are rate-driven: a divisor, an area, a sheet count. The
rulebook carries **no rate** for HSL coating or primer, so there is nothing to
multiply — the person costing the job types what it costs.

Following PVC also decides the thing that is easy to get wrong: **neither
appears in `unresolved`.** Labour and freight are on every job, so silence
about either is a question worth asking. A coating that applies to a minority
of jobs would put two dead questions on every costing it has nothing to do
with, and noise in that list is what makes people stop reading it — which is
how a real unresolved head gets missed.

**Not made exclusive with lamination or varnish.** That exclusivity exists at
the database level because the rulebook names charging *varnish and lamination
together* as the mistake to prevent. It says nothing about these two, and
refusing a combination nobody has told me is wrong would reject real jobs.
**If HSL coating cannot sit on a laminated sheet, say so and it becomes one
CHECK.**

**The lines sit with the surface work, not after freight.** Order is not
cosmetic on a printed breakdown that somebody reads against how the job is
actually made; a coating listed after freight and forwarding reads as an
afterthought nobody can place. A test pins the position.

### The CHECK was dropped and rebuilt, which is worth knowing

Postgres has no "add a term to an existing CHECK". `costing_sheet_charges_not_
negative` names each charge explicitly — the 0045/0046 lesson, that `col >= 0`
on a nullable column **passes** when the value is NULL and so is not a rule at
all. The two new columns had to be named the same way or they would be
unbounded. A rebuilt constraint can silently come back missing a term, so the
test asserts on the constraint **by name** and checks an old term (`pvc`) as
well as the new ones.

### Still open

- **The outward challan generator** — the thing Utkarsh actually asked for
  first. `JW-YYYY-NNNN` numbers have existed since P17; no printable document
  does. Removing the dispatch challan was the prerequisite, not the feature.
- **The importer's column is now "Dispatch no"** and still works as a grouping
  key — blank allocates, repeated groups. Whether the number the office types
  into that spreadsheet is really Busy's challan is an open question; if it is,
  the column should feed `busy_challan_no` and the DN should always be
  allocated. Behaviour was preserved rather than guessed at.

## CC21 — half a ream is a real quantity

**31 Dec 2026.** Utkarsh: *"Add something like we can use .5 paper units as well
in the job card."*

### The validator was the symptom, the column was the bug

The zod schema refused a fraction with a clear sentence — *"Quantity must be a
whole number of bundles"* — so nothing was broken. Underneath it,
`job_card.paper_qty` was an `integer`, and **Postgres rounds on assignment to
an integer rather than refusing.** Measured on the dev branch:

```
2.5::integer = 3     1.5::integer = 2     0.5::integer = 1
```

So half a ream arriving by any path that does not go through zod — a seed
script, an import, a psql session, an action somebody writes next year — would
have become a **whole** ream. 500 sheets out of nothing, in the figure the
godown issues against and the press plans from, with nothing anywhere saying it
happened. **Relaxing the validator alone would have created exactly that bug.**
Both columns are `numeric(12,2)` now.

### press_run too, though the request said "job card"

A press run's paper quantity falls back to its card's (`press-runs/sheet.ts`).
Leaving `press_run.paper_qty` an integer would have meant a card reading 2.5
reams and the run sheet printed off it reading 3 — two sheets of paper in the
same hand disagreeing about the same paper. Not scope creep; the same bug.

### Quarters, not arbitrary decimals

`numeric(12,2)` alone admits 2.37 reams, which nobody hands over and which
prints 1,185 sheets off a typo. A CHECK admits multiples of **0.25**: halves
(what was asked for) and quarters (which the trade also deals in). The same
rule is stated in three places that must agree — the CHECK, the zod refine, and
the input's `step` — so nobody is refused in one for something the others
allow. **One line to loosen** if eighths turn out to be real.

`paper_parts` and `paper_sheets_per_bundle` **stay integer**. A sheet is not cut
into two and a half pieces, and a bundle does not hold 500.5 sheets.

### Three attributes on one input, each of which alone refused a half

| | was | why it refused |
|---|---|---|
| `min` | `1` | 0.25 and 0.5 refused outright — half a packet on its own is real |
| `step` | absent | defaults to `1`, so the browser refused a typed 2.5 before the server saw it |
| `inputMode` | `numeric` | a phone keypad with **no decimal point** — on the floor a half was untypeable |

The third is the one that would have survived a desktop test and failed at the
press. The component is shared by the card form and the run sheet form, so one
fix covers both.

### The derived sheet count is now floored

Every fixed bundle divides cleanly by a quarter — 100, 500 and 144 all do — so
the only route to a fractional sheet count is a **manual** bundle of an odd
size: 2.5 × 7 is 17.5. "17.5 sheets" on a card at the press is not a number
anybody can act on. Floored **down**, because rounding up invents a sheet that
is not in the godown.

This changes nothing for any card that existed before 0068: an integer quantity
times an integer bundle size is always whole, so the floor is a no-op on every
one of them. That is what made it safe to put in the shared function rather than
only on the new path.

### One conversion boundary, not a Number() in sixteen files

`paper_qty` is read back by the driver as a **string** (`"2.50"`), and every
reader downstream takes a number. `paperQtyIn` and `paperQtyOut` in
`job-cards/paper.ts` are the only places the conversion happens — the same
shape costing uses for money. Five write sites and two read sites, and nothing
else in the sixteen files that mention `paperQty` had to change.

**`paperQtyIn("")` returns null, not zero.** `Number("")` is `0`, not NaN, so a
blank reaching the boundary would have become "0 bundles" — a quantity,
confidently stated, that nobody typed. A test caught it. It is the same trap
the costing form names as *a blank box is a question, not a zero*.

### Still open

- **Nobody has typed a half on a real card.** The arithmetic, the CHECK, the
  boundary and the round trip are all proven against the real dev branch; the
  mobile keypad is reasoned about from `inputMode`, not observed on a phone.

## EE — the quotation document (31 Dec 2026)

Utkarsh, 31 Dec 2026:

> There should be an option to print a PI or Quotation PDF which has: The
> Client, Date, Ref No, Item Name (Could be multiple as well), along with items
> there should be specifications (all types manually), Qty (Can quote on
> multiple qties of the same item), +-10%, Total Cost, and add anything which
> should be there. This should only be accessible to Accounts, Amit Sir and
> Admin. All on JSS Letterhead

and, in the same breath:

> Also add terms and conditions which should be there in official quotation

Migrations **0069** and **0070**. Five routes, two new tables, 40 tests.

### No proforma invoice — asked and answered the same evening

Busy issues it. The question was put because rule 5 is explicit that this
system holds *references and dates*, not money documents, and because **0066
had deleted the dispatch challan three hours earlier** for exactly that reason:
Busy already issued it, so a second one was a second source of truth about
goods leaving the factory.

So this is one document, headed **Quotation**. It states that prices exclude
GST. It never computes a tax figure. If a customer needs a proforma to raise
their PO, that comes out of Busy.

### Typed by hand, not drawn from costing — Utkarsh's choice

The costing sheet already prints a quotation for **one** job it has costed, via
`/costing/[id]/quotation` (section DD). That path is untouched and remains the
right one when the engine has priced the job.

This is the other case, and Utkarsh chose **"Entirely typed by hand"** over
starting from a costing: several items on one sheet, each with its own typed
specification, each priced at one or more quantities. Nothing checks the price
against a cost, which is the known cost of that choice and is recorded here
rather than argued with — the office quotes jobs the engine does not cover, and
a quotation that cannot be written is worse than one that is not cost-checked.

Worth knowing why the engine could not have been used anyway: production holds
**3 costing sheets, all Draft, none approved, none with a client linked**, and
no client has more than one. A multi-item quotation drawn from approved
costings would currently have nothing to draw from.

### The number is taken on ISSUE, not when typing starts

`quote_no` was `NOT NULL`. A draft would therefore have burned a QT number the
moment somebody began typing, and abandoning that draft would leave a **gap in
an outgoing numbered document series** — the kind of thing an auditor asks
about and nobody can answer.

0070 makes it nullable, defaults the status to a new `Draft`, and
`issueQuotationAction` calls `allocateNumber(tx, "QT", quoteDate)` once, at
issue. Three CHECKs hold the shape the application promises:

- `quotation_issued_has_number` — issued implies a number.
- `quotation_issued_needs_client` — issued implies a client, linked or typed.
- `quotation_validity_days_positive`.

Each is written `issued_at is null or …`, because **a CHECK passes when its
expression is NULL** — the 0045/0046 lesson, and the reason every nullable term
in this codebase says `is null or` out loud.

The QT series already existed, and its comment already said *"allocated when
one is raised, so the series counts prices that were actually sent"*. The
behaviour now matches what was written months ago.

### 0069 and 0070 are two migrations because Postgres insists

`ALTER TYPE … ADD VALUE` then using that value as a `DEFAULT` **in the same
transaction** is refused: *unsafe use of new value "Draft" of enum type
quotation_status*. Splitting the file was not enough, because **drizzle-kit
applies all pending migrations in one transaction** — it took two separate
`drizzle-kit migrate` runs.

An earlier probe of mine said this was allowed. It was wrong: it created the
type in the same transaction, and a type created in the transaction is exempt
while a pre-existing one is not. The real failure was found by replaying the
statements by hand in a `Pool`, because drizzle-kit reported exit 1 with no
message.

### An issued quotation is never edited

It is a document a customer is holding. Changing its items or prices under the
same number means two different papers both claim to be `QT-2026-0004`, and the
factory cannot say which one binds it.

`copyQuotationAction` is the way to revise a price: a fresh draft, today's
date, same items, **no number** until it is issued. The edit screen redirects
and the action refuses — the screen is the courtesy, the action is the rule.

### Several quantities of one item are ALTERNATIVES, and the sheet will not total them

The part of this most likely to be "fixed" by somebody who has not read why.

`quotationTotal` **refuses to produce a grand total** when any item carries
more than one quantity, and says so on the sheet. Adding ₹1,30,000 and
₹1,15,000 and ₹2,05,000 for 5,000 / 10,000 / 20,000 of the same carton quotes
for buying every option at once — which nobody is being offered, on a document
a customer may sign and hold the factory to.

It also refuses when any quantity has no rate: *a blank rate reads as free*.
The screen and the sheet import the same function rather than each computing a
total, so the figure on the screen and the figure on the paper cannot drift.

Rates are `numeric(14,4)`. **Four decimals, not two**: a carton rate is
₹2.5673, and rounding to ₹2.57 moves a 15,200-piece line by ₹41.04. The line
amount is rounded to paise once, and the total sums the already-rounded lines,
so the total equals what the printed column adds up to.

### The ±10% appears twice, deliberately

As clause 2 of the terms (*quantity delivered may vary by ±10%; billing is on
the actual quantity delivered*), **and** against each quoted quantity — 10,000
prints as `±10% → 9,000–11,000`.

A customer reading only the price table sees 10,000 and expects exactly 10,000.
A tolerance that lives only in the small print is a tolerance that gets argued
about on delivery.

### The terms: seven standing, four stored, and a ruled line for a blank

Seven clauses print on **every** quotation and live in the print component, so
they cannot drift document to document: GST excluded, ±10% tolerance, approved
proof, shade variation within commercial limits, tooling charged separately,
rates subject to material prices, Delhi jurisdiction.

Four are **stored fields**, because only JSS knows them: `validity_days`,
`payment_terms`, `delivery_terms`, `freight_terms`, plus free-text
`extra_terms`. **A blank prints a ruled line, never an invented term.** The same
rule as the letterhead's missing GSTIN: a quotation that commits the factory to
payment terms nobody agreed is worse than one with a space to write them in.

### Who may see it

Exactly **ADMIN, ACCOUNTS and OWNER** — Utkarsh's three. The matrix before this
was very nearly the opposite: ORDER_DESK and DATA_ENTRY_FULL had write,
**ACCOUNTS had no key at all**, and OWNER had read. This is Amit's second
write exception after costing, for the same reason: it produces a **price in
front of a customer**.

A test names all five roles that must *not* have it, so widening it later is a
decision somebody makes rather than a side effect — which is how the two
job-work permission leaks of 29 December happened.

### The form reader walks declared ids, it does not count rows

A form cannot post a tree, so fields are named `item.<lineNo>.qty.<i>` and two
hidden fields declare which line numbers and which quantity rows are live.

**Counting from zero would have worked until the first time somebody deleted
item 2 of 3** — and then read line 3's fields into line 2's slot, printing the
carton's specification under the label's name on a document going to a
customer. There is a test that removes a middle row and asserts the deleted
item's text appears nowhere in the parsed result.

### Still open

- **Nobody has typed a quotation.** 40 tests, every CHECK proven against the
  real dev branch, all five routes compiling — but no sheet has been printed and
  handed to anybody.
- **`MAX_RATE` is ₹1,00,000 per piece and `MAX_QTY` is ten million. Both are my
  guesses**, labelled UNVERIFIED in `validation.ts`, there to catch a stray
  keypress rather than to express a rule anybody stated.
- **Validity, payment, delivery and freight have no defaults.** Every quotation
  starts with four blanks. If JSS's usual terms are stable, they belong in
  `app_setting` so the office is not retyping them — worth doing the first time
  somebody complains.

## EE2 — the challan register, 31 Dec 2026

Utkarsh: *"Also I need all challans which are made to be made here as well. Or if
made on paper type the details in the system. So no challan is lost. And challan
should have 3 copies when printed."*

**EE2-1. Which challans.** The ones JSS writes by hand: material going out to a
job-work vendor, and a party's material going back to them after we process it.
Busy keeps issuing the client delivery challan — 0066 deleted ours an hour
earlier for exactly that reason, and this does not reverse it. A client dispatch
records Busy's challan number instead of issuing a second document.

**EE2-2. One series, `CHL-YYYY-NNNN`, year-scoped on the goods' own financial
year.** One pad, one sequence, whatever goes out. A sequence is how a missing
challan becomes visible at all.

**EE2-3. The number is allocated once and written in two places.** `sendOut` and
`returnOut` allocate `CHL` inside the same transaction that writes the movement,
then write it to both the movement row and the challan. The first draft of 0071
dropped `job_work_out.challan_no` instead — it could not, because
`v_job_work_outstanding` (the whole Sent Outside register) reads that column.
The column stays. 0071 is therefore purely additive, which also means it
migrates before its code deploys, with no window.

**EE2-4. The register looks for gaps itself.** `missingNumbers()` reports every
number below the highest in a financial year with no challan against it, grouped
by the year inside the number so two years do not manufacture a gap of several
hundred between them. Utkarsh's reason was "so no challan is lost", and a
sequence only helps if somebody looks — so the register looks.

**EE2-5. A voided challan leaves NO gap.** This is the one query in the system
that deliberately reads soft-deleted rows. A voided number was still spent: the
pad was written on and the mistake was recorded. Counting it as missing would
raise an alarm every time somebody corrected themselves, and a panel people
learn to click past is worse than no panel. Caught by a test after the first
implementation filtered voided rows out — the comment above it had even excused
the behaviour.

**EE2-6. Three copies, plain words.** Consignee copy / Transporter copy / Our
copy, in the order they are handed over, each on its own page with a filled
black label bar. Utkarsh chose plain words over Original / Duplicate /
Triplicate. Every sheet says "Not a tax invoice." — Busy issues those.

**EE2-7. A challan written on paper is marked as a record, not a document.**
`origin` is `'Issued here'` or `'Written on paper'`. A typed-in one prints with
a band reading that it records a challan already issued, so nobody hands a
vendor a second copy of one they already have.

**EE2-8. Two blank ruled rows on every printed challan.** Goods get added at the
gate after the paper is written. A ruled line invites the pen; a dash does not.
Same rule as the letterhead's absent GSTIN and the party job card's blanks.

**EE2-9. Who may write one mirrors who may send goods out, exactly.** Pinned as
an equality in the tests rather than a copied list, because `sendOut` and
`returnOut` write a challan in the same transaction as the movement — if the two
drifted apart, sending goods out would start failing for whoever lost it.

**EE2-10. The free-text "Our challan no." box is gone from the return form.**
It was a clerk typing a number the system can allot. Replaced by a note saying
the challan is written automatically, in three copies.

## EE3 — the party job card reads as its own document, 31 Dec 2026

Utkarsh: *"Don't remove those 5 bands. Because sometimes we order the paper or
plate for job work. But it should be distinguishably different from the current
Job Card of JSS."*

**EE3-1. All five bands stay** — check list, paper supply by, plate supply by,
plate job ID, paper detail. JSS does sometimes buy the paper or make the plate
for a party's job, so the bands have to be there to be filled.

**EE3-2. On a party's card a blank prints a ruled line, not a dash.** A party
consignment has no design and no press run behind it, so the system holds
nothing to print. `—` reads as "not applicable" and gets skipped; a line reads
as "write it here". This is what makes keeping the bands worth anything.

**EE3-3. The sheet is unmistakable at arm's length.** `JOB WORK CARD` reversed
white on a solid black bar, "Not our material" under the number, and the party
band at `border-2` against our own job's single rule. It survives printing
because `print-color-adjust: exact` is already set on the sheet.

## FF — permissions an administrator can change, 1 Jan 2027

Utkarsh: *"Make an admin panel so I can take and give perms to people. Only
available to ADMIN."* He chose **role-level** over per-person when asked: one
rule per role, so "what can Accounts do" keeps a single answer.

**FF-1. The table holds overrides only, never the whole matrix.** No row means
"use the default in roles.ts". A resource added in code therefore arrives with
the access it was designed with, instead of being invisible until somebody
edits a grid; "put it back" is a delete rather than a guess at what it was; and
the decisions written beside each role in roles.ts keep meaning something.

**FF-2. Setting a cell back to its default DELETES the row.** Storing a row
that says the default would freeze today's design into the database — change
the default in code later and a role nobody deliberately touched would silently
keep the old answer.

**FF-3. `'none'` is a stored value.** It is the only way to TAKE AWAY something
the code grants; leaving the row out merely restores the default, which is the
opposite of what was asked for.

**FF-4. The database refuses to let ADMIN lose the admin screen**, by CHECK —
not only in the action. One wrong click would otherwise lock every
administrator out of the only screen that could undo it, and the way back is a
developer with database credentials at night. The action adds a second refusal:
you cannot take the admin screen from your own role either.

**FF-5. Permissions are loaded on every request, in the lookup that was already
there.** `readActiveUser()` already re-read the user per page so that
deactivating an account means something before the 8-hour token expires. The
same argument applies exactly to a permission change, so the grants ride along
with it. A change applies on the next page load; nobody signs out.

**FF-6. `can()` still answers from the code when given a bare role.** The
1,300-odd tests that pin this matrix are asserting the DESIGN. If a row in a
database branch could change their answer they would stop testing the design
and start testing whatever somebody last clicked. `can(user, …)` uses the
request's grants; `can("ADMIN", …)` uses the file.

**FF-7. Pairings are warned about, not enforced.** Four resource pairs exist
where a control is offered on one and the action behind it checks another. Each
was a real bug found by Utkarsh rather than by a test. The screen names them
and says what will happen; it does not overrule, because wanting one without
the other is sometimes legitimate.

**FF-8. Four resources are labelled "no screen yet".** invoice, receipt,
ar_ledger and reports are enforced nowhere. They are shown and labelled rather
than hidden, because hiding a row the matrix still contains is how somebody
later concludes the panel lies.

## FG — the confirm dialog never reached its form, 8 Dec 2026 – 1 Jan 2027

Utkarsh: *"voiding a quotation draft isn't happening."*

**FG-1. What was wrong.** `ConfirmButton` put a `type="submit"` inside
`AlertDialog.Portal`, which renders into `document.body`. A submit button's
form owner is its nearest ANCESTOR form element — portalled out, it had none,
so the browser ignored every click. The comment above it claimed the button was
"inside the form": it was, in the React tree, and nowhere near it in the DOM.

**FG-2. What it cost.** Fourteen guarded actions did nothing at all for three
and a half weeks: voiding and issuing a quotation, voiding a challan, recording
a job-work return, receiving material back from a vendor, retiring a design,
removing a tool, attaching a consignment to a card, adding a job-work party or
process, and the large petty-cash entry confirm. **No test caught it, because
nothing in the suite renders a component.** Utkarsh found it.

**FG-3. The fix.** A marker span that is NOT portalled finds the form with
`closest("form")`, the form is given an id if it has none, and the dialog's
button points at it with the `form` attribute. One code path, a real submit, no
scripted `.click()`.

**FG-4. `form.id` is a trap, and the first fix fell into it.** A form exposes
its named controls as its own properties, and nearly every form here carries
`<input type="hidden" name="id">` — so `form.id` returns that INPUT ELEMENT.
The first attempt would have written `form="[object HTMLInputElement]"` on
every screen: the same silence in a new coat. `getAttribute("id")` is the only
safe read. **TypeScript cannot see this** — `HTMLFormElement.id` is declared as
a string. A browser probe caught it.

**FG-5. The dialog closes when the submission starts, not on the click.**
Closing in the click handler can unmount the button before the browser reaches
the default action, which would reintroduce the same silence by another route.

**FG-6. The button is disabled until the form is found**, so it is never a
control that silently does nothing — the exact failure being replaced.

## FH — removing job work recorded by mistake, and jsdom (1 Jan 2027)

**FH-1. An arrival and a send-out can now be removed.** Utkarsh: *"There
should be an option to remove job work if added by mistake as well."* Until
this there was no way back from either: `receiveInAction` and `sendOutAction`
could record a movement and nothing could unrecord it, so the only remedy was
a developer with database credentials. Both are soft deletes — the row stays,
struck through, with who removed it and when.

**FH-2. It refuses rather than cascades.** A consignment with returns against
it, on a job card, or already billed is not a typo: somebody counted material
at the gate, the floor may be holding a printed sheet, Busy has the bill. Each
case says which thing to undo first and leaves the decision with the person.
The alternative — dragging that history into the bin on one click — would
destroy work somebody did, and the thing destroyed would be a measurement.

**FH-3. The refusals live in `queries.ts`, not inside the action.**
`whyConsignmentCannotBeRemoved` and `whySendOutCannotBeRemoved`, each called by
its action inside the transaction. A server action reads cookies, so a rule
written inside one can only ever be exercised by a person clicking it — which
is exactly how fourteen confirm buttons sat dead for three and a half weeks.
Same shape as `manualCloseEligibility`.

**FH-4. The challan goes with the movement.** Send-out and return each write
their challan in the same transaction (0071), so voiding the movement and
leaving the challan would put a document in the register for goods that never
moved — and that register's only job is to be the list of what left. The
NUMBER stays spent: the row is struck through, not deleted, so the gap check
does not report it missing. **This also fixed `voidReturnAction`, which had
been leaving its challan behind since 0071 shipped.**

**FH-5. Remove is offered only where it could succeed.** On the inward
register it sits last and separated, because it is the one control on that card
that says the material is *not* here. On the outward register it appears only
on the open list: a closed consignment has its material back and counted, so
the action would refuse it anyway, and a button that always refuses teaches
nothing.

**FH-6. Removing is still not editing.** The quantity on a challan is what the
vendor received and cannot be changed — that rule stands. A typed-in
consignment that never happened is a different thing: a row saying goods moved
when they did not, which makes the register wrong in the direction that
matters, since it would chase a vendor for material nobody sent.

**FH-7. jsdom is in, and the suite renders components for the first time.**
`jsdom`, `@testing-library/react`, `@testing-library/user-event` and
`@vitejs/plugin-react`, all dev dependencies, per-file via
`// @vitest-environment jsdom`. The config needed `plugins: [react()]` because
`tsconfig.json` sets `jsx: "preserve"` for Next's own transform, and setting
`esbuild.jsx` alone is not enough on Vitest 4 — without it a `.tsx` test file
is read as invalid JavaScript and nothing is collected.

**FH-8. jsdom does not reproduce the `form.id` trap, and the test says so.**
In a real browser a form exposes its named controls as its own properties, so
with `<input name="id">` present, `form.id` returns that input element. Measured
in jsdom on 1 Jan 2027: it still returns a string. So the component test
**cannot** catch that mistake and a green run there is not evidence against it.
What caught it was a probe in a real browser; what guards it now is the
source-level check in `tests/permission-surface.test.ts`. The limitation is
written into the test rather than left for somebody to rediscover.

## FI — a job-work process says which kind, and the card asks for everything (2 Jan 2027)

Utkarsh, on the job-work-in register: *"I think Job Work in is a bit weird, add
paper cutting as well. And in the processes list what type of processes to be
happening, like Lamination (Matt or Gloss). Also add in silver lamination
everywhere a type of normal silver lamination."* Then, separately: *"when you
make the job work job card, it should give options to add all things
manually."*

Four changes, and one of them uncovered why the register felt weird.

### What was actually wrong

The process picker offered the **floor stage list** — the seventeen stages a job
moves through. So it offered *Design* and *Material Ready* as things a party
might send material in for, which nobody does, and it could not say **which**
lamination because a stage answers "where is this job", not "what is being done
to it". That is the weirdness: two different questions answered by one list.

And there was no **paper cutting** anywhere. `DIE_CUT` and `EMBOSS_DIE_CUT` are
cutting a shape with a die — a different machine and a different operation from
a guillotine. Parties send material in for just cutting, so it had to exist both
as a floor stage and as something a consignment can be booked in for.

### The vocabulary, not a second "type" column

The obvious move was a free-text `process_type` beside `stage_code`. Rejected:
the **fabrication vocabulary** already encodes exactly this shape — fourteen
options, each with its own values, N. Lamination already offering Matt and
Gloss. It is a table rather than an enum, so a new process needs no deploy, and
a composite foreign key to `(id, option_id)` means the database itself refuses
"Gold lamination". A parallel free-text column would have given two answers to
the same question inside a month.

`Normal` joins Wet and Thermal on silver lamination, seeded the way 0019 seeded
the rest.

**Both were appended, not inserted, and the first draft got that wrong.** Paper
cutting went in at sequence 5 and `Normal` likewise, reasoning in each case that
the thing belongs first — paper is cut before anything else, and a default that
sits third is picked wrongly from. Both arguments ignore what this table is: the
vocabulary **is** the job card's printed fabrication checklist, and its order
follows the paper card top to bottom. Inserting at the front reordered a printed
list that people read in a fixed order. Three tests assert that list verbatim
and caught it, which is exactly what they are for. Appended instead, so nothing
already on the card moves — at the cost of every production job card printing
one more checklist line, which is a real consequence of paper cutting existing
at all and is one line in 0073 to take back out.

### 0074 — the vocabulary learns its stage

A consignment booked in for lamination must still reach a floor stage, so
`fabrication_option` gained a nullable `stage_code`. Twelve of the fourteen map.
**Varnish and Binding are deliberately left NULL**: the floor has no such stage,
and the picker offers only options that map, because offering work the floor
cannot record is a promise nobody can keep.

### 0073's index had to move

The old unique index was `(consignment, stage)` — one row per stage — so a
consignment wanting **both matt and gloss lamination could not be recorded at
all**. It is now `(consignment, stage, option)` with **`NULLS NOT DISTINCT`**,
verified on Postgres 18.7. That combination is the whole of it: matt and gloss
coexist, while two *kindless* rows at one stage still collide. A plain unique
index treats every NULL as different, which would have made the nullable column
a hole in the duplicate guard rather than a feature.

### 0075 — the printed card is where it matters

0073 let the kind be recorded and that was not enough: `v_job_work_in_status`
aggregated the **stage name**, so a consignment for matt lamination still
printed a bare "Lamination" on the sheet the floor works from. The whole point
would have been lost one join later. The view now prefers the service and its
value, `OR REPLACE` rather than drop-and-recreate because
`v_job_work_party_dues` reads from it.

Its joins to the vocabulary are **LEFT, deliberately**. A process recorded
before 0073, or one whose option was since retired, must still appear and fall
back to its stage name. An inner join would silently print *fewer* processes
than the consignment has, which is worse than printing a bare stage name.

### The kind is required where there is one, checked in the action

Only the database knows which options have values, so both `receiveInAction`
and `addProcessAction` read the option, refuse when it has values and none was
chosen, and **take the stage from the option rather than from the form**. A form
that posts both invites "stage LAMINATION, kind Binding" from anybody posting to
the action directly.

### The card asks for everything

`raiseCardForConsignmentAction` wrote **three columns of twenty-eight** — the
number, the date, "Planned" — so the card was born empty and its printed sheet
came out as ruled lines for somebody to fill in by hand. Nothing could be
inherited: a consignment has no design behind it.

Built as a **third mode on the existing card form** rather than a second form.
Two forms would be two places to add a column and one place to forget, and this
way the raise form and the card page's own Edit cannot drift apart. `jobwork`
mode posts to the raise action, carries a consignment instead of a PO item, and
offers no ganging, because the raise action does not put a consignment on a
shared plate and a control whose value would be ignored is worse than no
control.

`raiseJobWorkCardSchema` is `releaseSchema` minus the PO item, for the same
reason.

### The bug that found itself

The first draft of `parseRaiseJobWorkCardForm` spread `parseReleaseForm`'s data
and nothing else. `parseReleaseForm` **fails** when `poItemId` is absent — which
it always is here — and a failed `safeParse` carries no data, so the spread
contributed nothing: **the parse reported success and kept exactly one field**,
the consignment id. A clerk would have filled in the paper, pressed save, been
told it worked, and got an empty card.

Caught by probing it before shipping, not by a test. `parsePlanForm` already
knew this trap and worked around it with a comment; the field list is now shared
between both parsers, because three copies is three places to add a column and
two to forget — and forgetting is invisible, by exactly that mechanism.

### Not done, and why

**Costing keeps its own lamination list** — None, Matte, Gloss, Silver, Thermal
Matte, Thermal Gloss — each priced by a divisor, silver at 175. Splitting silver
into Normal/Wet/Thermal there needs **three rates nobody has given me**, and an
invented divisor would put a made-up number into a cost sheet. Left alone.
