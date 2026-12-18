// Primary and backup engines chosen by an administrator (order 31). Pure: it only reorders the
// registered engines and sets their role. It never adds an engine, never removes one and never
// touches the generator's own provider engine, which is always tried first (engineOrder).
import { ENGINE_SLOTS, engineFitsSlot, type EngineSelection } from "./admin-model";
import type { MarkingEngine } from "./engines";

export function applyEngineSelection(engines: readonly MarkingEngine[], selection: EngineSelection): MarkingEngine[] {
  const role = new Map<string, "primary" | "backup">();
  const rank = new Map<string, number>();
  for (const slot of ENGINE_SLOTS) {
    const chosen = selection[slot];
    if (!chosen) continue;
    const fitting = engines.filter((e) => e.source !== "provider" && engineFitsSlot(e, slot));
    const primary = chosen.primary ? fitting.find((e) => e.id === chosen.primary) : undefined;
    const backup = chosen.backup && chosen.backup !== chosen.primary ? fitting.find((e) => e.id === chosen.backup) : undefined;
    // A saved name that is no longer registered changes nothing: the built-in order stands.
    if (!primary && !backup) continue;
    for (const e of fitting) {
      if (e === primary) { role.set(e.id, "primary"); rank.set(e.id, 0); }
      else if (e === backup) { role.set(e.id, "backup"); rank.set(e.id, 1); }
      else if (primary) { role.set(e.id, "backup"); rank.set(e.id, 2); }
    }
  }
  if (role.size === 0) return [...engines];
  return engines
    .map((engine, index) => ({ engine, index }))
    .sort((a, b) => (rank.get(a.engine.id) ?? 0) - (rank.get(b.engine.id) ?? 0) || a.index - b.index)
    .map(({ engine }) => {
      const chosen = role.get(engine.id);
      return chosen ? { ...engine, role: chosen } : engine;
    });
}
