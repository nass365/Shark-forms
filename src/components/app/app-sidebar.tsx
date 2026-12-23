"use client";

import { Suspense, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bot, Building2, FileText, Handshake, LayoutDashboard, LayoutTemplate, MessageSquareText, Plug, Radar, ScrollText, Settings, UsersRound, Waves } from "lucide-react";
import { SharkIcon } from "@/components/brand/logo";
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

const ICONS = {
  panel: Waves,
  overview: LayoutDashboard,
  forms: FileText,
  templates: LayoutTemplate,
  responses: MessageSquareText,
  commercial: Handshake,
  prospecting: Radar,
  agents: Bot,
  clients: Building2,
  team: UsersRound,
  audit: ScrollText,
  integrations: Plug,
  settings: Settings,
};

/** `match`: prefixo que marca o item como ativo, quando difere do href. */
export type NavItem = { href: string; label: string; icon: keyof typeof ICONS; match?: string };
export type NavGroup = { label: string; items: NavItem[] };

function NavButton({ item, active }: { item: NavItem; active: boolean }) {
  const Icon = ICONS[item.icon];
  return (
    <SidebarMenuButton isActive={active} tooltip={item.label} render={<Link href={item.href} />}>
      <Icon />
      <span>{item.label}</span>
    </SidebarMenuButton>
  );
}

/** Lê a URL atual (dado de runtime): fica em <Suspense> para não bloquear rotas dinâmicas. */
function ActiveNavButton({ item }: { item: NavItem }) {
  const pathname = usePathname();
  const base = item.match ?? item.href;
  return <NavButton item={item} active={pathname === base || pathname.startsWith(`${base}/`)} />;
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

const SETTINGS: NavItem = { href: "/settings", label: "Configurações", icon: "settings" };

export function AppNav({ groups }: { groups: NavGroup[] }) {
  return groups.map((group) => (
    <SidebarGroup key={group.label}>
      <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>
          {group.items.map((item) => (
            <NavEntry key={item.href} item={item} />
          ))}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  ));
}

export function AppSidebar({ nav, footer }: { nav: ReactNode; footer: ReactNode }) {
  return (
    <Sidebar collapsible="icon" variant="inset">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" render={<Link href="/dashboard" />}>
              <SharkIcon />
              <div className="grid flex-1 text-left leading-tight">
                <span className="truncate font-display font-extrabold tracking-tight">
                  shark<span className="text-primary">forms</span>
                </span>
                <span className="truncate text-xs text-muted-foreground">Painel privado</span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        {nav}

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
