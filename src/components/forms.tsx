"use client";

import { createContext, useActionState, useContext, useEffect, useRef, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import type { ActionState } from "@/lib/form";
import { cn } from "./ui";

type Action = (prev: ActionState, fd: FormData) => Promise<ActionState>;

/** Form yang menampilkan pesan error/sukses dari server action. */
export function ActionForm({ action, children, className, resetOnSuccess, confirm }: { action: Action; children: ReactNode; className?: string; resetOnSuccess?: boolean; confirm?: string }) {
  const [state, formAction] = useActionState(action, null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok && resetOnSuccess) ref.current?.reset();
  }, [state, resetOnSuccess]);
  return (
    <form
      ref={ref}
      action={formAction}
      className={cn("space-y-4", className)}
      onSubmit={(e) => {
        if (confirm && !window.confirm(confirm)) e.preventDefault();
      }}
    >
      {state?.error && <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">{state.error}</div>}
      {state?.ok && state.message && <div className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">{state.message}</div>}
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
  "block w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm shadow-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 dark:border-zinc-700 dark:bg-zinc-950";

export function Field({ label, name, hint, children }: { label: string; name: string; hint?: ReactNode; children: ReactNode }) {
  const err = useFieldError(name);
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium">{label}</span>
      {children}
      {hint && !err && <span className="mt-1 block text-xs text-zinc-500">{hint}</span>}
      {err && <span className="mt-1 block text-xs text-red-600">{err}</span>}
    </label>
  );
}

export function Input({ label, name, hint, ...rest }: { label: string; name: string; hint?: ReactNode } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <Field label={label} name={name} hint={hint}>
      <input name={name} className={inputCls} {...rest} />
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
        "inline-flex items-center justify-center rounded-lg px-4 py-2 text-sm font-medium transition disabled:opacity-60",
        variant === "primary" && "bg-blue-700 text-white hover:bg-blue-800",
        variant === "secondary" && "border border-zinc-300 bg-white text-zinc-800 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100",
        variant === "danger" && "bg-red-600 text-white hover:bg-red-700",
        className,
      )}
    >
      {pending ? "Memproses…" : children}
    </button>
  );
}

export { inputCls };
