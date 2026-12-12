// nexxo-fp: 1b66f00a
// Seeds demo data. Idempotent. The ledger agent adds the demo users here
// (demo-alice, demo-bob), funded through the ledger like any other user.
async function main(): Promise<void> {
  console.log("✓ seed: nothing to seed yet");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
