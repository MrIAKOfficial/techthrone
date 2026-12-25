"use client";

import Link from "next/link";

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="card mx-auto mt-8 max-w-md p-6 text-center sm:p-8">
      <div
        className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-amber-50 text-xl text-amber-600"
        aria-hidden="true"
      >
        !
      </div>
      <h1 className="text-lg font-bold">Could not load this page</h1>
      <p className="mt-2 text-sm text-slate-600">
        Google Sheets or the cache did not answer in time. This is usually
        brief, so try again in a moment.
      </p>
      {error.digest && (
        <p className="mt-2 text-xs text-slate-400">Reference {error.digest}</p>
      )}
      <div className="mt-5 flex justify-center gap-2">
        <button className="btn-primary" onClick={reset}>
          Try again
        </button>
        <Link className="btn-secondary" href="/">
          Go to dashboard
        </Link>
      </div>
    </div>
  );
}
