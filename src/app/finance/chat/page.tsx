import { SupportInbox } from "@/components/support/inbox";

export default async function Page({ searchParams }: PageProps<"/finance/chat">) {
  const sp = (await searchParams) as { status?: string; q?: string };
  return <SupportInbox base="/finance/chat" searchParams={sp} />;
}
