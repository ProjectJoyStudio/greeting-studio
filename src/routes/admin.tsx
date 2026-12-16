import { Outlet, createFileRoute, useRouterState } from "@tanstack/react-router";
import { AdminGate, AdminLayout } from "@/components/admin/AdminLayout";
import { SupportStaffShell } from "@/components/admin/customer-support/shell";
import { useAdminRole } from "@/lib/admin/role";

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
  const { isAdmin, loading, email } = useAdminRole();
  // A support operator without an administrative role gets the support workspace only,
  // in its own frame; every other admin address stays closed to them.
  if (!isAdmin && !loading && email && pathname.startsWith("/admin/customer-support")) {
    return (
      <SupportStaffShell>
        <Outlet />
      </SupportStaffShell>
    );
  }
  return (
    <AdminGate>
      <AdminLayout>
        <Outlet />
      </AdminLayout>
    </AdminGate>
  );
}
