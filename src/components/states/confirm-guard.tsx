"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Konfirmasi sebelum aksi penting (hapus, tolak, setujui, bayar, pindah jadwal, logout, …):
 * form server action tersebut ditahan dan diganti dialog "Yakin?". Form dengan `data-confirm` selalu ditahan.
 * - Pesan: atribut `data-confirm` pada form bila ada; selain itu dari teks tombol yang ditekan.
 * - Lewati: form dengan `data-no-confirm` (mis. login, OTP), form GET (filter/pencarian),
 *   dan form yang ditangani JS sendiri (chat).
 */
type Pending = { form: HTMLFormElement; submitter: HTMLElement | null; title: string; message: string; danger: boolean };

const DANGER_RE = /hapus|batal|tolak|keluar|logout|nonaktif|lepas|akhiri|void|hentikan/i;
// Selain yang berbahaya: aksi menyangkut uang, persetujuan, atau jadwal. Simpan biasa langsung diproses.
const IMPORTANT_RE = /setuju|sah|bayar|lunas|konfirmasi|terbitkan|reset|kirim booking|pindah|refund|ajukan|kunci/i;

export function ConfirmGuard() {
  const [pending, setPending] = useState<Pending | null>(null);
  const okRef = useRef<HTMLButtonElement>(null);
  const confirmed = useRef(new WeakSet<HTMLFormElement>());

  useEffect(() => {
    const onSubmit = (e: SubmitEvent) => {
      const form = e.target as HTMLFormElement;
      if (!(form instanceof HTMLFormElement)) return;
      if (confirmed.current.has(form)) {
        confirmed.current.delete(form);
        return;
      }
      // Form server action punya dua bentuk: hasil render server (method POST + input tersembunyi "$ACTION…")
      // dan hasil render client (action "javascript:…"). Keduanya harus dikenali.
      const isServerAction =
        (form.getAttribute("action") ?? "").startsWith("javascript:") ||
        form.getAttribute("method")?.toLowerCase() === "post" ||
        form.querySelector('input[name^="$ACTION"]') !== null;
      if (!isServerAction || form.hasAttribute("data-no-confirm")) return;

      const submitter = (e.submitter as HTMLElement | null) ?? null;
      const label = (submitter?.textContent?.trim() || submitter?.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
      const custom = form.dataset.confirm;
      if (!custom && !DANGER_RE.test(label) && !IMPORTANT_RE.test(label)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const danger = DANGER_RE.test(label) || DANGER_RE.test(custom ?? "");
      setPending({
        form,
        submitter,
        title: label ? `${label}?` : "Lanjutkan?",
        message: custom ?? (danger ? "Tindakan ini akan langsung diproses dan mungkin tidak bisa dibatalkan." : "Pastikan data yang Anda isi sudah benar sebelum melanjutkan."),
        danger,
      });
    };
    window.addEventListener("submit", onSubmit, true);
    return () => window.removeEventListener("submit", onSubmit, true);
  }, []);

  useEffect(() => {
    if (!pending) return;
    okRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPending(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pending]);

  if (!pending) return null;

  const proceed = () => {
    const { form, submitter } = pending;
    setPending(null);
    confirmed.current.add(form);
    form.requestSubmit(submitter instanceof HTMLButtonElement || submitter instanceof HTMLInputElement ? submitter : undefined);
  };

  return (
    <div className="animate-fade-in fixed inset-0 z-[210] grid place-items-center bg-navy-950/40 p-4 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && setPending(null)}>
      <div role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-desc" className="animate-fade-up w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-700">
        <div className={`grid h-12 w-12 place-items-center rounded-2xl ${pending.danger ? "bg-red-50 text-red-600" : "bg-brand-50 text-brand-700"}`}>
          <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            {pending.danger ? <path d="M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /> : <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01" />}
          </svg>
        </div>
        <h2 id="confirm-title" className="mt-4 text-lg font-semibold text-navy-900 dark:text-white">{pending.title}</h2>
        <p id="confirm-desc" className="mt-1.5 text-sm text-slate-600 dark:text-slate-300">{pending.message}</p>
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" onClick={() => setPending(null)} className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
            Batal
          </button>
          <button ref={okRef} type="button" onClick={proceed} className={`rounded-xl px-4 py-2.5 text-sm font-semibold text-white transition ${pending.danger ? "bg-red-600 hover:bg-red-700" : "bg-brand-700 hover:bg-brand-800"}`}>
            Ya, lanjutkan
          </button>
        </div>
      </div>
    </div>
  );
}
