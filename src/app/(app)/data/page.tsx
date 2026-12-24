import { rollbackImportAction } from "@/app/actions";
import { can } from "@/lib/auth/permissions";
import { customerRows } from "@/lib/domain/views";
import { columnsOf, Customers, Expenses, Invoices, Packages, Payments } from "@/lib/schema";
import { requireActor } from "@/lib/server/actor";
import { businessTz, getSheets } from "@/lib/server/deps";
import { appOrigin } from "@/lib/server/origin";
import { getSnapshot } from "@/lib/server/read";
import { loadSnapshot, settingsOf } from "@/lib/snapshot";
import { todayIn } from "@/lib/time";
import { ReasonButton } from "@/components/ReasonButton";
import { Badge, PageHeader } from "@/components/ui";
import { Exporter, type ExportSet } from "./Exporter";
import { Importer } from "./Importer";

export const metadata = { title: "Import / Export" };

function raw<T extends Record<string, unknown>>(name: string, label: string, columns: string[], rows: T[], hide: string[] = []): ExportSet {
  return { name, label, columns, rows: rows.map((r) => columns.map((c) => (hide.includes(c) ? "" : r[c]))) };
}

export default async function DataPage() {
  const actor = await requireActor("export");
  const snapshot = await getSnapshot();
  const today = todayIn(businessTz());
  const canImport = can(actor.role, "import");

  const joined = customerRows(snapshot, today, await appOrigin(), settingsOf(snapshot));
  const joinedCols = ["customer_id", "name", "whatsapp", "area", "address", "package_name", "sell_price", "account_status", "activated_on", "expires_on", "days_left", "expiry_label", "bill_status", "open_invoice_no", "open_invoice_amount", "open_invoice_due", "joined_on", "notes"];
  const sets: ExportSet[] = [
    { name: "customers-view", label: "Customers — everything the screen shows", columns: joinedCols, rows: joined.map((r) => joinedCols.map((c) => (r as unknown as Record<string, unknown>)[c])) },
    raw("customers", "Customers tab (raw)", columnsOf(Customers), snapshot.customers.map((r) => r.data)),
    raw("packages", "Packages tab (raw)", columnsOf(Packages), snapshot.packages.map((r) => r.data)),
  ];
  if (can(actor.role, "payments.read")) {
    // Bill tokens are capability secrets: never exported.
    sets.push(raw("invoices", "Invoices tab (raw, tokens hidden)", columnsOf(Invoices), snapshot.invoices.map((r) => r.data), ["token"]));
    sets.push(raw("payments", "Payments tab (raw)", columnsOf(Payments), snapshot.payments.map((r) => r.data)));
  }
  if (can(actor.role, "expenses.read")) sets.push(raw("expenses", "Expenses tab (raw)", columnsOf(Expenses), snapshot.expenses.map((r) => r.data)));

  // Past imports come from Audit_Log, which the cached read path skips.
  const imports = canImport
    ? (await loadSnapshot(getSheets(), { includeAudit: true })).audit.filter((a) => a.data.action === "import.commit" || a.data.action === "import.rollback").map((a) => a.data)
    : [];
  const rolledBack = new Set(imports.filter((a) => a.action === "import.rollback").map((a) => a.target_id));
  const commits = imports.filter((a) => a.action === "import.commit").reverse();

  return (
    <>
      <PageHeader title="Import / Export" />
      <section className="mb-8">
        <h2 className="mb-3 text-lg font-bold">Export</h2>
        <Exporter sets={sets} stamp={today} />
      </section>

      {canImport && (
        <>
          <section className="card mb-8 p-5">
            <h2 className="mb-3 text-lg font-bold">Import customers</h2>
            <Importer />
          </section>
          <section>
            <h2 className="mb-3 text-lg font-bold">Past imports</h2>
            {commits.length === 0 ? (
              <p className="text-sm text-slate-500">None yet.</p>
            ) : (
              <ul className="card divide-y divide-slate-100">
                {commits.map((a) => {
                  let info: { created?: number; updated?: number; backupTab?: string; filename?: string } = {};
                  try {
                    info = JSON.parse(a.after_json);
                  } catch {
                    /* ignore */
                  }
                  return (
                    <li key={a.request_id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                      <div className="min-w-0">
                        <div className="font-medium">
                          {a.timestamp.slice(0, 16).replace("T", " ")} · {info.filename || "CSV"} · {info.created ?? 0} new, {info.updated ?? 0} updated
                        </div>
                        <div className="truncate text-xs text-slate-500">
                          {a.request_id} · backup {info.backupTab} · by {a.actor_id}
                        </div>
                      </div>
                      {rolledBack.has(a.request_id) ? (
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
        </>
      )}
    </>
  );
}
