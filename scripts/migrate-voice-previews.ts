// One-off maintenance run: moves library voice previews to R2 system/voices/
// with verified B2 copies. Safe to run again.
import { migrateVoicePreviews } from "../src/lib/voice-library/voice-preview-migrate.server";

const items = await migrateVoicePreviews();
const count = (r: string) => items.filter((i) => i.result === r).length;
console.log(JSON.stringify({ total: items.length, migrated: count("migrated"), already: count("already"), missing: count("missing"), failed: count("failed"), problems: items.filter((i) => i.result === "missing" || i.result === "failed") }, null, 2));
