import { PageHeader } from "@/components/ui";
import { Conversation } from "@/components/support-chat";

export default function UserChatPage() {
  return (
    <>
      <PageHeader title="Chat operator" subtitle="Tanya langsung ke admin/finance PPI Curug. Balasan juga dikirim ke notifikasi & email Anda." />
      <div className="flex h-[65vh] flex-col rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <Conversation endpoint="/api/support" viewer="user" className="flex-1" empty="Belum ada percakapan. Tulis pertanyaan Anda di bawah." />
      </div>
    </>
  );
}
