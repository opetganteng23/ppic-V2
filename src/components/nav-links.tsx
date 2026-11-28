"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { NavItem } from "./shell";
import { cn } from "./ui";

export function NavLinks({ items }: { items: NavItem[] }) {
  const path = usePathname();
  const active = items.reduce<string | null>((best, i) => ((path === i.href || path.startsWith(i.href + "/")) && i.href.length > (best?.length ?? 0) ? i.href : best), null);
  return (
    <nav className="flex gap-1 overflow-x-auto px-2 pb-3 md:flex-col md:overflow-visible">
      {items.map((i) => (
        <Link
          key={i.href}
          href={i.href}
          className={cn(
            "whitespace-nowrap rounded-lg px-3 py-2 text-sm",
            active === i.href ? "bg-blue-50 font-medium text-blue-800 dark:bg-blue-950 dark:text-blue-300" : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800",
          )}
        >
          {i.label}
        </Link>
      ))}
    </nav>
  );
}
