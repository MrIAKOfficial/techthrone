import Link from "next/link";
import { Suspense } from "react";
import { can } from "@/lib/auth/permissions";
import { customerRows } from "@/lib/domain/views";
import { requireActor } from "@/lib/server/actor";
import { businessTz } from "@/lib/server/deps";
import { appOrigin } from "@/lib/server/origin";
import { getSnapshot } from "@/lib/server/read";
import { settingsOf } from "@/lib/snapshot";
import { todayIn } from "@/lib/time";
import { PageHeader } from "@/components/ui";
import { CustomersBoard, type BoardRow } from "./CustomersBoard";

export const metadata = { title: "Customers" };

export default async function CustomersPage() {
  const actor = await requireActor("customers.read");
  const snapshot = await getSnapshot();
  const today = todayIn(businessTz());
  const settings = settingsOf(snapshot);
  const origin = await appOrigin();
  const pkgs = new Map(snapshot.packages.map((p) => [p.data.package_id, p.data]));
  const open = new Map(snapshot.invoices.filter((i) => i.data.status === "unpaid").map((i) => [i.data.customer_id, i.data]));

  const rows: BoardRow[] = customerRows(snapshot, today, origin, settings).map((r) => ({
    customer_id: r.customer_id,
    name: r.name,
    whatsapp: r.whatsapp,
    area: r.area,
    address: r.address,
    account_status: r.account_status,
    bill_status: r.bill_status,
    expires_on: r.expires_on,
    days_left: r.days_left,
    expiry_label: r.expiry_label,
    package_name: r.package_name,
    sell_price: r.sell_price,
    duration_days: pkgs.get(r.package_id)?.duration_days ?? 30,
    open_invoice_no: r.open_invoice_no,
    open_invoice_amount: r.open_invoice_amount,
    open_period_from: open.get(r.customer_id)?.period_from,
    open_period_to: open.get(r.customer_id)?.period_to,
    remind_url: can(actor.role, "invoices.generate") ? r.remind_url : "",
  }));

  return (
    <>
      <PageHeader
        title="Customers"
        subtitle={`${rows.length} total`}
        actions={
          can(actor.role, "customers.write") && (
            <Link href="/customers/new" className="btn-primary">
              + Add customer
            </Link>
          )
        }
      />
      <Suspense>
        <CustomersBoard
          rows={rows}
          today={today}
          perms={{ write: can(actor.role, "customers.write"), bill: can(actor.role, "invoices.generate"), pay: can(actor.role, "payments.record") }}
        />
      </Suspense>
    </>
  );
}
