import { createFileRoute, redirect } from "@tanstack/react-router";

// The workspace opens on "My requests".
export const Route = createFileRoute("/admin/customer-support/desk/")({
  beforeLoad: () => {
    throw redirect({ to: "/admin/customer-support/desk/$queue", params: { queue: "mine" } });
  },
});
