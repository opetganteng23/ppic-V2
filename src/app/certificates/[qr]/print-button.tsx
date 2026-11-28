"use client";
export function PrintButton() {
  return <button onClick={() => window.print()} className="rounded-md bg-brand-700 px-4 py-2 text-sm text-white">Cetak / simpan PDF</button>;
}
