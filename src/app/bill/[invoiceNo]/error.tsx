"use client";

export default function BillError() {
  return (
    <main className="flex min-h-dvh items-center justify-center px-4">
      <div className="card max-w-sm p-6 text-center">
        <h1 className="text-lg font-bold">We could not load your bill</h1>
        <p className="mt-2 text-sm text-slate-600">Please try again in a few minutes.</p>
      </div>
    </main>
  );
}
