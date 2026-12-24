import { headers } from "next/headers";
import { settingsOf } from "@/lib/snapshot";
import { getSnapshot } from "./read";

/** Base URL for public bill links: the app_url setting, else this request's origin. */
export async function appOrigin(): Promise<string> {
  const settings = settingsOf(await getSnapshot());
  if (settings.app_url) return settings.app_url;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}
