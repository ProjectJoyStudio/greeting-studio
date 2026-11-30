const cf = await import("@/lib/storage/customer-files.server");
console.log(await cf.signedCustomerUrl("r2", process.argv[2], 600));
process.exit(0);
