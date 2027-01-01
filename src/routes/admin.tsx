import { Outlet, createFileRoute, useRouterState } from "@tanstack/react-router";
import { AdminGate, AdminLayout } from "@/components/admin/AdminLayout";
import { AccountingStaffShell } from "@/components/admin/accounting/shell";
import { SupportStaffShell } from "@/components/admin/customer-support/shell";
import { useAdminRole } from "@/lib/admin/role";
import { AccessDenied } from "@/components/admin/staff-access/AccessDenied";
import { accessForPath, mayOpen } from "@/lib/admin/sections";
import { useStaffAccess } from "@/lib/admin/useStaffAccess";

export const Route = createFileRoute("/admin")({
  head: () => ({
    meta: [
      { title: "Project Joy — Admin" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: AdminShell,
});

function AdminShell() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { isAdmin, loading, email, role } = useAdminRole();
  const { access, ready } = useStaffAccess();
  // A support operator without an administrative role gets the support workspace only,
  // in its own frame; every other admin address stays closed to them.
  if (!isAdmin && !loading && email && pathname.startsWith("/admin/customer-support")) {
    return (
      <SupportStaffShell>
        <Outlet />
      </SupportStaffShell>
    );
  }
  // A person with individual accounting access and no administrative role (an assistant, an external
  // accountant) gets Accounting only, in its own frame; the server decides whether they have access.
  if (!isAdmin && !loading && email && pathname.startsWith("/admin/accounting")) {
    return (
      <AccountingStaffShell>
        <Outlet />
      </AccountingStaffShell>
    );
  }
  // An Editor opens only what the Super Admin granted; other addresses show a denial instead of
  // the page. This is the visible part only: every section's server and the database check again.
  const editorDenied = role === "editor" && ready && !mayOpen(access, accessForPath(pathname));
  const editorWaiting = role === "editor" && !ready;
  return (
    <AdminGate>
      <AdminLayout>
        {editorWaiting ? null : editorDenied ? (
          <AccessDenied nothingGranted={access.sections.length === 0 && access.permissions.length === 0} />
        ) : (
          <Outlet />
        )}
      </AdminLayout>
    </AdminGate>
  );
}
