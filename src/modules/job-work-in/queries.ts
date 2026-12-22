import { asc, desc, eq, isNull, sql } from "drizzle-orm";

import { db } from "@/db";
import type { Tx } from "@/db/audit";
import { client, clientPaymentFollowup, jobWorkInReturn } from "@/db/schema";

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
  clientId: string;
  clientName: string;
  clientPhone: string | null;
  paymentTermsDays: number;
  theirChallanNo: string | null;
  description: string;
  stageCode: string;
  stageName: string;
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
    clientId: String(r.client_id),
    clientName: String(r.client_name),
    clientPhone: r.client_phone === null ? null : String(r.client_phone),
    paymentTermsDays: Number(r.payment_terms_days),
    theirChallanNo: r.their_challan_no === null ? null : String(r.their_challan_no),
    description: String(r.description),
    stageCode: String(r.stage_code),
    stageName: String(r.stage_name),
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
  clientId: string;
  clientCode: string;
  clientName: string;
  contactName: string | null;
  contactPhone: string | null;
  doesJobWork: boolean;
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
             client_name asc
    limit ${limit}
  `);

  const iso = (v: unknown) =>
    v === null || v === undefined ? null : v instanceof Date ? v.toISOString() : String(v);
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

  return rows.rows.map((r) => ({
    clientId: String(r.client_id),
    clientCode: String(r.client_code),
    clientName: String(r.client_name),
    contactName: r.contact_name === null ? null : String(r.contact_name),
    contactPhone: r.contact_phone === null ? null : String(r.contact_phone),
    doesJobWork: r.does_job_work === true,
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
  clientId: string,
  runner: Runner = db,
): Promise<PaymentFollowUpRow[]> {
  const rows = await runner
    .select({
      id: clientPaymentFollowup.id,
      chasedAt: clientPaymentFollowup.chasedAt,
      note: clientPaymentFollowup.note,
      promisedPayBy: clientPaymentFollowup.promisedPayBy,
    })
    .from(clientPaymentFollowup)
    .where(eq(clientPaymentFollowup.clientId, clientId))
    .orderBy(desc(clientPaymentFollowup.chasedAt));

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
 * JOB-WORK PARTIES FIRST, then everybody else — rather than job-work parties
 * only. The flag is a convenience, not a gate: the first consignment from a new
 * party arrives before anybody thinks to tick a box, and a picker that hid them
 * would force somebody to go and edit the client before they could record goods
 * already sitting on the floor.
 */
export async function partiesForPicker(runner: Runner = db) {
  return runner
    .select({
      id: client.id,
      code: client.code,
      name: client.name,
      doesJobWork: client.doesJobWork,
    })
    .from(client)
    .where(isNull(client.deletedAt))
    .orderBy(desc(client.doesJobWork), asc(client.name));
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

