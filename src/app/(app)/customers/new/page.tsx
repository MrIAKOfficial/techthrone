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
      <PageHeader title="Add customer" />
      <CustomerForm
        isOwner={actor.role === "owner"}
        packages={snapshot.packages.map(({ data: p }) => ({ package_id: p.package_id, package_name: p.package_name, sell_price: p.sell_price, is_active: p.is_active }))}
      />
    </>
  );
}
