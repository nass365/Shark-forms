import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { Building2 } from "lucide-react";
import { PageHeader } from "@/components/app/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { requireMember } from "@/lib/auth";
import { ClientDialog } from "@/modules/core/components/client-dialog";
import { CLIENT_STATUS_LABELS } from "@/modules/core/labels";

export const metadata: Metadata = { title: "Clientes" };

export default function ClientsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-xl" />}>
      <Clients />
    </Suspense>
  );
}

async function Clients() {
  const { supabase, isAgency } = await requireMember();
  const { data, error } = await supabase.from("clients").select("*").order("name");
  if (error) throw error;
  // O comercial da NASS tem item próprio no menu; aqui ficam só os clientes.
  const order = { active: 0, paused: 1, archived: 2 };
  const clients = data.filter((c) => c.kind === "client" || !isAgency).sort((a, b) => order[a.status] - order[b.status]);

  return (
    <div className="space-y-8">
      <PageHeader title="Clientes" description="Cada cliente tem o próprio CRM, isolado dos demais." actions={isAgency ? <ClientDialog /> : null} />
      {clients.length === 0 ? (
        <Empty className="border border-dashed bg-card py-16">
          <EmptyHeader><EmptyMedia variant="icon"><Building2 /></EmptyMedia><EmptyTitle>Nenhum cliente ainda</EmptyTitle><EmptyDescription>Cadastre aqui ou converta uma oportunidade do CRM comercial.</EmptyDescription></EmptyHeader>
        </Empty>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {clients.map((client) => (
            <Card key={client.id} className={client.status === "archived" ? "opacity-60" : undefined}>
              <CardHeader>
                <CardTitle><Link href={client.kind === "client" ? `/c/${client.slug}` : `/c/${client.slug}/pipeline`} className="hover:text-primary hover:underline">{client.name}</Link></CardTitle>
                <CardDescription>{[client.segment, client.city].filter(Boolean).join(", ") || "Sem segmento informado"}</CardDescription>
                {isAgency ? <CardAction><ClientDialog key={client.updated_at} client={client} /></CardAction> : null}
              </CardHeader>
              <CardContent className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
                <span className="truncate">{client.contact_name ?? "Sem contato"}</span>
                <Badge variant={client.status === "active" ? "secondary" : "outline"}>{CLIENT_STATUS_LABELS[client.status]}</Badge>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
