import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Download, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireClient } from "@/lib/auth";
import { formatDateTime, plural } from "@/lib/format";
import { FiltersBar } from "@/modules/crm/components/filters-bar";
import { LeadDialog } from "@/modules/crm/components/lead-dialog";
import { getFilterOptions, LEADS_PAGE_SIZE, listLeads, listPeople, listStages } from "@/modules/crm/data";
import { hasLeadFilters, parseLeadFilters } from "@/modules/crm/filters";
import { formatPhone, SOURCE_LABELS, vocabulary } from "@/modules/crm/model";

export const metadata: Metadata = { title: "Leads" };
type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function LeadsPage(props: Props) {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-xl" />}>
      <Leads {...props} />
    </Suspense>
  );
}

async function Leads({ params, searchParams }: Props) {
  const session = await requireClient((await params).slug);
  const query = await searchParams;
  const filters = parseLeadFilters(query);
  const page = Math.max(1, Number.parseInt(String(query.page ?? "1"), 10) || 1);
  const [stages, people, options] = await Promise.all([listStages(session), listPeople(session), getFilterOptions(session)]);
  const { leads, total } = await listLeads(session, filters, stages, page);
  const { client } = session;
  const words = vocabulary(client.kind);
  const pages = Math.max(1, Math.ceil(total / LEADS_PAGE_SIZE));
  const stageOf = new Map(stages.map((s) => [s.id, s]));
  const ownerOf = new Map(people.map((p) => [p.user_id, p.full_name]));

  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (typeof v === "string" && k !== "page") search.set(k, v);
  const pageHref = (p: number) => {
    const next = new URLSearchParams(search);
    if (p > 1) next.set("page", String(p));
    return `/c/${client.slug}/leads${next.size ? `?${next}` : ""}`;
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <FiltersBar filters={filters} options={options} people={people} stages={stages} />
        <div className="flex shrink-0 gap-2">
          {session.can("leads.export") && total > 0 ? (
            <Button variant="outline" nativeButton={false} render={<a href={`/c/${client.slug}/leads/export${search.size ? `?${search}` : ""}`} download />}>
              <Download /> Exportar
            </Button>
          ) : null}
          {session.can("leads.write") ? <LeadDialog client={{ id: client.clientId, slug: client.slug, kind: client.kind }} people={people} /> : null}
        </div>
      </div>
      {leads.length === 0 ? (
        <Empty className="border border-dashed bg-card py-16">
          <EmptyHeader>
            <EmptyMedia variant="icon"><Users /></EmptyMedia>
            <EmptyTitle>{hasLeadFilters(filters) ? "Nada encontrado com estes filtros" : `Sem ${words.many} por enquanto`}</EmptyTitle>
            <EmptyDescription>{hasLeadFilters(filters) ? "Ajuste ou limpe os filtros." : "Respostas dos formulários deste cliente entram aqui sozinhas. Você também pode cadastrar à mão."}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <Card className="py-0">
          <Table>
            <TableHeader>
              <TableRow><TableHead>Nome</TableHead><TableHead>Contato</TableHead><TableHead>Etapa</TableHead><TableHead>Origem</TableHead><TableHead>Responsável</TableHead><TableHead>Entrada</TableHead></TableRow>
            </TableHeader>
            <TableBody>
              {leads.map((lead) => {
                const stage = stageOf.get(lead.stage_id);
                return (
                  <TableRow key={lead.id}>
                    <TableCell className="max-w-56">
                      <Link href={`/c/${client.slug}/leads/${lead.id}`} className="block truncate font-medium hover:text-primary hover:underline">{lead.name}</Link>
                      {lead.company ? <span className="block truncate text-xs text-muted-foreground">{lead.company}</span> : null}
                    </TableCell>
                    <TableCell className="max-w-52 text-muted-foreground"><span className="block truncate tabular-nums">{lead.phone ? formatPhone(lead.phone) : (lead.email ?? "—")}</span></TableCell>
                    <TableCell><Badge variant={stage?.kind === "open" ? "secondary" : "outline"} className={stage?.kind === "won" ? "border-success/40 text-success" : undefined}>{stage?.name}</Badge></TableCell>
                    <TableCell className="max-w-48 text-muted-foreground"><span className="block truncate">{lead.campaign ?? lead.form_title ?? SOURCE_LABELS[lead.source]}</span></TableCell>
                    <TableCell className="text-muted-foreground">{(lead.owner_id && ownerOf.get(lead.owner_id)) || "—"}</TableCell>
                    <TableCell className="text-muted-foreground tabular-nums">{formatDateTime(lead.created_at)}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Card>
      )}
      <div className="flex items-center justify-between text-sm text-muted-foreground">
        <span>{plural(total, words.one, words.many)}</span>
        {pages > 1 ? (
          <nav className="flex items-center gap-2" aria-label="Páginas">
            {page > 1 ? <Button variant="outline" size="icon-sm" nativeButton={false} aria-label="Página anterior" render={<Link href={pageHref(page - 1)} />}><ChevronLeft /></Button> : null}
            <span className="tabular-nums">{page} de {pages}</span>
            {page < pages ? <Button variant="outline" size="icon-sm" nativeButton={false} aria-label="Próxima página" render={<Link href={pageHref(page + 1)} />}><ChevronRight /></Button> : null}
          </nav>
        ) : null}
      </div>
    </div>
  );
}
