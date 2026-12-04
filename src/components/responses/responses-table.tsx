"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ChevronLeft, ChevronRight, Inbox } from "lucide-react";
import type { ResponseListItem } from "@/lib/data";
import { formatDateTime, formatRelative } from "@/lib/format";
import { isFileAnswer } from "@/lib/form-schema/files";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

type Question = ResponseListItem["questions"][number];

function formatValue(question: Question | undefined, value: unknown): string {
  if (value === undefined || value === null || value === "") return "—";
  if (Array.isArray(value) && value.length > 0 && value.every(isFileAnswer)) return value.map((f) => f.name).join(", ");
  const label = (id: unknown) => question?.choices?.find((c) => c.id === id)?.label ?? String(id);
  if (Array.isArray(value)) return value.map(label).join(", ");
  if (typeof value === "boolean") return value ? "Sim" : "Não";
  if (question?.choices) return label(value);
  return String(value);
}

function preview(item: ResponseListItem): string {
  for (const q of item.questions) {
    const v = item.answers[q.id];
    if (v !== undefined && v !== null && v !== "") return formatValue(q, v);
  }
  return "—";
}

export function StatusBadge({ status }: { status: ResponseListItem["status"] }) {
  return status === "completed" ? (
    <Badge className="bg-success/15 text-success">Concluída</Badge>
  ) : (
    <Badge variant="outline" className="border-amber-500/40 text-amber-700 dark:text-amber-400">
      Parcial
    </Badge>
  );
}

export function ResponsesTable({
  items,
  page,
  pageSize,
  total,
  showFormColumn,
  filtered,
}: {
  items: ResponseListItem[];
  page: number;
  pageSize: number;
  total: number;
  showFormColumn: boolean;
  filtered: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  function pageHref(p: number) {
    const next = new URLSearchParams(searchParams.toString());
    if (p <= 1) next.delete("page");
    else next.set("page", String(p));
    const qs = next.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  }

  if (items.length === 0) {
    return (
      <Empty className="border border-dashed bg-card py-16">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Inbox />
          </EmptyMedia>
          <EmptyTitle>Nenhuma resposta encontrada</EmptyTitle>
          <EmptyDescription>
            {filtered
              ? "Nenhuma resposta corresponde aos filtros escolhidos."
              : total === 0 && page === 1
                ? "Publique um formulário e compartilhe o link para começar a receber respostas."
                : "Não há respostas nesta página."}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <>
      <Card className="py-0">
        <Table>
          <TableHeader>
            <TableRow>
              {showFormColumn ? <TableHead className="pl-4">Formulário</TableHead> : null}
              <TableHead className={showFormColumn ? undefined : "pl-4"}>Prévia</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Recebida</TableHead>
              <TableHead className="w-12 pr-4" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((item) => {
              const href = `/responses/${item.id}`;
              return (
                <TableRow key={item.id} className="cursor-pointer" onClick={() => router.push(href)}>
                  {showFormColumn ? <TableCell className="max-w-48 truncate pl-4 font-medium">{item.formTitle}</TableCell> : null}
                  <TableCell className={`max-w-72 truncate text-muted-foreground ${showFormColumn ? "" : "pl-4"}`}>{preview(item)}</TableCell>
                  <TableCell>
                    <StatusBadge status={item.status} />
                  </TableCell>
                  <TableCell className="text-muted-foreground" title={formatDateTime(item.createdAt)} suppressHydrationWarning>
                    {formatRelative(item.createdAt)}
                  </TableCell>
                  <TableCell className="pr-4">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Abrir resposta"
                      nativeButton={false}
                      render={<Link href={href} onClick={(e) => e.stopPropagation()} />}
                    >
                      <ChevronRight />
                    </Button>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Card>

      {totalPages > 1 ? (
        <div className="flex items-center justify-end gap-2">
          <span className="mr-2 text-sm text-muted-foreground">
            Página {page} de {totalPages}
          </span>
          {page > 1 ? (
            <Button variant="outline" size="sm" nativeButton={false} render={<Link href={pageHref(page - 1)} />}>
              <ChevronLeft /> Anterior
            </Button>
          ) : (
            <Button variant="outline" size="sm" disabled>
              <ChevronLeft /> Anterior
            </Button>
          )}
          {page < totalPages ? (
            <Button variant="outline" size="sm" nativeButton={false} render={<Link href={pageHref(page + 1)} />}>
              Próxima <ChevronRight />
            </Button>
          ) : (
            <Button variant="outline" size="sm" disabled>
              Próxima <ChevronRight />
            </Button>
          )}
        </div>
      ) : null}
    </>
  );
}
