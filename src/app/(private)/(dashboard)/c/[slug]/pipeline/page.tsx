import { Suspense } from "react";
import type { Metadata } from "next";
import { Skeleton } from "@/components/ui/skeleton";
import { requireClient } from "@/lib/auth";
import { formatNumber } from "@/lib/format";
import { Board } from "@/modules/crm/components/board";
import { FiltersBar } from "@/modules/crm/components/filters-bar";
import { LeadDialog } from "@/modules/crm/components/lead-dialog";
import { StageManager } from "@/modules/crm/components/stage-manager";
import { BOARD_MAX, getBoard, getFilterOptions, listPeople, listStages } from "@/modules/crm/data";
import { parseLeadFilters } from "@/modules/crm/filters";

export const metadata: Metadata = { title: "Funil" };
type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function PipelinePage(props: Props) {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-xl" />}>
      <Pipeline {...props} />
    </Suspense>
  );
}

async function Pipeline({ params, searchParams }: Props) {
  const session = await requireClient((await params).slug);
  const filters = parseLeadFilters(await searchParams);
  const [stages, people, options] = await Promise.all([listStages(session), listPeople(session), getFilterOptions(session)]);
  const { leads, total } = await getBoard(session, filters, stages);
  const client = { id: session.client.clientId, slug: session.client.slug, kind: session.client.kind };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <FiltersBar filters={filters} options={options} people={people} />
        <div className="flex shrink-0 gap-2">
          {session.can("stages.manage") ? <StageManager clientId={client.id} stages={stages} /> : null}
          {session.can("leads.write") ? <LeadDialog client={client} people={people} /> : null}
        </div>
      </div>
      {total > BOARD_MAX ? <p className="text-sm text-muted-foreground">Mostrando os {BOARD_MAX} mais recentes de {formatNumber(total)}. Use os filtros ou a aba Lista para ver os demais.</p> : null}
      <Board client={client} stages={stages} leads={leads} people={people} canWrite={session.can("leads.write")} />
    </div>
  );
}
