import {
  PackageOpen,
  Users,
  PhoneCall,
  BarChart3,
  Banknote,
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
  PenTool,
  Printer,
  Receipt,
  Scale,
  Send,
  Settings,
  Stamp,
  Target,
  Truck,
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
 * `phase` marks when the screen actually gets built. Anything past Phase 1 is
 * rendered dimmed and inert rather than hidden: the shape of the finished
 * system is useful to see, and a dead link that 404s is worse than a visibly
 * unfinished one.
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
 * The grouping itself is untouched. Every screen is in the group it has
 * always been in.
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
    key: "orders",
    heading: "Orders",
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
       * Costing (section DD), and it sits where Quotations used to be read
       * from: a price in this factory starts as a costing sheet, and the
       * quotation is a document that sheet prints once it is approved. The
       * dimmed Quotations entry below stays as it was — it is the v1 spec's
       * standalone quotation module, which nothing has built and which DD
       * does not replace.
       */
      {
        resource: "costing",
        label: "Costing",
        href: "/costing",
        icon: Calculator,
        phase: 1,
      },
      {
        resource: "quotation",
        label: "Quotations",
        href: "/quotations",
        icon: FileText,
        phase: 3,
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
      { resource: "design", label: "Designs", href: "/designs", icon: PenTool, phase: 2 },
      /**
       * Beside Designs rather than under Production: Punit owns the register
       * (I9), a tool is nearly always made FOR a design, and the two screens
       * link to each other constantly.
       *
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
       * Its own entry, not a panel inside the Item Tracker.
       *
       * Release started life buried in the tracker's job cards panel, because
       * H6 was written when nothing in the system created a card and there was
       * no screen to hang the action off. That is no longer true, and the
       * consequence was that the one document the floor works from every day
       * took four clicks and prior knowledge to reach. A printed job card is a
       * first-class thing here; it gets a first-class place.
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
      /**
       * Work sent outside (section P17). It sits between Stage Update and
       * Dispatch because that is where it belongs in the day: a job reaches
       * lamination, leaves the building for it, comes back, and only then is
       * there anything to dispatch.
       *
       * NOT inside Job Kitting, though both are registers of things that come
       * and go. Job Kitting is about tooling the factory OWNS; this is about
       * material it has temporarily let go of, and conflating "the die is at
       * the die-maker" with "ten thousand sheets are at a laminator" would
       * give one screen two subjects.
       */
      {
        resource: "job_work_out",
        label: "Sent Outside",
        href: "/job-work-out",
        icon: Send,
        phase: 2,
      },
      {
        // P19. Beside Sent Outside on purpose: they are mirror images, and
        // anybody looking for one will reach for the other by mistake. Both
        // labels say the direction, because "job work" alone does not.
        resource: "job_work_in",
        label: "Job Work In",
        href: "/job-work-in",
        icon: PackageOpen,
        phase: 2,
      },
      { resource: "dispatch", label: "Dispatch", href: "/dispatch", icon: Truck, phase: 2 },
    ],
  },
  {
    /**
     * Section O, split at P9.
     *
     * It was one entry, on the reasoning that the stock list IS the screen and
     * receiving and issuing are buttons on it. That still holds for the verbs —
     * there is still one Receive form and one Issue form, reached from either
     * screen. What changed is the reading: paper is half the store and the only
     * material anybody looks up by size and GSM, so it gets its own list rather
     * than being one row of a category filter.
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
     * Three dead links and one live one.
     *
     * Invoices, Receipts and AR Ledger are R1's dropped Phase 5 — Busy keeps
     * the money — and stay here dimmed because the shape of the finished system
     * is useful to see. Petty Cash is FIRST rather than appended under them, so
     * the one entry in this group that works is not buried beneath three that
     * never will.
     *
     * It is also the narrowest nav entry in the file: three roles have the
     * resource and five do not, so for most of the company this heading shows
     * nothing at all.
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
      {
        // P19 — Pradeep's screen: which party to ring about money. Above the
        // phase-5 entries because, unlike those, it is built.
        resource: "job_work_billing",
        label: "Payment Follow-ups",
        href: "/dues",
        icon: PhoneCall,
        phase: 2,
      },
      {
        // 0062. Its own master since Utkarsh chose a separate list over a tick
        // on the client record. Under Accounts rather than Masters because the
        // people who maintain this list are the people who bill from it.
        resource: "job_work_party",
        label: "Job Work Parties",
        href: "/job-work-parties",
        icon: Users,
        phase: 2,
      },
      { resource: "invoice", label: "Invoices", href: "/invoices", icon: Receipt, phase: 5 },
      { resource: "receipt", label: "Receipts", href: "/receipts", icon: Banknote, phase: 5 },
      { resource: "ar_ledger", label: "AR Ledger", href: "/ar", icon: Scale, phase: 5 },
    ],
  },
  {
    /**
     * BMP week 9, not spec section 6. This is the first module in the system
     * that the v1 spec does not describe at all — see section G of
     * DECISIONS.md. It is marked phase 1 because it is built and reachable now,
     * and `phase` here means "when does this screen exist", not "which spec
     * phase owns it".
     */
    key: "accountability",
    heading: "Accountability",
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
    key: "insight",
    heading: "Insight",
    icon: BarChart3,
    items: [
      /*
       * The weekly delivery report is the first thing under Insight that
       * exists. It is NOT the Phase 6 Reports module and does not stand in
       * for it — one screen, on-time delivery week by week, built because
       * OTD is the number this system exists to produce and a monthly
       * rolling window is too coarse to steer by.
       */
      {
        resource: "reports_otd",
        label: "Weekly OTD",
        href: "/reports/weekly",
        icon: CalendarRange,
        phase: 1,
      },
      { resource: "reports", label: "Reports", href: "/reports", icon: BarChart3, phase: 6 },
    ],
  },
  {
    key: "setup",
    heading: "Setup",
    icon: Settings,
    items: [
      { resource: "client", label: "Clients", href: "/clients", icon: Building2, phase: 1 },
      { resource: "admin", label: "Admin", href: "/admin", icon: Settings, phase: 1 },
    ],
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

