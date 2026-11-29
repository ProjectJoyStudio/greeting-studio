import { z } from "zod";

// Strip all caller-supplied financial/identity fields at the authenticated boundary.
export const pvgPaymentInput = z.object({
  projectId: z.string().uuid(),
  previousVideoId: z.string().uuid().nullable(),
  again: z.boolean().optional(),
  /** The price the customer saw; the database refuses the purchase if it no longer matches. */
  expectedPrice: z.number().int().optional(),
});
