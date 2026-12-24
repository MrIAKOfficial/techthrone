/**
 * Create every tab, write headers, apply dropdowns, seed Settings.
 * Safe to re-run; never touches existing data rows.
 *
 *   npm run setup:workbook -- --owner-email you@gmail.com [--owner-name "Your Name"] [--dry-run]
 */
import { arg, flag, loadEnvFiles } from "./_env";

loadEnvFiles();

async function main() {
  const { sheetsEnv, businessEnv } = await import("../src/lib/env");
  const { RestSheetsClient } = await import("../src/lib/sheets/client");
  const { setupWorkbook } = await import("../src/lib/sheets/setup");

  const env = sheetsEnv();
  const client = new RestSheetsClient({
    spreadsheetId: env.SPREADSHEET_ID,
    serviceAccountEmail: env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
    privateKey: env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY,
  });

  const report = await setupWorkbook(client, {
    tz: businessEnv().BUSINESS_TZ,
    ownerEmail: arg("owner-email"),
    ownerName: arg("owner-name"),
    dryRun: flag("dry-run"),
  });

  console.log(flag("dry-run") ? "Dry run — nothing written." : "Workbook ready.");
  console.log(`  Tabs created:      ${report.createdTabs.join(", ") || "none"}`);
  console.log(`  Headers written:   ${report.headersWritten.join(", ") || "none"}`);
  console.log(`  Settings seeded:   ${report.seededSettings.join(", ") || "none"}`);
  console.log(`  Owner added:       ${report.ownerAdded ?? "none"}`);
  console.log(`  Requests:          ${report.requests}`);
  if (report.headerProblems.length) {
    console.warn("\nHeader problems (not changed):");
    for (const p of report.headerProblems) console.warn(`  - ${p}`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
