import { LogOut } from "lucide-react";
import { requireMember } from "@/lib/auth";
import { ROLE_LABELS } from "@/modules/core/labels";
import { signOut } from "@/actions/auth";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarMenuSkeleton } from "@/components/ui/sidebar";

/** Lê a sessão: precisa ficar dentro de <Suspense>. */
export async function UserMenu() {
  const { user, access } = await requireMember();
  const email = user.email ?? "Conta";
  const initial = email.charAt(0).toUpperCase();

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <div className="flex items-center gap-2 rounded-lg px-2 py-1.5 group-data-[collapsible=icon]:hidden">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary">
            {initial}
          </div>
          <div className="grid min-w-0 flex-1 leading-tight">
            <span className="truncate text-sm font-medium">{email}</span>
            <span className="text-xs text-muted-foreground">{ROLE_LABELS[access[0].role]}</span>
          </div>
        </div>
      </SidebarMenuItem>
      <SidebarMenuItem>
        <form action={signOut}>
          <SidebarMenuButton type="submit" tooltip="Sair" className="text-muted-foreground">
            <LogOut />
            <span>Sair</span>
          </SidebarMenuButton>
        </form>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

export function UserMenuSkeleton() {
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuSkeleton showIcon />
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
