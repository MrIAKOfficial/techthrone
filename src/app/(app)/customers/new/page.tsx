import Link from "next/link";
import { requireActor } from "@/lib/server/actor";
import { getSnapshot } from "@/lib/server/read";
import { PageHeader } from "@/components/ui";
import { CustomerForm } from "../CustomerForm";

export const metadata = { title: "Add customer" };

export default async function NewCustomerPage() {
  const actor = await requireActor("customers.write");
  const snapshot = await getSnapshot();
  return (
    <>
      <Link
        href="/customers"
        className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-slate-500 hover:text-slate-800"
      >
        <span aria-hidden="true">←</span> Customers
      </Link>
      <PageHeader
        title="Add customer"
        subtitle="Their first payment activates the connection. Already connected? Set the current paid term below."
      />
      <CustomerForm
        isOwner={actor.role === "owner"}
        packages={snapshot.packages.map(({ data: p }) => ({
          package_id: p.package_id,
          package_name: p.package_name,
          sell_price: p.sell_price,
          is_active: p.is_active,
        }))}
      />
    </>
  );
}
