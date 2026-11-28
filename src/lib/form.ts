import type { z } from "zod";

/** Bentuk hasil server action yang seragam untuk useActionState. */
export type ActionState = {
  ok?: boolean;
  message?: string;
  error?: string;
  fieldErrors?: Record<string, string[] | undefined>;
} | null;

export function fail(error: string, fieldErrors?: Record<string, string[] | undefined>): ActionState {
  return { ok: false, error, fieldErrors };
}
export function success(message?: string): ActionState {
  return { ok: true, message };
}
export function zodFail(err: z.ZodError): ActionState {
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of err.issues) {
    const k = issue.path.join(".") || "_";
    (fieldErrors[k] ??= []).push(issue.message);
  }
  return { ok: false, error: "Periksa kembali isian Anda", fieldErrors };
}
export function formObject(fd: FormData) {
  const o: Record<string, string> = {};
  for (const [k, v] of fd.entries()) if (typeof v === "string") o[k] = v;
  return o;
}
