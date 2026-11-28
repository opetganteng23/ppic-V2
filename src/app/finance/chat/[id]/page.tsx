import { SupportThreadView } from "@/components/support/thread-view";
import { requireRole } from "@/lib/auth";

export default async function Page({ params }: PageProps<"/finance/chat/[id]">) {
  const me = await requireRole("FINANCE", "ADMIN");
  const { id } = await params;
  return <SupportThreadView base="/finance/chat" id={id} isAdmin={me.role === "ADMIN"} />;
}
