import { Suspense } from "react";
import { NassOsLogo } from "@/components/brand/logo";
import { MemberNav } from "@/components/app/member-nav";
import { AppSidebar } from "@/components/app/app-sidebar";
import { UserMenu, UserMenuSkeleton } from "@/components/app/user-menu";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { Separator } from "@/components/ui/separator";

export default function DashboardLayout({ children }: LayoutProps<"/">) {
  return (
    <SidebarProvider>
      <AppSidebar
        nav={
          <Suspense fallback={<UserMenuSkeleton />}>
            <MemberNav />
          </Suspense>
        }
        footer={
          <Suspense fallback={<UserMenuSkeleton />}>
            <UserMenu />
          </Suspense>
        }
      />
      {/* min-w-0: conteúdo largo (funil, tabelas) rola dentro da página em vez de alargá-la. */}
      <SidebarInset className="min-w-0">
        <header className="flex h-14 shrink-0 items-center gap-2 px-4 md:hidden">
          <SidebarTrigger />
          <Separator orientation="vertical" className="h-4" />
          <NassOsLogo className="h-4" />
        </header>
        <div className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-8 sm:py-10">{children}</div>
      </SidebarInset>
    </SidebarProvider>
  );
}
