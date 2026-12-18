// The visible AI disclosure of the owner's own book, for the book preview inside the editor.
// The preview shows working files, which are never marked; this answers which composed pages
// will show the icon, so the preview shows the same. While marking is off: nothing.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { MemoryBookAiDisclosure } from "./pages";

export const getBookAiDisclosure = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ bookId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<{ disclosure: MemoryBookAiDisclosure | null }> => {
    try {
      const { bookAiDisclosure } = await import("./ai-disclosure.server");
      // Read for the signed-in owner only: another person's book answers an empty list.
      return { disclosure: await bookAiDisclosure(data.bookId, context.userId) };
    } catch (error) {
      console.error("Memory Book: the AI disclosure of the preview could not be read.", error instanceof Error ? error.message : "error");
      return { disclosure: null };
    }
  });
