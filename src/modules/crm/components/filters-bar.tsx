"use client";

import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Search, X } from "lucide-react";
import { PERIODS } from "@/lib/responses/filters";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { OptionSelect, type Option } from "@/modules/core/components/form-kit";
import type { FilterOptions, Person, Stage } from "../data";
import { hasLeadFilters, type LeadFilters } from "../filters";
import { SOURCE_LABELS } from "../model";

const ALL = "all";

function useFilterUrl() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const update = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (!v || v === ALL) next.delete(k);
      else next.set(k, v);
    }
    next.delete("page");
    router.push(next.size ? `${pathname}?${next}` : pathname);
  };
  return { update, reset: () => router.push(pathname) };
}

export function PeriodFilter({ filters }: { filters: Pick<LeadFilters, "period" | "from" | "to"> }) {
  const { update } = useFilterUrl();
  const custom = filters.period === "custom";
  return (
    <>
      <OptionSelect label="Período" className="w-full sm:w-44" value={filters.period} items={PERIODS.map((p) => ({ value: p.value, label: p.label }))} onChange={(v) => update({ period: v, from: null, to: null })} />
      {custom ? (
        <form
          key={`${filters.from}|${filters.to}`}
          className="col-span-2 flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            update({ period: "custom", from: String(data.get("from") ?? ""), to: String(data.get("to") ?? "") });
          }}
        >
          <Input type="date" name="from" aria-label="De" defaultValue={filters.from} className="w-38" />
          <Input type="date" name="to" aria-label="Até" defaultValue={filters.to} className="w-38" />
          <Button type="submit" variant="outline">Aplicar</Button>
        </form>
      ) : null}
    </>
  );
}

export function FiltersBar({ filters, options, people, stages }: { filters: LeadFilters; options: FilterOptions; people: Person[]; /** Só na lista: no funil as etapas já são as colunas. */ stages?: Stage[] }) {
  const { update, reset } = useFilterUrl();
  const [q, setQ] = useState(filters.q ?? "");
  const withAll = (label: string, items: Option[]) => [{ value: ALL, label }, ...items];

  return (
    <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
      <form role="search" className="relative col-span-2 sm:w-64" onSubmit={(e) => { e.preventDefault(); update({ q: q.trim() || null }); }}>
        <Search className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted-foreground" />
        <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome, telefone, e-mail" aria-label="Pesquisar" className="pl-8" enterKeyHint="search" />
      </form>
      {stages ? <OptionSelect label="Etapa" className="w-full sm:w-44" value={filters.stageId ?? ALL} items={withAll("Etapas", stages.map((s) => ({ value: s.id, label: s.name })))} onChange={(v) => update({ stage: v })} /> : null}
      <OptionSelect label="Responsável" className="w-full sm:w-44" value={filters.ownerId ?? ALL} items={withAll("Responsáveis", [{ value: "none", label: "Sem responsável" }, ...people.map((p) => ({ value: p.user_id, label: p.full_name }))])} onChange={(v) => update({ owner: v })} />
      <OptionSelect label="Origem" className="w-full sm:w-40" value={filters.source ?? ALL} items={withAll("Origens", Object.entries(SOURCE_LABELS).map(([value, label]) => ({ value, label })))} onChange={(v) => update({ source: v })} />
      {options.campaigns.length ? <OptionSelect label="Campanha" className="w-full sm:w-44" value={filters.campaign ?? ALL} items={withAll("Campanhas", options.campaigns.map((c) => ({ value: c, label: c })))} onChange={(v) => update({ campaign: v })} /> : null}
      {options.forms.length ? <OptionSelect label="Formulário" className="w-full sm:w-44" value={filters.formId ?? ALL} items={withAll("Formulários", options.forms.map((f) => ({ value: f.id, label: f.title })))} onChange={(v) => update({ form: v })} /> : null}
      <PeriodFilter filters={filters} />
      {hasLeadFilters(filters) ? <Button variant="ghost" onClick={() => { setQ(""); reset(); }}><X /> Limpar</Button> : null}
    </div>
  );
}
