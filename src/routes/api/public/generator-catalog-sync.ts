import { createFileRoute } from "@tanstack/react-router";

/**
 * Scheduled refresh of the provider model catalogs (metadata only: it never
 * generates anything, registers a model or switches one on). It answers only
 * to the service-only Bearer secret of generator_catalog_config and only while
 * automatic refresh is switched on there; listings refreshed within the
 * configured interval are skipped.
 */
export const Route = createFileRoute("/api/public/generator-catalog-sync")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { verifySchedulerRequest } = await import("@/lib/scheduler/auth.server");
        if (!(await verifySchedulerRequest(request, "generator_catalog_config"))) {
          return new Response("Unauthorized", { status: 401 });
        }
        const { runScheduledCatalogSync } = await import("@/lib/admin/generators/catalog.server");
        return Response.json(await runScheduledCatalogSync());
      },
    },
  },
});
