import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { EDITOR_SECTIONS, type SectionGrantRow, type StaffAccess } from "./sections";

/** What the signed-in staff member may open. A convenience for the menu; every section checks again. */
export const loadMyStaffAccess = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<StaffAccess> => {
    const api = await import("./sections.server");
    return api.staffAccess(context.userId);
  });

/** Editors and their section grants. Super Admin only. */
export const loadSectionGrants = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ ok: boolean; rows: SectionGrantRow[] }> => {
    const api = await import("./sections.server");
    if ((await api.staffAccess(context.userId)).role !== "super_admin") return { ok: false, rows: [] };
    try {
      return { ok: true, rows: await api.listSectionGrants() };
    } catch (err) {
      console.error("Section grants could not be listed:", err);
      return { ok: false, rows: [] };
    }
  });

/** Grants or revokes one section. Only a Super Admin, never for their own account. */
export const setSectionGrantState = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ userId: z.string().uuid(), section: z.enum(EDITOR_SECTIONS), grant: z.boolean() }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: boolean }> => {
    const api = await import("./sections.server");
    if ((await api.staffAccess(context.userId)).role !== "super_admin") return { ok: false };
    if (data.userId === context.userId) return { ok: false };
    try {
      await api.setSectionGrant(context.userId, data.userId, data.section, data.grant);
      return { ok: true };
    } catch (err) {
      console.error("Section grant change failed:", err);
      return { ok: false };
    }
  });
