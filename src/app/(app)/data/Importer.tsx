"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { commitImportAction, previewImportAction } from "@/app/actions";
import { FormError } from "@/components/Modal";
import { useAction } from "@/components/hooks";
import { Badge } from "@/components/ui";
import type { ImportPlan } from "@/lib/domain/imports";
import type { CommitResult } from "@/lib/domain/imports";

const TONE = { create: "green", update: "blue", unchanged: "gray", reject: "red" } as const;

export function Importer() {
  const router = useRouter();
  const [csv, setCsv] = useState("");
  const [filename, setFilename] = useState("");
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewing, startPreview] = useTransition();
  const [done, setDone] = useState<CommitResult | null>(null);
  const commit = useAction(commitImportAction);

  const preview = (text: string) => {
    setPlan(null);
    setDone(null);
    setPreviewError(null);
    startPreview(async () => {
      const res = await previewImportAction(text);
      if (res.ok) setPlan(res.result);
      else setPreviewError(res.error);
    });
  };

  return (
    <div className="space-y-4">
      <div>
        <label className="label" htmlFor="csvfile">
          Customers CSV
        </label>
        <input
          id="csvfile"
          type="file"
          accept=".csv,text/csv"
          className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:font-semibold"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            if (f.size > 900_000) {
              setPreviewError("File is too large (900 KB max) — split it into parts.");
              return;
            }
            const text = await f.text();
            setCsv(text);
            setFilename(f.name);
            preview(text);
          }}
        />
        <p className="mt-1 text-xs text-slate-500">
          Columns: customer_id, name, whatsapp, email, address, area, package (id or name), connection_type, activated_on, expires_on, joined_on, account_status, notes. Rows match on
          customer_id, then WhatsApp; blank cells keep existing values. Dates must be YYYY-MM-DD. Nothing is written until you confirm.
        </p>
      </div>

      <FormError error={previewError} />
      {previewing && <p className="text-sm text-slate-500">Checking every row…</p>}

      {plan && !done && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2 text-sm">
            <Badge tone="green">{plan.counts.create} new</Badge>
            <Badge tone="blue">{plan.counts.update} updated</Badge>
            <Badge tone="gray">{plan.counts.unchanged} unchanged</Badge>
            <Badge tone="red">{plan.counts.reject} rejected</Badge>
          </div>
          <div className="card max-h-96 overflow-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Line</th>
                  <th>Result</th>
                  <th>Customer</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {plan.rows.map((r) => (
                  <tr key={r.line}>
                    <td className="tabular-nums">{r.line}</td>
                    <td>
                      <Badge tone={TONE[r.action]}>{r.action}</Badge>
                    </td>
                    <td>
                      <div className="font-medium">{r.name || "—"}</div>
                      <div className="text-xs text-slate-500">{r.customer_id}</div>
                    </td>
                    <td className="text-xs">{r.reason ?? r.changes?.join("; ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <FormError error={commit.error} />
          <button
            className="btn-primary"
            disabled={commit.pending || plan.counts.create + plan.counts.update === 0}
            onClick={() =>
              commit.run({ csv, filename, expected: { create: plan.counts.create, update: plan.counts.update } }, (r) => {
                setDone(r);
                router.refresh();
              })
            }
          >
            {commit.pending ? "Importing…" : `Confirm: import ${plan.counts.create + plan.counts.update} rows`}
          </button>
          {plan.counts.reject > 0 && <p className="text-xs text-slate-500">Rejected rows are skipped. Fix them in the file and import again — matched rows will update, not duplicate.</p>}
        </div>
      )}

      {done && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          Imported: {done.created} new, {done.updated} updated, {done.rejected} rejected. Previous Customers tab saved as <code>{done.backupTab}</code>.
          <br />
          Request id <code className="break-all">{done.requestId}</code> — use it to roll back.
        </div>
      )}
    </div>
  );
}
