/**
 * Decrypt a nightly backup.
 *
 *   npm run decrypt-backup -- <file.ttb | https://…blob…> [--out backup.json] [--csv-dir ./restore]
 *
 * Needs BACKUP_ENCRYPTION_KEY (from .env.local or the environment). With a
 * private Blob URL, BLOB_READ_WRITE_TOKEN is used to download it.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { arg, loadEnvFiles } from "./_env";

loadEnvFiles();

async function main() {
  const { backupEnv } = await import("../src/lib/env");
  const { decryptBackup, keyFromBase64 } = await import("../src/lib/backup/crypto");
  const { toCsv } = await import("../src/lib/csv");

  const source = process.argv.slice(2).find((a) => !a.startsWith("--") && !process.argv[process.argv.indexOf(a) - 1]?.startsWith("--"));
  if (!source) {
    console.error("Usage: npm run decrypt-backup -- <file.ttb | url> [--out backup.json] [--csv-dir dir]");
    process.exit(1);
  }

  let file: Buffer;
  if (/^https?:\/\//.test(source)) {
    const { get } = await import("@vercel/blob");
    const res = await get(source, { access: "private", token: process.env.BLOB_READ_WRITE_TOKEN });
    if (!res || res.statusCode !== 200) throw new Error("Download failed: blob not found or not accessible with BLOB_READ_WRITE_TOKEN");
    file = Buffer.from(await new Response(res.stream).arrayBuffer());
  } else {
    file = readFileSync(source);
  }

  const dump = decryptBackup<{ takenAt: string; spreadsheetId: string; tabs: { title: string; values: unknown[][] }[] }>(file, keyFromBase64(backupEnv().BACKUP_ENCRYPTION_KEY));
  console.log(`Backup of ${dump.spreadsheetId} taken ${dump.takenAt}`);
  for (const t of dump.tabs) console.log(`  ${t.title.padEnd(32)} ${Math.max(0, t.values.length - 1)} rows`);

  const out = arg("out") ?? "backup.json";
  writeFileSync(out, JSON.stringify(dump, null, 2));
  console.log(`\nWrote ${out}`);

  const csvDir = arg("csv-dir");
  if (csvDir) {
    mkdirSync(csvDir, { recursive: true });
    for (const t of dump.tabs) {
      const [header = [], ...rows] = t.values;
      writeFileSync(join(csvDir, `${t.title}.csv`), toCsv(header.map(String), rows));
    }
    console.log(`Wrote one CSV per tab to ${csvDir}/ — paste into a fresh workbook to restore.`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
