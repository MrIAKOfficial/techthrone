import { deleteStaffAction, restoreStaffAction } from "@/app/actions";
import { ReasonButton } from "@/components/ReasonButton";
import { redirect } from "next/navigation";
import {
  can,
  canEditRights,
  effectivePermissions,
  grantable,
  ROLE_PERMISSIONS,
  type Permission,
} from "@/lib/auth/permissions";
import { ROLES, type Role } from "@/lib/schema";
import { requireActor } from "@/lib/server/actor";
import { getSnapshot } from "@/lib/server/read";
import { formatDate } from "@/lib/time";
import { Badge, Card, PageHeader, Stat } from "@/components/ui";
import { ROLE_INFO } from "./roles";
import { RightsButton } from "./Rights";
import { StaffEditor } from "./StaffEditor";

export const metadata = { title: "Staff" };

const ABILITIES: [string, Permission][] = [
  ["See customers and packages", "customers.read"],
  ["Send bills", "invoices.generate"],
  ["Record payments", "payments.record"],
  ["Add and edit customers", "customers.write"],
  ["Activate now, pay later", "credit.grant"],
  ["Reverse payments, void bills", "payments.reverse"],
  ["Edit packages", "packages.write"],
  ["See payments and expenses", "payments.read"],
  ["Add expenses", "expenses.write"],
  ["See profit and reports", "reports.read"],
  ["Import customers", "import"],
  ["Change rights of collectors and viewers", "staff.rights"],
  ["Manage staff", "staff.manage"],
  ["Change settings", "settings.manage"],
];

const ROLE_TONE: Record<Role, "blue" | "green" | "amber" | "slate"> = {
  owner: "blue",
  manager: "green",
  collector: "amber",
  viewer: "slate",
};

export default async function StaffPage() {
  const actor = await requireActor();
  const manage = can(actor, "staff.manage");
  if (!manage && !can(actor, "staff.rights")) redirect("/?denied=1");
  const editable = [...grantable(actor)];
  const snapshot = await getSnapshot();
  const all = snapshot.staff.map((s) => s.data);
  const archivedStaff = all.filter((s) => s.archived_on);
  const worked = new Set<string>([
    ...snapshot.payments.map((p) => p.data.recorded_by),
    ...snapshot.expenses.map((e) => e.data.recorded_by),
    ...snapshot.audit.map((a) => a.data.actor_id),
  ]);
  const staff = all
    .filter((s) => !s.archived_on)
    .sort((a, b) =>
      a.status === b.status
        ? ROLES.indexOf(a.role) - ROLES.indexOf(b.role)
        : a.status === "active"
          ? -1
          : 1,
    );
  const active = staff.filter((s) => s.status === "active");
  const count = (r: Role) => active.filter((s) => s.role === r).length;

  return (
    <>
      <PageHeader
        title="Staff"
        subtitle="Only active Google accounts listed here can sign in"
        actions={
          manage && (
            <StaffEditor
              label="+ Add staff"
              className="btn-primary"
              editable={editable}
            />
          )
        }
      />

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Can sign in"
          value={active.length}
          hint={
            staff.length > active.length
              ? `${staff.length - active.length} disabled`
              : "All accounts active"
          }
        />
        <Stat
          label="Owners & managers"
          value={count("owner") + count("manager")}
          hint="Full day-to-day access"
        />
        <Stat
          label="Collectors"
          value={count("collector")}
          hint="Bills and payments only"
        />
        <Stat label="Viewers" value={count("viewer")} hint="Read only" />
      </div>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <section className="min-w-0">
          <h2 className="section-title">People</h2>
          <ul className="card divide-y divide-slate-100">
            {staff.map((s) => {
              const me = s.email.toLowerCase() === actor.email.toLowerCase();
              const off = s.status !== "active";
              return (
                <li
                  key={s.staff_id}
                  className={`flex items-center gap-3 px-4 py-3.5 ${off ? "bg-slate-50/70" : ""}`}
                >
                  <div
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-bold ${off ? "bg-slate-200 text-slate-500" : "bg-brand-50 text-brand-700"}`}
                    aria-hidden="true"
                  >
                    {(s.name || s.email).trim().charAt(0).toUpperCase()}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`font-semibold ${off ? "text-slate-500" : "text-slate-900"}`}
                      >
                        {s.name || s.email}
                      </span>
                      {me && (
                        <span className="rounded-md bg-slate-900 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                          YOU
                        </span>
                      )}
                      <Badge tone={ROLE_TONE[s.role]}>
                        {ROLE_INFO[s.role].label}
                      </Badge>
                      {off && <Badge tone="gray">disabled</Badge>}
                      {s.role !== "owner" && s.permissions && (
                        <Badge tone="blue">custom rights</Badge>
                      )}
                    </div>
                    <div className="truncate text-xs text-slate-500">
                      {s.email}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {s.staff_id} · added {formatDate(s.added_on)}
                      {s.notes ? ` · ${s.notes}` : ""}
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-col gap-1.5 sm:flex-row">
                    {canEditRights(actor, s) && (
                      <RightsButton
                        staffId={s.staff_id}
                        name={s.name || s.email}
                        role={s.role}
                        current={[
                          ...effectivePermissions(s.role, s.permissions),
                        ]}
                        editable={editable}
                      />
                    )}
                    {manage && (
                      <StaffEditor
                        staff={s}
                        label="Edit"
                        className="btn-secondary btn-sm"
                        editable={editable}
                      />
                    )}
                    {manage && !me && (
                      <ReasonButton
                        action={deleteStaffAction}
                        payload={{ staff_id: s.staff_id }}
                        label="Remove"
                        title={`Remove ${s.name || s.email}`}
                        description={
                          worked.has(s.staff_id)
                            ? "They have recorded work, so they will be archived: sign-in blocked, hidden from this list, and their past entries stay in the records. You can restore them later."
                            : "If they never recorded anything they are removed for good; otherwise they are archived with their history kept. Either way they can no longer sign in."
                        }
                        confirmLabel={
                          worked.has(s.staff_id)
                            ? "Archive staff"
                            : "Remove for good"
                        }
                        className="btn-secondary btn-sm text-red-600"
                      />
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="min-w-0">
          <h2 className="section-title">What each role can do</h2>
          <Card flush className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500">
                  <th className="px-3 py-2 text-left font-semibold">Can…</th>
                  {ROLES.map((r) => (
                    <th
                      key={r}
                      className="px-1.5 py-2 text-center font-semibold"
                    >
                      {ROLE_INFO[r].label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ABILITIES.map(([label, perm]) => (
                  <tr
                    key={perm}
                    className="border-b border-slate-100 last:border-0"
                  >
                    <td className="px-3 py-2 text-slate-700">{label}</td>
                    {ROLES.map((r) => {
                      const yes = ROLE_PERMISSIONS[r].has(perm);
                      return (
                        <td key={r} className="px-1.5 py-2 text-center">
                          {yes ? (
                            <span className="text-emerald-600" aria-label="yes">
                              ✓
                            </span>
                          ) : (
                            <span className="text-slate-300" aria-label="no">
                              –
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <p className="mt-2 text-xs text-slate-500">
            These are each role&apos;s usual rights. Use <strong>Rights</strong>{" "}
            on a person to allow or take away individual rights for them.
          </p>
          {manage && archivedStaff.length > 0 && (
            <div className="mt-5">
              <h2 className="section-title">Archived staff</h2>
              <ul className="card divide-y divide-slate-100">
                {archivedStaff.map((s) => (
                  <li
                    key={s.staff_id}
                    className="flex items-center gap-3 px-4 py-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-slate-600">
                        {s.name || s.email}
                      </div>
                      <div className="truncate text-xs text-slate-500">
                        {s.email} · archived {formatDate(s.archived_on)}
                      </div>
                    </div>
                    <ReasonButton
                      action={restoreStaffAction}
                      payload={{ staff_id: s.staff_id }}
                      label="Restore"
                      title={`Restore ${s.name || s.email}`}
                      description="They come back to the People list as disabled. Edit them and set them Active to let them sign in again."
                      confirmLabel="Restore staff"
                      tone="primary"
                      className="btn-secondary btn-sm shrink-0"
                    />
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="mt-2 text-xs text-slate-500">
            Disabled staff cannot sign in and stop getting reminders. Their past
            entries stay in the records.
          </p>
        </section>
      </div>
    </>
  );
}
