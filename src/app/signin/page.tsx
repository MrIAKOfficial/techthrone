import type { Metadata } from "next";
import { LogoMark } from "@/components/Logo";

export const metadata: Metadata = { title: "Sign in" };

const ERRORS: Record<string, string> = {
  notstaff: "That Google account is not on the staff list. Ask the owner to add you.",
  state: "The sign-in link expired. Please try again.",
  cancelled: "Sign-in was cancelled.",
  google: "Google could not confirm your account. Please try again.",
  sheets: "Could not reach the staff list in Google Sheets. Check the workbook is shared with the service account.",
  config: "Sign-in is not configured yet. Check the Google OAuth environment variables.",
  rate: "Too many sign-in attempts. Wait a minute and try again.",
};

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ error?: string; next?: string }> }) {
  const { error, next } = await searchParams;
  const href = `/api/auth/google${next ? `?next=${encodeURIComponent(next)}` : ""}`;
  return (
    <main className="flex min-h-dvh items-center justify-center px-4">
      <div className="card w-full max-w-sm p-7 text-center">
        <LogoMark size={52} className="mx-auto mb-4 drop-shadow-[0_6px_16px_rgba(37,99,235,0.35)]" />
        <h1 className="text-xl font-bold">TechThrone Billing</h1>
        <p className="mt-1 text-sm text-slate-500">Staff sign-in</p>
        {error && (
          <p role="alert" className="mt-5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-left text-sm text-red-700">
            {ERRORS[error] ?? "Sign-in failed. Please try again."}
          </p>
        )}
        {/* A plain link: the OAuth start route is a full-page redirect. */}
        <a href={href} className="btn-secondary mt-6 w-full py-2.5">
          <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
            <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
            <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
            <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
            <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
          </svg>
          Sign in with Google
        </a>
      </div>
    </main>
  );
}
