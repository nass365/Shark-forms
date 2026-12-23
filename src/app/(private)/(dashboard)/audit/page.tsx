import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/app/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireAgency } from "@/lib/auth";
import { formatDateTime, plural } from "@/lib/format";
import { RetryIntakeButton } from "@/modules/core/components/team";

export const metadata: Metadata = { title: "Auditoria" };

const PAGE = 50;
const ACTIONS: Record<string, string> = { insert: "Criou", update: "Alterou", delete: "Excluiu", export: "Exportou", connect: "Conectou", disconnect: "Desconectou", stop: "Parou", resume: "Religou" };
const ENTITIES: Record<string, string> = {
  clients: "cliente", agency_members: "acesso da agência", client_members: "acesso ao cliente", crm_leads: "cadastro do CRM",
  crm_stages: "etapa do funil", crm_appointments: "agendamento", crm_proposals: "proposta",
  meta_connections: "conta da Meta", ad_accounts: "conta de anúncios",
  orchestrator: "central de agentes", agents: "agente", agent_permissions: "permissão de agente", agent_client_rules: "agente em um cliente",
  prospecting: "prospecção", prospecting_settings: "regras de prospecção", prospects: "dados de clínica prospectada",
  optimizer: "alterações de campanhas", optimizer_settings: "regras de otimização", optimizer_campaign_rules: "regra de campanha",
};
const FIELDS: Record<string, string> = {
  name: "nome", company: "empresa", phone: "telefone", email: "e-mail", city: "cidade", notes: "observações", owner_id: "responsável", stage_id: "etapa",
  value_cents: "valor", status: "situação", source: "origem", campaign: "campanha", lost_reason: "motivo da perda", closed_at: "encerramento", role: "papel",
  position: "ordem", title: "título", starts_at: "data", location: "local", converted_client_id: "conversão", linhas: "linhas", contas: "contas", client_id: "cliente", contact_name: "contato",
  contact_email: "e-mail do contato", contact_phone: "telefone do contato", segment: "segmento", amount_cents: "valor", duration_minutes: "duração",
  enabled: "ligada ou desligada", edicao: "permissão de edição", mode: "modo", max_change_pct: "mudança máxima", max_actions_per_day: "alterações por dia", cooldown_hours: "espera", max_account_daily: "máximo da conta",
  min_leads: "mínimo de leads", min_impressions: "mínimo de impressões", min_days: "tempo mínimo", autonomy_actions: "ações automáticas", blocked: "proteção", autonomy: "autonomia",
  min_daily: "orçamento mínimo", max_daily: "orçamento máximo", stopped_at: "parada", stopped_by: "quem parou", stop_reason: "motivo da parada", campaign_name: "campanha", campaign_id: "ID da campanha",
  granted: "permissão", max_tasks_per_day: "tarefas por dia", off_reason: "motivo do desligamento", enabled_at: "religamento", paused_at: "pausa", released_at: "retomada", reason: "motivo",
};

export default function AuditPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <div className="space-y-8">
      <PageHeader title="Auditoria" description="Quem fez o quê e em qual cliente. Dados pessoais não são copiados para cá, e os registros não podem ser alterados." />
      <Suspense fallback={<Skeleton className="h-96 rounded-xl" />}>
        <Audit searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Audit({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { supabase, access } = await requireAgency();
  const before = Number((await searchParams).before);
  let query = supabase.from("audit_log").select("*").order("id", { ascending: false }).limit(PAGE);
  if (Number.isSafeInteger(before) && before > 0) query = query.lt("id", before);
  const [log, failures, team] = await Promise.all([query, supabase.rpc("crm_intake_failures"), supabase.from("profiles").select("user_id, full_name")]);
  for (const r of [log, failures, team]) if (r.error) throw r.error;
  const entries = log.data ?? [];
  const names = new Map((team.data ?? []).map((p) => [p.user_id, p.full_name]));
  const clients = new Map(access.map((c) => [c.clientId, c.name]));

  return (
    <div className="space-y-6">
      {failures.data?.length ? (
        <Card className="border-destructive/40">
          <CardHeader>
            <CardTitle>{plural(failures.data.length, "resposta ainda não virou lead", "respostas ainda não viraram lead")}</CardTitle>
            <CardDescription>As respostas estão salvas. O sistema tenta de novo sozinho; você pode adiantar.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <ul className="space-y-1 text-sm">
              {failures.data.slice(0, 5).map((f) => <li key={f.response_id}><Link className="text-primary hover:underline" href={`/responses/${f.response_id}`}>{formatDateTime(f.created_at)}</Link> <span className="text-muted-foreground">{f.last_error}</span></li>)}
            </ul>
            <RetryIntakeButton />
          </CardContent>
        </Card>
      ) : null}
      <Card className="py-0">
        <Table>
          <TableHeader><TableRow><TableHead>Quando</TableHead><TableHead>Quem</TableHead><TableHead>O quê</TableHead><TableHead>Cliente</TableHead><TableHead>Campos</TableHead></TableRow></TableHeader>
          <TableBody>
            {entries.map((e) => (
              <TableRow key={e.id}>
                <TableCell className="text-muted-foreground tabular-nums">{formatDateTime(e.created_at)}</TableCell>
                <TableCell>{e.actor_id ? (names.get(e.actor_id) ?? "Conta removida") : "Sistema"}</TableCell>
                <TableCell>{ACTIONS[e.action] ?? e.action} {ENTITIES[e.entity] ?? e.entity}</TableCell>
                <TableCell className="text-muted-foreground">{e.client_id ? (clients.get(e.client_id) ?? "—") : "Agência"}</TableCell>
                <TableCell className="max-w-64 truncate text-muted-foreground">{Object.keys((e.changes ?? {}) as object).filter((k) => k !== "user_id").map((k) => FIELDS[k] ?? k).join(", ") || "—"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
      {entries.length === PAGE ? <Button variant="outline" nativeButton={false} render={<Link href={`/audit?before=${entries.at(-1)!.id}`} />}>Ver registros mais antigos</Button> : null}
    </div>
  );
}
