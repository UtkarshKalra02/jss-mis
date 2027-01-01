import {
  ArrowLeftRight,
  BarChart3,
  Building2,
  Calculator,
  CalendarDays,
  CalendarRange,
  ClipboardCheck,
  ClipboardList,
  Factory,
  FileSpreadsheet,
  FileText,
  Layers,
  LayoutDashboard,
  MessageSquareQuote,
  Package,
  PackageOpen,
  PenTool,
  PhoneCall,
  Printer,
  Send,
  Settings,
  Stamp,
  Target,
  Truck,
  Users,
  Wallet,
  Warehouse,
  Workflow,
  type LucideIcon,
} from "lucide-react";

import type { Resource } from "@/auth/roles";

/**
 * Navigation, derived from the role matrix.
 *
 * Every entry is keyed by a Resource, so the sidebar cannot show a link the
 * matrix does not grant — the visible nav and the server-side guard read the
 * same source. Adding a screen means adding a Resource in roles.ts and an
 * entry here; there is no third place to forget.
 *
 * `phase` records when the screen was built. It is history now, not a
 * promise — see below.
 *
 * NAV HOLDS ONLY SCREENS THAT EXIST. Until 29 Dec 2026 it also carried five
 * dimmed, inert entries for screens nobody had built — Quotations, Invoices,
 * Receipts, AR Ledger, Reports — on the reasoning that the shape of the
 * finished system is useful to see. Utkarsh asked for the sidebar to read like
 * a proper ERP, and the measurement that settled it was that a sixth of the
 * entries did nothing; three of them (the money screens) are never getting
 * built at all, because Busy is the book of record. The roadmap belongs in
 * docs/BACKLOG.md, which is where it now is.
 *
 * tests/nav-built.test.ts pins this: every entry must be in BUILT or in
 * AWAITING_MIGRATION. Adding a screen to the sidebar before it exists now
 * fails the suite rather than quietly dimming a row.
 */
export type NavItem = {
  resource: Resource;
  label: string;
  href: string;
  icon: LucideIcon;
  phase: 1 | 2 | 3 | 4 | 5 | 6;
};

/**
 * A group carries a key and an icon as well as its heading (P12).
 *
 * The `key` is stable where the heading is not — one group has no heading at
 * all, and a label is a thing somebody renames. The `icon` marks the heading
 * when the sidebar is open and stands in for it when the sidebar is
 * collapsed, where there is no room for the word "Accountability".
 *
 * The grouping was reworked on 29 Dec 2026 (see the group comments below).
 * Before that it had been untouched since P12.
 */
export type NavGroup = {
  key: string;
  /** Null renders without a heading — used for the single top item. */
  heading: string | null;
  icon: LucideIcon;
  items: NavItem[];
};

export const NAV: NavGroup[] = [
  {
    key: "dashboard",
    heading: null,
    icon: LayoutDashboard,
    items: [
      {
        resource: "dashboard",
        label: "Dashboard",
        href: "/dashboard",
        icon: LayoutDashboard,
        phase: 1,
      },
    ],
  },
  {
    /**
     * SALES — everything between a customer asking and an order existing.
     *
     * Clients moved here out of Setup (29 Dec 2026). A client master is not
     * configuration; it is the thing the order desk opens twenty times a day,
     * and filing it beside Admin put the most-used master in the group a person
     * visits least. Setup is now what its name says: things you change once.
     */
    key: "sales",
    heading: "Sales",
    icon: ClipboardList,
    items: [
      {
        resource: "enquiry",
        label: "Enquiries",
        href: "/enquiries",
        icon: MessageSquareQuote,
        phase: 3,
      },
      /**
       * Costing (section DD). A price in this factory starts as a costing
       * sheet, and that sheet prints its own one-job quotation once approved.
       */
      {
        resource: "costing",
        label: "Costing",
        href: "/costing",
        icon: Calculator,
        phase: 1,
      },
      /**
       * The quotation DOCUMENT (section EE), which is a different thing from
       * the sheet above and sits next to it on purpose.
       *
       * The costing sheet prints a quotation for ONE job it has costed. This
       * one is typed by hand: several items, several quantities each, and a
       * specification in whatever shape the job needs. Utkarsh asked for it on
       * 31 Dec 2026 for the jobs the engine does not cover.
       */
      {
        resource: "quotation",
        label: "Quotations",
        href: "/quotations",
        icon: FileText,
        phase: 1,
      },
      {
        resource: "purchase_order",
        label: "Purchase Orders",
        href: "/purchase-orders",
        icon: ClipboardList,
        phase: 2,
      },
      {
        resource: "import",
        label: "Import from Excel",
        href: "/purchase-orders/import",
        icon: FileSpreadsheet,
        phase: 2,
      },
      { resource: "client", label: "Clients", href: "/clients", icon: Building2, phase: 1 },
    ],
  },
  {
    /**
     * PRE-PRESS — the work that happens before a sheet reaches a press.
     *
     * Split out of Orders on 29 Dec 2026. Orders had grown to eight entries
     * covering two different jobs: winning the work, and preparing it. Designs,
     * Job Kitting and the Item Tracker are all somebody checking that what the
     * press needs is ready, which is a different question from what a client
     * has ordered, asked by a different person.
     *
     * Designs and Job Kitting stay adjacent for the I9 reason: Punit owns the
     * tooling register, and a tool is nearly always made FOR a design.
     */
    key: "prepress",
    heading: "Pre-press",
    icon: PenTool,
    items: [
      { resource: "design", label: "Designs", href: "/designs", icon: PenTool, phase: 2 },
      /**
       * "Job Kitting" is the label only (I10). The route, the table and the
       * resource key all stay `tooling`: renaming a URL breaks every link
       * anybody has saved, and this is NOT the BMP kitting gate.
       */
      { resource: "tooling", label: "Job Kitting", href: "/tooling", icon: Stamp, phase: 1 },
      {
        resource: "item_tracker",
        label: "Item Tracker",
        href: "/items",
        icon: Package,
        phase: 2,
      },
    ],
  },
  {
    /**
     * PRODUCTION — our own floor, start to gate.
     *
     * Sent Outside and Job Work In left this group on 29 Dec 2026 for the new
     * Job work group below. They were here because of where they fall in the
     * day, which was the right reasoning for two screens and the wrong one once
     * there were four: the other two had landed under Accounts, so one business
     * function was split across two headings and you had to know which half you
     * wanted before you could look for it.
     */
    key: "production",
    heading: "Production",
    icon: Factory,
    items: [
      {
        resource: "job_planning",
        label: "Job Planning",
        href: "/planning",
        icon: CalendarDays,
        phase: 4,
      },
      /**
       * Its own entry, not a panel inside the Item Tracker. A printed job card
       * is the one document the floor works from every day; it gets a
       * first-class place rather than four clicks and prior knowledge.
       */
      {
        resource: "job_card",
        label: "Job Cards",
        href: "/job-cards",
        icon: Printer,
        phase: 2,
      },
      {
        resource: "stage_update",
        label: "Stage Update",
        href: "/stage-update",
        icon: Workflow,
        phase: 2,
      },
      { resource: "dispatch", label: "Dispatch", href: "/dispatch", icon: Truck, phase: 2 },
    ],
  },
  {
    /**
     * JOB WORK — all four screens, in one place, both directions.
     *
     * New on 29 Dec 2026, and the single clearest reason the sidebar needed
     * rearranging. Sent Outside and Job Work In were under Production; Parties
     * and Payment Follow-ups were under Accounts. Four screens, one subject,
     * two headings — and the two halves are mirror images of each other, so
     * anybody hunting for one would reach for the other by mistake and then not
     * find it where they looked.
     *
     * The group icon points both ways on purpose. Within the group the order is
     * out, in, then the two that support the inward side, because the money and
     * the party list only exist for work that comes in.
     *
     * "Parties" rather than "Job Work Parties" now that the heading says job
     * work. The route stays /job-work-parties — a label is free to change, a
     * URL somebody has saved is not.
     */
    key: "job_work",
    heading: "Job work",
    icon: ArrowLeftRight,
    items: [
      /**
       * Material WE sent out. Not inside Job Kitting, though both are registers
       * of things that come and go: Job Kitting is tooling the factory OWNS,
       * this is material it has temporarily let go of, and conflating "the die
       * is at the die-maker" with "ten thousand sheets are at a laminator"
       * would give one screen two subjects.
       */
      {
        resource: "job_work_out",
        label: "Sent Outside",
        href: "/job-work-out",
        icon: Send,
        phase: 2,
      },
      /**
       * The challan register (0071).
       *
       * Beside Sent Outside, because that is where most of these are written —
       * recording material out for a process writes its challan in the same
       * transaction. The register is where you look for the ones that were
       * written by hand, and for a number with nothing against it.
       */
      {
        resource: "challan",
        label: "Challans",
        href: "/challans",
        icon: FileText,
        phase: 1,
      },
      {
        // P19. A party's own material, here for a process. Both labels say the
        // direction, because "job work" alone does not — and in this factory
        // the phrase genuinely means both movements.
        resource: "job_work_in",
        label: "Job Work In",
        href: "/job-work-in",
        icon: PackageOpen,
        phase: 2,
      },
      {
        // 0062. Its own master since Utkarsh chose a separate list over a tick
        // on the client record.
        resource: "job_work_party",
        label: "Parties",
        href: "/job-work-parties",
        icon: Users,
        phase: 2,
      },
      {
        // P19 — Pradeep's screen: which party to ring about money. It holds no
        // rupee figures, only bill dates, references and who was rung, so it
        // stays inside rule 5 with Busy as the book of record.
        resource: "job_work_billing",
        label: "Payment Follow-ups",
        href: "/dues",
        icon: PhoneCall,
        phase: 2,
      },
    ],
  },
  {
    /**
     * Section O, split at P9. Paper is half the store and the only material
     * anybody looks up by size and GSM, so it gets its own list rather than
     * being one row of a category filter.
     *
     * Both entries carry `material`, so the role matrix decides them together
     * and there is no second permission to keep in step.
     */
    key: "store",
    heading: "Store",
    icon: Warehouse,
    items: [
      { resource: "material", label: "Paper", href: "/paper", icon: Layers, phase: 1 },
      { resource: "material", label: "Materials", href: "/materials", icon: Warehouse, phase: 1 },
    ],
  },
  {
    /**
     * ACCOUNTS — one entry, and that is the honest size of it.
     *
     * Invoices, Receipts and AR Ledger were dimmed placeholders here and were
     * removed on 29 Dec 2026. They are R1's dropped Phase 5: Busy keeps the
     * money, so on the current plan they are never built, and three permanent
     * dead rows under a heading made the group look four times its real size.
     * Payment Follow-ups moved to Job work, where its subject is.
     */
    key: "accounts",
    heading: "Accounts",
    icon: Wallet,
    items: [
      {
        resource: "petty_cash",
        label: "Petty Cash",
        href: "/petty-cash",
        icon: Wallet,
        phase: 1,
      },
    ],
  },
  {
    /**
     * Was "Accountability" (BMP week 9, not spec section 6 — see section G of
     * DECISIONS.md). Renamed "Tasks" on 29 Dec 2026: the group holds a person's
     * own task list and the scorecard over it, and "Accountability" is a word
     * about management rather than about what the screens do. It was also the
     * longest heading in the file and the one that fit worst when collapsed.
     */
    key: "tasks",
    heading: "Tasks",
    icon: ClipboardCheck,
    items: [
      {
        resource: "delegation",
        label: "My Tasks",
        href: "/delegation",
        icon: ClipboardCheck,
        phase: 1,
      },
      {
        resource: "delegation_scorecard",
        label: "Scorecard",
        href: "/delegation/scorecard",
        icon: Target,
        phase: 1,
      },
    ],
  },
  {
    /**
     * Was "Insight", renamed "Reports" on 29 Dec 2026 — the word people
     * actually use for the thing. The dimmed Phase 6 Reports entry was removed
     * with the other placeholders; Weekly OTD is not that module and never
     * stood in for it.
     */
    key: "reports",
    heading: "Reports",
    icon: BarChart3,
    items: [
      /*
       * One screen, on-time delivery week by week, built because OTD is the
       * number this system exists to produce and a monthly rolling window is
       * too coarse to steer by.
       */
      {
        resource: "reports_otd",
        label: "Weekly OTD",
        href: "/reports/weekly",
        icon: CalendarRange,
        phase: 1,
      },
    ],
  },
  {
    /** Things you change once. Clients left for Sales on 29 Dec 2026. */
    key: "setup",
    heading: "Setup",
    icon: Settings,
    items: [{ resource: "admin", label: "Admin", href: "/admin", icon: Settings, phase: 1 }],
  },
];

/**
 * Screens that exist right now. Kept separate from `phase` because a screen
 * lands mid-phase: Clients is Phase 1 but arrives two commits after the shell,
 * and linking to it early would 404.
 *
 * "EXIST" MEANS ON THE DATABASE THIS CODE IS TALKING TO, not in the repository.
 * A screen whose migration is applied on dev and not on production is built
 * here and broken there, and the nav would link OWNER, ACCOUNTS and ADMIN
 * straight into it. That is what happened to Costing on 5 Dec 2026: the module
 * was pushed with 0053 applied on dev only, so the link went live against a
 * production database with no costing_sheet, where the first page load throws.
 *
 * Hiding it is the right half of the fix and not the whole one — a typed URL
 * still reaches the page. What makes that acceptable is that nothing writes:
 * the page fails on its first read. Promotion is the whole fix, and it is
 * Utkarsh's word for the phase, never an inference from a green test run.
 */
export const BUILT: ReadonlySet<Resource> = new Set<Resource>([
  "dashboard",
  "stage_update",
  "admin",
  "client",
  "design",
  "purchase_order",
  "item_tracker",
  "dispatch",
  "import",
  "delegation",
  "delegation_scorecard",
  "tooling",
  "job_card",
  "enquiry",
  "job_planning",
  "material",
  "petty_cash",
  "costing",
  "reports_otd",
  "job_work_out",
  // P19, released 22 Dec 2026 once 0061 was on production.
  "job_work_in",
  "job_work_billing",
  // 0062, released 22 Dec 2026 once it was on production.
  "job_work_party",
  // EE, 0069/0070. Released once those are on production.
  "quotation",
  // 0071 — the challan register. Held back until it is on production.
  "challan",
]);

/**
 * The one reason an entry may be absent from BUILT while its page sits on disk.
 *
 * Without this set the rule "built means the page exists" is checked against
 * the filesystem by tests/nav-built.test.ts, and dropping a resource out of
 * BUILT simply breaks that test. Breaking it is not the answer, because the
 * rule it pins is the one that stopped the store shipping with a live route and
 * a dead link. Naming the exception keeps the rule and makes the exception
 * temporary: every member here MUST have a page, must NOT be in BUILT, and the
 * commit that promotes its migration moves it into BUILT and deletes it from
 * here. An entry nobody moves is an entry the suite keeps pointing at.
 */
export const AWAITING_MIGRATION: ReadonlySet<Resource> = new Set<Resource>([
  // EMPTY again. Job Work Parties was the fifth member and was released the
  // same evening — 0062 promoted to production on 22 Dec 2026, so
  // "job_work_party" moved up into BUILT and left here.
  //
  // Was EMPTY again. Job Work In and Payment Follow-ups were the third and fourth
  // members and were released the same evening — 0061 promoted to production on
  // 22 Dec 2026, so both moved up into BUILT and left here, exactly as the
  // comment above says they must.
  //
  // Was EMPTY again. Sent Outside was the second member and was released three
  // hours later — 0059 promoted to production on 21 Dec 2026, so
  // "job_work_out" moved up into BUILT and left here, exactly as the comment
  // above says it must.
  //
  // Costing was the first member and was released the same
  // day — 0053 promoted to production on 5 Dec 2026, so "costing" moved up into
  // BUILT and left here. The set stays because the gap it covers is structural,
  // not a one-off: any module whose first commit carries a migration opens it
  // again, and the next person wants the mechanism and its tests already here
  // rather than discovering the need the way this one was discovered.
]);

/* -------------------------------------------------------------------------- */
/* Reading the nav                                                            */
/* -------------------------------------------------------------------------- */

/** The groups this role may see at all, in NAV order. */
export function visibleGroups(allowed: Resource[]): NavGroup[] {
  const permitted = new Set(allowed);
  return NAV.map((g) => ({ ...g, items: g.items.filter((i) => permitted.has(i.resource)) })).filter(
    (g) => g.items.length > 0,
  );
}


/**
 * Screens reached only by a link, mapped to the nav entry they belong under.
 *
 * FOUND BY MEASUREMENT, NOT BY READING. Removing thirty-two hand-written back
 * links on 29 Dec 2026 left /press-runs/[id] with no way out at all: it has no
 * sidebar entry, nothing prefixes it, and the breadcrumb is built from the
 * sidebar. A sweep of all sixty-two routes against navPlace is what caught it
 * — I would not have noticed by looking, and nobody signed in to find out.
 *
 * These do NOT get sidebar entries. A press run is one print run covering
 * several jobs; it is a thing you open from the Item Tracker, not a register
 * you browse. The mapping gives it a trail without giving it a row.
 *
 * /forbidden is the other route with no trail, and that one is correct: an
 * error page has no place in the hierarchy, and the crumbs render nothing.
 */
const LINKED_ONLY: Readonly<Record<string, string>> = {
  "/press-runs": "/items",
};

/**
 * Where a route sits in the sidebar — its group heading and its nav entry.
 *
 * THIS IS WHAT MAKES BREADCRUMBS HONEST. The alternative is each page naming
 * its own trail in a string, and then "Job Work Parties" stays written on four
 * detail pages after the sidebar starts calling it "Parties", and a screen
 * moved between groups keeps claiming the old one. The sidebar is already the
 * one place that knows the hierarchy; the crumbs should read it rather than
 * repeat it.
 *
 * Matches the LONGEST href that prefixes the given path, so
 * /purchase-orders/import resolves to the import entry rather than to Purchase
 * Orders, and /delegation/scorecard to the Scorecard rather than My Tasks.
 * Returns null for a route with no nav entry at all, which is the right answer
 * for /change-password and for anything reached only by a link.
 */
export function navPlace(
  pathname: string,
): { group: NavGroup; item: NavItem } | null {
  const linked = Object.entries(LINKED_ONLY).find(
    ([prefix]) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
  const path = linked ? linked[1] : pathname;

  let best: { group: NavGroup; item: NavItem } | null = null;
  for (const group of NAV) {
    for (const item of group.items) {
      const hit = path === item.href || path.startsWith(`${item.href}/`);
      if (!hit) continue;
      if (!best || item.href.length > best.item.href.length) best = { group, item };
    }
  }
  return best;
}
