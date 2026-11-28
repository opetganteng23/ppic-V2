"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { NavItem } from "./shell";
import { cn } from "./ui";
import { Icon, navIcon } from "./icons";

function useActive(items: NavItem[]) {
  const path = usePathname();
  return items.reduce<string | null>((best, i) => ((path === i.href || path.startsWith(i.href + "/")) && i.href.length > (best?.length ?? 0) ? i.href : best), null);
}

function Links({ items, active, onNavigate }: { items: NavItem[]; active: string | null; onNavigate?: () => void }) {
  return (
    <nav className="flex flex-col gap-0.5">
      {items.map((i) => {
        const on = active === i.href;
        return (
          <Link
            key={i.href}
            href={i.href}
            onClick={onNavigate}
            className={cn(
              "group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-200",
              on ? "bg-brand-50 text-brand-800 shadow-[inset_0_0_0_1px_rgb(23_68_176/0.12)]" : "text-slate-600 hover:translate-x-0.5 hover:bg-slate-100 hover:text-slate-900",
            )}
          >
            {on && <span className="absolute -left-3 top-2 bottom-2 w-1 rounded-r-full bg-brand-600" />}
            <Icon name={navIcon(i.href)} className={cn("h-[18px] w-[18px] shrink-0 transition", on ? "text-brand-600" : "text-slate-400 group-hover:text-slate-600")} />
            <span className="truncate">{i.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

/** Menu samping (desktop) + laci menu (HP). */
export function NavLinks({ items }: { items: NavItem[] }) {
  const active = useActive(items);
  return <Links items={items} active={active} />;
}

// true hanya di browser (setelah hydration); portal butuh document.body.
const useIsClient = () => useSyncExternalStore(() => () => {}, () => true, () => false);

export function MobileNav({ items, header }: { items: NavItem[]; header: React.ReactNode }) {
  const active = useActive(items);
  const [open, setOpen] = useState(false);
  const path = usePathname();
  const isClient = useIsClient();
  useEffect(() => {
    document.body.style.overflow = open ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [open]);
  const current = items.find((i) => i.href === active)?.label;
  return (
    <div className="min-w-0 md:hidden">
      <button onClick={() => setOpen(true)} className="flex max-w-full items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 shadow-sm" aria-label="Buka menu">
        <Icon name="menu" className="h-5 w-5 shrink-0" />
        <span className="min-w-0 max-w-[9rem] truncate">{current ?? "Menu"}</span>
      </button>
      {/* Dipindah ke <body>: di dalam header ber-backdrop-blur, elemen "fixed" terkurung setinggi header. */}
      {isClient && createPortal(
      <div className={cn("fixed inset-0 z-50 md:hidden", open ? "visible" : "invisible transition-[visibility] delay-300")} inert={!open}>
        <div onClick={() => setOpen(false)} className={cn("absolute inset-0 bg-navy-950/40 backdrop-blur-sm transition-opacity duration-300", open ? "opacity-100" : "opacity-0")} />
        <aside className={cn("absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col bg-white shadow-2xl transition-transform duration-300 ease-out", open ? "translate-x-0" : "-translate-x-full")}>
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
            {header}
            <button onClick={() => setOpen(false)} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100" aria-label="Tutup menu">✕</button>
          </div>
          <div className="flex-1 overflow-y-auto px-4 py-4" key={path}>
            <Links items={items} active={active} onNavigate={() => setOpen(false)} />
          </div>
        </aside>
      </div>,
      document.body,
      )}
    </div>
  );
}
