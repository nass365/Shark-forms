"use client";

import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CalendarRange, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { plural } from "@/lib/format";
import { PERIODS, filtersToSearch, type ResponseFilters } from "@/lib/responses/filters";

const STATUS_ITEMS = [
  { value: "all", label: "Todos os status" },
  { value: "completed", label: "Concluídas" },
  { value: "in_progress", label: "Parciais" },
];

const PERIOD_ITEMS = PERIODS.map((p) => ({ value: p.value, label: p.label }));

function FilterSelect({
  items,
  value,
  onChange,
  label,
  className,
}: {
  items: { value: string; label: string }[];
  value: string;
  onChange: (v: string) => void;
  label: string;
  className: string;
}) {
  return (
    <Select items={items} value={value} onValueChange={(v) => onChange((v as string | null) ?? "all")}>
      <SelectTrigger className={className} aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function ResponsesFilters({
  forms,
  filters,
  total,
}: {
  forms: { id: string; title: string }[];
  filters: ResponseFilters;
  total: number;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [from, setFrom] = useState(filters.period === "custom" ? (filters.from ?? "") : "");
  const [to, setTo] = useState(filters.period === "custom" ? (filters.to ?? "") : "");

  const formItems = [{ value: "all", label: "Todos os formulários" }, ...forms.map((f) => ({ value: f.id, label: f.title }))];

  function update(patch: Record<string, string | null>) {
    const next = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(patch)) {
      if (!value || value === "all") next.delete(key);
      else next.set(key, value);
    }
    next.delete("page");
    const qs = next.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname);
  }

  const exportQuery = filtersToSearch(filters);
  const exportHref = `/responses/export${exportQuery ? `?${exportQuery}` : ""}`;

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <FilterSelect
            items={formItems}
            value={filters.formId ?? "all"}
            onChange={(v) => update({ form: v })}
            label="Filtrar por formulário"
            className="w-full sm:w-64"
          />
          <FilterSelect
            items={STATUS_ITEMS}
            value={filters.status ?? "all"}
            onChange={(v) => update({ status: v })}
            label="Filtrar por status"
            className="w-full sm:w-44"
          />
          <FilterSelect
            items={PERIOD_ITEMS}
            value={filters.period}
            onChange={(v) => update(v === "custom" ? { period: v, from: from || null, to: to || null } : { period: v, from: null, to: null })}
            label="Filtrar por período"
            className="w-full sm:w-48"
          />
        </div>
        <div className="flex items-center justify-between gap-3 lg:justify-end">
          <p className="text-sm text-muted-foreground">{plural(total, "resposta", "respostas")}</p>
          <Button variant="outline" size="sm" nativeButton={false} disabled={total === 0} render={<a href={exportHref} download />}>
            <Download /> Exportar CSV
          </Button>
        </div>
      </div>

      {filters.period === "custom" ? (
        <form
          className="flex flex-col gap-2 rounded-lg border bg-card p-3 sm:flex-row sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            update({ period: "custom", from: from || null, to: to || null });
          }}
        >
          <CalendarRange className="hidden size-4 text-muted-foreground sm:mb-2.5 sm:block" />
          <label className="grid gap-1 text-xs text-muted-foreground">
            De
            <Input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className="w-full sm:w-44" />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            Até
            <Input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className="w-full sm:w-44" />
          </label>
          <Button type="submit" size="sm" className="sm:mb-0.5">
            Aplicar
          </Button>
          {filters.from || filters.to ? (
            <p className="text-xs text-muted-foreground sm:mb-2 sm:ml-2">Horário de Brasília. As duas datas entram no período.</p>
          ) : null}
        </form>
      ) : null}
    </div>
  );
}
