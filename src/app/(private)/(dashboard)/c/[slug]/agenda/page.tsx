import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { CalendarDays } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { requireClient } from "@/lib/auth";
import { formatDateOnly, formatDateTime, todayInAppZone } from "@/lib/format";
import { AppointmentStatusSelect } from "@/modules/crm/components/lead-panels";
import { listAppointments, listPeople, type AppointmentItem } from "@/modules/crm/data";
import { APPOINTMENT_LABELS } from "@/modules/crm/model";

export const metadata: Metadata = { title: "Agenda" };
type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function AgendaPage(props: Props) {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-xl" />}>
      <Agenda {...props} />
    </Suspense>
  );
}

async function Agenda({ params, searchParams }: Props) {
  const session = await requireClient((await params).slug);
  const view = (await searchParams).view === "past" ? "past" : "next";
  const [items, people] = await Promise.all([listAppointments(session, view), listPeople(session)]);
  const { client } = session;
  const owner = new Map(people.map((p) => [p.user_id, p.full_name]));
  const today = todayInAppZone();
  const days = new Map<string, AppointmentItem[]>();
  for (const item of items) {
    const day = todayInAppZone(new Date(item.starts_at));
    days.set(day, [...(days.get(day) ?? []), item]);
  }

  return (
    <div className="space-y-6">
      <div className="flex gap-1" role="group" aria-label="Período da agenda">
        {([["next", "Próximos"], ["past", "Anteriores"]] as const).map(([value, label]) => (
          <Button key={value} variant={view === value ? "secondary" : "ghost"} nativeButton={false} aria-current={view === value ? "page" : undefined} render={<Link href={`/c/${client.slug}/agenda${value === "past" ? "?view=past" : ""}`} />}>{label}</Button>
        ))}
      </div>
      {items.length === 0 ? (
        <Empty className="border border-dashed bg-card py-16">
          <EmptyHeader><EmptyMedia variant="icon"><CalendarDays /></EmptyMedia><EmptyTitle>Agenda livre</EmptyTitle><EmptyDescription>Para agendar, abra um cadastro e use o botão Agendar.</EmptyDescription></EmptyHeader>
        </Empty>
      ) : (
        [...days].map(([day, list]) => (
          <section key={day} className="space-y-2">
            <h2 className="text-sm font-semibold">{day === today ? "Hoje" : formatDateOnly(day)}</h2>
            <Card className="gap-0 divide-y py-0">
              {list.map((a) => (
                <div key={a.id} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:gap-4">
                  <p className="w-24 shrink-0 text-sm font-medium tabular-nums">{formatDateTime(a.starts_at).split(" às ")[1]} <span className="text-xs font-normal text-muted-foreground">{a.duration_minutes} min</span></p>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{a.title}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      <Link className="text-primary hover:underline" href={`/c/${client.slug}/leads/${a.lead_id}`}>{a.lead?.name ?? "Cadastro"}</Link>
                      {a.owner_id && owner.get(a.owner_id) ? `, com ${owner.get(a.owner_id)}` : ""}{a.location ? `, ${a.location}` : ""}
                    </p>
                  </div>
                  {session.can("leads.write") ? <AppointmentStatusSelect clientId={client.clientId} id={a.id} status={a.status} /> : <span className="text-sm">{APPOINTMENT_LABELS[a.status]}</span>}
                </div>
              ))}
            </Card>
          </section>
        ))
      )}
    </div>
  );
}
