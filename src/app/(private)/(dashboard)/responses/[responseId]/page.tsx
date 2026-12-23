import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ChevronLeft, ChevronRight, Clock, Download, FileText, Globe, Paperclip } from "lucide-react";
import { getResponseDetail } from "@/lib/data";
import { formatDateTime } from "@/lib/format";
import { formatBytes } from "@/lib/form-schema/files";
import { uuidSchema } from "@/lib/validation/forms";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/responses/responses-table";
import { DeleteResponseButton } from "@/components/responses/delete-response-button";

export const metadata: Metadata = { title: "Resposta" };

export default function ResponsePage({ params }: PageProps<"/responses/[responseId]">) {
  return (
    <Suspense fallback={<Skeleton className="h-[32rem] rounded-xl" />}>
      <ResponseData params={params} />
    </Suspense>
  );
}

const UTM_LABELS: Record<string, string> = {
  utm_source: "Origem",
  utm_medium: "Mídia",
  utm_campaign: "Campanha",
  utm_content: "Conteúdo",
  utm_term: "Termo",
  utm_id: "ID da campanha",
};

function durationBetween(start: string, end: string | null): string | null {
  if (!end) return null;
  const seconds = Math.max(0, Math.round((new Date(end).getTime() - new Date(start).getTime()) / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ${seconds % 60} s`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

async function ResponseData({ params }: { params: Promise<{ responseId: string }> }) {
  const { responseId } = await params;
  if (!uuidSchema.safeParse(responseId).success) notFound();
  const r = await getResponseDetail(responseId);
  if (!r) notFound();

  const answered = r.items.filter((i) => i.answered).length;
  const duration = durationBetween(r.createdAt, r.completedAt);
  const listHref = `/responses?form=${r.formId}`;
  const utm = Object.entries(UTM_LABELS).filter(([k]) => typeof r.metadata[k] === "string" && r.metadata[k]);
  const referrer = typeof r.metadata.referrer === "string" ? r.metadata.referrer : null;
  const userAgent = typeof r.metadata.user_agent === "string" ? r.metadata.user_agent : null;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="ghost" size="sm" nativeButton={false} render={<Link href={listHref} />} className="-ml-2">
          <ArrowLeft /> Respostas de “{r.formTitle}”
        </Button>
        <div className="flex items-center gap-1.5">
          {r.previousId ? (
            <Button variant="outline" size="icon-sm" aria-label="Resposta mais recente" nativeButton={false} render={<Link href={`/responses/${r.previousId}`} />}>
              <ChevronLeft />
            </Button>
          ) : (
            <Button variant="outline" size="icon-sm" aria-label="Resposta mais recente" disabled>
              <ChevronLeft />
            </Button>
          )}
          {r.nextId ? (
            <Button variant="outline" size="icon-sm" aria-label="Resposta mais antiga" nativeButton={false} render={<Link href={`/responses/${r.nextId}`} />}>
              <ChevronRight />
            </Button>
          ) : (
            <Button variant="outline" size="icon-sm" aria-label="Resposta mais antiga" disabled>
              <ChevronRight />
            </Button>
          )}
          <DeleteResponseButton id={r.id} redirectTo={listHref} />
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">{r.formTitle}</h1>
          <StatusBadge status={r.status} />
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
          <span>Iniciada em {formatDateTime(r.createdAt)}</span>
          {r.completedAt ? <span>Concluída em {formatDateTime(r.completedAt)}</span> : <span>Última atividade em {formatDateTime(r.updatedAt)}</span>}
          {duration ? (
            <span className="flex items-center gap-1">
              <Clock className="size-3.5" /> {duration}
            </span>
          ) : null}
          <span>
            {answered} de {r.items.length} perguntas respondidas
          </span>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_16rem]">
        <Card>
          <CardContent className="divide-y">
            {r.items.length === 0 ? <p className="py-4 text-sm text-muted-foreground">Este formulário não tem perguntas.</p> : null}
            {r.items.map((item) => (
              <div key={item.id} className="space-y-1.5 py-4 first:pt-0 last:pb-0">
                <p className="text-xs font-medium text-muted-foreground">
                  {item.number}. {item.title}
                </p>
                {item.files ? (
                  <ul className="space-y-1.5">
                    {item.files.map((f) => (
                      <li key={f.name + f.size} className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">
                        <Paperclip className="size-4 shrink-0 text-muted-foreground" />
                        <span className="min-w-0 flex-1 truncate">{f.name}</span>
                        <span className="text-xs text-muted-foreground">{formatBytes(f.size)}</span>
                        {f.url ? (
                          <Button variant="ghost" size="icon-xs" aria-label={`Baixar ${f.name}`} nativeButton={false} render={<a href={f.url} rel="noopener noreferrer" />}>
                            <Download />
                          </Button>
                        ) : (
                          <span className="text-xs text-destructive">indisponível</span>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : item.answered ? (
                  <p className="text-[15px] whitespace-pre-wrap">{item.text}</p>
                ) : (
                  <p className="text-sm text-muted-foreground/70 italic">Sem resposta</p>
                )}
              </div>
            ))}
            {r.orphans.map((o) => (
              <div key={o.key} className="space-y-1.5 py-4 last:pb-0">
                <p className="text-xs font-medium text-muted-foreground">Pergunta removida do formulário</p>
                <p className="text-[15px] whitespace-pre-wrap">{o.text}</p>
              </div>
            ))}
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card size="sm">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm">
                <Globe className="size-4" /> Origem
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              {utm.length === 0 && !referrer ? <p className="text-muted-foreground">Acesso direto ao link.</p> : null}
              {utm.map(([k, label]) => (
                <div key={k}>
                  <p className="text-xs text-muted-foreground">{label}</p>
                  <p className="break-all">{String(r.metadata[k])}</p>
                </div>
              ))}
              {referrer ? (
                <div>
                  <p className="text-xs text-muted-foreground">Página de origem</p>
                  <p className="break-all">{referrer}</p>
                </div>
              ) : null}
            </CardContent>
          </Card>
          <Card size="sm">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm">
                <FileText className="size-4" /> Detalhes
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <div>
                <p className="text-xs text-muted-foreground">ID da resposta</p>
                <p className="font-mono text-xs break-all">{r.id}</p>
              </div>
              {userAgent ? (
                <div>
                  <p className="text-xs text-muted-foreground">Navegador</p>
                  <p className="text-xs break-all text-muted-foreground">{userAgent}</p>
                </div>
              ) : null}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
