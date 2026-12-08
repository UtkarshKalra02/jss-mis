import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { requireActiveUser } from "@/auth/guard";
import { allowedResources } from "@/auth/roles";
import { ActionToast } from "@/components/shell/action-toast";
import { Sidebar } from "@/components/shell/sidebar";
import { SIDEBAR_COOKIE } from "@/components/shell/sidebar-cookie";
import { TopBar } from "@/components/shell/top-bar";

/**
 * The application shell: one collapsible sidebar, a top bar, and content
 * capped at 1400px (section 7).
 *
 * THE COLLAPSED STATE IS READ HERE, FROM A COOKIE, so the sidebar renders at
 * the right width on the server. Reading it in the browser instead would
 * paint a full-width sidebar and then snap it shut, on every navigation.
 *
 * The nav is computed here, on the server, from the role matrix — the browser
 * never receives entries the user is not allowed to reach. That said, hiding a
 * link is presentation, not protection: every page still guards itself with
 * requireAccess().
 *
 * requireActiveUser() is not redundant with middleware. Middleware only
 * inspects the JWT, which is a snapshot from sign-in time; this re-reads the
 * account so a deactivated user loses the shell immediately rather than when
 * their token happens to expire.
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireActiveUser();

  // Somebody is using a password an admin chose for them. Nothing inside the
  // shell is reachable until they set their own.
  //
  // /change-password deliberately lives outside this route group, so this
  // redirect cannot loop back into itself.
  if (user.mustChangePassword) redirect("/change-password");

  const allowed = allowedResources(user.role);
  const collapsed = (await cookies()).get(SIDEBAR_COOKIE)?.value === "collapsed";

  return (
    <div className="flex min-h-full">
      <Sidebar allowed={allowed} defaultCollapsed={collapsed} />

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          name={user.name}
          username={user.username}
          role={user.role}
          allowed={allowed}
        />
        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 md:px-6">
          {/* Turns `?removed=` into a toast after a removal redirect (J13).
              Mounted once here rather than on every list a removal can land
              on — the one nobody remembered to add would swallow the
              confirmation silently. Suspense because it reads search params. */}
          <Suspense fallback={null}>
            <ActionToast />
          </Suspense>
          {children}
        </main>
      </div>
    </div>
  );
}
