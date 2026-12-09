// Server-only: the owner's safety switch for the newly added automatic PVG
// file removals. It is stored as pvg_new_cleanup_enabled in the service-only
// pvg_dispatch_config row and is OFF unless that value is exactly true.
//
// Every new removal path asks this right before it would touch storage:
//  - carrying out postponed removals (pvg_deferred_file_removals),
//  - retrying and tidying temporary listening recordings, orphans included,
//  - handing a film's own sound file to the order's ordinary cleanup.
// A missing row, an unreadable setting or any error means "off".
export async function pvgNewCleanupEnabled(): Promise<boolean> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("pvg_dispatch_config")
      .select("pvg_new_cleanup_enabled")
      .eq("id", true)
      .maybeSingle();
    if (error || !data) return false;
    return (data as { pvg_new_cleanup_enabled?: unknown }).pvg_new_cleanup_enabled === true;
  } catch {
    return false;
  }
}
