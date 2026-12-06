"use client";

import Link from "next/link";
import { useEffect, useSyncExternalStore } from "react";

const subscribe = (cb: () => void) => {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
};

/** Tampilan error bersama untuk error.tsx di tiap area. */
export function ErrorView({ error, retry, homeHref = "/", fullPage = false }: { error: unknown; retry: () => void; homeHref?: string; fullPage?: boolean }) {
  const digest = error instanceof Error ? (error as Error & { digest?: string }).digest : undefined;
  useEffect(() => {
    console.error(error);
  }, [error]);
  // Saat koneksi putus, beri tahu dengan jelas (data yang belum terkirim tidak tersimpan setengah).
  const online = useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
  const netError = !online || (error instanceof Error && /failed to fetch|network|load failed|fetch failed/i.test(error.message));

  return (
    <div className={`grid place-items-center px-4 ${fullPage ? "min-h-[70vh]" : "py-16"}`}>
      <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-sm">
        <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-red-50 text-red-600">
          <svg viewBox="0 0 24 24" className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
          </svg>
        </div>
        <h1 className="mt-5 text-xl font-semibold text-navy-900">{netError ? "Koneksi internet terputus" : "Terjadi kesalahan"}</h1>
        <p className="mt-2 text-sm text-slate-600">
          {netError
            ? "Permintaan tidak sampai ke server, jadi tidak ada data yang tersimpan. Periksa koneksi Anda, lalu klik Coba lagi dan kirim ulang formulir bila perlu."
            : "Maaf, halaman ini gagal dimuat. Coba lagi beberapa saat. Bila masalah berlanjut, hubungi admin dan sertakan kode di bawah."}
        </p>
        {digest && <p className="mt-3 font-mono text-xs text-slate-400">Kode: {digest}</p>}
        <div className="mt-6 flex justify-center gap-3">
          <button type="button" onClick={() => retry()} className="rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-700">
            Coba lagi
          </button>
          <Link href={homeHref} className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition hover:border-brand-200">
            Kembali
          </Link>
        </div>
      </div>
    </div>
  );
}
