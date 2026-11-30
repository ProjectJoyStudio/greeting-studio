const [key] = process.argv.slice(2);
const b = await import("@/lib/storage/backup.server");
console.log(JSON.stringify(await b.backupToReserve(key)));
process.exit(0);
