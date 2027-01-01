import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";

import { db } from "@/db";
import type { Tx } from "@/db/audit";
import {
  jobCard,
  jobCardItem,
  jobWorkIn,
  jobWorkInReturn,
  jobWorkParty,
  jobWorkPartyFollowup,
} from "@/db/schema";
import { OPEN_JOB_CARD_STATUSES } from "@/modules/job-cards/queries";

/**
 * Reads for job work coming in (section P19).
 *
 * TWO QUESTIONS, TWO VIEWS. `v_job_work_in_status` answers "whose material is
 * here and what has gone back"; `v_job_work_party_dues` answers "which party do
 * I ring about money". Both compute in the database for the reason P17
 * established: a list and a detail page that disagree about one consignment is
 * the failure a single definition prevents.
 *
 * NO AMOUNTS ARE READ BECAUSE NONE ARE STORED. `days_past_terms` comes from the
 * bill date plus the party's own payment terms, so the accountant screen can
 * rank parties by how late they are without this system ever holding a figure
 * that could contradict Busy.
 */

type Runner = typeof db | Tx;

export type JobWorkInRow = {
  id: string;
  challanNo: string;
  partyId: string;
  partyName: string;
  partyCode: string;
  contactPhone: string | null;
  paymentTermsDays: number;
  theirChallanNo: string | null;
  description: string;
  /** "Lamination → Die Cutting → Pasting", in the order the floor works them. */
  processes: string | null;
  processCount: number;
  /** How many job cards cover this consignment (0062). */
  jobCards: number;
  receivedAt: string;
  receivedQty: number;
  unit: string;
  promisedBack: string | null;
  returnedQty: number;
  returns: number;
  lastReturnedAt: string | null;
  balanceQty: number;
  isComplete: boolean;
  daysIn: number | null;
  isLateBack: boolean;
  billedOn: string | null;
  billRef: string | null;
  paidOn: string | null;
  paymentRef: string | null;
  needsBilling: boolean;
  paymentDueOn: string | null;
  daysPastTerms: number | null;
  paymentOverdue: boolean;
};

function toRow(r: Record<string, unknown>): JobWorkInRow {
  const iso = (v: unknown) =>
    v === null || v === undefined ? null : v instanceof Date ? v.toISOString() : String(v);
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

  return {
    id: String(r.id),
    challanNo: String(r.challan_no),
    partyId: String(r.party_id),
    partyName: String(r.party_name),
    partyCode: String(r.party_code),
    contactPhone: r.contact_phone === null ? null : String(r.contact_phone),
    paymentTermsDays: Number(r.payment_terms_days),
    theirChallanNo: r.their_challan_no === null ? null : String(r.their_challan_no),
    description: String(r.description),
    processes: r.processes === null ? null : String(r.processes),
    processCount: Number(r.process_count ?? 0),
    jobCards: Number(r.job_cards ?? 0),
    receivedAt: iso(r.received_at)!,
    receivedQty: Number(r.received_qty),
    unit: String(r.unit),
    promisedBack: iso(r.promised_back),
    returnedQty: Number(r.returned_qty),
    returns: Number(r.returns),
    lastReturnedAt: iso(r.last_returned_at),
    balanceQty: Number(r.balance_qty),
    isComplete: r.is_complete === true,
    daysIn: num(r.days_in),
    isLateBack: r.is_late_back === true,
    billedOn: iso(r.billed_on),
    billRef: r.bill_ref === null ? null : String(r.bill_ref),
    paidOn: iso(r.paid_on),
    paymentRef: r.payment_ref === null ? null : String(r.payment_ref),
    needsBilling: r.needs_billing === true,
    paymentDueOn: iso(r.payment_due_on),
    daysPastTerms: num(r.days_past_terms),
    paymentOverdue: r.payment_overdue === true,
  };
}

/**
 * The register, work-in-hand first.
 *
 * THE SORT IS THE SAME FEATURE IT IS OUTWARD: material still here comes first,
 * oldest at the top, because that is the thing somebody has to act on. Below it
 * sit jobs that are back with the party, which are now an accounts question
 * rather than a floor one.
 */
export async function jobWorkInRegister(runner: Runner = db, limit = 200): Promise<JobWorkInRow[]> {
  const rows = await runner.execute<Record<string, unknown>>(sql`
    select *
    from v_job_work_in_status
    order by is_complete asc,
             received_at asc,
             challan_no asc
    limit ${limit}
  `);
  return rows.rows.map(toRow);
}

export async function getJobWorkIn(id: string, runner: Runner = db): Promise<JobWorkInRow | null> {
  const rows = await runner.execute<Record<string, unknown>>(sql`
    select * from v_job_work_in_status where id = ${id}
  `);
  const first = rows.rows[0];
  return first ? toRow(first) : null;
}

/** Jobs that are finished and have no bill against them. The quiet leak. */
export async function unbilledJobs(runner: Runner = db, limit = 100): Promise<JobWorkInRow[]> {
  const rows = await runner.execute<Record<string, unknown>>(sql`
    select * from v_job_work_in_status
    where needs_billing
    order by last_returned_at asc nulls last, challan_no asc
    limit ${limit}
  `);
  return rows.rows.map(toRow);
}

export type ReturnRow = {
  id: string;
  returnedAt: string;
  returnedQty: number;
  ourChallanNo: string | null;
  remarks: string | null;
  voided: boolean;
};

/** What went back, newest first. Voided rows included, struck through by the screen. */
export async function returnsFor(jobWorkInId: string, runner: Runner = db): Promise<ReturnRow[]> {
  const rows = await runner
    .select({
      id: jobWorkInReturn.id,
      returnedAt: jobWorkInReturn.returnedAt,
      returnedQty: jobWorkInReturn.returnedQty,
      /* Filled from the challan register since 0071, not typed. */
      ourChallanNo: jobWorkInReturn.ourChallanNo,
      remarks: jobWorkInReturn.remarks,
      deletedAt: jobWorkInReturn.deletedAt,
    })
    .from(jobWorkInReturn)
    .where(eq(jobWorkInReturn.jobWorkInId, jobWorkInId))
    .orderBy(desc(jobWorkInReturn.returnedAt));

  return rows.map((r) => ({
    id: r.id,
    returnedAt: r.returnedAt instanceof Date ? r.returnedAt.toISOString() : String(r.returnedAt),
    returnedQty: r.returnedQty,
    ourChallanNo: r.ourChallanNo,
    remarks: r.remarks,
    voided: r.deletedAt !== null,
  }));
}

/* -------------------------------------------------------------------------- */
/* The accountant's screen                                                     */
/* -------------------------------------------------------------------------- */

export type PartyDues = {
  partyId: string;
  partyCode: string;
  partyName: string;
  contactName: string | null;
  contactPhone: string | null;
  isActive: boolean;
  paymentTermsDays: number;
  jobsInHand: number;
  unbilledJobs: number;
  unpaidBills: number;
  overdueBills: number;
  worstDaysPastTerms: number | null;
  earliestDueOn: string | null;
  chases: number;
  lastChasedAt: string | null;
  lastPromisedPayBy: string | null;
  needsPaymentChase: boolean;
};

/**
 * Which party to ring about money, worst first.
 *
 * "it should show on accountant screen which party to follow up for payments" —
 * this is that sentence as a query. Ordered by whether a call is due at all,
 * then by how far past terms the worst bill is, so the top of the screen is the
 * next phone call rather than a reverse-chronological list.
 */
export async function partyDues(runner: Runner = db, limit = 200): Promise<PartyDues[]> {
  const rows = await runner.execute<Record<string, unknown>>(sql`
    select *
    from v_job_work_party_dues
    order by needs_payment_chase desc,
             worst_days_past_terms desc nulls last,
             unbilled_jobs desc,
             party_name asc
    limit ${limit}
  `);

  const iso = (v: unknown) =>
    v === null || v === undefined ? null : v instanceof Date ? v.toISOString() : String(v);
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

  return rows.rows.map((r) => ({
    partyId: String(r.party_id),
    partyCode: String(r.party_code),
    partyName: String(r.party_name),
    contactName: r.contact_name === null ? null : String(r.contact_name),
    contactPhone: r.contact_phone === null ? null : String(r.contact_phone),
    isActive: r.is_active === true,
    paymentTermsDays: Number(r.payment_terms_days),
    jobsInHand: Number(r.jobs_in_hand),
    unbilledJobs: Number(r.unbilled_jobs),
    unpaidBills: Number(r.unpaid_bills),
    overdueBills: Number(r.overdue_bills),
    worstDaysPastTerms: num(r.worst_days_past_terms),
    earliestDueOn: iso(r.earliest_due_on),
    chases: Number(r.chases),
    lastChasedAt: iso(r.last_chased_at),
    lastPromisedPayBy: iso(r.last_promised_pay_by),
    needsPaymentChase: r.needs_payment_chase === true,
  }));
}

/** One number for the dashboard: how many parties are waiting on a payment call. */
export async function paymentChaseCount(
  runner: Runner = db,
): Promise<{ parties: number; worstDaysPastTerms: number | null }> {
  const rows = await runner.execute<Record<string, unknown>>(sql`
    select count(*)::int                   as parties,
           max(worst_days_past_terms)::int as worst
    from v_job_work_party_dues
    where needs_payment_chase
  `);
  const r = rows.rows[0] ?? {};
  return {
    parties: Number(r.parties ?? 0),
    worstDaysPastTerms: r.worst === null || r.worst === undefined ? null : Number(r.worst),
  };
}

export type PaymentFollowUpRow = {
  id: string;
  chasedAt: string;
  note: string;
  promisedPayBy: string | null;
};

/** The payment chase history for one party, newest first. Append-only, so nothing is voided. */
export async function paymentFollowUpsFor(
  partyId: string,
  runner: Runner = db,
): Promise<PaymentFollowUpRow[]> {
  const rows = await runner
    .select({
      id: jobWorkPartyFollowup.id,
      chasedAt: jobWorkPartyFollowup.chasedAt,
      note: jobWorkPartyFollowup.note,
      promisedPayBy: jobWorkPartyFollowup.promisedPayBy,
    })
    .from(jobWorkPartyFollowup)
    .where(eq(jobWorkPartyFollowup.partyId, partyId))
    .orderBy(desc(jobWorkPartyFollowup.chasedAt));

  return rows.map((r) => ({
    id: r.id,
    chasedAt: r.chasedAt instanceof Date ? r.chasedAt.toISOString() : String(r.chasedAt),
    note: r.note,
    promisedPayBy: r.promisedPayBy === null ? null : String(r.promisedPayBy),
  }));
}

/* -------------------------------------------------------------------------- */
/* Pickers and settings                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Parties for the picker.
 *
 * ACTIVE PARTIES FIRST, then the rest.
 *
 * This used to read `client` and sort by a `does_job_work` flag. Utkarsh
 * replaced that with a separate master on 22 Dec 2026, so the picker now reads
 * the master itself and there is nothing to sort by except whether a party is
 * still in business. Inactive parties are still listed, because material can
 * come back from one long after they stopped sending new work.
 */
export async function partiesForPicker(runner: Runner = db) {
  return runner
    .select({
      id: jobWorkParty.id,
      code: jobWorkParty.code,
      name: jobWorkParty.name,
      isActive: jobWorkParty.isActive,
      paymentTermsDays: jobWorkParty.paymentTermsDays,
    })
    .from(jobWorkParty)
    .where(isNull(jobWorkParty.deletedAt))
    .orderBy(desc(jobWorkParty.isActive), asc(jobWorkParty.name));
}

/** The party master, for its own screen. */
export async function listParties(runner: Runner = db) {
  return runner
    .select()
    .from(jobWorkParty)
    .where(isNull(jobWorkParty.deletedAt))
    .orderBy(asc(jobWorkParty.name));
}

export async function getParty(id: string, runner: Runner = db) {
  const rows = await runner
    .select()
    .from(jobWorkParty)
    .where(and(eq(jobWorkParty.id, id), isNull(jobWorkParty.deletedAt)))
    .limit(1);
  return rows[0] ?? null;
}

/** Code uniqueness, checked before the partial unique index has to say no. */
export async function partyCodeTaken(
  code: string,
  exceptId?: string,
  runner: Runner = db,
): Promise<boolean> {
  const rows = await runner
    .select({ id: jobWorkParty.id })
    .from(jobWorkParty)
    .where(and(eq(jobWorkParty.code, code), isNull(jobWorkParty.deletedAt)));
  return rows.some((r) => r.id !== exceptId);
}

/**
 * The processes on one consignment, in the order the floor works them.
 *
 * Nulls last, so a process with no stated position sorts after the ones that
 * have one rather than jumping to the front.
 */
export async function processesFor(jobWorkInId: string, runner: Runner = db) {
  const rows = await runner.execute<Record<string, unknown>>(sql`
    select p.id, p.stage_code, s.name as stage_name, p.seq, p.notes
      from job_work_in_process p
      join stage s on s.code = p.stage_code
     where p.job_work_in_id = ${jobWorkInId} and p.deleted_at is null
     order by p.seq nulls last, s.name
  `);
  return rows.rows.map((r) => ({
    id: String(r.id),
    stageCode: String(r.stage_code),
    stageName: String(r.stage_name),
    seq: r.seq === null ? null : Number(r.seq),
    notes: r.notes === null ? null : String(r.notes),
  }));
}

/**
 * The job cards covering one consignment (0062).
 *
 * CARD ONLY, NO STAGES — asked how far a consignment should go into the
 * production spine, Utkarsh chose the card without stage tracking. So this
 * returns what the card says and what it plans, and there is no progress to
 * report beyond the register's own arrived and returned dates.
 */
export async function cardsFor(jobWorkInId: string, runner: Runner = db) {
  const rows = await runner.execute<Record<string, unknown>>(sql`
    select jci.id as line_id, jc.id, jc.jc_no, jc.status, jc.planned_date,
           jci.planned_qty, m.name as machine_name
      from job_card_item jci
      join job_card jc on jc.id = jci.job_card_id and jc.deleted_at is null
      left join machine m on m.id = jc.machine_id
     where jci.job_work_in_id = ${jobWorkInId} and jci.deleted_at is null
     order by jc.planned_date nulls last, jc.jc_no
  `);
  return rows.rows.map((r) => ({
    // The CARD LINE, which is what gets taken off — not the card itself. Taking
    // a consignment off a card must never touch the card.
    lineId: String(r.line_id),
    id: String(r.id),
    jcNo: String(r.jc_no),
    status: String(r.status),
    plannedDate: r.planned_date === null ? null : String(r.planned_date),
    plannedQty: r.planned_qty === null ? null : Number(r.planned_qty),
    machineName: r.machine_name === null ? null : String(r.machine_name),
  }));
}

/** Job cards a consignment could be attached to — open ones, newest first. */
/**
 * The open job cards a consignment can be attached to.
 *
 * THE QUERY BUILDER, NOT A RAW TEMPLATE. The first version of this hand-typed
 * `status in ('Planned', 'Released', 'On Hold')` into a sql`` template, and
 * 'Released' is not a job_card_status — the real values are Planned, In
 * Process, On Hold, Completed, Cancelled. Postgres rejected the whole
 * statement, so this threw on every call, and because the Job Work In page
 * calls it for anyone who can write, that page was a server error for ADMIN,
 * PLANNER, ACCOUNTS, FLOOR and DATA_ENTRY_FULL. Typecheck could not see it:
 * a sql`` template is a string to tsc. Through `inArray` the same mistake is a
 * compile error, and the status list is imported rather than retyped.
 */
export async function cardsForPicker(runner: Runner = db, limit = 100) {
  const rows = await runner
    .select({
      id: jobCard.id,
      jcNo: jobCard.jcNo,
      status: jobCard.status,
      plannedDate: jobCard.plannedDate,
    })
    .from(jobCard)
    .where(and(isNull(jobCard.deletedAt), inArray(jobCard.status, OPEN_JOB_CARD_STATUSES)))
    .orderBy(sql`${jobCard.plannedDate} desc nulls last`, desc(jobCard.jcNo))
    .limit(limit);

  return rows.map((r) => ({
    id: r.id,
    jcNo: r.jcNo,
    status: String(r.status),
    plannedDate: r.plannedDate === null ? null : String(r.plannedDate),
  }));
}

export const PAYMENT_CHASE_SETTING_KEY = "payment_chase_after_days";

/**
 * Days between payment chase calls once a bill is past terms.
 *
 * UNVERIFIED — 7 is an estimate. The fallback matches the default baked into
 * the view's app_setting_int() call, so a missing row degrades identically in
 * SQL and in TypeScript.
 */
export async function getPaymentChaseAfterDays(runner: Runner = db): Promise<number> {
  const rows = await runner.execute<Record<string, unknown>>(sql`
    select value from app_setting
    where key = ${PAYMENT_CHASE_SETTING_KEY} and deleted_at is null
    limit 1
  `);
  const parsed = Number(rows.rows[0]?.value);
  return Number.isFinite(parsed) ? parsed : 7;
}

/** Process stages, for the picker. Same filter the outward register uses. */
export async function processStages(runner: Runner = db) {
  const rows = await runner.execute<Record<string, unknown>>(sql`
    select code, name from stage
    where deleted_at is null and is_active = true and is_process = true
    order by sequence
  `);
  return rows.rows.map((r) => ({ code: String(r.code), name: String(r.name) }));
}

/**
 * The consignments on one job card (0062) — the mirror of `cardsFor`.
 *
 * `jobCardItems()` in the job-cards module is restricted to PO-item lines, so
 * without this a card covering a party's material would render and print with
 * an empty item band. That was the state for the hours between 0062 landing and
 * the attach control being built.
 */
export async function consignmentsOnCard(jobCardId: string, runner: Runner = db) {
  const rows = await runner.execute<Record<string, unknown>>(sql`
    select jci.id as line_id, jci.planned_qty,
           j.id, j.challan_no, j.description, j.received_qty, j.unit, j.their_challan_no,
           p.code as party_code, p.name as party_name,
           v.balance_qty, v.is_complete, v.processes
      from job_card_item jci
      join job_work_in j on j.id = jci.job_work_in_id and j.deleted_at is null
      join job_work_party p on p.id = j.party_id
      left join v_job_work_in_status v on v.id = j.id
     where jci.job_card_id = ${jobCardId} and jci.deleted_at is null
     order by jci.created_at
  `);
  return rows.rows.map((r) => ({
    lineId: String(r.line_id),
    id: String(r.id),
    challanNo: String(r.challan_no),
    description: String(r.description),
    receivedQty: Number(r.received_qty),
    unit: String(r.unit),
    theirChallanNo: r.their_challan_no === null ? null : String(r.their_challan_no),
    partyCode: String(r.party_code),
    partyName: String(r.party_name),
    plannedQty: r.planned_qty === null ? null : Number(r.planned_qty),
    balanceQty: r.balance_qty === null ? null : Number(r.balance_qty),
    isComplete: r.is_complete === true,
    processes: r.processes === null ? null : String(r.processes),
  }));
}

/**
 * Why a consignment cannot be removed, or null when it can be.
 *
 * A QUERY, NOT A BRANCH INSIDE THE ACTION, for the reason manualCloseEligibility
 * is one: a server action reads cookies, so a rule written inside it can only be
 * exercised by a person clicking. These three refusals are the whole safety of
 * the remove button — they are what stands between a mis-click and a party's
 * material vanishing from the building — so they belong where a test can reach
 * them. The action calls this inside its transaction and refuses on any answer.
 */
export async function whyConsignmentCannotBeRemoved(
  id: string,
  runner: Runner = db,
): Promise<string | null> {
  const returns = await runner
    .select({ id: jobWorkInReturn.id })
    .from(jobWorkInReturn)
    .where(and(eq(jobWorkInReturn.jobWorkInId, id), isNull(jobWorkInReturn.deletedAt)));
  if (returns.length > 0) {
    const one = returns.length === 1;
    return `Material has already gone back on this consignment — ${returns.length} ${one ? "return is" : "returns are"} recorded against it. Void ${one ? "that return" : "those returns"} first, then remove the consignment.`;
  }

  const onCards = await runner
    .select({ id: jobCardItem.id })
    .from(jobCardItem)
    .where(and(eq(jobCardItem.jobWorkInId, id), isNull(jobCardItem.deletedAt)));
  if (onCards.length > 0) {
    return `This consignment is on ${onCards.length === 1 ? "a job card" : `${onCards.length} job cards`}. Take it off the card first — the floor may be working from that sheet.`;
  }

  const [row] = await runner
    .select({ billedOn: jobWorkIn.billedOn, billRef: jobWorkIn.billRef })
    .from(jobWorkIn)
    .where(and(eq(jobWorkIn.id, id), isNull(jobWorkIn.deletedAt)))
    .limit(1);
  if (!row) return "That consignment is not there any more.";

  if (row.billedOn || row.billRef) {
    return `This consignment has been billed${row.billRef ? ` (${row.billRef})` : ""}. Clear the billing first, so the register does not disagree with Busy.`;
  }

  return null;
}
