import { put } from "@vercel/blob";
import { NextResponse, type NextRequest } from "next/server";
import { keyFromBase64 } from "@/lib/backup/crypto";
import { runBackup } from "@/lib/backup/run";
import { backupEnv, blobEnv } from "@/lib/env";
import { cronAuthorised } from "@/lib/server/cron-auth";
import { businessTz, getSheets } from "@/lib/server/deps";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Nightly encrypted backup of the whole workbook to Vercel Blob (private). */
export async function GET(req: NextRequest) {
  try {
    if (!cronAuthorised(req)) return NextResponse.json({ error: "unauthorised" }, { status: 401 });
    const token = blobEnv().BLOB_READ_WRITE_TOKEN;
    const result = await runBackup(
      getSheets(),
      {
        put: async (pathname, body) => {
          const blob = await put(pathname, body, { access: "private", token, contentType: "application/octet-stream", addRandomSuffix: false, allowOverwrite: true });
          return { url: blob.url };
        },
      },
      keyFromBase64(backupEnv().BACKUP_ENCRYPTION_KEY),
      businessTz(),
    );
    console.info("[cron] backup written", result);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    // Details go to the logs only; the caller learns nothing about the setup.
    console.error("[cron] backup failed", err);
    return NextResponse.json({ ok: false, error: "backup failed — see function logs" }, { status: 500 });
  }
}
