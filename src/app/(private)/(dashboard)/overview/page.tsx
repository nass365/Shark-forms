import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { ArrowUpRight, CheckCircle2, FileText, Globe, Inbox, MessageSquareText } from "lucide-react";
import { PageHeader } from "@/components/app/page-header";
import { CreateFormButton } from "@/components/forms/create-form-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { getOverview } from "@/lib/data";
import { formatNumber, formatRelative } from "@/lib/format";

export const metadata: Metadata = { title: "Resumo dos formulários" };

export default function DashboardPage() {
  return (
    <div className="space-y-8">
      <PageHeader
        title="Resumo dos formulários"
        description="Acompanhe seus formulários e as respostas mais recentes."
        actions={<CreateFormButton />}
      />
      <Suspense fallback={<OverviewSkeleton />}>
        <Overview />
      </Suspense>
    </div>
  );
}

async function Overview() {
  const data = await getOverview();
  const completionRate = data.totalResponses > 0 ? Math.round((data.completedResponses / data.totalResponses) * 100) : null;

  const stats = [
    { label: "Formulários", value: data.totalForms, icon: FileText, hint: "criados no total" },
    { label: "Publicados", value: data.publishedForms, icon: Globe, hint: "com link público ativo" },
    { label: "Respostas", value: data.totalResponses, icon: MessageSquareText, hint: "recebidas no total" },
    {
      label: "Concluídas",
      value: data.completedResponses,
      icon: CheckCircle2,
      hint: completionRate === null ? "nenhuma resposta ainda" : `${completionRate}% das respostas`,
    },
  ];

  return (
    <div className="space-y-8">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map((stat) => (
          <Card key={stat.label} className="relative overflow-hidden">
            <CardHeader>
              <CardDescription className="flex items-center gap-2">
                <stat.icon className="size-4 text-primary" />
                {stat.label}
              </CardDescription>
              <CardTitle className="text-3xl font-semibold tabular-nums tracking-tight">{formatNumber(stat.value)}</CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground">{stat.hint}</CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Últimas respostas</CardTitle>
          <CardDescription>As respostas mais recentes de todos os formulários.</CardDescription>
          <CardAction>
            <Button variant="ghost" size="sm" nativeButton={false} render={<Link href="/responses" />}>
              Ver todas <ArrowUpRight />
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent>
          {data.recent.length === 0 ? (
            <Empty className="border border-dashed">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Inbox />
                </EmptyMedia>
                <EmptyTitle>Nenhuma resposta ainda</EmptyTitle>
                <EmptyDescription>Quando alguém responder a um formulário publicado, a resposta aparece aqui.</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <ul className="divide-y">
              {data.recent.map((r) => (
                <li key={r.id}>
                  <Link
                    href={`/responses/${r.id}`}
                    className="-mx-2 flex items-center gap-4 rounded-lg px-2 py-3 transition-colors hover:bg-muted/60"
                  >
                    <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                      <MessageSquareText className="size-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{r.formTitle}</p>
                      <p className="truncate text-sm text-muted-foreground">{r.preview || "Sem respostas de texto"}</p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <Badge variant={r.status === "completed" ? "secondary" : "outline"}>
                        {r.status === "completed" ? "Concluída" : "Parcial"}
                      </Badge>
                      <span className="text-xs text-muted-foreground">{formatRelative(r.createdAt)}</span>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function OverviewSkeleton() {
  return (
    <div className="space-y-8">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-32 rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-80 rounded-xl" />
    </div>
  );
}
