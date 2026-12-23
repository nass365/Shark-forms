"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const TABS = [
  { path: "", label: "Resumo" },
  { path: "pipeline", label: "Funil" },
  { path: "leads", label: "Lista" },
  { path: "agenda", label: "Agenda" },
  { path: "campanhas", label: "Campanhas" },
  { path: "analise", label: "Análise" },
  { path: "otimizacao", label: "Otimização" },
  { path: "relatorios", label: "Relatórios" },
];

export function ClientTabs({ slug, hidden }: { slug: string; hidden: string[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Seções do cliente" className="-mb-px flex gap-1 overflow-x-auto">
      {TABS.filter((tab) => !hidden.includes(tab.path)).map((tab) => {
        const href = tab.path ? `/c/${slug}/${tab.path}` : `/c/${slug}`;
        const active = pathname === href || (tab.path !== "" && pathname.startsWith(`${href}/`));
        return (
          <Link key={tab.path} href={href} aria-current={active ? "page" : undefined} className={cn("border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors", active ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
