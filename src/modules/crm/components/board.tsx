"use client";

import { useOptimistic, useState, useTransition } from "react";
import Link from "next/link";
import { DndContext, DragOverlay, MouseSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { ArrowRightLeft, Building2, Phone, UserRound } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { formatNumber, formatRelative } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { moveLead } from "../actions";
import type { LeadItem, Person, Stage } from "../data";
import { formatMoney, formatPhone, SOURCE_LABELS } from "../model";
import { LostDialog } from "./move-lead";

type Move = { leadId: string; stageId: string };
const DOT = { open: "bg-primary", won: "bg-success", lost: "bg-muted-foreground" } as const;

export function Board({ client, stages, leads, people, canWrite }: { client: { id: string; slug: string }; stages: Stage[]; leads: LeadItem[]; people: Person[]; canWrite: boolean }) {
  const [optimistic, applyMove] = useOptimistic(leads, (current, move: Move) => current.map((l) => (l.id === move.leadId ? { ...l, stage_id: move.stageId } : l)));
  const [pending, startTransition] = useTransition();
  const [dragging, setDragging] = useState<string | null>(null);
  const [losing, setLosing] = useState<Move | null>(null);
  // Distância mínima no mouse e toque longo no celular: clicar e rolar continuam funcionando.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
  );
  const names = new Map(people.map((p) => [p.user_id, p.full_name]));
  const active = optimistic.find((l) => l.id === dragging);

  function commit(move: Move, lostReason?: string) {
    startTransition(async () => {
      applyMove(move);
      const result = await moveLead(client.id, move.leadId, { stageId: move.stageId, lostReason });
      if (!result.ok) toast.error(result.error);
      setLosing(null);
    });
  }

  function request(move: Move) {
    if (optimistic.find((l) => l.id === move.leadId)?.stage_id === move.stageId) return;
    if (stages.find((s) => s.id === move.stageId)?.kind === "lost") setLosing(move);
    else commit(move);
  }

  function onDragEnd({ active: from, over }: DragEndEvent) {
    setDragging(null);
    if (over) request({ leadId: String(from.id), stageId: String(over.id) });
  }

  return (
    <DndContext id="crm-board" sensors={sensors} onDragStart={(e) => setDragging(String(e.active.id))} onDragCancel={() => setDragging(null)} onDragEnd={onDragEnd}>
      <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-4 sm:-mx-8 sm:px-8" role="region" aria-label="Funil" tabIndex={0}>
        {stages.map((stage) => {
          const items = optimistic.filter((l) => l.stage_id === stage.id);
          return (
            <Column key={stage.id} stage={stage} items={items}>
              {items.map((lead) => (
                <LeadCard key={lead.id} lead={lead} slug={client.slug} owner={lead.owner_id ? names.get(lead.owner_id) : undefined} stages={stages} canWrite={canWrite} ghost={lead.id === dragging} onMove={(stageId) => request({ leadId: lead.id, stageId })} />
              ))}
            </Column>
          );
        })}
      </div>
      <DragOverlay>{active ? <div className="rotate-2 rounded-lg border bg-card p-3 text-sm font-medium shadow-lg">{active.name}</div> : null}</DragOverlay>
      <LostDialog open={losing !== null} name={optimistic.find((l) => l.id === losing?.leadId)?.name ?? ""} pending={pending} onCancel={() => setLosing(null)} onConfirm={(reason) => losing && commit(losing, reason)} />
    </DndContext>
  );
}

function Column({ stage, items, children }: { stage: Stage; items: LeadItem[]; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: stage.id });
  const value = items.reduce((sum, l) => sum + (l.value_cents ?? 0), 0);
  return (
    <section ref={setNodeRef} aria-label={stage.name} className={cn("flex w-68 shrink-0 flex-col rounded-xl bg-muted/60 p-2 transition-colors", isOver && "bg-accent ring-2 ring-ring/40")}>
      <header className="flex items-center gap-2 px-1.5 pt-1 pb-2">
        <span className={cn("size-2 shrink-0 rounded-full", DOT[stage.kind])} aria-hidden />
        <h2 className="truncate text-sm font-semibold">{stage.name}</h2>
        <span className="text-xs text-muted-foreground tabular-nums">{formatNumber(items.length)}</span>
        {value > 0 ? <span className="ml-auto text-xs text-muted-foreground tabular-nums">{formatMoney(value)}</span> : null}
      </header>
      <div className="flex max-h-[65dvh] min-h-24 flex-1 flex-col gap-2 overflow-y-auto">
        {items.length === 0 ? <p className="m-auto px-4 py-6 text-center text-xs text-muted-foreground">Nenhum cadastro nesta etapa</p> : children}
      </div>
    </section>
  );
}

function LeadCard({ lead, slug, owner, stages, canWrite, ghost, onMove }: { lead: LeadItem; slug: string; owner?: string; stages: Stage[]; canWrite: boolean; ghost: boolean; onMove: (stageId: string) => void }) {
  // Só os eventos de ponteiro: pelo teclado, mover é pelo menu do cartão.
  const { setNodeRef, listeners } = useDraggable({ id: lead.id, disabled: !canWrite });
  return (
    <article ref={setNodeRef} {...listeners} className={cn("space-y-2 rounded-lg border bg-card p-3 text-sm shadow-xs", canWrite && "cursor-grab select-none", ghost && "opacity-40")}>
      <div className="flex items-start gap-1">
        <Link href={`/c/${slug}/leads/${lead.id}`} draggable={false} className="min-w-0 flex-1 font-medium break-words hover:text-primary hover:underline">
          {lead.name}
        </Link>
        {canWrite ? (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="icon-xs" aria-label={`Mover ${lead.name}`} onMouseDown={(e) => e.stopPropagation()} onTouchStart={(e) => e.stopPropagation()} />}>
              <ArrowRightLeft />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              {stages.filter((s) => s.id !== lead.stage_id).map((s) => (
                <DropdownMenuItem key={s.id} onClick={() => onMove(s.id)}>{s.name}</DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
      <div className="space-y-1 text-xs text-muted-foreground">
        {lead.company ? <p className="flex items-center gap-1.5"><Building2 className="size-3 shrink-0" /><span className="truncate">{lead.company}</span></p> : null}
        {lead.phone ? <p className="flex items-center gap-1.5 tabular-nums"><Phone className="size-3 shrink-0" />{formatPhone(lead.phone)}</p> : null}
        {owner ? <p className="flex items-center gap-1.5"><UserRound className="size-3 shrink-0" /><span className="truncate">{owner}</span></p> : null}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge variant="secondary" className="max-w-full"><span className="truncate">{lead.campaign ?? lead.form_title ?? SOURCE_LABELS[lead.source]}</span></Badge>
        {lead.value_cents ? <span className="text-xs font-medium tabular-nums">{formatMoney(lead.value_cents)}</span> : null}
        <span className="ml-auto text-xs text-muted-foreground" suppressHydrationWarning title="Tempo nesta etapa">{formatRelative(lead.stage_changed_at)}</span>
      </div>
    </article>
  );
}
