import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Phone } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { requireAgency } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { BookingLinkButton, CallForm, ChangeButton, ReplyForm } from "@/modules/prospecting/components/controls";
import { getProspect } from "@/modules/prospecting/data";
import { AGENT_LABELS, BASIS_LABELS, CHANNEL_LABELS, EVENT_LABELS, INTENT_LABELS, STATUS_LABELS, type Answers, type Reason, type Strategy } from "@/modules/prospecting/model";

export const metadata: Metadata = { title: "Clínica" };
const DELIVERY: Record<string, string> = { sending: "enviando", sent: "enviada", delivered: "entregue", read: "lida", failed: "não enviada", uncertain: "sem confirmação" };

export default function ProspectPage(props: { params: Promise<{ id: string }> }) {
  return <Suspense fallback={<Skeleton className="h-96 rounded-xl" />}><Prospect {...props} /></Suspense>;
}

async function Prospect({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireAgency();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const data = await getProspect(session, id);
  if (!data || !data.prospect.name) notFound();
  const { prospect: p, permissions, messages, events, names } = data;
  const strategy = p.strategy as Partial<Strategy>;
  const reasons = p.reasons as Reason[];
  const answers = p.answers as Answers;
  const agency = session.access.find((c) => c.kind === "agency");
  const writable = permissions.filter((x) => !x.revoked_at && x.basis !== "legitimate_interest");
  const canCall = ["qualified", "talking", "human", "lost"].includes(p.status);

  return (
    <div className="space-y-6">
      <Button variant="ghost" size="sm" nativeButton={false} render={<Link href="/prospecting" />}><ArrowLeft /> Voltar</Button>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-heading text-2xl font-semibold tracking-tight">{p.name}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground"><Badge variant="secondary">{STATUS_LABELS[p.status]}</Badge>{p.city ? `${p.city}, ${p.uf}` : null}{p.site_url ? <a className="text-primary hover:underline" href={p.site_url} target="_blank" rel="noreferrer nofollow">{p.domain}</a> : null}{p.lead_id && agency ? <Link className="text-primary hover:underline" href={`/c/${agency.slug}/leads/${p.lead_id}`}>Ver no CRM</Link> : null}</p>
          {p.status === "human" && p.human_reason ? <p className="mt-2 text-sm">Motivo: {p.human_reason}</p> : null}
        </div>
        <div className="flex flex-wrap gap-2">
          {p.status !== "opted_out" ? <BookingLinkButton id={p.id} /> : null}
          {["talking", "meeting"].includes(p.status) ? <ChangeButton id={p.id} change="take" /> : null}
          {p.status === "human" ? <ChangeButton id={p.id} change="give" /> : null}
          {p.status !== "opted_out" ? <ChangeButton id={p.id} change="opt_out" /> : null}
          <ChangeButton id={p.id} change="erase" />
        </div>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-6">
          {canCall && p.phone ? (
            <Card className={cn(p.contacted_at && "order-last")}>
              <CardHeader><CardTitle>{p.contacted_at ? "Registrar ligação" : "Primeira ligação"}</CardTitle><CardDescription>{strategy.angle ? `Abordagem: ${strategy.angle}` : "Anote o que foi combinado."}</CardDescription></CardHeader>
              <CardContent className="space-y-4">
                <Button nativeButton={false} render={<a href={`tel:${p.phone}`} />}><Phone /> Ligar para {p.phone}</Button>
                {strategy.script && !p.contacted_at ? <div className="space-y-3 rounded-lg bg-muted/50 p-4 text-sm wrap-anywhere whitespace-pre-line"><p>{strategy.script}</p><p className="border-t pt-3">{strategy.permission}</p></div> : null}
                <CallForm id={p.id} phone={p.phone} email={p.email ?? ""} />
              </CardContent>
            </Card>
          ) : null}
          <Card>
            <CardHeader><CardTitle>Conversa</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              {messages.length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma mensagem ainda.</p> : (
                <ol className="space-y-3">
                  {messages.map((m) => (
                    <li key={m.id} className={cn("max-w-[85%] rounded-xl border p-3 text-sm", m.direction === "out" && "ml-auto bg-accent/50")}>
                      <p className="wrap-anywhere whitespace-pre-line">{m.body}</p>
                      <p className="mt-1 text-xs text-muted-foreground">{[m.direction === "in" ? "Clínica" : m.author_id ? (names.get(m.author_id) ?? "Equipe") : "Agente", CHANNEL_LABELS[m.channel], formatDateTime(m.created_at), DELIVERY[m.status], m.direction === "in" && m.intent && (INTENT_LABELS[m.intent] ?? m.intent), m.error].filter(Boolean).join(" · ")}</p>
                    </li>
                  ))}
                </ol>
              )}
              {writable.length && p.status !== "opted_out" ? <ReplyForm id={p.id} channels={[...new Set(writable.map((x) => x.channel))].map((c) => ({ value: c, label: CHANNEL_LABELS[c] }))} /> : null}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          {reasons.length ? <Card><CardHeader><CardTitle>Nota {p.score}, grupo {p.tier}</CardTitle></CardHeader><CardContent><ul className="space-y-2 text-sm">{reasons.map((r) => <li key={r.text} className="flex justify-between gap-3"><span>{r.text}</span><span className="text-muted-foreground tabular-nums">+{r.points}</span></li>)}</ul></CardContent></Card> : null}
          {answers.ads || answers.decision ? <Card><CardHeader><CardTitle>O que a clínica contou</CardTitle></CardHeader><CardContent className="space-y-2 text-sm">{answers.ads ? <p><span className="text-muted-foreground">Já anuncia: </span>{answers.ads}</p> : null}{answers.decision ? <p><span className="text-muted-foreground">Quem decide: </span>{answers.decision}</p> : null}</CardContent></Card> : null}
          <Card><CardHeader><CardTitle>Bases legais</CardTitle></CardHeader><CardContent>{permissions.length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma registrada.</p> : <ul className="space-y-3 text-sm">{permissions.map((x) => <li key={x.id} className={cn(x.revoked_at && "text-muted-foreground line-through")}><span className="font-medium">{CHANNEL_LABELS[x.channel]}: {BASIS_LABELS[x.basis]}</span><span className="block text-muted-foreground">{x.evidence}</span></li>)}</ul>}</CardContent></Card>
          <Card><CardHeader><CardTitle>Diário dos agentes</CardTitle></CardHeader><CardContent><ol className="space-y-2 text-sm">{events.map((e) => <li key={e.id}><span className="font-medium">{e.actor_id ? (names.get(e.actor_id) ?? "Equipe") : AGENT_LABELS[e.agent]}</span> {EVENT_LABELS[e.action] ?? e.action}<span className="block text-xs text-muted-foreground">{formatDateTime(e.created_at)}{e.detail ? ` · ${e.action === "understood" ? (INTENT_LABELS[e.detail] ?? e.detail) : CHANNEL_LABELS[e.detail as keyof typeof CHANNEL_LABELS] ?? e.detail}` : ""}</span></li>)}</ol></CardContent></Card>
        </div>
      </div>
    </div>
  );
}
