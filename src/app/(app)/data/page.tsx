import { rollbackImportAction } from "@/app/actions";
import { can } from "@/lib/auth/permissions";
import { customerRows } from "@/lib/domain/views";
import {
  columnsOf,
  Customers,
  Expenses,
  Invoices,
  Packages,
  Payments,
} from "@/lib/schema";
import { requireActor } from "@/lib/server/actor";
import { businessTz, getSheets } from "@/lib/server/deps";
import { appOrigin } from "@/lib/server/origin";
import { getSnapshot } from "@/lib/server/read";
import { loadSnapshot, settingsOf } from "@/lib/snapshot";
import { todayIn } from "@/lib/time";
import { ReasonButton } from "@/components/ReasonButton";
import { Badge, Card, Empty, PageHeader } from "@/components/ui";
import { Exporter, type ExportSet } from "./Exporter";
import { Importer } from "./Importer";

export const metadata = { title: "Import / Export" };

function raw<T extends Record<string, unknown>>(
  name: string,
  label: string,
  columns: string[],
  rows: T[],
  hide: string[] = [],
): ExportSet {
  return {
    name,
    label,
    columns,
    rows: rows.map((r) => columns.map((c) => (hide.includes(c) ? "" : r[c]))),
  };
}

export default async function DataPage() {
  const actor = await requireActor("export");
  const snapshot = await getSnapshot();
  const tz = businessTz();
  const today = todayIn(tz);
  const canImport = can(actor.role, "import");

  const joined = customerRows(
    snapshot,
    today,
    await appOrigin(),
    settingsOf(snapshot),
    { archived: "include" },
  );
  const joinedCols = [
    "customer_id",
    "name",
    "whatsapp",
    "area",
    "address",
    "package_name",
    "sell_price",
    "account_status",
    "activated_on",
    "expires_on",
    "days_left",
    "expiry_label",
    "bill_status",
    "open_invoice_no",
    "open_invoice_amount",
    "open_invoice_due",
    "joined_on",
    "archived_on",
    "notes",
  ];
  const sets: ExportSet[] = [
    {
      name: "customers-view",
      label: "Customers, as shown in the app",
      columns: joinedCols,
      rows: joined.map((r) =>
        joinedCols.map((c) => (r as unknown as Record<string, unknown>)[c]),
      ),
    },
    raw(
      "customers",
      "Customers sheet",
      columnsOf(Customers),
      snapshot.customers.map((r) => r.data),
    ),
    raw(
      "packages",
      "Packages sheet",
      columnsOf(Packages),
      snapshot.packages.map((r) => r.data),
    ),
  ];
  if (can(actor.role, "payments.read")) {
    // Bill tokens are capability secrets: never exported.
    sets.push(
      raw(
        "invoices",
        "Bills sheet",
        columnsOf(Invoices),
        snapshot.invoices.map((r) => r.data),
        ["token"],
      ),
    );
    sets.push(
      raw(
        "payments",
        "Payments sheet",
        columnsOf(Payments),
        snapshot.payments.map((r) => r.data),
      ),
    );
  }
  if (can(actor.role, "expenses.read"))
    sets.push(
      raw(
        "expenses",
        "Expenses sheet",
        columnsOf(Expenses),
        snapshot.expenses.map((r) => r.data),
      ),
    );

  // Past imports come from Audit_Log, which the cached read path skips.
  const imports = canImport
    ? (await loadSnapshot(getSheets(), { includeAudit: true })).audit
        .filter(
          (a) =>
            a.data.action === "import.commit" ||
            a.data.action === "import.rollback",
        )
        .map((a) => a.data)
    : [];
  const rolledBack = new Set(
    imports
      .filter((a) => a.action === "import.rollback")
      .map((a) => a.target_id),
  );
  const commits = imports.filter((a) => a.action === "import.commit").reverse();

  return (
    <>
      <PageHeader
        title="Import / Export"
        subtitle="Bring customers in from a spreadsheet, or download your records as CSV files that open in Excel"
      />
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-5">
        {canImport && (
          <Card title="Import customers" className="min-w-0 lg:col-span-3">
            <Importer />
          </Card>
        )}
        <Card
          title="Export"
          className={`min-w-0 ${canImport ? "lg:col-span-2" : "lg:col-span-5"}`}
        >
          <Exporter sets={sets} stamp={today} />
          <p className="mt-4 text-xs text-slate-500">
            Files are made on this device from what you can see. Bill links are
            never included.
          </p>
        </Card>
      </div>

      {canImport && (
        <section className="mt-6">
          <h2 className="section-title">Past imports</h2>
          {commits.length === 0 ? (
            <Empty>No imports yet.</Empty>
          ) : (
            <ul className="card divide-y divide-slate-100">
              {commits.map((a) => {
                let info: {
                  created?: number;
                  updated?: number;
                  backupTab?: string;
                  filename?: string;
                } = {};
                try {
                  info = JSON.parse(a.after_json);
                } catch {
                  /* ignore */
                }
                const undone = rolledBack.has(a.request_id);
                return (
                  <li
                    key={a.request_id}
                    className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm"
                  >
                    <div
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[10px] font-bold ${undone ? "bg-slate-100 text-slate-400" : "bg-brand-50 text-brand-700"}`}
                      aria-hidden="true"
                    >
                      CSV
                    </div>
                    <div className="min-w-0 flex-1">
                      <div
                        className={`truncate font-medium ${undone ? "text-slate-500 line-through" : "text-slate-900"}`}
                      >
                        {info.filename || "CSV file"}
                      </div>
                      <div className="text-xs text-slate-500">
                        {formatDateTime(a.timestamp, tz)} ·{" "}
                        <span className="text-emerald-700">
                          {info.created ?? 0} new
                        </span>{" "}
                        ·{" "}
                        <span className="text-brand-700">
                          {info.updated ?? 0} updated
                        </span>{" "}
                        · by {a.actor_id}
                      </div>
                      <div className="truncate text-[11px] text-slate-400">
                        {a.request_id}
                        {info.backupTab
                          ? ` · backup tab ${info.backupTab}`
                          : ""}
                      </div>
                    </div>
                    {undone ? (
                      <Badge tone="gray">rolled back</Badge>
                    ) : (
                      <ReasonButton
                        action={rollbackImportAction}
                        payload={{ import_request_id: a.request_id }}
                        label="Roll back"
                        title="Roll back this import"
                        description="Restores updated customers to how they were before, and removes customers the import created. Rows changed since, or new customers who already have bills, are left alone and listed."
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </>
  );
}

function formatDateTime(iso: string, tz: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16).replace("T", " ");
  return d.toLocaleString("en-GB", {
    timeZone: tz,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
