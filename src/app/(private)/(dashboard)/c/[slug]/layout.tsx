import { Suspense, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { requireClient } from "@/lib/auth";
import { CLIENT_STATUS_LABELS } from "@/modules/core/labels";
import { ClientTabs } from "@/modules/crm/components/client-tabs";

export default function ClientLayout({ children, params }: { children: ReactNode; params: Promise<{ slug: string }> }) {
  return (
    <div className="space-y-6">
      <Suspense fallback={<Skeleton className="h-20 rounded-xl" />}>
        <ClientHeader params={params} />
      </Suspense>
      {children}
    </div>
  );
}

async function ClientHeader({ params }: { params: Promise<{ slug: string }> }) {
  const { client, can } = await requireClient((await params).slug);
  const agency = client.kind === "agency";
  return (
    <header className="space-y-3 border-b">
      <div className="space-y-1">
        <p className="text-xs font-medium text-muted-foreground">{agency ? "CRM comercial" : "Cliente"}</p>
        <div className="flex items-center gap-2">
          <h1 className="font-heading text-2xl font-semibold tracking-tight">{client.name}</h1>
          {client.status !== "active" ? <Badge variant="outline">{CLIENT_STATUS_LABELS[client.status]}</Badge> : null}
        </div>
      </div>
      <ClientTabs slug={client.slug} hidden={[...(agency ? [""] : []), ...(can("ads.read") ? [] : ["campanhas"]), ...(can("ads.analyze") ? [] : ["analise", "otimizacao"])]} />
    </header>
  );
}
