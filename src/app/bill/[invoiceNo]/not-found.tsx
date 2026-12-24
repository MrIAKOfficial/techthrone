export default function BillNotFound() {
  return (
    <main className="flex min-h-dvh items-center justify-center px-4">
      <div className="card max-w-sm p-6 text-center">
        <h1 className="text-lg font-bold">Bill not found</h1>
        <p className="mt-2 text-sm text-slate-600">This link is incomplete or no longer valid. Please use the latest link sent to you on WhatsApp, or contact us for a new one.</p>
      </div>
    </main>
  );
}
