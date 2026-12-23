"use client";

import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { formatDateOnly, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Bucket, Series } from "../metrics";

/** Altura da maior barra. Acima e abaixo da linha usam a mesma escala. */
const FULL = 112;
const label = (b: Bucket) => (b.from === b.to ? formatDateOnly(b.from) : `${formatDateOnly(b.from)} a ${formatDateOnly(b.to)}`);
const height = (n: number, max: number) => (n > 0 ? Math.max((n / max) * FULL, 2) : 0);

/** Leads acima da linha d'água, qualificados abaixo. A linha é a base das duas séries. */
export function WaterChart({ series: { unit, buckets } }: { series: Series }) {
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(...buckets.map((b) => b.leads), 1);
  const deepest = Math.max(...buckets.map((b) => b.qualified));
  const peak = buckets.findIndex((b) => b.leads === max);
  const current = active === null ? null : buckets[active];
  const center = (i: number) => ((i + 0.5) / buckets.length) * 100;

  const point = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    setActive(Math.min(buckets.length - 1, Math.max(0, Math.floor(((e.clientX - box.left) / box.width) * buckets.length))));
  };
  const move = (e: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    setActive((i) => Math.min(buckets.length - 1, Math.max(0, (i ?? (step > 0 ? -1 : buckets.length)) + step)));
  };

  return (
    <div
      role="group" tabIndex={0} aria-label={`Leads e qualificados por ${unit}. Use as setas para percorrer.`}
      className="relative cursor-crosshair touch-pan-y outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      onPointerMove={point} onPointerDown={point} onPointerLeave={() => setActive(null)} onBlur={() => setActive(null)} onKeyDown={move}
    >
      <div className="relative flex items-end pt-7" style={{ height: FULL + 28 }}>
        {buckets.map((b, i) => (
          <div key={b.from} className="flex flex-1 justify-center px-px">
            <div className={cn("animate-surface w-full max-w-6 origin-bottom rounded-t bg-primary transition-opacity", active !== null && active !== i && "opacity-35")} style={{ height: height(b.leads, max) }} />
          </div>
        ))}
        {active === null ? <span className="absolute -translate-x-1/2 text-xs font-medium tabular-nums" style={{ left: `clamp(1rem, ${center(peak)}%, calc(100% - 1rem))`, bottom: FULL + 4 }}>{formatNumber(max)}</span> : null}
      </div>
      <Waterline />
      <div className="flex items-start bg-abyss" style={{ height: Math.max(height(deepest, max), 8) + 12 }}>
        {buckets.map((b, i) => (
          <div key={b.from} className="flex flex-1 justify-center px-px">
            <div className={cn("animate-surface w-full max-w-6 origin-top rounded-b bg-chart-2 transition-opacity", active !== null && active !== i && "opacity-35")} style={{ height: height(b.qualified, max) }} />
          </div>
        ))}
      </div>
      <div aria-live="polite">
        {current ? (
          <div className="pointer-events-none absolute top-0 z-10 w-44 -translate-x-1/2 rounded-lg border bg-popover px-3 py-2 text-xs shadow-md" style={{ left: `clamp(5.5rem, ${center(active!)}%, calc(100% - 5.5rem))` }}>
            <p className="text-muted-foreground">{label(current)}</p>
            <p className="mt-1 flex items-center gap-2"><span className="size-2 rounded-full bg-primary" aria-hidden />Leads<span className="ml-auto font-semibold tabular-nums">{formatNumber(current.leads)}</span></p>
            <p className="flex items-center gap-2"><span className="size-2 rounded-full bg-chart-2" aria-hidden />Qualificados<span className="ml-auto font-semibold tabular-nums">{formatNumber(current.qualified)}</span></p>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** A linha do símbolo da marca, com a ponta coral. */
export function Waterline() {
  return <div aria-hidden className="flex h-[3px] bg-primary"><span className="ml-auto w-12 bg-bite" /></div>;
}
