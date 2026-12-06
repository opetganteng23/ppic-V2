"use client";

import { useEffect, useState } from "react";
import { cn } from "./ui";

export type ToastMessage = { ok: boolean; text: string };

/**
 * Toast melayang (pojok kanan bawah) untuk pesan sukses/gagal. Tidak menggeser layout form,
 * jadi cocok untuk form baris (grid) di halaman admin. Hilang sendiri setelah beberapa detik;
 * pesan error bertahan lebih lama dan bisa ditutup manual.
 */
export function Toast({ message, onClose }: { message: ToastMessage | null; onClose: () => void }) {
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(onClose, message.ok ? 4000 : 8000);
    return () => clearTimeout(t);
  }, [message, onClose]);
  if (!message) return null;
  return (
    <div
      role={message.ok ? "status" : "alert"}
      aria-live={message.ok ? "polite" : "assertive"}
      className={cn(
        "fixed inset-x-4 bottom-4 z-[70] mx-auto flex max-w-md items-start gap-3 rounded-xl px-4 py-3 text-sm shadow-lg ring-1 sm:inset-x-auto sm:right-6 sm:mx-0",
        message.ok ? "bg-emerald-50 text-emerald-800 ring-emerald-600/20 dark:bg-emerald-950 dark:text-emerald-200" : "bg-red-50 text-red-800 ring-red-600/20 dark:bg-red-950 dark:text-red-200",
      )}
    >
      <span className="flex-1">{message.text}</span>
      <button type="button" onClick={onClose} aria-label="Tutup pesan" className="-mr-1 rounded px-1 text-base leading-none opacity-60 hover:opacity-100">
        ×
      </button>
    </div>
  );
}

/** Pegang satu toast; setiap hasil baru (objek baru) menampilkan ulang toast walau teksnya sama. */
export function useToast<T extends { ok?: boolean; message?: string; error?: string } | null>(state: T) {
  const [msg, setMsg] = useState<ToastMessage | null>(null);
  useEffect(() => {
    if (!state) return;
    const text = state.ok ? state.message : state.error;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sinkron dengan hasil server action
    if (text) setMsg({ ok: Boolean(state.ok), text });
  }, [state]);
  return [msg, () => setMsg(null)] as const;
}
