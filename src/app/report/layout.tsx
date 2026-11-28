import { Shell, NAV } from "@/components/shell";
import { requireRole } from "@/lib/auth";

export default async function Layout({ children }: { children: React.ReactNode }) {
  const user = await requireRole("REPORT", "FINANCE", "ADMIN");
  return <Shell user={user} nav={NAV[user.role]}>{children}</Shell>;
}
