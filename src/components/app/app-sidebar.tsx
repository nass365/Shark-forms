"use client";

import { Suspense, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { FileText, LayoutDashboard, LayoutTemplate, MessageSquareText, Settings, Sparkles } from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from "@/components/ui/sidebar";

const NAV = [
  { href: "/dashboard", label: "Visão geral", icon: LayoutDashboard },
  { href: "/forms", label: "Meus formulários", icon: FileText },
  { href: "/templates", label: "Modelos", icon: LayoutTemplate },
  { href: "/responses", label: "Respostas", icon: MessageSquareText },
] as const;

type NavItem = { href: string; label: string; icon: (typeof NAV)[number]["icon"] | typeof Settings };

function NavButton({ item, active }: { item: NavItem; active: boolean }) {
  return (
    <SidebarMenuButton isActive={active} tooltip={item.label} render={<Link href={item.href} />}>
      <item.icon />
      <span>{item.label}</span>
    </SidebarMenuButton>
  );
}

/** Lê a URL atual (dado de runtime): fica em <Suspense> para não bloquear rotas dinâmicas. */
function ActiveNavButton({ item }: { item: NavItem }) {
  const pathname = usePathname();
  return <NavButton item={item} active={pathname === item.href || pathname.startsWith(`${item.href}/`)} />;
}

function NavEntry({ item }: { item: NavItem }) {
  return (
    <SidebarMenuItem>
      <Suspense fallback={<NavButton item={item} active={false} />}>
        <ActiveNavButton item={item} />
      </Suspense>
    </SidebarMenuItem>
  );
}

const SETTINGS: NavItem = { href: "/settings", label: "Configurações", icon: Settings };

export function AppSidebar({ footer }: { footer: ReactNode }) {
  return (
    <Sidebar collapsible="icon" variant="inset">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" render={<Link href="/dashboard" />}>
              <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-gradient-to-br from-primary to-[oklch(0.55_0.22_300)] text-primary-foreground shadow-sm">
                <Sparkles className="size-4" />
              </div>
              <div className="grid flex-1 text-left leading-tight">
                <span className="truncate font-semibold tracking-tight">Formulários</span>
                <span className="truncate text-xs text-muted-foreground">Painel privado</span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>Painel</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {NAV.map((item) => (
                <NavEntry key={item.href} item={item} />
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        <SidebarGroup className="mt-auto">
          <SidebarGroupContent>
            <SidebarMenu>
              <NavEntry item={SETTINGS} />
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter>{footer}</SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
