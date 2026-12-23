import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Skeleton } from "@/components/ui/skeleton";
import { SlotPicker } from "@/modules/prospecting/components/controls";
import { bookingOptions, prospectFromToken } from "@/modules/prospecting/run";
import { slotLabel } from "@/modules/prospecting/schedule";

export const metadata: Metadata = { title: "Agendar conversa", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function BookingPage(props: { params: Promise<{ token: string }> }) {
  return <main className="mx-auto min-h-svh max-w-xl px-5 py-12"><Suspense fallback={<Skeleton className="h-96 rounded-xl" />}><Booking {...props} /></Suspense></main>;
}

const day = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "long", day: "numeric", month: "long" });
const hour = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });

async function Booking({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const id = prospectFromToken(decodeURIComponent(token));
  const options = id ? await bookingOptions(id) : null;
  if (!options) notFound();
  const days = [...Map.groupBy(options.slots.slice(0, 120), (at) => day.format(at))].slice(0, 5).map(([label, slots]) => ({ label, slots: slots.map((at) => ({ at, label: hour.format(at), full: slotLabel(at) })) }));
  return (
    <div className="space-y-8">
      <div className="space-y-2"><h1 className="font-heading text-2xl font-semibold tracking-tight">Conversa com a {options.sender}</h1><p className="text-muted-foreground">{options.name}, escolha um horário. São {options.minutes} minutos, sem compromisso. Horário de Brasília.</p></div>
      {days.length ? <SlotPicker token={token} days={days} /> : <p>Não há horários livres nos próximos dias. Responda à mensagem que você recebeu para combinarmos.</p>}
    </div>
  );
}
