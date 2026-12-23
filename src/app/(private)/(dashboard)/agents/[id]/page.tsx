import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { requireAgency } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import { CancelButton, DecisionButtons, RetryButton } from "@/modules/orchestrator/components/controls";
import { AGENTS, KINDS, ORIGINS, STATUS } from "@/modules/orchestrator/model";

export const metadata: Metadata = { title: "Tarefa de agente" };
export const maxDuration = 60;
type Props = { params: Promise<{ id: string }> };

export default function TaskPage(props: Props) {
  return (
    <div className="space-y-6">
      <Button variant="ghost" size="sm" nativeButton={false} render={<Link href="/agents?ver=tarefas" />}><ArrowLeft /> Tarefas</Button>
      <Suspense fallback={<Skeleton className="h-96 rounded-xl" />}><Task {...props} /></Suspense>
    </div>
  );
}

async function Task({ params }: Props) {
  const { supabase, access } = await requireAgency();
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const [task, events, children, people] = await Promise.all([
    supabase.from("agent_tasks").select("*").eq("id", id).maybeSingle(),
    supabase.from("agent_task_events").select("*").eq("task_id", id).order("id"),
    supabase.from("agent_tasks").select("id, kind, status").eq("parent_id", id).order("created_at"),
    supabase.from("profiles").select("user_id, full_name"),
  ]);
  for (const r of [task, events, children, people]) if (r.error) throw r.error;
  const t = task.data;
  if (!t) notFound();
  const client = access.find((c) => c.clientId === t.client_id);
  const names = new Map(people.data!.map((p) => [p.user_id, p.full_name]));
  const target = t.kind === "sdr.reply" ? { href: `/prospecting/${t.subject}`, label: "Abrir a conversa" }
    : client && t.agent === "optimizer" ? { href: `/c/${client.slug}/otimizacao`, label: "Abrir a otimização" }
    : client && t.agent === "analyst" ? { href: `/c/${client.slug}/analise`, label: "Abrir as análises" } : null;
  const facts = [["Agente", AGENTS[t.agent].name], ["Cliente", client?.name ?? "Agência"], ["Origem", ORIGINS[t.origin]], ["Tentativas", String(t.attempts)], ["Criada", formatDateTime(t.created_at)], ["Terminou", t.finished_at ? formatDateTime(t.finished_at) : "—"]];
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2"><h1 className="text-2xl font-semibold tracking-tight">{KINDS[t.kind] ?? t.kind}</h1><Badge variant={STATUS[t.status].tone}>{STATUS[t.status].label}</Badge></div>
        <div className="flex flex-wrap gap-2">
          {t.status === "waiting" ? <DecisionButtons id={t.id} /> : null}
          {["failed", "blocked", "expired"].includes(t.status) ? <RetryButton id={t.id} /> : null}
          {t.status === "queued" ? <CancelButton id={t.id} /> : null}
          {target ? <Button size="sm" variant="outline" nativeButton={false} render={<Link href={target.href} />}>{target.label}</Button> : null}
        </div>
      </div>
      <Card><CardContent className="space-y-4 text-sm">
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">{facts.map(([k, v]) => <div key={k}><dt className="text-muted-foreground">{k}</dt><dd className="font-medium">{v}</dd></div>)}</dl>
        {t.summary ? <p>{t.summary}</p> : null}
        {t.error ? <p className="text-destructive">{t.error}</p> : null}
        {t.parent_id ? <p>Pedida por <Link className="text-primary hover:underline" href={`/agents/${t.parent_id}`}>outra tarefa</Link>.</p> : null}
        {children.data!.map((c) => <p key={c.id}>Repassou para <Link className="text-primary hover:underline" href={`/agents/${c.id}`}>{(KINDS[c.kind] ?? c.kind).toLowerCase()}</Link> ({STATUS[c.status].label.toLowerCase()}).</p>)}
      </CardContent></Card>
      <Card>
        <CardHeader><CardTitle>Diário</CardTitle></CardHeader>
        <CardContent><ol className="space-y-3 text-sm">{events.data!.map((e) => (
          <li key={e.id} className="flex flex-wrap gap-x-3"><span className="text-muted-foreground tabular-nums">{formatDateTime(e.created_at)}</span><span className="font-medium">{STATUS[e.status].label}</span><span className="text-muted-foreground">{[e.actor_id ? (names.get(e.actor_id) ?? "Conta removida") : "Sistema", e.detail].filter(Boolean).join(" · ")}</span></li>
        ))}</ol></CardContent>
      </Card>
    </>
  );
}
