"use client";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="card mx-auto max-w-md p-6 text-center">
      <h1 className="text-lg font-bold">Could not load this page</h1>
      <p className="mt-2 text-sm text-slate-600">
        Usually Google Sheets or Redis is unreachable, or an environment variable is missing. Check the server logs{error.digest ? ` (ref ${error.digest})` : ""}.
      </p>
      <button className="btn-primary mt-4" onClick={reset}>
        Try again
      </button>
    </div>
  );
}
