"use client";

import { cn } from "@/lib/utils";

/**
 * One page header for the whole system: title, inline matter, actions.
 *
 * WHY THIS EXISTS. Before 29 Dec 2026 every screen built its own. Twenty-three
 * used `page-title`, six rolled their own font sizes — including Weekly OTD at
 * `text-2xl` while its neighbours were `text-xl` — and each one re-decided
 * where the action buttons go and how far the description sits below. Utkarsh
 * asked for the UI to read like a proper ERP; a title block that looks the
 * same on every screen is most of what that means.
 *
 * THE BREADCRUMBS ARE NOT HERE. They render once in the layout, above
 * `children`, so that a page nobody converted still gets them — see
 * breadcrumbs.tsx. Putting them in this component would have meant every one
 * of sixty-two pages had to adopt it before the trail appeared anywhere, and
 * the pages least likely to be converted are exactly the odd ones where
 * knowing where you are matters most.
 *
 * `"use client"` only so a page may hand it an `onClick` action without
 * ceremony. It reads no state of its own.
 */
export function PageHeader({
  title,
  description,
  actions,
  children,
  className,
}: {
  title: React.ReactNode;
  /** One line under the title. A sentence, not a label. */
  description?: React.ReactNode;
  /** Buttons for this screen, right-aligned against the title. */
  actions?: React.ReactNode;
  /**
   * Extra inline matter beside the title: a status, a client name, a date.
   * Detail pages put their chips here rather than inventing a second row.
   */
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("mb-4", className)}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="page-title">{title}</h1>
          {children}
        </div>
        {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
      </div>

      {description ? (
        <p className="text-muted-foreground mt-1 text-[13px]">{description}</p>
      ) : null}
    </div>
  );
}
