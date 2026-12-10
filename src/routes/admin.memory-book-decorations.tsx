import { createFileRoute, redirect } from "@tanstack/react-router";

// The decorations library is one shared library and is managed in one place:
// Admin → Website design → Decorations library. The earlier address is kept
// so saved links still open the right page.
export const Route = createFileRoute("/admin/memory-book-decorations")({
  beforeLoad: () => {
    throw redirect({ to: "/admin/site-design", search: { tab: "library" } });
  },
});
