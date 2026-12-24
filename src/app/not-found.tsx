import Link from "next/link";

export default function NotFound() {
  return (
    <main className="flex min-h-dvh items-center justify-center px-4">
      <div className="card max-w-sm p-6 text-center">
        <h1 className="text-lg font-bold">Page not found</h1>
        <Link href="/" className="btn-secondary mt-4">
          Go to dashboard
        </Link>
      </div>
    </main>
  );
}
