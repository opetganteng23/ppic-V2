import { SupportInbox } from "@/components/support/inbox";

export default async function Page({ searchParams }: PageProps<"/admin/chat">) {
  const sp = (await searchParams) as { status?: string; q?: string };
  return <SupportInbox base="/admin/chat" searchParams={sp} />;
}
