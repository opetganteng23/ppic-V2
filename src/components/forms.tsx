"use client";

import { createContext, useActionState, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import type { ActionState } from "@/lib/form";
import { cn } from "./ui";
import { Toast, useToast } from "./toast";

/** Batas ukuran unggahan (sama dengan MAX_UPLOAD_BYTES di server). Dicek di browser supaya tidak berakhir di halaman "Terjadi kesalahan". */
const MAX_FILE_BYTES = 5 * 1024 * 1024;

type Action = (prev: ActionState, fd: FormData) => Promise<ActionState>;

/** Form yang menampilkan pesan error/sukses dari server action. */
/** Konfirmasi ditangani global oleh <ConfirmGuard>: `confirm` = pesan khusus, `noConfirm` = lewati (mis. login). */
/** `feedback="toast"`: pesan sukses/gagal tampil sebagai toast melayang (tidak menggeser field), untuk form baris/grid. */
export function ActionForm({ action, children, className, resetOnSuccess, confirm, noConfirm, feedback = "inline" }: { action: Action; children: ReactNode; className?: string; resetOnSuccess?: boolean; confirm?: string; noConfirm?: boolean; feedback?: "inline" | "toast" }) {
  const [state, formAction] = useActionState(action, null);
  const [toast, closeToast] = useToast(feedback === "toast" ? state : null);
  const ref = useRef<HTMLFormElement>(null);
  const [clientError, setClientError] = useState("");
  useEffect(() => {
    if (state?.ok && resetOnSuccess) ref.current?.reset();
  }, [state, resetOnSuccess]);
  return (
    <form
      ref={ref}
      action={formAction}
      onChange={() => clientError && setClientError("")}
      onSubmit={(e) => {
        const big = Array.from(e.currentTarget.querySelectorAll<HTMLInputElement>('input[type="file"]'))
          .flatMap((i) => Array.from(i.files ?? []))
          .find((f) => f.size > MAX_FILE_BYTES);
        if (big) {
          e.preventDefault();
          setClientError(`File "${big.name}" berukuran ${(big.size / 1048576).toFixed(1)} MB. Ukuran maksimal 5 MB: kecilkan atau kompres file, lalu pilih lagi.`);
        }
      }}
      className={cn("space-y-4", className)}
      data-confirm={confirm}
      data-no-confirm={noConfirm ? "" : undefined}
    >
      {feedback === "toast" && <Toast message={clientError ? { ok: false, text: clientError } : toast} onClose={() => (clientError ? setClientError("") : closeToast())} />}
      {feedback === "inline" && clientError && <div role="alert" className="rounded-xl bg-red-50 px-3.5 py-2.5 text-sm text-red-700 ring-1 ring-inset ring-red-600/20 dark:bg-red-950 dark:text-red-300">{clientError}</div>}
      {feedback === "inline" && state?.error && <div role="alert" className="rounded-xl bg-red-50 px-3.5 py-2.5 text-sm text-red-700 ring-1 ring-inset ring-red-600/20 dark:bg-red-950 dark:text-red-300">{state.error}</div>}
      {feedback === "inline" && state?.ok && state.message && <div role="status" className="rounded-xl bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-700 ring-1 ring-inset ring-emerald-600/20 dark:bg-emerald-950 dark:text-emerald-300">{state.message}</div>}
      <FieldErrorsContext state={state}>{children}</FieldErrorsContext>
    </form>
  );
}

const FieldCtx = createContext<ActionState>(null);
function FieldErrorsContext({ state, children }: { state: ActionState; children: ReactNode }) {
  return <FieldCtx value={state}>{children}</FieldCtx>;
}
function useFieldError(name: string) {
  return useContext(FieldCtx)?.fieldErrors?.[name]?.[0];
}

const inputCls =
  "block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm outline-none transition placeholder:text-slate-400 hover:border-slate-400 focus:border-brand-600 focus:ring-4 focus:ring-brand-600/15 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500 file:mr-3 file:rounded-lg file:border-0 file:bg-brand-50 file:px-3 file:py-1 file:text-sm file:font-medium file:text-brand-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:disabled:bg-slate-900 dark:file:bg-brand-950 dark:file:text-brand-200";

export function Field({ label, name, hint, children }: { label: string; name: string; hint?: ReactNode; children: ReactNode }) {
  const err = useFieldError(name);
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">{label}</span>
      {children}
      {hint && !err && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
      {err && <span className="mt-1 block text-xs text-red-600">{err}</span>}
    </label>
  );
}

export function Input({ label, name, hint, ...rest }: { label: string; name: string; hint?: ReactNode } & React.InputHTMLAttributes<HTMLInputElement>) {
  if (rest.type === "password") return <PasswordInput label={label} name={name} hint={hint} {...rest} />;
  return (
    <Field label={label} name={name} hint={hint}>
      <input name={name} className={inputCls} {...rest} />
    </Field>
  );
}

/** Input kata sandi dengan tombol mata untuk menampilkan/menyembunyikan isinya. */
export function PasswordInput({ label, name, hint, className, ...rest }: { label: string; name: string; hint?: ReactNode } & React.InputHTMLAttributes<HTMLInputElement>) {
  const [show, setShow] = useState(false);
  return (
    <Field label={label} name={name} hint={hint}>
      <span className="relative block">
        <input name={name} {...rest} type={show ? "text" : "password"} className={cn(inputCls, "pr-11", className)} />
        <button
          type="button"
          onClick={() => setShow((v) => !v)}
          aria-label={show ? `Sembunyikan ${label.toLowerCase()}` : `Tampilkan ${label.toLowerCase()}`}
          aria-pressed={show}
          title={show ? "Sembunyikan" : "Tampilkan"}
          className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-xl text-slate-500 hover:text-slate-800 focus-visible:outline-2 focus-visible:outline-brand-600 dark:text-slate-400 dark:hover:text-slate-200"
        >
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
            <circle cx="12" cy="12" r="3" />
            {show && <path d="M3 3l18 18" />}
          </svg>
        </button>
      </span>
    </Field>
  );
}

export function Textarea({ label, name, hint, ...rest }: { label: string; name: string; hint?: ReactNode } & React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <Field label={label} name={name} hint={hint}>
      <textarea name={name} rows={3} className={inputCls} {...rest} />
    </Field>
  );
}

export function Select({ label, name, hint, options, ...rest }: { label: string; name: string; hint?: ReactNode; options: { value: string; label: string }[] } & React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <Field label={label} name={name} hint={hint}>
      <select name={name} className={inputCls} {...rest}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </Field>
  );
}

export function SubmitButton({ children, variant = "primary", className }: { children: ReactNode; variant?: "primary" | "secondary" | "danger"; className?: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition disabled:cursor-wait disabled:opacity-60",
        variant === "primary" && "bg-brand-700 text-white shadow-sm shadow-brand-900/20 hover:bg-brand-800",
        variant === "secondary" && "border border-slate-300 bg-white text-slate-800 hover:border-slate-400 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800",
        variant === "danger" && "bg-red-600 text-white shadow-sm hover:bg-red-700",
        className,
      )}
    >
      {pending ? "Memproses…" : children}
    </button>
  );
}

export { inputCls };
