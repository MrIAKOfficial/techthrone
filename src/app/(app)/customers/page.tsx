import Link from "next/link";
import { Suspense } from "react";
import { can } from "@/lib/auth/permissions";
import { needsAttention } from "@/lib/domain/derive";
import { customerRows, dialogCustomer } from "@/lib/domain/views";
import { requireActor } from "@/lib/server/actor";
import { businessTz } from "@/lib/server/deps";
import { appOrigin } from "@/lib/server/origin";
import { getSnapshot } from "@/lib/server/read";
import { current, settingsOf } from "@/lib/snapshot";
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

  const attention = new Map(
    needsAttention(
      current(snapshot.customers).map((r) => r.data),
      snapshot.invoices.map((r) => r.data),
      today,
    ).map((a) => [
      a.customerId,
      { reason: a.reason, severity: a.severity, rank: a.sort },
    ]),
  );

  const rows: BoardRow[] = customerRows(snapshot, today, origin, settings).map(
    (r) => ({
      ...dialogCustomer(r),
      area: r.area,
      address: r.address,
      bill_status: r.bill_status,
      days_left: r.days_left,
      expiry_label: r.expiry_label,
      dues_amount: r.dues_amount,
      remind_url: can(actor.role, "invoices.generate") ? r.remind_url : "",
      attention: attention.get(r.customer_id) ?? null,
    }),
  );

  const archivedCount = snapshot.customers.filter(
    (c) => c.data.archived_on,
  ).length;

  return (
    <>
      <PageHeader
        title="Customers"
        subtitle={
          <>
            {rows.length} total
            {archivedCount > 0 && (
              <>
                {" · "}
                <Link
                  href="/customers/archived"
                  className="font-medium text-brand-600 hover:underline"
                >
                  {archivedCount} archived
                </Link>
              </>
            )}
          </>
        }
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
          perms={{
            write: can(actor.role, "customers.write"),
            bill: can(actor.role, "invoices.generate"),
            pay: can(actor.role, "payments.record"),
            credit: can(actor.role, "credit.grant"),
          }}
        />
      </Suspense>
    </>
  );
}
