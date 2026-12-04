import { Suspense } from "react";
import type { Metadata } from "next";
import { PageHeader } from "@/components/app/page-header";
import { ResponsesFilters } from "@/components/responses/responses-filters";
import { ResponsesTable } from "@/components/responses/responses-table";
import { Skeleton } from "@/components/ui/skeleton";
import { getFunnel, listFormOptions, listResponses } from "@/lib/data";
import { FunnelStats } from "@/components/responses/funnel-stats";
import { parseResponseFilters } from "@/lib/responses/filters";

export const metadata: Metadata = { title: "Respostas" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default function ResponsesPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <div className="space-y-8">
      <PageHeader title="Respostas" description="Todas as respostas recebidas pelos seus formulários publicados." />
      <Suspense fallback={<Skeleton className="h-96 rounded-xl" />}>
        <ResponsesData searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function ResponsesData({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const filters = parseResponseFilters(params);
  const pageRaw = Array.isArray(params.page) ? params.page[0] : params.page;
  const page = Math.max(1, Number.parseInt(pageRaw ?? "1", 10) || 1);

  const [forms, result, funnel] = await Promise.all([listFormOptions(), listResponses({ ...filters, page }), getFunnel(filters)]);

  return (
    <div className="space-y-4">
      <ResponsesFilters forms={forms} filters={filters} total={result.total} />
      <FunnelStats funnel={funnel} />
      <ResponsesTable
        items={result.items}
        page={result.page}
        pageSize={result.pageSize}
        total={result.total}
        showFormColumn={!filters.formId}
        filtered={Boolean(filters.formId || filters.status || filters.from || filters.to)}
      />
    </div>
  );
}
