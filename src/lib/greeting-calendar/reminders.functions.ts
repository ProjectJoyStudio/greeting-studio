// Acknowledging a reminder from its email link. The link's signed token is the only
// key (the customer may not be signed in on that device), so these two functions are
// public and check the token themselves. Loading never acknowledges; only the
// explicit confirmation does.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { AckResult, AckView } from "./reminders.server";

const input = (value: unknown) => z.object({ token: z.string().min(1).max(160) }).parse(value);

export const loadCalendarAckFn = createServerFn({ method: "POST" })
  .inputValidator(input)
  .handler(async ({ data }): Promise<AckView> => {
    const { loadAcknowledgement } = await import("./reminders.server");
    return loadAcknowledgement(data.token);
  });

export const confirmCalendarAckFn = createServerFn({ method: "POST" })
  .inputValidator(input)
  .handler(async ({ data }): Promise<AckResult> => {
    const { confirmAcknowledgement } = await import("./reminders.server");
    return confirmAcknowledgement(data.token);
  });
