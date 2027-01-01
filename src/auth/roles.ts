/**
 * THE ROLE MATRIX.
 *
 * This is the single source of truth for who can see and do what. The sidebar
 * renders from it and the server-side guards enforce against it. Keeping one
 * copy is the whole point: two copies is exactly how a screen ends up hidden
 * from the nav but still reachable by typing the URL.
 *
 * Resolves the contradiction between spec section 2 (the role table) and
 * section 6 (the screen headers) in favour of section 6 — see decision B1:
 *   - FLOOR gets a read-only Item Tracker
 *   - ACCOUNTS gets Dispatch
 *   - OWNER gets read-only AR
 *   - Reports (no role stated in the spec) goes to ADMIN, OWNER, ACCOUNTS
 *
 * Client master access follows decision A3: ADMIN writes, the three desk roles
 * read, OWNER and FLOOR get nothing.
 *
 * OWNER is read-only EVERYWHERE (decision B2), with documented exceptions,
 * each narrower than the grant that reaches it:
 *   - `delegation` is "write". G2 granted that so Amit could mark his own
 *     tasks done; J26 turned it round — he DELEGATES, and nobody may delegate
 *     to him.
 *   - `enquiry` and `client` are "create" (K20). He may record an enquiry and
 *     add a client, and that is all: what already exists he still cannot edit
 *     or remove.
 *   - `petty_cash` is "write", and it is the ONLY resource on which an OWNER
 *     write is as wide as the grant looks (CC2). The tin is his money and he
 *     and Pradeep keep it between them, so a carve-out that stopped him fixing
 *     Pradeep's typo would make the book useless. It is still narrower than it
 *     reads, because there is no edit path to grant: an entry is added or
 *     voided, never changed.
 *   - `costing` is "write" (DD2), the sixth exception and the second-widest.
 *     Utkarsh asked for it in those words: "owner, accounts and admin and all
 *     can write as well." A price is the owner's decision in this factory —
 *     the margin especially — so an owner who could read a costing but not set
 *     the margin on it would be locked out of the only number on the sheet
 *     that is his to choose. It is narrower than it reads for the same reason
 *     petty cash is: a costing is a pre-order estimate, not a posting, and R1
 *     still keeps him out of every ledger.
 * A grant is what lets him REACH a screen; what he may actually write is
 * decided by the audit wrapper and is narrower than the grant.
 *
 * ONE OWNER POWER IS NOT VISIBLE IN THIS MATRIX AT ALL: closing a job by hand
 * (section X). `purchase_order` stays "read" for OWNER — widening it to reach
 * one button would hand him the whole order book — so that grant is a role list
 * in the action plus the fourth B2 exception in src/db/audit.ts. It is the one
 * deliberate exception to "prefer a resource" below, because the whole point of
 * it is to admit a role that must remain read-only on the resource. Looking
 * here alone will not tell you he can do it; this paragraph is why.
 *
 * Enforcement is not here in any case. The hard check is inside the audit
 * wrapper, so a future screen that forgets to call assertCan() still cannot let
 * an OWNER write.
 */

export const ROLES = [
  "ADMIN",
  "ORDER_DESK",
  "PLANNER",
  "ACCOUNTS",
  "FLOOR",
  "OWNER",
  "DATA_ENTRY",
  "DATA_ENTRY_FULL",
] as const;

export type Role = (typeof ROLES)[number];

/**
 * Resources are screens/domains, not tables. They are the unit a person would
 * describe access in: "Preeti does dispatch", not "Preeti can update
 * dispatch_line".
 */
export const RESOURCES = [
  "dashboard",
  "enquiry",
  /**
   * THE QUOTATION DOCUMENT. Utkarsh, 31 Dec 2026: *"This should only be
   * accessible to Accounts, Amit Sir and Admin."*
   *
   * That instruction REDEFINED this resource. It was built for the phase-5
   * enquiry pipeline and gave write to ORDER_DESK (Punit) and DATA_ENTRY_FULL
   * (Anushka) with ACCOUNTS getting nothing at all — very nearly the opposite
   * of the three named above. Both lost it here.
   *
   * Nothing was in flight when that happened: the table held zero rows in both
   * databases, its sidebar entry had never been shown, and nothing in src/ read
   * it. The cost is a capability Punit and Anushka had on paper and never used.
   *
   * OWNER goes from read to WRITE. Amit is read-only almost everywhere by
   * design, and this is the second exception after closing a job. The reason is
   * the one already written against `costing`: what this produces is a PRICE in
   * front of a customer, and the three people trusted with that are the same
   * three. One line to make it read again if Amit should only see them.
   */
  "quotation",
  "purchase_order",
  "design",
  "tooling",
  "item_tracker",
  "job_planning",
  "job_card",
  "press_run",
  "stage_update",
  "dispatch",
  "invoice",
  "receipt",
  "ar_ledger",
  "reports",
  /**
   * The weekly delivery report (/reports/weekly). Separate from `reports`
   * because that is the Phase 6 module and this is one screen that exists
   * now — BUILT is keyed by resource, so sharing one would force a built
   * screen and an unbuilt one to claim the same answer.
   */
  "reports_otd",
  "client",
  "import",
  "delegation",
  "delegation_scorecard",
  "admin",
  /** The store: material master, receipts, issues, adjustments (section O). */
  "material",
  /**
   * The office tin (section CC). The only money resource that is BUILT — the
   * three above it are R1's dropped Phase 5 and stay dimmed in the nav.
   *
   * Granted to three roles and absent for the other five, which is what makes
   * it invisible rather than merely locked: `NAV` renders from this matrix, so
   * a role without the key gets no sidebar entry and /forbidden on the URL.
   */
  "petty_cash",
  /**
   * Costing and quotations (section DD). Utkarsh, 5 Dec 2026: "only visible to
   * owner, accounts and admin and all can write as well."
   *
   * The narrowest resource in the file after `petty_cash`, and narrower in one
   * way the matrix cannot show: what a costing produces is a PRICE, so the
   * three roles that get it are the three who may put a number in front of a
   * customer. The five that do not get no sidebar entry and /forbidden on the
   * URL, because NAV renders from this matrix.
   */
  "costing",
  /**
   * Work sent outside for a process (section P17) — the register of material
   * leaving for lamination, UV, foiling or pasting, and whether it came back.
   *
   * IT MIRRORS stage_update, because a consignment sent out is a stage
   * happening somewhere else: whoever may record that a job reached lamination
   * may record that it went to a laminator. So PLANNER, FLOOR, ACCOUNTS, ADMIN
   * and DATA_ENTRY_FULL write it and OWNER reads it, exactly as there.
   *
   * ORDER_DESK is the one genuine judgement call, and it reads. Punit owns the
   * tooling register and the vendors on it, so he may well want to send a
   * consignment himself — but he has no stage_update either, and inventing a
   * difference between the two on his behalf is worse than matching them and
   * being told. One line here if it is wrong.
   */
  "job_work_out",

  /*
   * The challan register (EE2, 0071).
   *
   * Utkarsh, 31 Dec 2026: *"I need all challans which are made to be made here
   * as well... So no challan is lost."*
   *
   * MIRRORS job_work_out EXACTLY, and the rule is one sentence: whoever may
   * send goods out may write the challan that goes with them. The two actions
   * that record goods leaving — sendOut and returnOut — now write a challan in
   * the same transaction, so any role allowed to move material has to be
   * allowed the paper, or it would be recording a movement whose document it
   * cannot read.
   */
  "challan",

  /*
   * P19 — job work coming IN, split into three resources rather than one.
   *
   * job_work_in      the register: whose material is here, what went back.
   * job_work_billing the bill date, the bill number, the payment, and chasing
   *                  the party for it. Money-adjacent, so it is narrow.
   * job_work_party   ticking a client as one that sends material for job work.
   *
   * THREE AND NOT ONE because they are three different jobs done by different
   * people. The floor records material arriving; Pradeep bills it and chases
   * it; and flagging a party is a one-column edit to the client list that
   * deliberately does NOT carry the power to rename a client or change their
   * payment terms, which granting `client: "write"` would have.
   */
  "job_work_in",
  "job_work_billing",
  "job_work_party",
] as const;

export type Resource = (typeof RESOURCES)[number];

/**
 * Three levels, each implying the ones below: "write" > "create" > "read".
 * Absent means no access at all.
 *
 * "create" exists for one role (K20). OWNER may add an enquiry or a client
 * without being able to edit or remove one, and a two-level matrix cannot say
 * that — "write" would render every edit control on a screen where the audit
 * wrapper refuses every edit, which is the exact shape of the bug that kept
 * the owner from delegating (J26 correction). The matrix says what the screen
 * may offer; it must not offer what the wrapper will refuse.
 */
export type Access = "read" | "create" | "write";

const RANK: Record<Access, number> = { read: 0, create: 1, write: 2 };

type Matrix = Record<Role, Partial<Record<Resource, Access>>>;

export const ACCESS: Matrix = {
  ADMIN: {
    dashboard: "write",
    enquiry: "write",
    quotation: "write",
    purchase_order: "write",
    design: "write",
    tooling: "write",
    job_work_out: "write",
    challan: "write",
    job_work_in: "write",
    job_work_billing: "write",
    job_work_party: "write",
    item_tracker: "write",
    job_planning: "write",
    job_card: "write",
    press_run: "write",
    stage_update: "write",
    dispatch: "write",
    invoice: "write",
    receipt: "write",
    ar_ledger: "write",
    reports: "write",
    reports_otd: "write",
    client: "write",
    import: "write",
    delegation: "write",
    delegation_scorecard: "read",
    admin: "write",
    material: "write",

    /**
     * READ, not write, and it is the only resource where ADMIN is held back
     * from a screen it can see (CC3). Utkarsh, 20 Nov 2026: "only accountant
     * and owner can add data or remove data from it". The admin is him —
     * operations — and the tin is not operations. He audits it; he does not
     * post to it.
     *
     * Not unprecedented: `delegation_scorecard` is already read for this role.
     */
    petty_cash: "read",

    /**
     * WRITE, unlike petty cash directly above it, and the contrast is the
     * point: the tin is money that has already moved and belongs to accounts,
     * while a costing is an operations question — what this job takes to make —
     * that happens to end in a price. Utkarsh named admin among the three.
     */
    costing: "write",
  },

  ORDER_DESK: {
    dashboard: "read",
    enquiry: "write",
    /* `quotation` removed 31 Dec 2026 — Accounts, Amit and Admin only. */
    purchase_order: "write",
    design: "write",

    /**
     * Punit owns the tooling register (I9). It is the only thing outside the
     * order desk's own paperwork that he creates and edits, and it is his
     * because he is the one who knows what a die is called and where it lives.
     */
    tooling: "write",
    job_work_out: "write",
    challan: "write",
    /*
     * Reads the register, like job_work_out above and for the same reason: the
     * judgement was flagged once and left consistent rather than guessed twice.
     * If Punit is the one taking a party's material in at the gate, this is one
     * line.
     */
        /*
     * JOB WORK IS THE ORDER DESK'S WORK TOO (24 Dec 2026).
     *
     * Utkarsh: "all the roles should have read and write access to it" — the
     * office roles, not labour. A party's lorry arrives at the gate and it is
     * the client-facing desk that deals with them, so reading the register
     * while being unable to record what turned up was the wrong shape. Raised
     * three times from P17 onward and finally decided here.
     *
     * job_card stays READ. The floor works from a card and the desk does not
     * raise one; that boundary is unchanged.
     */
    job_work_in: "write",
    // 0062 changed what this resource IS. It was one boolean on the client
    // record, which is why it was write here — barring a role with
    // client: "write" from ticking a box on that same record would have been
    // incoherent. It is now a master of its own, so this is read: the order
    // desk looks parties up, and the people who bill them maintain the list.
    job_work_party: "write",

    /**
     * READ ONLY, since J14. Punit needs to see the cards raised against his
     * designs; he does not raise them.
     *
     * J2 originally gave him write, on the reasoning that releasing a card was
     * order-desk paperwork rather than scheduling. That was wrong about what
     * the decision IS. Whether a job runs on its own plate or is combined with
     * another client's small job onto one sheet is a floor-planning judgement
     * about paper and plate cost, and it belongs with Preeti.
     */
    job_card: "read",

    item_tracker: "read",
    // Read only: the ganged badge on the Item Tracker links to the run, so
    // anybody who can see an item can see the run it was printed in (H6).
    press_run: "read",
    /**
     * Punit owns the client master too, at Utkarsh's direction (amends A3).
     *
     * A3 gave creation to ADMIN alone, on the reading that the client list is
     * configuration. It is not: Punit is the one taking the call from somebody
     * who has never ordered before, and a design or an enquiry he cannot
     * record until an admin acts is work that goes back onto paper.
     *
     * This is FULL write — create, edit, deactivate — and that is the part
     * worth knowing. Renaming or deactivating a client reaches every PO,
     * challan and invoice already pointing at it. The narrower "may create,
     * may not edit" shape was offered and not taken (K19).
     */
    client: "write",

    /**
     * F28. The importer writes purchase orders AND dispatches, so granting it
     * to ORDER_DESK is a deliberate widening: Punit cannot reach the Dispatch
     * screen, but can create dispatch rows through a bulk import. That is what
     * the requirement asks for — "later batch catch-up by a data-entry person"
     * — and the importer is a far more constrained instrument than the dispatch
     * screen: it only ever records deliveries that already happened, every row
     * is previewed before anything is written, and a whole batch can be undone
     * in one action.
     */
    import: "write",

    /** Everyone owns tasks, so everyone gets the screen (G1). */
    delegation: "write",
  },

  PLANNER: {
    dashboard: "read",

    /**
     * Anybody at a desk records an enquiry (K15). The person who took the call
     * is the person who knows what was said, and a register only somebody else
     * can write to is a register that gets kept on paper.
     *
     * WHAT SHE CANNOT DO is say who chases it. That is an allocation of work
     * and belongs to ADMIN and OWNER — see canAssignEnquiryOwner.
     */
    enquiry: "write",

    job_planning: "write",

    /**
     * Preeti captures purchase orders, at Utkarsh's direction (P5).
     *
     * "create", the K20 level, not "write": she can record a PO and its items
     * when one lands on her desk, and cannot edit, remove or cancel one that
     * exists — that stays the order desk's. The capture form calls only the
     * create action, so the screen offers exactly what the guard permits.
     */
    purchase_order: "create",

    /**
     * Preeti raises job cards, transcribes the run figures, and decides what
     * gets combined onto one sheet (J14). `job_card` and `press_run` carry the
     * same grant deliberately: ganging is a decision made while raising a
     * card, so anybody who can do one must be able to do the other.
     */
    job_card: "write",
    press_run: "write",
    stage_update: "write",
    dispatch: "write",
    item_tracker: "read",
    tooling: "read",
    job_work_out: "write",
    challan: "write",
    job_work_in: "write",
    /*
     * Writes the party master as well (24 Dec 2026). Planning already records
     * a party's material arriving, and a register you can write while being
     * unable to add the party whose material it is leaves you stuck at the
     * first field.
     */
    job_work_party: "write",
    /**
     * CREATE, raised from "read" on 23 Nov 2026 — Utkarsh: *"preeti can create
     * clients while making jobwork job cards"*.
     *
     * JOB WORK IS WHY. A client PO brings a client with it; job work does not.
     * A party walks in with their own board and a job number has to exist for
     * them today, so the alternative to this grant was Preeti stopping to ask
     * somebody else to type a name — on the one kind of order that is most
     * likely to be a new name, because job work is how a new customer tries
     * the factory out.
     *
     * "create", the same level K20 gave the OWNER and for the same reason: she
     * may bring a client into being and may not edit or remove one. The client
     * master's history stays with the desk that owns it.
     *
     * `resolveClientId` reads this, so it takes effect on every screen with a
     * client picker at once rather than per form. The grant alone was not
     * enough to be usable, though: the PO/item capture form offered a DROPDOWN
     * of existing clients, so the one screen she raises job work from had no
     * way to express a new name. That form types the client as of 24 Nov 2026
     * (K20a) — the grant and the box now agree.
     */
    client: "create",
    delegation: "write",

    /** O5: the planner picks paper for a card and can record its issue. */
    material: "write",
  },

  ACCOUNTS: {
    dashboard: "read",

    // Anybody at a desk records an enquiry (K15). Pradeep answers the phone
    // like everybody else. He cannot say who chases it.
    enquiry: "write",

    invoice: "write",
    receipt: "write",
    ar_ledger: "write",
    dispatch: "write", // B1 — section 6.8 lists ACCOUNTS

    /**
     * Pradeep keeps the tin (section CC). The three money resources above him
     * are R1's dropped phase and will never be built; this one is, because the
     * tin is not in Busy and had no book at all.
     */
    petty_cash: "write",

    /**
     * Costing and quotations (DD). Pradeep prices jobs — the rulebook is the
     * one he works from — and the quotation that comes out of it is the
     * document he sends.
     */
    costing: "write",

    /**
     * The quotation DOCUMENT (31 Dec 2026), which is a different thing from the
     * costing sheet that used to be its only source: items and specifications
     * are typed by hand now, so a quotation can be raised for a job this
     * factory has never costed.
     *
     * Pradeep had NO access to this resource until tonight, which was the
     * oversight Utkarsh's "only accessible to Accounts, Amit Sir and Admin"
     * corrected — he is the one who sends the document.
     */
    quotation: "write",

    /**
     * Pradeep may record an order and its items, at Utkarsh's direction (U1).
     *
     * "create", the same level P5 gave the PLANNER and for the same reason: he
     * already raises job cards, and a card needs an item to hang off. Without
     * this, a job whose PO has not arrived yet needed two people — him for the
     * card, somebody else for the item it covers. What he still cannot do is
     * edit, cancel or remove an order that exists; that stays the order desk's.
     */
    purchase_order: "create",

    /**
     * Pradeep updates stages too, at Utkarsh's direction.
     *
     * Spec 6.7 names PLANNER and FLOOR, and this widens it. The reasoning is
     * the same one that put dispatch on this role: he is already the person
     * closing a delivery out, and a stage he can see but not move is a message
     * he has to send Preeti to have someone press a button he is sitting in
     * front of.
     *
     * WRITE, not read. There is no read-only Stage Update to grant — both the
     * screen and the action require "write", because a grid whose every
     * control is disabled is a worse answer than no menu entry.
     */
    stage_update: "write",

    reports: "read", // B1
    reports_otd: "read",
    item_tracker: "read",

    /**
     * Pradeep raises job cards too, at Utkarsh's direction (amends J14).
     *
     * `press_run` moves WITH it and not separately. J14 is explicit that the
     * two carry the same grant: ganging is a choice made while raising a card
     * (J15), so a split grant produces somebody who can release a card and
     * then cannot say what it runs with. Granting only `job_card` would have
     * recreated exactly the gap that decision closed.
     *
     * What this hands him is a floor-planning judgement, not paperwork —
     * whether a job runs on its own plate or shares a sheet with another
     * client's. That is what J14 says the act actually is.
     */
    job_card: "write",
    press_run: "write",
    tooling: "read",
    job_work_out: "write",
    challan: "write",
    /*
     * P19. Pradeep bills job work and chases the party for payment, and by
     * decision (22 Dec 2026) he may add and flag a party himself — he had
     * `client: "read"` and could not have flagged a party he was about to bill.
     * job_work_party is its own resource so that this does not also hand him
     * the power to rename a client or change their payment terms.
     */
    job_work_in: "write",
    job_work_billing: "write",
    job_work_party: "write",
    client: "read",
    delegation: "write",
  },

  /**
   * Ajay, on a phone. Section 2 says "Stage Update only"; section 6.4 says the
   * Item Tracker is for everyone. Both are honoured: he can update stages and
   * look things up, and has no dashboard — his landing page IS Stage Update,
   * which is also the better phone experience than a dashboard he cannot act
   * on.
   */
  FLOOR: {
    stage_update: "write",
    item_tracker: "read",
    /** Ajay reads the card the printed sheet came from, never writes it. */
    job_card: "read",
    press_run: "read",

    /**
     * Ajay gets the tooling register READ-ONLY, on a phone. Looking up which
     * rack a die is kept in, while standing next to the racks, is exactly the
     * mobile case — and it is the one screen outside Stage Update he has a
     * daily reason to open (I9).
     */
    tooling: "read",
    job_work_out: "write",
    challan: "write",
    job_work_in: "write",

    delegation: "write",
  },

  /**
   * Amit. Read-only everywhere, by design (B2) — with ONE exception.
   *
   * `delegation: "write"` is the only "write" any OWNER has ever had in this
   * matrix, and it is deliberately here rather than hidden: the matrix should
   * describe what is true. What it does NOT mean is that an OWNER can write
   * delegation tasks generally. The real boundary is enforced in the audit
   * wrapper (decision G2) and is far narrower than this grant — his own task's
   * status, completion date and blocker note, nothing else, on rows already
   * assigned to him. He cannot delegate, cancel, reassign, or change a date.
   *
   * This entry exists so he can reach My Tasks. The wrapper is what decides
   * what he can do once he is there.
   */
  /**
   * Amit. Read on EVERY operational screen since J26 — he runs the business and
   * could not see its purchase orders, dispatches or invoices, which made the
   * role an ornament. Still deny-write everywhere (B2), enforced in the audit
   * wrapper rather than by this matrix, so widening what he can SEE carries no
   * write risk at all.
   *
   * `admin` and `import` are deliberately absent. They are operators' tools —
   * user accounts, stage configuration, loading a spreadsheet — rather than
   * anything to look at, and read-only access to a workflow is a screen that
   * cannot do the thing it exists for.
   */
  OWNER: {
    dashboard: "read",
    /* WRITE, not read — Amit is one of the three who may put a price out. */
    quotation: "write",
    purchase_order: "read",
    design: "read",
    tooling: "read",
    job_work_out: "read",
    challan: "read",
    job_work_in: "read",
    job_work_billing: "read",
    job_work_party: "read",
    item_tracker: "read",
    job_planning: "read",
    job_card: "read",
    press_run: "read",
    stage_update: "read",
    dispatch: "read",
    invoice: "read",
    receipt: "read",
    ar_ledger: "read", // B1 — section 6.10 lists OWNER
    reports: "read", // B1
    reports_otd: "read",

    /**
     * K20: he records what a client asked for, and adds the client if they
     * are new — an owner who takes the call should not have to relay it to a
     * desk. Create only; editing and removing stay refused by the wrapper.
     */
    enquiry: "create",
    client: "create",

    /** J26 widened this from G2's narrow self-write. See the audit wrapper. */
    delegation: "write",

    /**
     * CC2, and the widest write an OWNER has ever had here.
     *
     * Utkarsh, 20 Nov 2026: "only accountant and owner can add data or remove
     * data from it". It is his cash, and he and Pradeep both put entries in, so
     * the usual self-only carve-out would leave him unable to void a mistake he
     * can see — which in a cash book is the one thing you need to be able to do.
     *
     * What keeps it honest is that there is nothing else to grant: the module
     * has no update path at all, so "write" here means insert, void and un-void
     * and cannot mean editing an amount. The audit wrapper's fifth B2 exception
     * is written to match exactly that, and no wider.
     */
    petty_cash: "write",

    /**
     * DD2, the sixth B2 exception. The margin is his call, and a costing he
     * could read but not price would make the one decision that is actually
     * his into somebody else's. The audit wrapper's sixth exception is written
     * to this table and no wider.
     */
    costing: "write",

    delegation_scorecard: "read",

    material: "read",
  },

  /**
   * The store's typist (O5). GRNs, issues and adjustments, and the material
   * master they need — and NOTHING else. A person whose job is entering
   * receipts has no reason to see enquiries or the AR ledger, and a role
   * that can only reach the store is a role that can only damage the store.
   * Dashboard is read so the shell has somewhere to land that is not a 403.
   */
  DATA_ENTRY: {
    dashboard: "read",
    material: "write",
  },

  /**
   * "Admin but not admin" (S4), in Utkarsh's words. Everything ADMIN can
   * ENTER, and nothing ADMIN can CONFIGURE.
   *
   * WHAT IS WITHHELD IS THE DEFINITION of the role, so it is listed rather
   * than left to be inferred from an absence:
   *   - `admin` — user accounts, stage configuration, app settings. The point.
   *   - `delegation_scorecard` — a management view of who delivers, not entry.
   *   - `invoice`, `receipt`, `ar_ledger` — those screens are not coming (R1),
   *     so a grant would buy three permanently greyed "P5" sidebar entries and
   *     nothing else. One line to restore if Phase 5 ever revives.
   *
   * FOUR MORE POWERS ARE WITHHELD WITHOUT A LINE BEING WRITTEN, because they
   * are hard `role === "ADMIN"` checks outside this matrix: delegating to
   * anyone, assigning who chases an enquiry, the dispatched-this-month rupee
   * figure (M5), and the last-admin guard. That they fall out for free is the
   * "not admin" half working as intended — but it also means a future power
   * added as a role check rather than a resource will exclude this role
   * silently. Prefer a resource.
   *
   * NOT TO BE CONFUSED WITH `DATA_ENTRY` above, which is the store's typist
   * and reaches materials and the dashboard and nothing else (O5). The two
   * names are meant to be read together.
   *
   * `item_tracker` is READ, not write, because every other non-admin role has
   * it that way and correcting an item is already reachable through
   * `purchase_order: "write"`.
   */
  DATA_ENTRY_FULL: {
    dashboard: "read",
    enquiry: "write",
    /* `quotation` removed 31 Dec 2026 — Accounts, Amit and Admin only. */
    purchase_order: "write",
    design: "write",
    client: "write",
    tooling: "write",
    job_work_out: "write",
    challan: "write",
    job_work_in: "write",
    // 0062 changed what this resource IS, from a boolean on the client record
    // to a master of its own. Write stays: this role enters what the factory
    // does, and a party's lorry arriving before anybody has set them up is
    // exactly the case it exists for. job_work_billing is still withheld, which
    // is the line that matters — it enters work and does not touch money.
    job_work_party: "write",
    item_tracker: "read",
    job_planning: "write",
    job_card: "write",
    press_run: "write",
    stage_update: "write",
    dispatch: "write",
    import: "write",
    material: "write",
    reports: "read",
    reports_otd: "read",
    /** Everyone owns tasks, so everyone gets the screen (G1). */
    delegation: "write",
  },
};

/** Human-readable role names, and what each one is for. */
export const ROLE_LABELS: Record<Role, string> = {
  ADMIN: "Admin",
  ORDER_DESK: "Order Desk",
  PLANNER: "Planner",
  ACCOUNTS: "Accounts",
  FLOOR: "Floor",
  OWNER: "Owner",
  DATA_ENTRY: "Data Entry (store)",
  DATA_ENTRY_FULL: "Data Entry (full)",
};

export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  ADMIN: "Everything, including users and configuration.",
  ORDER_DESK: "Enquiries, POs, designs and job work.",
  PLANNER: "Job planning, stage updates, dispatch, capturing POs, and adding a client.",
  ACCOUNTS: "Dispatch, petty cash, and the money screens Busy has not taken over.",
  FLOOR: "Stage updates only, on a phone.",
  OWNER: "Sees everything; edits only petty cash — delegates, records enquiries, adds clients.",
  DATA_ENTRY: "The store only: receipts, issues and adjustments of material.",
  DATA_ENTRY_FULL: "Enters everything; configures nothing. No users, stages or settings.",
};

/** Where each role lands after logging in. */
export const LANDING_ROUTE: Record<Role, string> = {
  ADMIN: "/dashboard",
  ORDER_DESK: "/dashboard",
  PLANNER: "/dashboard",
  ACCOUNTS: "/dashboard",
  FLOOR: "/stage-update",
  OWNER: "/dashboard",
  DATA_ENTRY: "/materials",
  DATA_ENTRY_FULL: "/dashboard",
};

/**
 * What an administrator has changed, per resource. 0072.
 *
 * "none" is the value the code matrix has no word for: it is how a grant the
 * code makes gets TAKEN AWAY. Absent means "the code default stands".
 */
export type Grants = Partial<Record<Resource, Access | "none">>;

/**
 * Who is asking. A bare Role means "by the defaults in this file" — that is
 * what the tests pin and what a script without a request should see. An
 * ActiveUser carries the grants loaded for their role on this request, so
 * anything the panel changed is honoured.
 *
 * WHY BOTH, rather than making every caller load grants. The 1,341 tests that
 * pin this matrix are asserting the DESIGN, and they must keep asserting the
 * design rather than whatever happens to be in a database branch. Passing a
 * role still answers from the file.
 */
export type AccessSubject = Role | { readonly role: Role; readonly grants?: Grants };

export function can(
  subject: AccessSubject,
  resource: Resource,
  access: Access = "read",
): boolean {
  const role = typeof subject === "string" ? subject : subject.role;
  const override = typeof subject === "string" ? undefined : subject.grants?.[resource];
  const granted = override ?? ACCESS[role]?.[resource];
  if (!granted || granted === "none") return false;
  return RANK[granted] >= RANK[access];
}

/**
 * Who may close a job by hand, or reopen one (section X).
 *
 * Utkarsh, 18 Nov 2026: "only by the DEO and admin and owner". DEO is
 * DATA_ENTRY_FULL — the order book — and NOT DATA_ENTRY, which is the store's
 * typist and has no purchase_order access at all (O5).
 *
 * This is a role list rather than a `Resource`, which is the one place in this
 * file that departs from "prefer a resource", and deliberately: OWNER must keep
 * `purchase_order: "read"`, so there is no grant that admits him without
 * handing him the whole order book. The real refusal is the fourth B2 exception
 * in src/db/audit.ts; this set is what the action checks and what the screen
 * reads to decide whether to render the control at all.
 *
 * Both the page and the action import THIS set. A second copy is how a button
 * ends up offered to somebody the wrapper will refuse.
 */
export const JOB_CLOSE_ROLES: ReadonlySet<Role> = new Set<Role>([
  "ADMIN",
  "DATA_ENTRY_FULL",
  /*
   * ACCOUNTS joined on 30 Dec 2026: Utkarsh, "Anushka, Pradeep and Admin can
   * close the job manually anytime with proper reasoning."
   *
   * Pradeep already has purchase_order: "create", which clears the guard's
   * read check and the audit layer (only an OWNER is refused there), so this
   * set is the whole of the change — no widening of the matrix.
   *
   * Amit (OWNER) KEPT. He is not in Utkarsh's sentence, but he was granted
   * this on 18 Nov and the sentence names who may close rather than who may
   * not. Confirmed with Utkarsh on 30 Dec before leaving it in place.
   */
  "ACCOUNTS",
  "OWNER",
]);

/** Thrown by assertCan. Caught at the route boundary and rendered as 403. */
export class ForbiddenError extends Error {
  constructor(
    readonly role: Role,
    readonly resource: Resource,
    readonly access: Access,
  ) {
    super(`${role} is not allowed to ${access} ${resource}.`);
    this.name = "ForbiddenError";
  }
}

/**
 * Guard for server actions and route handlers. Throws rather than returning a
 * boolean, so forgetting to check the result is not a silent failure.
 */
export function assertCan(
  subject: AccessSubject,
  resource: Resource,
  access: Access = "read",
): void {
  const role = typeof subject === "string" ? subject : subject.role;
  if (!can(subject, resource, access)) throw new ForbiddenError(role, resource, access);
}

/** Every resource a role can reach, in RESOURCES order. Used by the sidebar. */
export function allowedResources(subject: AccessSubject): Resource[] {
  return RESOURCES.filter((r) => can(subject, r));
}
