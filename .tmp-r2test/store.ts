const [userId, projectId, stage] = process.argv.slice(2);
const cf = await import("@/lib/storage/customer-files.server");
const bytes = new TextEncoder().encode(`project-joy create-card disposable test ${new Date().toISOString()} ${crypto.randomUUID()}`);
try {
  const r = await cf.storeCustomerFileInR2({ userId, product: "create_card", projectId, stage: stage as any, fileName: "test.txt", bytes, contentType: "text/plain" });
  console.log(JSON.stringify({ ok: true, ...r, size: bytes.byteLength }));
} catch (e) { console.log(JSON.stringify({ ok: false, error: (e as Error).message })); }
process.exit(0);
