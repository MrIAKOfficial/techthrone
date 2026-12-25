"use client";

export function PrintButton() {
  return (
    <button type="button" onClick={() => window.print()} className="btn-secondary w-full py-3">
      Print
    </button>
  );
}
