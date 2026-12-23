import { Suspense, type ReactNode } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { CircleAlert, CircleCheck, ListChecks } from "lucide-react";
import { PageHeader } from "@/components/app/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireAgency, type MemberSession } from "@/lib/auth";
import { APP_TIME_ZONE, formatDateOnly, formatDateTime, plural } from "@/lib/format";
import { shiftDate } from "@/lib/responses/filters";
import { cn } from "@/lib/utils";
import { todayIn } from "@/modules/ads/filters";
import { AgentForm, ClientPauseSwitch, DecisionButtons, StopAllButton } from "@/modules/orchestrator/components/controls";
import { AGENT_ORDER, AGENTS, CAPABILITIES, describeAlert, KINDS, MODES, STATUS, type Report } from "@/modules/orchestrator/model";
import type { AgentId, AgentTaskRow, TaskStatus } from "@/types/database";

export const metadata: Metadata = { title: "Central de agentes" };
/** Aprovar uma tarefa roda a tarefa na hora. */
export const maxDuration = 60;

const TABS = { painel: "Painel", tarefas: "Tarefas", agentes: "Agentes", relatorio: "Relatório" };
type Tab = keyof typeof TABS;
type Params = Record<string, string | string[] | undefined>;
type Props = { searchParams: Promise<Params> };

export default function AgentsPage(props: Props) {
  return (
    <div className="space-y-6">
      <PageHeader title="Central de agentes" description="Distribui as tarefas, confere as permissões de cada agente e mostra o que precisa de você." />
      <Suspense fallback={<Skeleton className="h-96 rounded-xl" />}><Central {...props} /></Suspense>
    </div>
  );
}

async function Central({ searchParams }: Props) {
  const session = await requireAgency();
  const params = await searchParams;
  const tab: Tab = typeof params.ver === "string" && Object.hasOwn(TABS, params.ver) ? (params.ver as Tab) : "painel";
  const { data: settings, error } = await session.supabase.from("orchestrator_settings").select("*").single();
  if (error) throw error;
  return (
    <>
      <Card><CardContent className="flex flex-wrap items-center justify-between gap-4">
        <dl className="grid grid-cols-2 gap-x-8 gap-y-3 text-sm">
          <div><dt className="text-muted-foreground">Situação</dt><dd className="font-medium">{settings.stopped_at ? `Parada desde ${formatDateTime(settings.stopped_at)}` : "Ligada"}</dd></div>
          <div><dt className="text-muted-foreground">Última rotina</dt><dd className="font-medium">{settings.last_run_at ? formatDateTime(settings.last_run_at) : "Ainda não rodou"}</dd></div>
        </dl>
        <StopAllButton stopped={!!settings.stopped_at} />
      </CardContent></Card>
      <nav aria-label="Seções da central" className="flex gap-1 overflow-x-auto border-b">
        {(Object.keys(TABS) as Tab[]).map((t) => <Link key={t} href={`/agents?ver=${t}`} aria-current={t === tab ? "page" : undefined} className={cn("border-b-2 border-transparent px-3 py-2 text-sm whitespace-nowrap text-muted-foreground hover:text-foreground", t === tab && "border-primary text-foreground")}>{TABS[t]}</Link>)}
      </nav>
      {tab === "painel" ? <Panel session={session} /> : tab === "tarefas" ? <Tasks session={session} params={params} /> : tab === "agentes" ? <Agents session={session} /> : <Reports session={session} params={params} />}
    </>
  );
}

const clientNames = (session: MemberSession) => new Map(session.access.map((c) => [c.clientId, c]));

async function Panel({ session }: { session: MemberSession }) {
  const { supabase } = session;
  const [alerts, waiting, proposals, humans] = await Promise.all([
    supabase.rpc("orchestrator_alerts"),
    supabase.from("agent_tasks").select("*").eq("status", "waiting").order("created_at").limit(50),
    supabase.from("optimizer_actions").select("client_id").eq("status", "proposed").gt("expires_at", new Date().toISOString()).limit(500),
    supabase.from("prospects").select("id", { count: "exact", head: true }).eq("status", "human"),
  ]);
  for (const r of [alerts, waiting, proposals, humans]) if (r.error) throw r.error;
  const clients = clientNames(session);
  const byClient = Map.groupBy(proposals.data!, (p) => p.client_id);
  const elsewhere = [
    ...[...byClient].flatMap(([id, list]) => { const c = clients.get(id); return c ? [{ href: `/c/${c.slug}/otimizacao`, text: `${plural(list.length, "proposta de campanha", "propostas de campanha")} em ${c.name}` }] : []; }),
    ...(humans.count ? [{ href: "/prospecting?ver=equipe", text: `${plural(humans.count, "conversa", "conversas")} com clínicas passadas para a equipe` }] : []),
  ];
  return (
    <div className="grid items-start gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader><CardTitle>Esperando você</CardTitle><CardDescription>Uma tarefa sem decisão vence em 24 horas.</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          {waiting.data!.map((t) => (
            <div key={t.id} className="flex flex-wrap items-center justify-between gap-3 border-b pb-4 last:border-0 last:pb-0">
              <span className="min-w-0 text-sm"><Link href={`/agents/${t.id}`} className="font-medium hover:underline">{KINDS[t.kind] ?? t.kind}</Link><span className="block text-muted-foreground">{[AGENTS[t.agent].name, t.client_id && clients.get(t.client_id)?.name, formatDateTime(t.created_at)].filter(Boolean).join(" · ")}</span></span>
              <DecisionButtons id={t.id} />
            </div>
          ))}
          {elsewhere.length ? <ul className="space-y-2 text-sm">{elsewhere.map((e) => <li key={e.href}><Link href={e.href} className="text-primary hover:underline">{e.text}</Link></li>)}</ul> : null}
          {!waiting.data!.length && !elsewhere.length ? <p className="text-sm text-muted-foreground">Nada espera a sua decisão agora.</p> : null}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Falhas e avisos</CardTitle><CardDescription>Conferidos agora, em todos os módulos.</CardDescription></CardHeader>
        <CardContent>
          {alerts.data!.length ? (
            <ul className="space-y-3 text-sm">{alerts.data!.map((a, i) => { const d = describeAlert(a, a.client_id ? clients.get(a.client_id) : undefined); return <li key={i} className="flex gap-2"><CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden /><Link href={d.href} className="hover:underline">{d.text}</Link></li>; })}</ul>
          ) : <p className="flex items-center gap-2 text-sm text-muted-foreground"><CircleCheck className="size-4" aria-hidden /> Nenhuma falha em aberto.</p>}
        </CardContent>
      </Card>
    </div>
  );
}

const PAGE = 50;
async function Tasks({ session, params }: { session: MemberSession; params: Params }) {
  const status = typeof params.situacao === "string" && Object.hasOwn(STATUS, params.situacao) ? (params.situacao as TaskStatus) : null;
  const before = typeof params.antes === "string" && !Number.isNaN(Date.parse(params.antes)) ? params.antes : null;
  let query = session.supabase.from("agent_tasks").select("*").order("created_at", { ascending: false }).limit(PAGE);
  if (status) query = query.eq("status", status);
  if (before) query = query.lt("created_at", before);
  const { data, error } = await query;
  if (error) throw error;
  const rows = data as AgentTaskRow[];
  const clients = clientNames(session);
  const link = (s: TaskStatus | null, extra = "") => `/agents?ver=tarefas${s ? `&situacao=${s}` : ""}${extra}`;
  return (
    <div className="space-y-4">
      <nav aria-label="Situação das tarefas" className="flex flex-wrap gap-2">
        {([null, "waiting", "queued", "failed", "blocked", "done"] as const).map((s) => <Button key={s ?? "todas"} size="sm" variant={s === status ? "secondary" : "ghost"} nativeButton={false} aria-current={s === status ? "page" : undefined} render={<Link href={link(s)} />}>{s ? STATUS[s].label : "Todas"}</Button>)}
      </nav>
      {rows.length === 0 ? (
        <Empty className="border"><EmptyHeader><EmptyMedia variant="icon"><ListChecks /></EmptyMedia><EmptyTitle>Nenhuma tarefa aqui</EmptyTitle><EmptyDescription>As tarefas aparecem quando a rotina roda ou quando chega uma mensagem.</EmptyDescription></EmptyHeader></Empty>
      ) : (
        <Card className="py-0"><Table>
          <TableHeader><TableRow><TableHead>Tarefa</TableHead><TableHead>Agente</TableHead><TableHead>Cliente</TableHead><TableHead>Situação</TableHead><TableHead>Resultado</TableHead><TableHead>Criada</TableHead></TableRow></TableHeader>
          <TableBody>{rows.map((t) => (
            <TableRow key={t.id}>
              <TableCell><Link href={`/agents/${t.id}`} className="font-medium hover:underline">{KINDS[t.kind] ?? t.kind}</Link></TableCell>
              <TableCell>{AGENTS[t.agent].name}</TableCell>
              <TableCell className="text-muted-foreground">{t.client_id ? (clients.get(t.client_id)?.name ?? "—") : "Agência"}</TableCell>
              <TableCell><Badge variant={STATUS[t.status].tone}>{STATUS[t.status].label}</Badge></TableCell>
              <TableCell className="max-w-72 truncate text-muted-foreground">{t.error ?? t.summary ?? "—"}</TableCell>
              <TableCell className="text-muted-foreground tabular-nums">{formatDateTime(t.created_at)}</TableCell>
            </TableRow>
          ))}</TableBody>
        </Table></Card>
      )}
      {rows.length === PAGE ? <Button variant="outline" nativeButton={false} render={<Link href={link(status, `&antes=${encodeURIComponent(rows.at(-1)!.created_at)}`)} />}>Ver mais antigas</Button> : null}
    </div>
  );
}

async function Agents({ session }: { session: MemberSession }) {
  const { supabase, access, agencyRole } = session;
  const [agents, permissions, rules] = await Promise.all([supabase.from("agents").select("*"), supabase.from("agent_permissions").select("*").order("id"), supabase.from("agent_client_rules").select("*")]);
  for (const r of [agents, permissions, rules]) if (r.error) throw r.error;
  const isOwner = agencyRole === "owner";
  const clients = access.filter((c) => c.status === "active");
  const ruleOf = (agent: AgentId, client: string) => rules.data!.find((r) => r.agent === agent && r.client_id === client);
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">Um agente só tem as permissões desta lista, e o banco recusa qualquer outra. {isOwner ? "" : "Só o dono pode mudar estas opções."}</p>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        {AGENT_ORDER.map((id) => {
          const a = agents.data!.find((x) => x.id === id)!;
          const mine = permissions.data!.filter((p) => p.agent === id);
          return (
            <Card key={id}>
              <CardHeader><CardTitle className="flex flex-wrap items-center gap-2">{AGENTS[id].name} <Badge variant={a.mode === "off" ? "destructive" : "outline"}>{a.essential ? "Sempre ligado" : MODES[a.mode]}</Badge></CardTitle><CardDescription>{AGENTS[id].role}</CardDescription></CardHeader>
              <CardContent className="space-y-3">
                {a.off_reason ? <p className="text-sm text-destructive">{a.off_reason}. Confira as tarefas antes de religar.</p> : null}
                {a.essential ? <p className="text-sm text-muted-foreground">Permissão: {mine.map((p) => (CAPABILITIES[p.capability] ?? p.capability).toLowerCase()).join(", ")}. Não fala com clínicas nem altera campanhas.</p>
                  : <AgentForm key={`${a.mode}-${a.max_tasks_per_day}`} id={id} mode={a.mode} max={a.max_tasks_per_day ?? 1} permissions={mine} disabled={!isOwner} />}
              </CardContent>
            </Card>
          );
        })}
      </div>
      {clients.length ? (
        <Card>
          <CardHeader><CardTitle>Por cliente</CardTitle><CardDescription>Pause um agente em um cliente sem afetar os outros. Limites de orçamento e modo ficam na aba Otimização de cada cliente.</CardDescription></CardHeader>
          <CardContent><Table>
            <TableHeader><TableRow><TableHead>Cliente</TableHead><TableHead>{AGENTS.analyst.name}</TableHead><TableHead>{AGENTS.optimizer.name}</TableHead></TableRow></TableHeader>
            <TableBody>{clients.map((c) => (
              <TableRow key={c.clientId}><TableCell>{c.name}</TableCell>{(["analyst", "optimizer"] as const).map((id) => { const r = ruleOf(id, c.clientId); return <TableCell key={id}><ClientPauseSwitch agent={id} client={c.clientId} label={`${AGENTS[id].name} em ${c.name}`} paused={!!r?.paused_at} />{r?.paused_at && r.reason ? <span className="mt-1 block text-xs whitespace-normal text-destructive">{r.reason}</span> : null}</TableCell>; })}</TableRow>
            ))}</TableBody>
          </Table></CardContent>
        </Card>
      ) : null}
    </div>
  );
}

const PERIODS = { "7": "7 dias", "30": "30 dias", "90": "90 dias" };
async function Reports({ session, params }: { session: MemberSession; params: Params }) {
  const { supabase } = session;
  const saved = await supabase.from("orchestrator_reports").select("*").order("since", { ascending: false }).limit(26);
  if (saved.error) throw saved.error;
  const chosen = saved.data.find((r) => r.id === params.semana);
  const days = typeof params.dias === "string" && Object.hasOwn(PERIODS, params.dias) ? params.dias : "7";
  const until = chosen?.until ?? todayIn(APP_TIME_ZONE);
  const since = chosen?.since ?? shiftDate(until, 1 - Number(days));
  let report = chosen?.payload as unknown as Report;
  if (!chosen) {
    const { data, error } = await supabase.rpc("orchestrator_report", { p_since: since, p_until: until });
    if (error) throw error;
    report = data as unknown as Report;
  }
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        {Object.entries(PERIODS).map(([v, label]) => <Button key={v} size="sm" variant={!chosen && v === days ? "secondary" : "ghost"} nativeButton={false} render={<Link href={`/agents?ver=relatorio&dias=${v}`} />}>{label}</Button>)}
        <span className="text-sm text-muted-foreground">{formatDateOnly(since)} a {formatDateOnly(until)}{chosen ? ", como estava ao fechar a semana" : ""}</span>
      </div>
      <Section title="Clientes" description="Quantidades registradas no período. Uma venda pode vir de um lead de antes.">
        <Table>
          <TableHeader><TableRow>{["Cliente", "Leads", "Qualificados", "Reuniões marcadas", "Vendas", "Análises", "Propostas", "Mudanças feitas", "Automáticas", "Desfeitas"].map((h, i) => <TableHead key={h} className={i ? "text-right" : undefined}>{h}</TableHead>)}</TableRow></TableHeader>
          <TableBody>{report.clients.map((c) => <TableRow key={c.id}><TableCell className="font-medium">{c.name}</TableCell>{[c.leads, c.qualified, c.meetings, c.won, c.analyses, c.proposed, c.executed, c.automatic, c.undone].map((v, i) => <TableCell key={i} className="text-right tabular-nums">{v}</TableCell>)}</TableRow>)}</TableBody>
        </Table>
      </Section>
      <Section title="Agentes" description={`Decisões de pessoas no período: ${plural(report.people.tasks, "tarefa", "tarefas")} e ${plural(report.people.proposals, "proposta de campanha", "propostas de campanha")}.`}>
        <Table>
          <TableHeader><TableRow>{["Agente", "Concluídas", "Falharam", "Bloqueadas ou vencidas", "Recusadas"].map((h, i) => <TableHead key={h} className={i ? "text-right" : undefined}>{h}</TableHead>)}</TableRow></TableHeader>
          <TableBody>{AGENT_ORDER.flatMap((id) => report.agents.filter((a) => a.agent === id)).map((a) => <TableRow key={a.agent}><TableCell className="font-medium">{AGENTS[a.agent].name}</TableCell>{[a.done, a.failed, a.blocked, a.rejected].map((v, i) => <TableCell key={i} className="text-right tabular-nums">{v}</TableCell>)}</TableRow>)}</TableBody>
        </Table>
      </Section>
      <Section title="Prospecção" description="Clínicas da NASS Company.">
        <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-5">
          {([["Qualificadas", report.prospecting.qualified], ["Ligações", report.prospecting.calls], ["Mensagens enviadas", report.prospecting.sent], ["Mensagens recebidas", report.prospecting.received], ["Pediram para parar", report.prospecting.opted_out]] as const).map(([label, v]) => <div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="text-lg font-medium tabular-nums">{v}</dd></div>)}
        </dl>
      </Section>
      {saved.data.length ? <Section title="Semanas fechadas" description="Gravadas pelo supervisor e não mudam mais."><ul className="flex flex-wrap gap-2">{saved.data.map((r) => <li key={r.id}><Button size="sm" variant={r.id === chosen?.id ? "secondary" : "outline"} nativeButton={false} render={<Link href={`/agents?ver=relatorio&semana=${r.id}`} />}>{formatDateOnly(r.since)} a {formatDateOnly(r.until)}</Button></li>)}</ul></Section> : null}
    </div>
  );
}

function Section({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return <Card><CardHeader><CardTitle>{title}</CardTitle><CardDescription>{description}</CardDescription></CardHeader><CardContent>{children}</CardContent></Card>;
}
