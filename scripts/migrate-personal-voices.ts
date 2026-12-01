// One-off maintenance run: copies personal voice files to R2 users/{id}/voices/
// with verified B2 copies. Safe to run again; legacy originals stay.
import { migratePersonalVoiceFiles } from "../src/lib/personal-video/voice/voice-storage.server";

const items = await migratePersonalVoiceFiles();
const count = (r: string) => items.filter((i) => i.result === r).length;
console.log(JSON.stringify({ total: items.length, migrated: count("migrated"), already: count("already"), missing: count("missing"), failed: count("failed"), problems: items.filter((i) => i.result !== "migrated" && i.result !== "already") }, null, 2));
