import { Suspense } from "react";
import type { Metadata } from "next";
import { PageHeader } from "@/components/app/page-header";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireAgency } from "@/lib/auth";
import { AddMemberDialog, RemoveMemberButton } from "@/modules/core/components/team";
import { ROLE_LABELS } from "@/modules/core/labels";

export const metadata: Metadata = { title: "Equipe" };

export default function TeamPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-xl" />}>
      <Team />
    </Suspense>
  );
}

async function Team() {
  const { supabase, access, agencyRole, user } = await requireAgency();
  const { data, error } = await supabase.rpc("list_team");
  if (error) throw error;
  const clients = access.filter((c) => c.status !== "archived").map((c) => ({ value: c.clientId, label: c.kind === "agency" ? `${c.name} (comercial)` : c.name }));

  return (
    <div className="space-y-8">
      <PageHeader title="Equipe" description="Quem acessa o quê. Pessoas de um cliente nunca veem os outros." actions={<AddMemberDialog clients={clients} agencyClientId={access.find((c) => c.kind === "agency")?.clientId} isOwner={agencyRole === "owner"} />} />
      <Card className="py-0">
        <Table>
          <TableHeader><TableRow><TableHead>Pessoa</TableHead><TableHead>Papel</TableHead><TableHead>Acesso</TableHead><TableHead className="w-12"><span className="sr-only">Ações</span></TableHead></TableRow></TableHeader>
          <TableBody>
            {data.map((m) => {
              const name = m.full_name ?? m.email;
              const removable = m.user_id !== user.id && (m.client_id !== null || agencyRole === "owner");
              return (
                <TableRow key={`${m.user_id}-${m.client_id}`}>
                  <TableCell><span className="block font-medium">{name}</span><span className="block text-xs text-muted-foreground">{m.email}</span></TableCell>
                  <TableCell>{ROLE_LABELS[m.role]}</TableCell>
                  <TableCell className="text-muted-foreground">{m.client_name ?? "Todos os clientes"}</TableCell>
                  <TableCell>{removable ? <RemoveMemberButton userId={m.user_id} clientId={m.client_id} name={name} place={m.client_name ?? "o painel da agência"} /> : null}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}
