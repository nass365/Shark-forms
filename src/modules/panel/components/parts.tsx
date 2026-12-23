import type { ReactNode } from "react";
import Link from "next/link";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

export function Section({ title, description, href, linkLabel, children, className }: { title: string; description?: string; href?: string; linkLabel?: string; children: ReactNode; className?: string }) {
  return (
    <section className={cn("min-w-0 space-y-4", className)}>
      <div className="flex items-baseline justify-between gap-4">
        <div className="space-y-1">
          <h2 className="font-heading text-lg font-semibold tracking-tight">{title}</h2>
          {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
        </div>
        {href ? <Link href={href} className="shrink-0 text-sm font-medium text-primary underline-offset-4 hover:underline">{linkLabel}</Link> : null}
      </div>
      {children}
    </section>
  );
}

/** Lista de rótulo e número, um por linha. */
export function Tally({ items }: { items: { label: string; value: string | number; href?: string }[] }) {
  return (
    <dl className="divide-y text-sm">
      {items.map((i) => (
        <div key={i.label} className="flex items-baseline justify-between gap-4 py-2.5">
          <dt className="text-muted-foreground">{i.href ? <Link href={i.href} className="underline-offset-4 hover:text-foreground hover:underline">{i.label}</Link> : i.label}</dt>
          <dd className="font-semibold whitespace-nowrap tabular-nums">{typeof i.value === "number" ? formatNumber(i.value) : i.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Nothing({ children }: { children: ReactNode }) {
  return <p className="rounded-xl border border-dashed px-5 py-8 text-center text-sm text-muted-foreground">{children}</p>;
}
