import { createFileRoute, redirect } from "@tanstack/react-router";

/** Legacy subscription page: credit purchases live on the approved Credits page. */
export const Route = createFileRoute("/pricing")({
  beforeLoad: () => {
    throw redirect({ to: "/credits", statusCode: 301 });
  },
});
