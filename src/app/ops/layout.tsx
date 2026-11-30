import { Shell, NAV } from "@/components/shell";
import { requireRole } from "@/lib/auth";

/** Area petugas 142 (penjadwalan & operasional). Admin boleh masuk sebagai cadangan. */
export default async function Layout({ children }: { children: React.ReactNode }) {
  const user = await requireRole("OPS142", "ADMIN");
  return <Shell user={user} nav={user.role === "ADMIN" ? NAV.ADMIN : NAV.OPS142}>{children}</Shell>;
}
