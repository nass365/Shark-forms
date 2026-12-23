import { Suspense } from "react";
import type { Metadata } from "next";
import { Skeleton } from "@/components/ui/skeleton";
import { requireClient } from "@/lib/auth";
import { PeriodFilter } from "@/modules/crm/components/filters-bar";
import { ReportView } from "@/modules/crm/components/report-view";
import { getReport } from "@/modules/crm/data";
import { parseLeadFilters } from "@/modules/crm/filters";

export const metadata: Metadata = { title: "Relatórios" };
type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function ReportsPage(props: Props) {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-xl" />}>
      <Reports {...props} />
    </Suspense>
  );
}

async function Reports({ params, searchParams }: Props) {
  const session = await requireClient((await params).slug);
  const filters = parseLeadFilters(await searchParams);
  const report = await getReport(session, filters);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <PeriodFilter filters={filters} />
        <p className="text-sm text-muted-foreground">Cadastros pela data de entrada; agendamentos pela data marcada.</p>
      </div>
      <ReportView report={report} kind={session.client.kind} />
    </div>
  );
}
