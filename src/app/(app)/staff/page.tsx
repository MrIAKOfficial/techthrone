import { requireActor } from "@/lib/server/actor";
import { getSnapshot } from "@/lib/server/read";
import { formatDate } from "@/lib/time";
import { Badge, PageHeader } from "@/components/ui";
import { StaffEditor } from "./StaffEditor";

export const metadata = { title: "Staff" };

const ROLE_HELP = {
  owner: "Everything, including staff and settings",
  manager: "Customers, packages, bills, payments, reversals, expenses, import, reports",
  collector: "Record payments, send bills, view customers",
  viewer: "Read only",
};

export default async function StaffPage() {
  await requireActor("staff.manage");
  const snapshot = await getSnapshot();
  return (
    <>
      <PageHeader title="Staff" subtitle="Only active Google accounts listed here can sign in" actions={<StaffEditor label="+ Add staff" className="btn-primary" />} />
      <ul className="card divide-y divide-slate-100">
        {snapshot.staff.map(({ data: s }) => (
          <li key={s.staff_id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0">
              <div className="font-medium">
                {s.name || s.email} <Badge tone={s.status === "active" ? "green" : "gray"}>{s.status}</Badge>
              </div>
              <div className="truncate text-xs text-slate-500">
                {s.staff_id} · {s.email} · added {formatDate(s.added_on)}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Badge tone="blue">{s.role}</Badge>
              <StaffEditor staff={s} label="Edit" className="btn-secondary btn-sm" />
            </div>
          </li>
        ))}
      </ul>
      <dl className="mt-5 grid gap-2 text-sm sm:grid-cols-2">
        {Object.entries(ROLE_HELP).map(([r, h]) => (
          <div key={r} className="card p-3">
            <dt className="font-semibold capitalize">{r}</dt>
            <dd className="text-slate-600">{h}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}
