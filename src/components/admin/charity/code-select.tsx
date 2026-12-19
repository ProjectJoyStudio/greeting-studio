// A searchable list for choosing a country or a currency in the report form (Order 34.2). The list shows
// names in the reader's language; only the code is kept as the value.
import { useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";

import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { CodeOption } from "@/lib/charity/reference-data";

import { wide, type Tr } from "./shared";

export function CodeSelect({ label, value, options, onChange, t }: {
  label: string; value: string; options: CodeOption[]; onChange: (code: string) => void; t: Tr;
}) {
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.code === value);
  const choose = (code: string) => { onChange(code); setOpen(false); };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" role="combobox" aria-expanded={open} aria-label={label}
          className={`${wide} grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 text-left disabled:opacity-60`}>
          <span className={`min-w-0 truncate ${value ? "" : "text-muted-foreground"}`}>
            {current ? `${current.name} · ${current.code}` : value || t("choose")}
          </span>
          <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-60 max-w-[calc(100vw-2rem)] p-0">
        <Command>
          <CommandInput placeholder={t("select_search")} />
          <CommandList className="max-h-60">
            <CommandEmpty>{t("select_none")}</CommandEmpty>
            <CommandGroup>
              {value && <CommandItem value={t("select_clear")} onSelect={() => choose("")} className="text-muted-foreground">{t("select_clear")}</CommandItem>}
              {options.map((o) => (
                <CommandItem key={o.code} value={`${o.name} ${o.code}`} onSelect={() => choose(o.code)}>
                  <Check className={`mr-2 h-4 w-4 shrink-0 ${o.code === value ? "opacity-100" : "opacity-0"}`} />
                  <span className="min-w-0 flex-1 truncate">{o.name}</span>
                  <span className="ml-2 shrink-0 text-xs text-muted-foreground">{o.code}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
