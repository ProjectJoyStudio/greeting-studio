import { Suspense, lazy, useState } from "react";
import { Smile } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

const EmojiPanel = lazy(() => import("./EmojiPanel"));

/** Emoji button with categories and search; the chosen emoji is handed to the caller as plain Unicode text. */
export function EmojiButton({ label, searchLabel, onPick, onClosed }: {
  label: string; searchLabel: string; onPick: (emoji: string) => void;
  /** Where the focus goes when the picker closes; without it, back to this button. */
  onClosed?: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={label}
          title={label}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-md border border-border/60 bg-background text-muted-foreground transition hover:bg-muted/50 hover:text-foreground"
        >
          <Smile className="h-4 w-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-[min(22rem,calc(100vw-1.5rem))] p-0"
        onCloseAutoFocus={(event) => {
          if (!onClosed) return;
          event.preventDefault();
          onClosed();
        }}
      >
        {open && (
          <Suspense fallback={<div className="h-[360px]" />}>
            <EmojiPanel onPick={onPick} searchPlaceholder={searchLabel} />
          </Suspense>
        )}
      </PopoverContent>
    </Popover>
  );
}
