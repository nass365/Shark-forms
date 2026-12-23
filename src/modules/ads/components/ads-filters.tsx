"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { OptionSelect, type Option } from "@/modules/core/components/form-kit";
import { ADS_PERIODS, type AdsFilters } from "../filters";

export function AdsFiltersBar({ filters, accounts, accountId, range }: { filters: AdsFilters; accounts: Option[]; accountId: string; range: { since: string; until: string } | null }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const update = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) if (v) next.set(k, v); else next.delete(k);
    router.push(`${pathname}?${next}`);
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      {accounts.length > 1 ? <OptionSelect label="Conta de anúncios" className="w-full sm:w-64" value={accountId} items={accounts} onChange={(v) => update({ account: v, campaign: null, adset: null })} /> : null}
      <OptionSelect label="Período" className="w-full sm:w-44" value={filters.period} items={ADS_PERIODS.map((p) => ({ value: p.value, label: p.label }))} onChange={(v) => update({ period: v, from: null, to: null })} />
      {filters.period === "custom" ? (
        <form
          key={`${range?.since}|${range?.until}`}
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            update({ from: String(data.get("from") ?? ""), to: String(data.get("to") ?? "") });
          }}
        >
          <Input type="date" name="from" aria-label="De" defaultValue={filters.from ?? range?.since} className="w-38" />
          <Input type="date" name="to" aria-label="Até" defaultValue={filters.to ?? range?.until} className="w-38" />
          <Button type="submit" variant="outline">Aplicar</Button>
        </form>
      ) : null}
    </div>
  );
}
