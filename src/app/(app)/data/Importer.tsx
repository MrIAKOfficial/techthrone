"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { commitImportAction, previewImportAction } from "@/app/actions";
import { FormError } from "@/components/Modal";
import { useAction } from "@/components/hooks";
import { Badge } from "@/components/ui";
import type { ImportPlan } from "@/lib/domain/imports";
import type { CommitResult } from "@/lib/domain/imports";

const TONE = {
  create: "green",
  update: "blue",
  unchanged: "gray",
  reject: "red",
} as const;

const TEMPLATE =
  "customer_id,name,whatsapp,email,address,area,package,monthly_price,connection_type,activated_on,expires_on,joined_on,account_status,notes,previous_dues,dues_months,dues_since\n";

function downloadTemplate() {
  const url = URL.createObjectURL(
    new Blob(["\ufeff", TEMPLATE], { type: "text/csv;charset=utf-8" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = "customers-template.csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function Importer() {
  const router = useRouter();
  const [csv, setCsv] = useState("");
  const [filename, setFilename] = useState("");
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewing, startPreview] = useTransition();
  const [done, setDone] = useState<CommitResult | null>(null);
  const commit = useAction(commitImportAction);
  const [dragging, setDragging] = useState(false);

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

  const pick = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 900_000) {
      setPreviewError("File is too large (900 KB max). Split it into parts.");
      return;
    }
    const text = await f.text();
    setCsv(text);
    setFilename(f.name);
    preview(text);
  };
  const step = done ? 3 : plan ? 2 : 1;

  return (
    <div className="space-y-4">
      <ol
        className="flex items-center gap-2 text-xs font-medium"
        aria-label="Steps"
      >
        {["Choose file", "Check preview", "Import"].map((label, i) => (
          <li key={label} className="flex min-w-0 items-center gap-2">
            <span
              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${i + 1 < step || done ? "bg-emerald-600 text-white" : i + 1 === step ? "bg-brand-600 text-white" : "bg-slate-200 text-slate-500"}`}
            >
              {i + 1 < step || done ? "✓" : i + 1}
            </span>
            <span
              className={`truncate ${i + 1 === step ? "text-slate-900" : "hidden text-slate-500 sm:inline"}`}
            >
              {label}
            </span>
            {i < 2 && (
              <span
                className="h-px w-4 shrink-0 bg-slate-200 sm:w-8"
                aria-hidden="true"
              />
            )}
          </li>
        ))}
      </ol>

      <label
        htmlFor="csvfile"
        className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-7 text-center transition ${dragging ? "border-brand-500 bg-brand-50" : "border-slate-300 bg-slate-50/60 hover:border-brand-500 hover:bg-brand-50/40"}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          pick(e.dataTransfer.files?.[0]);
        }}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          className="mb-2 h-8 w-8 text-slate-400"
          aria-hidden="true"
        >
          <path
            d="M12 16V4m0 0-4 4m4-4 4 4M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <span className="text-sm font-semibold text-slate-800">
          {filename ? filename : "Choose a CSV file or drop it here"}
        </span>
        <span className="mt-0.5 text-xs text-slate-500">
          {filename
            ? "Tap to choose a different file"
            : "Up to 900 KB. Nothing is saved until you confirm."}
        </span>
        <input
          id="csvfile"
          type="file"
          accept=".csv,text/csv"
          className="sr-only"
          onChange={(e) => pick(e.target.files?.[0])}
        />
      </label>

      <details className="rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-600">
        <summary className="cursor-pointer py-1 text-sm font-medium text-slate-700">
          File format
        </summary>
        <p className="mt-1">
          Columns:{" "}
          <code>
            customer_id, name, whatsapp, email, address, area, package
          </code>{" "}
          (id or name),{" "}
          <code>
            monthly_price, connection_type, activated_on, expires_on, joined_on,
            account_status, notes, previous_dues, dues_months, dues_since
          </code>
          .
        </p>
        <p className="mt-1">
          Rows match on customer_id, then WhatsApp, so importing again updates
          instead of duplicating. Blank cells keep existing values. Dates are
          YYYY-MM-DD. monthly_price is the customer&apos;s own bill; leave it
          blank to use the package price.
        </p>
        <p className="mt-1">
          previous_dues is money they already owe: it is added as a dues bill
          they can pay in parts. dues_months is how many months of service it
          covers (default 1, 0 for a loan), and dues_since when it started
          (default today). Importing the same file again does not add it twice.
        </p>
        <button
          type="button"
          className="btn-secondary btn-sm mt-2 mb-1"
          onClick={downloadTemplate}
        >
          Download a blank template
        </button>
      </details>

      <FormError error={previewError} />
      {previewing && (
        <p className="text-sm text-slate-500">Checking every row…</p>
      )}

      {plan && !done && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {(
              [
                ["New", plan.counts.create, "text-emerald-700"],
                ["Updated", plan.counts.update, "text-brand-700"],
                ["Unchanged", plan.counts.unchanged, "text-slate-500"],
                [
                  "Rejected",
                  plan.counts.reject,
                  plan.counts.reject ? "text-red-600" : "text-slate-500",
                ],
              ] as const
            ).map(([l, n, c]) => (
              <div
                key={l}
                className="rounded-xl border border-slate-200 px-3 py-2"
              >
                <div className="text-xs text-slate-500">{l}</div>
                <div className={`text-lg font-bold tabular-nums ${c}`}>{n}</div>
              </div>
            ))}
          </div>
          {plan.dues.count > 0 && (
            <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              Adds old dues for <strong>{plan.dues.count}</strong> customer
              {plan.dues.count === 1 ? "" : "s"}, totalling{" "}
              <strong>Rs {plan.dues.amount.toLocaleString("en-US")}</strong>.
            </p>
          )}
          <ul className="max-h-96 divide-y divide-slate-100 overflow-auto rounded-xl border border-slate-200">
            {plan.rows.map((r) => (
              <li
                key={r.line}
                className="flex items-start gap-3 px-3 py-2.5 text-sm"
              >
                <span className="w-9 shrink-0 pt-0.5 text-xs text-slate-400 tabular-nums">
                  #{r.line}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-slate-900">
                      {r.name || "No name"}
                    </span>
                    {r.customer_id && (
                      <span className="text-xs text-slate-400">
                        {r.customer_id}
                      </span>
                    )}
                  </div>
                  {(r.reason || r.changes?.length) && (
                    <div
                      className={`mt-0.5 text-xs ${r.action === "reject" ? "text-red-700" : "text-slate-500"}`}
                    >
                      {r.reason ?? r.changes?.join("; ")}
                    </div>
                  )}
                </div>
                <Badge tone={TONE[r.action]}>{r.action}</Badge>
              </li>
            ))}
          </ul>
          <FormError error={commit.error} />
          <button
            className="btn-primary w-full sm:w-auto"
            disabled={
              commit.pending || plan.counts.create + plan.counts.update === 0
            }
            onClick={() =>
              commit.run(
                {
                  csv,
                  filename,
                  expected: {
                    create: plan.counts.create,
                    update: plan.counts.update,
                  },
                },
                (r) => {
                  setDone(r);
                  router.refresh();
                },
              )
            }
          >
            {commit.pending
              ? "Importing…"
              : `Confirm: import ${plan.counts.create + plan.counts.update} rows`}
          </button>
          {plan.counts.reject > 0 && (
            <p className="text-xs text-slate-500">
              Rejected rows are skipped. Fix them in the file and import again —
              matched rows will update, not duplicate.
            </p>
          )}
        </div>
      )}

      {done && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <div className="mb-1 font-semibold">Import finished</div>
          Imported: {done.created} new, {done.updated} updated, {done.rejected}{" "}
          rejected. Previous Customers tab saved as{" "}
          <code>{done.backupTab}</code>.
          <br />
          Request id <code className="break-all">{done.requestId}</code> — use
          it to roll back.
        </div>
      )}
    </div>
  );
}
