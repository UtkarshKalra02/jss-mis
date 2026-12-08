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
