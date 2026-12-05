import { eq, getTableName } from "drizzle-orm";
import type { InferInsertModel, InferSelectModel, SQL } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";

import type { Role } from "@/auth/roles";

import { db } from "./index";
import { auditLog } from "./schema";

/**
 * THE AUDIT WRAPPER — the only write path in this application.
 *
 * Nothing outside this file may call db.insert / db.update / db.delete on a
 * business table. Everything goes through the five functions below, which
 * exist to make three of the non-negotiables true rather than aspirational:
 *
 *   3. Every write is audited.  The mutation and its audit_log row are written
 *      inside ONE transaction, so a change can never land without its trail.
 *      This is enforced by the database, not by anyone remembering to log.
 *
 *   7. Soft delete only.        There is no hard-delete function here. The
 *      application physically cannot issue a DELETE.
 *
 *   B2. OWNER is read-only.     Checked here, at the choke point, rather than
 *      per screen — so a future page that forgets its guard still cannot let
 *      an OWNER write anything. There are exactly SIX documented exceptions
 *      — delegation (G2/J26), saying who chases an enquiry (K15), adding an
 *      enquiry or a client (K20), closing a job by hand (section X), and the
 *      petty cash tin (section CC) — and all five are declared below rather
 *      than in the modules that benefit from them: a rule enforced in one file
 *      and excepted in another is a rule that quietly stops being true.
 *
 *      The fifth is the only one that is not field-level, and the reason it
 *      can be that wide without being vague is that the table it names has no
 *      update path anywhere in the application. Read CC2 before widening it.
 *
 * If you find yourself wanting to bypass this for a bulk operation, pass a
 * transaction in instead (every function takes an optional `tx`), so the whole
 * batch stays inside one transaction and one audit trail.
 */

/** Seeded in migration 0003. Fixed so it can be referenced without a lookup. */
export const SYSTEM_USER_ID = "00000000-0000-0000-0000-000000000000";

export type Actor = { id: string; role: Role };

/**
 * For writes with no human behind them: the nightly PO-status recompute, the
 * Phase 2 historical import, seed scripts. Decision C4.
 */
export const SYSTEM_ACTOR: Actor = { id: SYSTEM_USER_ID, role: "ADMIN" };

/** Thrown when an OWNER attempts any write. Caught and shown as a 403. */
export class ReadOnlyRoleError extends Error {
  constructor(readonly role: Role) {
    super(`${role} is a read-only role and cannot modify data.`);
    this.name = "ReadOnlyRoleError";
  }
}

/* -------------------------------------------------------------------------- */
/* The ONE exception to B2 (decision G2)                                       */
/* -------------------------------------------------------------------------- */

/**
 * THE ONE EXCEPTION TO "OWNER NEVER WRITES" — delegation, and only delegation.
 *
 * G2 granted it so Amit could mark his OWN tasks done and therefore appear on
 * the scorecard. J26 turned it round: he is the person work flows FROM, so he
 * DELEGATES to anyone and nobody delegates to him. The scorecard now measures
 * the people he delegates to, which is what it was always for.
 *
 * Three shapes are permitted and nothing else:
 *
 *   1. CREATING a task for somebody else — never for himself, and never for
 *      another OWNER;
 *   2. changing what he asked for on a task HE delegated — the task text, the
 *      date, the level, and cancelling it;
 *   3. reporting on a task assigned to him, which survives only for rows that
 *      predate J26, since no new one can be created.
 *
 * WHY IT LIVES HERE and not in the delegation module: B2 is enforced at this
 * choke point, so its exception has to be visible at the same choke point.
 * Enforcing a rule in one file and excepting it in another is how the rule
 * quietly stops being true.
 *
 * WHY THIS IS NARROWER THAN A SECOND ACCOUNT. Giving Amit a second non-OWNER
 * login looks more conservative because it leaves this file alone, but it
 * grants an entire role's write surface to buy that appearance — and it breaks
 * one-person-one-identity in the audit log, which E11 already established this
 * system depends on.
 *
 * THE EXACT BOUNDARY. The table is `delegation_task` and nothing else, in every
 * case. `auditedAppend`, `auditedSoftDelete` and `auditedRestore` still refuse
 * an OWNER outright — a delegated task is cancelled by status, not deleted.
 *
 * On INSERT: `assigned_to` must not be the actor. He cannot author his own
 * accountability, which is the half of G2 that J26 keeps. That the target is
 * not another OWNER is enforced by the delegation module and by a database
 * trigger, not here — this file knows roles, not who holds them.
 *
 * On UPDATE, one of two things must hold, and the row is read from the DATABASE
 * inside the transaction so ownership is verified rather than asserted:
 *
 *   - the stored `assigned_to` is the actor, and every field is in
 *     SELF_WRITABLE_FIELDS; or
 *   - the stored `assigned_by` is the actor, and every field is in
 *     DELEGATOR_WRITABLE_FIELDS.
 *
 * WHAT THE TWO LISTS BUY IS THE POINT OF THE WHOLE MODULE. An assignee reports
 * progress and cannot move the goalposts: `expected_date`, `task` and
 * `assigned_to` are absent from the first. A delegator owns what the task is
 * and when it is due but does not report on it: `completed_at` and
 * `blocker_note` are absent from the second. Neither list contains
 * `assigned_to`, so no OWNER write can move a task to a different person —
 * reassignment stays an ADMIN action.
 *
 * tests/delegation-owner.test.ts pins every one of these in both directions.
 * These lists are narrow in FACT only for as long as those tests pass — adding
 * a word to either is a change that looks innocuous a year from now.
 */
const OWNER_SELF_WRITE_TABLE = "delegation_task";

const SELF_WRITABLE_FIELDS: ReadonlySet<string> = new Set([
  "status",
  "completedAt",
  "blockerNote",
]);

/** What the person who SET the task owns — mirrors DELEGATOR_FIELDS (G3). */
const DELEGATOR_WRITABLE_FIELDS: ReadonlySet<string> = new Set([
  "task",
  "expectedDate",
  "level",
  // Cancelling is a delegator action, never an assignee one (G3).
  "status",
]);

/**
 * Whether this exact update is the sanctioned exception.
 *
 * `before` is the row as the DATABASE currently holds it, read inside the same
 * transaction. Ownership is therefore verified rather than asserted: a caller
 * cannot smuggle `assignedTo` in with the values and have it believed, because
 * the value checked here was never supplied by the caller at all.
 */
function isOwnerDelegationUpdate(
  actor: Actor,
  table: PgTable,
  values: Record<string, unknown>,
  before: Record<string, unknown>,
): boolean {
  if (getTableName(table) !== OWNER_SELF_WRITE_TABLE) return false;

  // Every field, not merely one of them. A single disallowed key refuses the
  // whole update rather than silently dropping it.
  const all = (allowed: ReadonlySet<string>) =>
    Object.keys(values).every((field) => allowed.has(field));

  if (before.assignedTo === actor.id) return all(SELF_WRITABLE_FIELDS);
  if (before.assignedBy === actor.id) return all(DELEGATOR_WRITABLE_FIELDS);

  return false;
}

/**
 * Whether this insert is the sanctioned one: an OWNER raising a task for
 * somebody else.
 *
 * `assigned_to` IS taken from the caller here, unavoidably — the row does not
 * exist yet to read it from. What that buys an attacker is nothing: the only
 * value worth forging is the actor's own id, and that is the one this refuses.
 */
function isOwnerDelegationInsert(
  actor: Actor,
  table: PgTable,
  values: Record<string, unknown>,
): boolean {
  if (getTableName(table) !== OWNER_SELF_WRITE_TABLE) return false;
  return values.assignedTo !== undefined && values.assignedTo !== actor.id;
}

/* -------------------------------------------------------------------------- */
/* The SECOND exception to B2 — saying who chases an enquiry (K15)             */
/* -------------------------------------------------------------------------- */

/**
 * AN OWNER MAY SET `enquiry.owner_user_id`, AND NOTHING ELSE ON THAT TABLE.
 *
 * This is a second carve-out from B2 and it is written here, beside the first,
 * rather than inside the enquiry module — for the reason J26 gives: an
 * exception that lives next to the rule is one the next person reads, and an
 * exception buried in a feature is one they find out about.
 *
 * WHY IT IS DEFENSIBLE ON THE SAME REASONING AS J26. Allocating work is the
 * one thing an owner does that is not running the business through somebody
 * else's screen. J26 conceded that for `delegation_task`; deciding who chases
 * an enquiry is the same act against a different table. Amit cannot raise an
 * enquiry, cannot edit what it says, cannot change its status, cannot delete
 * it — `enquiry` is still `read` for OWNER in the matrix, so every route into
 * this module refuses him. The single field below is the whole of it.
 *
 * NO `before` CHECK, unlike the delegation update. There is no ownership to
 * verify: an owner may hand ANY enquiry to anybody, which is what allocating
 * work means. The narrowness here is entirely in the field list.
 *
 * WHAT THIS COSTS, and it is the same cost J26 wrote down. B2 is no longer a
 * sentence with one exception; it is a sentence with two, and the second is
 * always easier to add than the first. The field list is narrow in FACT only
 * while tests/enquiry-owner.test.ts passes — adding a word to it is a change
 * that will look innocuous a year from now.
 */
const OWNER_ASSIGNABLE_TABLE = "enquiry";

const OWNER_ASSIGNABLE_FIELDS: ReadonlySet<string> = new Set(["ownerUserId"]);

function isOwnerEnquiryAssignment(
  table: PgTable,
  values: Record<string, unknown>,
): boolean {
  if (getTableName(table) !== OWNER_ASSIGNABLE_TABLE) return false;

  // Every field, not merely one of them — a single disallowed key refuses the
  // whole update rather than silently dropping it.
  const keys = Object.keys(values);
  return keys.length > 0 && keys.every((field) => OWNER_ASSIGNABLE_FIELDS.has(field));
}

/* -------------------------------------------------------------------------- */
/* The THIRD exception to B2 — adding an enquiry or a client (K20)             */
/* -------------------------------------------------------------------------- */

/**
 * AN OWNER MAY INSERT INTO `enquiry` AND `client`, AND UPDATE NEITHER.
 *
 * Amit takes calls. An enquiry he has to relay to a desk to be typed is an
 * enquiry recorded a day late or not at all, and a new customer on that call
 * is a client nobody else can add for him. So he records the enquiry and adds
 * the client himself — and that is the whole of it. What already exists he
 * still cannot edit or remove: updates to `client` are refused, updates to
 * `enquiry` are refused except the K15 field, and soft delete refuses him as
 * it always has. Creating is the one write that cannot rewrite anybody else's
 * work.
 *
 * The matrix grants him "create" and not "write" on both resources, so the
 * screens offer exactly what this permits. That pairing is the lesson of the
 * J26 correction: a form that asks a question the wrapper will refuse is not a
 * permission, it is a bug with a delay on it.
 *
 * WHAT THIS COSTS. B2 now has three exceptions, and the third is a whole row
 * rather than a field. tests/owner-create.test.ts pins both halves — that the
 * two inserts work, and that nothing else on either table came with them.
 * Adding a table to this set is a change that will look innocuous a year from
 * now.
 */
const OWNER_CREATABLE_TABLES: ReadonlySet<string> = new Set(["enquiry", "client"]);

function isOwnerCreate(table: PgTable): boolean {
  return OWNER_CREATABLE_TABLES.has(getTableName(table));
}

/* -------------------------------------------------------------------------- */
/* The FOURTH exception to B2 — closing a job by hand (section X)              */
/* -------------------------------------------------------------------------- */

/**
 * AN OWNER MAY CLOSE A JOB BY HAND, AND REOPEN ONE, AND NOTHING ELSE ON
 * `po_item`.
 *
 * Asked for by Utkarsh on 18 Nov 2026: the close belongs to "the DEO and admin
 * and owner". ADMIN and DATA_ENTRY_FULL already hold `purchase_order: "write"`
 * and need nothing here. OWNER is `read`, and B2 refuses an OWNER write at this
 * choke point regardless of the matrix — so the grant has to be written here or
 * it does not exist.
 *
 * WHY IT IS DEFENSIBLE. Accepting a shortfall is a commercial write-off: we are
 * not going to print the remaining pieces and we are not going to bill for
 * them. That is Amit's decision more than anybody's, and the three preceding
 * exceptions all turn on the same reasoning — an owner may do the thing that is
 * his to decide, through a field list narrow enough to be read in one breath.
 *
 * THE EXACT BOUNDARY. The table is `po_item` and nothing else. Two shapes are
 * permitted:
 *
 *   1. CLOSING — all three of `closedManuallyAt`, `closedBy`, `closeReason`
 *      present, and `closedBy` IS THE ACTOR. He may not record somebody else
 *      as the person who took the decision.
 *   2. REOPENING — all three set to null, which is the only way back.
 *
 * Any other key in the same update refuses the whole update. So this cannot
 * carry a quantity, a committed date, a rate or a status along with it — and
 * `status` in particular is refused twice over, here and by the database's own
 * guard trigger, which only the two sanctioned writers can open.
 *
 * WHAT IT DOES NOT GRANT. `auditedInsert` is untouched, so he cannot create a
 * job already closed (the database refuses that too, in 0048).
 * `auditedSoftDelete` and `auditedRestore` still refuse an OWNER outright — a
 * job is closed, never deleted.
 *
 * WHAT THIS COSTS. B2 now has four exceptions, and this is the first to reach
 * the order book. tests/manual-close.test.ts pins both directions — that the
 * close and the reopen work for an OWNER, and that nothing else on `po_item`
 * comes with them. Adding a field below is a change that will look innocuous a
 * year from now.
 */
const OWNER_CLOSABLE_TABLE = "po_item";

const MANUAL_CLOSE_FIELDS = ["closedManuallyAt", "closedBy", "closeReason"] as const;

function isOwnerManualClose(
  actor: Actor,
  table: PgTable,
  values: Record<string, unknown>,
): boolean {
  if (getTableName(table) !== OWNER_CLOSABLE_TABLE) return false;

  const keys = Object.keys(values);

  // Exactly the three fields, no more and no fewer. A partial update would be
  // refused by the all-or-none CHECK anyway; refusing it here makes the reason
  // a sentence rather than a constraint violation.
  if (keys.length !== MANUAL_CLOSE_FIELDS.length) return false;
  if (!MANUAL_CLOSE_FIELDS.every((field) => keys.includes(field))) return false;

  const allNull = MANUAL_CLOSE_FIELDS.every(
    (field) => values[field] === null || values[field] === undefined,
  );
  if (allNull) return true; // reopening

  const allSet = MANUAL_CLOSE_FIELDS.every(
    (field) => values[field] !== null && values[field] !== undefined,
  );

  // Closing: he signs his own name to it, never anybody else's.
  return allSet && values.closedBy === actor.id;
}

/* -------------------------------------------------------------------------- */
/* The FIFTH exception to B2 — the petty cash tin (section CC)                 */
/* -------------------------------------------------------------------------- */

/**
 * AN OWNER MAY ADD AND VOID PETTY CASH ENTRIES. ANY ENTRY, NOT ONLY HIS OWN.
 *
 * Utkarsh, 20 Nov 2026: *"only accountant and owner can add data or remove data
 * from it"*. Asked how narrow to make it, he chose the wide reading knowingly.
 *
 * WHY IT IS NOT SELF-ONLY, which is the shape every other exception here takes.
 * The tin is Amit's money and two people keep the book — he hands cash out,
 * Pradeep spends it and writes it up. A carve-out limited to rows he created
 * would leave him looking at a figure he knows is wrong and unable to touch it,
 * and the first thing anybody does with a cash book is correct it. Self-only
 * would have been tidier here and useless there.
 *
 * WHY THE WIDTH IS STILL BOUNDED, and this is the part that matters: there is
 * nothing else on this table to grant. The module has NO update path — no
 * action, no form, no server function edits a petty cash row — because an entry
 * typed wrong is voided and typed again. So "an OWNER may write petty_cash"
 * cannot mean changing an amount after the fact; it means insert, void and
 * un-void, which is exactly what the three call sites below allow and nothing
 * more. `auditedUpdate` is deliberately NOT given this exception, so the day
 * somebody adds an edit form, the wrapper refuses the OWNER until this comment
 * is read and a decision is made on purpose.
 *
 * WHY VOID AND UN-VOID BOTH. A void is how this system removes anything
 * (non-negotiable 7), so refusing it would mean refusing the "remove data" half
 * of the request outright. Un-void follows for the same reason the close has a
 * reopen: a mis-void with no way back is a worse trap than the mis-void.
 *
 * WHAT THIS COSTS, written down in the same place the other four wrote theirs.
 * B2 was "OWNER never writes, except these narrow field lists". It is now
 * "OWNER never writes, except these narrow field lists, and one whole table".
 * That is a real weakening and the honest thing is to say so here rather than
 * let the list grow quietly. tests/petty-cash.test.ts pins all of it: that the
 * insert, the void and the un-void work for an OWNER, and that an update of a
 * petty cash row still throws for him.
 */
const OWNER_PETTY_CASH_TABLE = "petty_cash";

function isOwnerPettyCash(table: PgTable): boolean {
  return getTableName(table) === OWNER_PETTY_CASH_TABLE;
}

/* -------------------------------------------------------------------------- */
/* The SIXTH exception to B2 — costing and quotations (section DD)             */
/* -------------------------------------------------------------------------- */

/**
 * AN OWNER MAY WRITE A COSTING SHEET. THE WHOLE TABLE, INCLUDING UPDATE.
 *
 * Utkarsh, 5 Dec 2026: *"only visible to owner, accounts and admin and all can
 * write as well"*. He was asked who should see it and answered with who should
 * write it, unprompted, which is as explicit as this gets.
 *
 * WHY THE MARGIN MAKES THIS DIFFERENT FROM EVERY OTHER SCREEN. B2 exists
 * because an owner who edits operational records destroys the trail the records
 * are for — a stage event he moved, an order he re-dated. A costing is not a
 * record of what happened; it is a proposal about what to charge, made before
 * anything happens, and the margin on it is the single number in this system
 * that is HIS to choose and nobody else's. Refusing him a write here would not
 * protect any history; it would just mean the owner of the business cannot
 * price a job without asking an employee to type it.
 *
 * THIS IS THE WIDEST EXCEPTION IN THE FILE, and wider than CC2 in the way that
 * actually counts. Petty cash is one whole table but has NO update path at all,
 * so "write" there cannot mean changing a figure after the fact. Costing does
 * have one — a draft is edited, that is what a draft is — so this exception
 * genuinely lets an OWNER change numbers on an existing row. Said plainly: B2
 * is now "OWNER never writes, except these narrow field lists, one whole
 * append-and-void table, and one whole editable table."
 *
 * WHAT STILL BOUNDS IT, in three places that are not this one:
 *
 *   1. An APPROVED sheet is immutable to everybody, not only to him. That is
 *      enforced in src/modules/costing/actions.ts, which refuses an update
 *      whose current status is 'Approved', and at the database, where
 *      `costing_sheet_quotation_paired` will not let a quotation exist on a
 *      row that is not Approved. So the wide write is a write over DRAFTS.
 *   2. Nothing downstream moves. A costing has no effect on an order, an item,
 *      a stage or a dispatch; it produces a document. There is no history here
 *      for a bad write to rewrite, which is the whole premise above.
 *   3. R1 is untouched. This is a pre-order estimate, not a posting, and no
 *      amount from it reaches a ledger.
 *
 * tests/costing-roles.test.ts pins it: the insert, the update, the void and the
 * un-void all work for an OWNER; the same four refuse for every role the matrix
 * leaves out; and an update of an approved sheet refuses for an OWNER too.
 */
const OWNER_COSTING_TABLE = "costing_sheet";

function isOwnerCosting(table: PgTable): boolean {
  return getTableName(table) === OWNER_COSTING_TABLE;
}

export class RecordNotFoundError extends Error {
  constructor(table: string, id: string) {
    super(`No ${table} with id ${id}.`);
    this.name = "RecordNotFoundError";
  }
}

/**
 * Fields whose VALUES must never reach the audit log.
 *
 * An audit trail containing password hashes is a second copy of the credential
 * table with weaker access control — audit rows are read by more people, for
 * longer, than app_user ever is. The log records THAT a credential changed;
 * it must not record what it changed to.
 */
const REDACTED_FIELDS = new Set(["passwordHash", "password_hash"]);

function redact(row: Record<string, unknown> | null | undefined) {
  if (!row) return null;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    out[key] = REDACTED_FIELDS.has(key) ? (value === null ? null : "[redacted]") : value;
  }
  return out;
}

/**
 * Tables this wrapper can operate on: everything carrying the standard column
 * set from _shared.ts. stage_event and audit_log are deliberately excluded —
 * both are append-only, and the database refuses to update or delete them.
 */
type AuditableTable = PgTable & {
  id: PgColumn;
  createdBy: PgColumn;
  updatedBy: PgColumn;
  deletedAt: PgColumn;
};

/**
 * Append-only tables, which cannot satisfy AuditableTable and must not be
 * asked to (decision C6).
 *
 * stage_event is the only one. It has no updated_by, no deleted_at and no
 * updated_at, because it is never updated and never deleted — the database
 * raises on both. What it has instead is `entered_by`, which is the append-only
 * counterpart of created_by, and requiring it in the type is what makes an
 * unattributed event impossible to write rather than merely discouraged.
 *
 * audit_log is also append-only but is deliberately NOT reachable here: it is
 * written by this file and auditing it would be circular.
 */
type AppendOnlyTable = PgTable & {
  id: PgColumn;
  enteredBy: PgColumn;
};

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Runner = typeof db | Tx;

/**
 * Runs `fn` inside a transaction. If the caller already has one, it is reused
 * so several audited writes commit or fail together; otherwise a fresh one is
 * opened for this single write.
 */
function inTransaction<T>(tx: Runner | undefined, fn: (r: Runner) => Promise<T>): Promise<T> {
  if (tx) return fn(tx);
  return db.transaction((fresh) => fn(fresh));
}

function assertCanWrite(actor: Actor) {
  if (actor.role === "OWNER") throw new ReadOnlyRoleError(actor.role);
}

type AnyRow = Record<string, unknown>;

/**
 * Drizzle's query builders are generic over a *concrete* table; they cannot
 * express "any table that has these columns", which is exactly what a generic
 * wrapper needs. Rather than scatter casts through every function, the whole
 * untyped boundary is this one interface, describing the narrow slice of the
 * builder API used below.
 *
 * The exported signatures stay fully typed, so call sites get real checking on
 * both the values they pass and the row they get back. The unchecked part is
 * confined to a file that gets read carefully.
 */
type GenericWriter = {
  insert(table: PgTable): {
    values(values: AnyRow): { returning(): Promise<AnyRow[]> };
  };
  update(table: PgTable): {
    set(values: AnyRow): {
      where(condition: SQL): { returning(): Promise<AnyRow[]> };
    };
  };
  select(): {
    from(table: PgTable): { where(condition: SQL): Promise<AnyRow[]> };
  };
};

const generic = (r: Runner) => r as unknown as GenericWriter;
const typed = (r: Runner) => r as typeof db;

export async function auditedInsert<T extends AuditableTable>(
  actor: Actor,
  table: T,
  values: InferInsertModel<T>,
  tx?: Runner,
): Promise<InferSelectModel<T>> {
  // An OWNER may raise a delegated task for somebody else (J26), add an
  // enquiry or a client (K20), put an entry in the petty cash book (CC2), or
  // take a costing (DD2), and nothing else. Every other insert by an OWNER is
  // still refused here.
  if (
    actor.role !== "OWNER" ||
    !(
      isOwnerDelegationInsert(actor, table, values as Record<string, unknown>) ||
      isOwnerCreate(table) ||
      isOwnerPettyCash(table) ||
      isOwnerCosting(table)
    )
  ) {
    assertCanWrite(actor);
  }

  return inTransaction(tx, async (r) => {
    const [row] = await generic(r)
      .insert(table)
      .values({ ...values, createdBy: actor.id, updatedBy: actor.id })
      .returning();

    await typed(r).insert(auditLog).values({
      tableName: getTableName(table),
      recordId: row!.id as string,
      action: "INSERT",
      changedBy: actor.id,
      before: null,
      after: redact(row),
    });

    return row as InferSelectModel<T>;
  });
}

/**
 * Appends a row to an append-only table — in practice, a stage event.
 *
 * WHY THIS EXISTS (decision F1). The wrapper's other four functions all
 * require created_by / updated_by / deleted_at, which stage_event deliberately
 * does not have. The effect was that the single table Phase 2 exists to write
 * had no audited write path at all, so non-negotiable 3 and the OWNER
 * deny-write rule both had a hole exactly where the next six screens land.
 * Relying on `entered_by` alone would have recorded who, but nothing would
 * have recorded THAT a write happened in the log that is supposed to be
 * complete.
 *
 * There is no auditedAppendUpdate and no auditedAppendDelete, and there will
 * not be. Corrections to an append-only table are made by appending a
 * correcting row; the database raises on any other attempt (migration 0001).
 *
 * `entered_by` is stamped from the actor rather than taken from the caller,
 * for the same reason auditedInsert stamps created_by: the person the audit
 * row names and the person the event names must not be able to disagree.
 */
export async function auditedAppend<T extends AppendOnlyTable>(
  actor: Actor,
  table: T,
  values: InferInsertModel<T>,
  tx?: Runner,
): Promise<InferSelectModel<T>> {
  assertCanWrite(actor);

  return inTransaction(tx, async (r) => {
    const [row] = await generic(r)
      .insert(table)
      .values({ ...values, enteredBy: actor.id })
      .returning();

    await typed(r).insert(auditLog).values({
      tableName: getTableName(table),
      recordId: row!.id as string,
      action: "INSERT",
      changedBy: actor.id,
      before: null,
      after: redact(row),
    });

    return row as InferSelectModel<T>;
  });
}

export async function auditedUpdate<T extends AuditableTable>(
  actor: Actor,
  table: T,
  id: string,
  values: Partial<InferInsertModel<T>>,
  tx?: Runner,
): Promise<InferSelectModel<T>> {
  // NOT assertCanWrite() here. This is the one function carrying the G2
  // exception, and deciding it needs the stored row — so an OWNER is checked
  // below, once `before` has been read, and every other role is checked now.
  if (actor.role !== "OWNER") assertCanWrite(actor);

  return inTransaction(tx, async (r) => {
    const [before] = await generic(r).select().from(table).where(eq(table.id, id));

    if (!before) throw new RecordNotFoundError(getTableName(table), id);

    /*
     * An OWNER gets exactly FOUR things on update, and this is the whole list.
     *
     *   1. Their own delegation task's status, completion date and blocker
     *      note, or — as the delegator — the task, date, level and cancel
     *      (G2/G3). Note what is absent even on a row they are allowed to
     *      touch: expected_date as the assignee, which is what stops the one
     *      person nobody overrules from moving his own deadline.
     *
     *   2. `enquiry.owner_user_id` — who chases an enquiry (K15).
     *
     *   3. Closing a job by hand, or reopening one — the three manual-close
     *      columns on `po_item` and nothing beside them (section X). Closing
     *      requires `closedBy` to be the actor himself.
     *
     *   4. A costing sheet, any column of it (DD2) — the one place an OWNER may
     *      change a number on a row that already exists. Read the exception
     *      above before widening or copying it; the argument turns entirely on
     *      a costing being a proposal rather than a record, and on approved
     *      sheets being immutable to everybody in the actions layer.
     *
     * Everything else, on every table, still throws.
     */
    if (
      actor.role === "OWNER" &&
      !isOwnerDelegationUpdate(actor, table, values, before) &&
      !isOwnerEnquiryAssignment(table, values) &&
      !isOwnerManualClose(actor, table, values) &&
      !isOwnerCosting(table)
    ) {
      throw new ReadOnlyRoleError(actor.role);
    }

    const [after] = await generic(r)
      .update(table)
      .set({ ...values, updatedBy: actor.id })
      .where(eq(table.id, id))
      .returning();

    await typed(r).insert(auditLog).values({
      tableName: getTableName(table),
      recordId: id,
      action: "UPDATE",
      changedBy: actor.id,
      before: redact(before),
      after: redact(after),
    });

    return after as InferSelectModel<T>;
  });
}

/**
 * Soft delete — the only kind there is (non-negotiable 7).
 *
 * Sets deleted_at. The row stays, its foreign keys stay valid, and the partial
 * unique indexes free its natural key for reuse.
 */
export async function auditedSoftDelete<T extends AuditableTable>(
  actor: Actor,
  table: T,
  id: string,
  tx?: Runner,
): Promise<InferSelectModel<T>> {
  // An OWNER may void a petty cash entry (CC2) or a costing sheet (DD2), and
  // remove nothing else. A delegated task he owns is cancelled by status, not
  // deleted, so G2 needs nothing here and never did.
  if (!isOwnerPettyCash(table) && !isOwnerCosting(table)) assertCanWrite(actor);

  return inTransaction(tx, async (r) => {
    const [before] = await generic(r).select().from(table).where(eq(table.id, id));

    if (!before) throw new RecordNotFoundError(getTableName(table), id);

    const [after] = await generic(r)
      .update(table)
      .set({ deletedAt: new Date(), updatedBy: actor.id })
      .where(eq(table.id, id))
      .returning();

    await typed(r).insert(auditLog).values({
      tableName: getTableName(table),
      recordId: id,
      action: "SOFT_DELETE",
      changedBy: actor.id,
      before: redact(before),
      after: redact(after),
    });

    return after as InferSelectModel<T>;
  });
}

/** Undoes a soft delete. Recorded as its own action, not as a plain update. */
export async function auditedRestore<T extends AuditableTable>(
  actor: Actor,
  table: T,
  id: string,
  tx?: Runner,
): Promise<InferSelectModel<T>> {
  // The other half of CC2 and of DD2: a mis-void with no way back is a worse
  // trap than the mis-void itself.
  if (!isOwnerPettyCash(table) && !isOwnerCosting(table)) assertCanWrite(actor);

  return inTransaction(tx, async (r) => {
    const [before] = await generic(r).select().from(table).where(eq(table.id, id));

    if (!before) throw new RecordNotFoundError(getTableName(table), id);

    const [after] = await generic(r)
      .update(table)
      .set({ deletedAt: null, updatedBy: actor.id })
      .where(eq(table.id, id))
      .returning();

    await typed(r).insert(auditLog).values({
      tableName: getTableName(table),
      recordId: id,
      action: "RESTORE",
      changedBy: actor.id,
      before: redact(before),
      after: redact(after),
    });

    return after as InferSelectModel<T>;
  });
}
