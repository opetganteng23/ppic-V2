import { PageHeader } from "@/components/ui";
import { Conversation } from "@/components/support-chat";

export const metadata = { title: "Chat admin" };

export default function InstructorChatPage() {
  return (
    <>
      <PageHeader title="Chat admin" subtitle="Koordinasi jadwal, tukar sesi, atau kendala lain langsung dengan admin." />
      <div className="flex h-[65vh] flex-col rounded-xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <Conversation endpoint="/api/support" viewer="user" className="flex-1" empty="Belum ada percakapan. Tulis pesan untuk admin di bawah." />
      </div>
    </>
  );
}
