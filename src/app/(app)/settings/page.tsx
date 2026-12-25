import { SETTING_DEFAULTS } from "@/lib/schema";
import { requireActor } from "@/lib/server/actor";
import { getSnapshot } from "@/lib/server/read";
import { PageHeader } from "@/components/ui";
import { SettingsForm } from "./SettingsForm";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  await requireActor("settings.manage");
  const snapshot = await getSnapshot();
  const stored = new Map(snapshot.settings.map((s) => [s.data.key, s.data]));
  const fields = Object.entries(SETTING_DEFAULTS).map(([key, d]) => ({
    key,
    value: stored.get(key)?.value ?? d.value,
    description: stored.get(key)?.description || d.description,
  }));
  return (
    <>
      <PageHeader
        title="Settings"
        subtitle="Stored in the Settings tab; every change is audited"
      />
      <SettingsForm fields={fields} />
    </>
  );
}
