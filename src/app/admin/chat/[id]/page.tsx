import { SupportThreadView } from "@/components/support/thread-view";

export default async function Page({ params }: PageProps<"/admin/chat/[id]">) {
  const { id } = await params;
  return <SupportThreadView base="/admin/chat" id={id} isAdmin />;
}
