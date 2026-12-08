/**
 * DEMO DATA FOR THE DEV BRANCH. Not real, and never to be mistaken for it.
 *
 * The dev database holds one purchase-order item and no dispatches, so every
 * dashboard tile renders a zero there and the screen cannot be judged. This
 * writes enough invented history — clients, orders, items, dispatches and
 * stage events across seven months — for the charts to have a shape.
 *
 * EVERY ROW IS LABELLED. Clients are coded `DEMO-…` and named "… (DEMO)", and
 * everything else hangs off them: orders, items, challans all carry DEMO in
 * the number a person reads. Nothing here is measured, nothing is a sample of
 * anything, and no figure on a screen fed by it means a thing about JSS.
 *
 *   npx tsx scripts/seed-demo-dashboard.ts          # write it
 *   npx tsx scripts/seed-demo-dashboard.ts --undo   # take it all out again
 *
 * It refuses any database but the dev Neon branch, and `--undo` deletes only
 * rows reachable from a DEMO- client, so a real row cannot be caught by it.
 */
import { config } from "dotenv";

config({ path: ".env.local" });
process.env.AUTH_SECRET ??= "unused-by-seed";

/** The dev branch, and nothing else. Production is not a place for invented orders. */
const DEV_BRANCH = "ep-polished-night-b3fcdlob";
if (!(process.env.DATABASE_URL ?? "").includes(DEV_BRANCH)) {
  console.error(
    `Refusing to run: DATABASE_URL is not the dev branch (${DEV_BRANCH}).\n` +
      `This script writes invented orders. It must never touch production.`,
  );
  process.exit(1);
}

/*
 * Imported inside main(). A static import is hoisted above the config() call,
 * so src/lib/env.ts would validate an empty environment and throw before
 * dotenv had populated it — the same reason, and the same shape, as
 * scripts/seed-users.ts.
 */
type DbModule = typeof import("../src/db");
type Drizzle = typeof import("drizzle-orm");

async function main() {
  const { db }: DbModule = await import("../src/db");
  const { sql }: Drizzle = await import("drizzle-orm");
  const undo = process.argv.includes("--undo");

/* -------------------------------------------------------------------------- */
/* Teardown — also the first half of a re-seed, so the script is re-runnable.  */
/* -------------------------------------------------------------------------- */

  /*
   * Takes out everything a run of this script put in, and nothing else.
   *
   * `stage_event` is append-only, enforced by a trigger with no door in it
   * (0001) — the comment there calls raw DELETE a deliberate escape hatch for
   * repair work done outside the app, consciously. Disabling the trigger for
   * two statements is exactly that, and it is the sharpest reason this script
   * refuses any database but the dev branch.
   */
  const remove = async () =>
    db.transaction(async (tx) => {
      const demoItems = sql`
        select i.id from po_item i
        join purchase_order po on po.id = i.purchase_order_id
        join client c on c.id = po.client_id and c.code like 'DEMO-%'`;

      await tx.execute(sql`
        delete from dispatch_line where dispatch_id in (
          select d.id from dispatch d
          join client c on c.id = d.client_id and c.code like 'DEMO-%')`);
      await tx.execute(sql`
        delete from dispatch where client_id in (
          select id from client where code like 'DEMO-%')`);

      await tx.execute(sql`alter table stage_event disable trigger stage_event_append_only_trg`);
      await tx.execute(sql`delete from stage_event where po_item_id in (${demoItems})`);
      await tx.execute(sql`alter table stage_event enable trigger stage_event_append_only_trg`);

      await tx.execute(sql`delete from po_item where id in (${demoItems})`);
      await tx.execute(sql`
        delete from purchase_order where client_id in (
          select id from client where code like 'DEMO-%')`);
      await tx.execute(sql`delete from client where code like 'DEMO-%'`);
    });

/* -------------------------------------------------------------------------- */
/* The invented history                                                        */
/* -------------------------------------------------------------------------- */

  const write = async () => {
  // Fixed seed, so two runs produce the same screen and a change in the UI is
  // never confused with a change in the data.
  await db.execute(sql`select setseed(0.4242)`);

  await db.execute(sql`
    insert into client (code, name, city, contact_name)
    select 'DEMO-C' || n,
           (array['Bright Prints','Green Foods','Nova Beverages','Fresh Pack',
                  'Urban Retail','Sunrise Pharma','Metro Textiles','Anand Sweets'])[n]
             || ' (DEMO)',
           (array['Delhi','Noida','Gurugram','Faridabad','Delhi','Ghaziabad','Delhi','Noida'])[n],
           'Demo contact'
    from generate_series(1, 8) n
  `);

  // One order per client per month, seven months back to this one.
  await db.execute(sql`
    insert into purchase_order (internal_no, client_id, po_no, po_date, notes)
    select 'DEMO/PO/' || to_char(d.m, 'YYYYMM') || '/' || c.code,
           c.id,
           'DEMO-' || to_char(d.m, 'MMYY') || '-' || substr(c.code, 7),
           (d.m + (floor(random() * 20) || ' days')::interval)::date,
           'DEMO DATA — invented, not a real order.'
    from (select id, code from client where code like 'DEMO-%') c
    cross join (
      select date_trunc('month', current_date - (k || ' months')::interval)::date m
      from generate_series(0, 6) k
    ) d
  `);

  /*
   * Items. Quantity and committed date are random inside sane bounds; the
   * names are the kinds of thing this factory actually makes, so the screen
   * reads like the business even though no row of it is true.
   */
  await db.execute(sql`
    insert into po_item (item_code, purchase_order_id, item_name, ordered_qty,
                         committed_date, job_type, priority, remarks, rate)
    select 'DEMO-ITM-' || lpad((row_number() over ())::text, 5, '0'),
           po.id,
           (array['Carton Box','Mono Carton','Label Roll','Corrugated Box',
                  'Folding Carton','Brochure','Catalogue','Sticker Sheet',
                  'Shipper Box','Pouch Insert'])[1 + floor(random() * 10)::int]
             || ' — ' || (array['250ml','500ml','1L','small','large','gift pack'])[1 + floor(random() * 6)::int],
           (array[5000, 10000, 15000, 25000, 40000, 50000, 75000, 100000])[1 + floor(random() * 8)::int],
           (po.po_date + ((12 + floor(random() * 26)) || ' days')::interval)::date,
           case when random() < 0.35 then 'Repeat'::job_type else 'New'::job_type end,
           case when random() < 0.12 then 'Urgent'::priority
                when random() < 0.3  then 'High'::priority
                else 'Normal'::priority end,
           'DEMO DATA — invented, not a real item.',
           -- A rate, so the rupee tile has something to add up. Invented like
           -- everything else here, and in the right order of magnitude for a
           -- printed carton rather than plucked from nowhere.
           round((1.2 + random() * 6.5)::numeric, 2)
    from purchase_order po
    join client c on c.id = po.client_id and c.code like 'DEMO-%'
    cross join generate_series(1, 1 + floor(random() * 3)::int) rep
  `);

  /*
   * Dispatch. One challan per client per day that anything went out, so the
   * monthly bars and the OTD figure both have something to read.
   *
   * Most items go out in full, a few go out short, the rest have not gone at
   * all — which is what makes the status donut and "pending" mean anything.
   * The date is the committed date nudged either way, so on-time delivery
   * lands somewhere near the high nineties rather than at a suspicious 100%.
   */
  await db.execute(sql`
    with picked as (
      select i.id,
             i.ordered_qty,
             i.rate,
             po.client_id,
             (i.committed_date + ((floor(random() * 7) - 4) || ' days')::interval)::date gone_on,
             case when random() < 0.82 then 1.0 else 0.4 + random() * 0.4 end share
      from po_item i
      join purchase_order po on po.id = i.purchase_order_id
      join client c on c.id = po.client_id and c.code like 'DEMO-%'
      where i.committed_date < current_date and random() < 0.86
    ),
    made as (
      insert into dispatch (challan_no, client_id, dispatch_date, status, vehicle_no, remarks)
      select 'DEMO/CH/' || to_char(gone_on, 'YYYYMMDD') || '/' || substr(client_id::text, 1, 4),
             client_id, gone_on, 'Dispatched', 'DL-01-DEMO',
             'DEMO DATA — invented, not a real dispatch.'
      from (select distinct client_id, gone_on from picked) d
      returning id, client_id, dispatch_date
    )
    insert into dispatch_line (dispatch_id, po_item_id, qty, rate)
    select m.id, p.id, greatest(1, floor(p.ordered_qty * p.share))::int, p.rate
    from picked p
    join made m on m.client_id = p.client_id and m.dispatch_date = p.gone_on
  `);

  /*
   * Where the unfinished work is standing. One event per open item, at a
   * process stage, so WIP by stage and the pipeline strip have a spread.
   * Append-only is the rule for this table (0001), and nothing here updates.
   */
  await db.execute(sql`
    insert into stage_event (po_item_id, stage_code, event_at, remarks)
    select v.po_item_id,
           (array['PO_RECEIVED','DESIGN','MATERIAL_READY','PRINTING','LAMINATION',
                  'UV','FOILING','DIE_CUT','PASTING','READY'])[1 + floor(random() * 10)::int],
           (current_date - (floor(random() * 20) || ' days')::interval
                         + ((9 + floor(random() * 9)) || ' hours')::interval),
           'DEMO DATA'
    from v_po_item_status v
    join po_item i on i.id = v.po_item_id
    join purchase_order po on po.id = i.purchase_order_id
    join client c on c.id = po.client_id and c.code like 'DEMO-%'
    where v.status = 'Open'
  `);

  /*
   * A few orders somebody gave up on, so Cancelled is not a hypothetical
   * slice. The status trigger respects a cancellation (B5) rather than
   * recomputing it away — but it also refuses any hand that writes the column
   * without opening the transaction-local door first, which is the whole
   * point of B5. Opened here for one statement, inside one transaction, the
   * same way the Cancel action does it.
   */
  await db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('jss.allow_status_write', 'on', true)`);
    await tx.execute(sql`
    update po_item set status = 'Cancelled'
    where id in (
      select i.id from po_item i
      join purchase_order po on po.id = i.purchase_order_id
      join client c on c.id = po.client_id and c.code like 'DEMO-%'
      where not exists (select 1 from dispatch_line dl where dl.po_item_id = i.id)
      order by random() limit 6
    )
  `);
  });
  };

/* -------------------------------------------------------------------------- */

  const counts = async () => {
  const r = await db.execute<{ what: string; n: number }>(sql`
    select 'clients' what, count(*)::int n from client where code like 'DEMO-%'
    union all select 'orders', count(*)::int from purchase_order po
      join client c on c.id = po.client_id where c.code like 'DEMO-%'
    union all select 'items', count(*)::int from po_item i
      join purchase_order po on po.id = i.purchase_order_id
      join client c on c.id = po.client_id where c.code like 'DEMO-%'
    union all select 'challans', count(*)::int from dispatch d
      join client c on c.id = d.client_id where c.code like 'DEMO-%'
  `);
    return r.rows.map((x) => `${x.what} ${x.n}`).join(" · ");
  };

  await remove();
  if (undo) {
    console.log("Demo data removed. " + (await counts()));
  } else {
    await write();
    console.log("Demo data written. " + (await counts()));
    console.log("Every row is marked DEMO. Remove it with --undo.");
  }
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
