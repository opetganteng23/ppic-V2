import "server-only";
import bcrypt from "bcryptjs";
import { z } from "zod";

export const passwordSchema = z
  .string()
  .min(10, "Password minimal 10 karakter")
  .max(128, "Password terlalu panjang")
  .regex(/[A-Za-z]/, "Password harus mengandung huruf")
  .regex(/[0-9]/, "Password harus mengandung angka");

export const hashPassword = (p: string) => bcrypt.hash(p, 12);
export const verifyPassword = (p: string, hash: string) => bcrypt.compare(p, hash);

// Hash dummy agar waktu respons login sama walau username tidak ada.
const DUMMY = "$2b$12$aYd4.bQ6m2lgzwG1JAeFfuQHL5OkmFwSiMAdssHlj50zR0szfADlW";
export const burnPasswordCheck = (p: string) => bcrypt.compare(p, DUMMY).catch(() => false);
