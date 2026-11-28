import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { ROLE_HOME } from "@/lib/session";

export async function PublicHeader() {
  const user = await getCurrentUser();
  return (
    <header className="border-b border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950 print:hidden">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3">
        <Link href="/" className="font-semibold">PPI Curug Simulator</Link>
        <nav className="flex items-center gap-4 text-sm">
          <Link href="/jadwal" className="hover:underline">Jadwal</Link>
          {user ? (
            <Link href={ROLE_HOME[user.role]} className="rounded-md bg-blue-700 px-3 py-1.5 text-white">Dashboard</Link>
          ) : (
            <>
              <Link href="/login" className="hover:underline">Masuk</Link>
              <Link href="/register" className="rounded-md bg-blue-700 px-3 py-1.5 text-white">Daftar</Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
