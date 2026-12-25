import type { Metadata } from "next";
import { getSnapshot } from "@/lib/server/read";
import { settingsOf } from "@/lib/snapshot";
import { LogoMark } from "@/components/Logo";
import { LookupForm } from "./LookupForm";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "My bills",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default async function AccountLookupPage() {
  let brand = "";
  let tagline = "";
  try {
    const s = settingsOf(await getSnapshot());
    brand = s.brand_name;
    tagline = s.brand_tagline;
  } catch {
    /* the form still works without branding */
  }
  return (
    <main className="flex min-h-dvh items-start justify-center bg-slate-50 px-4 py-10 sm:items-center">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center gap-3">
          <LogoMark size={44} />
          <div className="min-w-0">
            <div className="truncate text-lg font-bold text-slate-900">
              {brand || "Internet bills"}
            </div>
            {tagline && <div className="text-xs text-slate-500">{tagline}</div>}
          </div>
        </div>
        <div className="card p-5 sm:p-6">
          <h1 className="text-xl font-bold text-slate-900">Check your bills</h1>
          <p className="mt-1 mb-5 text-sm text-slate-600">
            See your bills, what you owe and every payment we have received.
          </p>
          <LookupForm />
        </div>
        <p className="mt-4 text-center text-xs text-slate-400">
          Your customer ID and bill number are on every bill we send you.
        </p>
      </div>
    </main>
  );
}
