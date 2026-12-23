import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ExternalLink, MessageCircle } from "lucide-react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { requireClient } from "@/lib/auth";
import { formatDateOnly, formatDateTime } from "@/lib/format";
import { LeadDialog } from "@/modules/crm/components/lead-dialog";
import { ActivityForm, AppointmentDialog, AppointmentStatusSelect, ConvertButton, DeleteLeadButton, ProposalDialog, ProposalStatusSelect } from "@/modules/crm/components/lead-panels";
import { StageSelect } from "@/modules/crm/components/move-lead";
import { getLead, listPeople, listStages } from "@/modules/crm/data";
import { APPOINTMENT_LABELS, describeActivity, formatMoney, formatPhone, MANUAL_ACTIVITIES, SOURCE_LABELS, vocabulary } from "@/modules/crm/model";

export const metadata: Metadata = { title: "Cadastro" };
type Props = { params: Promise<{ slug: string; leadId: string }> };

export default function LeadPage(props: Props) {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-xl" />}>
      <Lead {...props} />
    </Suspense>
  );
}

async function Lead({ params }: Props) {
  const { slug, leadId } = await params;
  const session = await requireClient(slug);
  if (!z.uuid().safeParse(leadId).success) notFound();
  const [detail, stages, people] = await Promise.all([getLead(session, leadId), listStages(session), listPeople(session)]);
  if (!detail) notFound();

  const { lead, activities, appointments, proposals, sources } = detail;
  const { client } = session;
  const clientId = client.clientId;
  const ids = { clientId, leadId };
  const agency = client.kind === "agency";
  const canWrite = session.can("leads.write");
  const stage = stages.find((s) => s.id === lead.stage_id);
  const converted = session.access.find((c) => c.clientId === lead.converted_client_id);

  const facts: [string, string | null][] = [
    [vocabulary(client.kind).company, lead.company],
    ["Telefone", lead.phone && formatPhone(lead.phone)],
    ["E-mail", lead.email],
    ["Cidade", lead.city],
    ["Valor estimado", lead.value_cents === null ? null : formatMoney(lead.value_cents)],
    ["Responsável", people.find((p) => p.user_id === lead.owner_id)?.full_name ?? null],
    ["Origem", SOURCE_LABELS[lead.source]],
    ["Campanha", lead.campaign],
    ["Formulário", lead.form_title],
    ["Entrada", formatDateTime(lead.created_at)],
    ["Motivo da perda", lead.lost_reason],
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 items-center gap-2">
          <Button variant="ghost" size="icon" nativeButton={false} aria-label="Voltar para a lista" render={<Link href={`/c/${slug}/leads`} />}><ArrowLeft /></Button>
          <h2 className="truncate font-heading text-xl font-semibold">{lead.name}</h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canWrite ? <StageSelect clientId={clientId} lead={lead} stages={stages} /> : <span className="text-sm font-medium">{stage?.name}</span>}
          {lead.phone ? (
            <Button variant="outline" nativeButton={false} render={<a href={`https://wa.me/${lead.phone.slice(1)}`} target="_blank" rel="noreferrer" />}><MessageCircle /> WhatsApp</Button>
          ) : null}
          {canWrite ? <LeadDialog key={lead.updated_at} client={{ id: clientId, slug, kind: client.kind }} people={people} lead={lead} /> : null}
          {agency && !lead.converted_client_id && session.can("clients.manage") ? <ConvertButton {...ids} name={lead.company ?? lead.name} /> : null}
          {converted ? <Button variant="outline" nativeButton={false} render={<Link href={`/c/${converted.slug}/pipeline`} />}>Abrir cliente</Button> : null}
          {session.can("leads.delete") ? <DeleteLeadButton {...ids} name={lead.name} backTo={`/c/${slug}/leads`} /> : null}
        </div>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[1fr_22rem]">
        <Card>
          <CardHeader><CardTitle>Histórico</CardTitle></CardHeader>
          <CardContent className="space-y-6">
            {canWrite ? <ActivityForm {...ids} /> : null}
            <ol className="space-y-4 border-l pl-4">
              {activities.map((a) => {
                const meta = (a.meta ?? {}) as Record<string, unknown>;
                const manual = a.type in MANUAL_ACTIVITIES;
                return (
                  <li key={a.id} className="relative text-sm">
                    <span aria-hidden className={`absolute top-1.5 -left-[1.3rem] size-2 rounded-full ring-4 ring-card ${manual ? "bg-primary" : "bg-muted-foreground/40"}`} />
                    <p className={manual ? "font-medium" : undefined}>{describeActivity(a.type, a.body, meta)}</p>
                    {manual ? <p className="mt-0.5 break-words whitespace-pre-wrap">{a.body}</p> : null}
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {a.author}, {formatDateTime(a.created_at)}
                      {a.type === "form_response" && session.isAgency && typeof meta.response_id === "string" ? <> · <Link className="text-primary hover:underline" href={`/responses/${meta.response_id}`}>ver respostas</Link></> : null}
                    </p>
                  </li>
                );
              })}
            </ol>
          </CardContent>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader><CardTitle>Dados</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <dl className="space-y-2 text-sm">
                {facts.filter(([, value]) => value).map(([label, value]) => (
                  <div key={label} className="grid grid-cols-[8rem_1fr] gap-2"><dt className="text-muted-foreground">{label}</dt><dd className="break-words">{value}</dd></div>
                ))}
              </dl>
              {lead.notes ? <div className="border-t pt-3 text-sm"><p className="mb-1 text-muted-foreground">Observações</p><p className="break-words whitespace-pre-wrap">{lead.notes}</p></div> : null}
              {sources.length > 1 ? (
                <div className="border-t pt-3 text-sm">
                  <p className="mb-1 text-muted-foreground">Todas as entradas</p>
                  <ul className="space-y-1">{sources.map((s) => <li key={s.id}>{s.utm_campaign ?? "Sem campanha"} <span className="text-xs text-muted-foreground">({s.form_title}, {formatDateTime(s.created_at)})</span></li>)}</ul>
                </div>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Agendamentos</CardTitle>{canWrite ? <CardAction><AppointmentDialog {...ids} people={people} ownerId={lead.owner_id} /></CardAction> : null}</CardHeader>
            <CardContent>
              {appointments.length === 0 ? <p className="text-sm text-muted-foreground">Nenhum agendamento.</p> : (
                <ul className="space-y-3">
                  {appointments.map((a) => (
                    <li key={a.id} className="space-y-1.5 text-sm">
                      <p className="font-medium">{a.title}</p>
                      <p className="text-xs text-muted-foreground">{formatDateTime(a.starts_at)}, {a.duration_minutes} min{a.location ? `, ${a.location}` : ""}</p>
                      {canWrite ? <AppointmentStatusSelect clientId={clientId} id={a.id} status={a.status} /> : <p className="text-xs">{APPOINTMENT_LABELS[a.status]}</p>}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          {agency ? (
            <Card>
              <CardHeader><CardTitle>Propostas</CardTitle>{canWrite ? <CardAction><ProposalDialog {...ids} /></CardAction> : null}</CardHeader>
              <CardContent>
                {proposals.length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma proposta.</p> : (
                  <ul className="space-y-3">
                    {proposals.map((p) => (
                      <li key={p.id} className="space-y-1.5 text-sm">
                        <p className="font-medium">{p.url ? <a href={p.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">{p.title} <ExternalLink className="size-3" /></a> : p.title}</p>
                        <p className="text-xs text-muted-foreground">{formatMoney(p.amount_cents)}{p.billing === "monthly" ? " por mês" : ""}{p.valid_until ? `, válida até ${formatDateOnly(p.valid_until)}` : ""}</p>
                        {canWrite ? <ProposalStatusSelect clientId={clientId} id={p.id} status={p.status} /> : null}
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}
