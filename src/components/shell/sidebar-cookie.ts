/**
 * The sidebar's collapsed flag, named in a module both sides can import.
 *
 * NOT in sidebar.tsx, and this is not tidying. That file is `"use client"`,
 * and a server component importing a plain value from a client module gets a
 * client reference proxy rather than the string — so `cookies().get(…)` looked
 * up a name that did not exist, found nothing, and rendered the sidebar open
 * for somebody who had collapsed it. It failed silently, which is the only
 * reason it is worth this comment.
 */
export const SIDEBAR_COOKIE = "jss_sidebar";

/** A year. It is a layout preference and nothing about it is sensitive. */
export const SIDEBAR_COOKIE_MAX_AGE = 31_536_000;

/**
 * Which nav groups a person has folded shut, as a comma-separated list of
 * group keys — `jss_nav_shut=store,accounts,tasks`.
 *
 * SAME REASONING AS ABOVE, same failure avoided: the server layout reads this
 * so the groups render already folded, rather than painting ten open groups
 * and snapping four of them shut after hydration. On a ten-group column that
 * is not a flicker, it is the whole sidebar moving under the cursor.
 *
 * Group KEYS, not headings. A heading is a label somebody renames — "Insight"
 * became "Reports" and "Accountability" became "Tasks" in the same commit that
 * added this — and a renamed heading must not silently reopen a group the
 * person had shut. The keys are stable; that is what they are for.
 *
 * Storing what is SHUT rather than what is open matters: a new group added
 * next year is absent from everybody's cookie, so it arrives open and visible
 * instead of hidden from every existing user until they go looking.
 */
export const NAV_SHUT_COOKIE = "jss_nav_shut";

/** Parse the cookie into a set of keys. Unknown keys are harmless. */
export function parseShutGroups(raw: string | undefined): Set<string> {
  if (!raw) return new Set();
  return new Set(
    raw
      .split(",")
      .map((k) => k.trim())
      .filter(Boolean),
  );
}
