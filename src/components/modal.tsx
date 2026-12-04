"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** Tombol yang membuka popup. z-index di bawah dialog konfirmasi (210) agar konfirmasi tetap di atas. */
export function ModalButton({ label, title, children }: { label: string; title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector("[role=alertdialog]")) setOpen(false);
    };
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="rounded-xl bg-brand-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-800">{label}</button>
      {open &&
        createPortal(
          <div className="animate-fade-in fixed inset-0 z-[100] grid place-items-center bg-navy-950/45 p-4 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
            <div role="dialog" aria-modal="true" aria-label={title} className="flex max-h-[90vh] w-full max-w-lg flex-col rounded-3xl bg-white shadow-2xl">
              <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
                <h2 className="text-base font-semibold text-navy-900">{title}</h2>
                <button type="button" onClick={() => setOpen(false)} aria-label="Tutup" className="rounded-lg px-2 py-1 text-slate-500 hover:bg-slate-100">✕</button>
              </div>
              <div className="overflow-y-auto px-6 py-5">{children}</div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
