import { Shell, NAV } from "@/components/shell";
import { requireUser } from "@/lib/auth";

export default async function Layout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  return <Shell user={user} nav={NAV[user.role]}>{children}</Shell>;
}
