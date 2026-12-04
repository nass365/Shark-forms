"use client";

import { useState } from "react";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Plus, X } from "lucide-react";
import type { Choice } from "@/lib/form-schema/schema";
import { newChoice } from "@/lib/form-schema/factory";
import { Button } from "@/components/ui/button";

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/**
 * Lista editável de alternativas: renomear, reordenar (arrastar ou teclado),
 * excluir, Enter cria a próxima e colar várias linhas cria várias alternativas.
 */
export function ChoicesEditor({
  choices,
  onChange,
  max = 100,
}: {
  choices: Choice[];
  onChange: (choices: Choice[], coalesceKey?: string) => void;
  max?: number;
}) {
  const [focusId, setFocusId] = useState<string | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  function insertAfter(index: number, labels: string[] = [""]) {
    const room = max - choices.length;
    const created = labels.slice(0, Math.max(0, room)).map((l) => newChoice(l));
    if (created.length === 0) return;
    const next = [...choices];
    next.splice(index + 1, 0, ...created);
    onChange(next);
    setFocusId(created[created.length - 1].id);
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const from = choices.findIndex((c) => c.id === active.id);
    const to = choices.findIndex((c) => c.id === over.id);
    onChange(arrayMove(choices, from, to));
  }

  return (
    <div className="space-y-1.5">
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={choices.map((c) => c.id)} strategy={verticalListSortingStrategy}>
          {choices.map((choice, index) => (
            <ChoiceRow
              key={choice.id}
              choice={choice}
              index={index}
              autoFocus={focusId === choice.id}
              canRemove={choices.length > 1}
              onLabel={(label) => onChange(choices.map((c) => (c.id === choice.id ? { ...c, label } : c)), `choice:${choice.id}`)}
              onRemove={() => {
                onChange(choices.filter((c) => c.id !== choice.id));
                setFocusId(choices[index - 1]?.id ?? choices[index + 1]?.id ?? null);
              }}
              onEnter={() => insertAfter(index)}
              onPasteLines={(lines) => {
                // Primeira linha substitui o texto atual; as demais viram novas alternativas.
                const [first, ...rest] = lines;
                const updated = choices.map((c) => (c.id === choice.id ? { ...c, label: first } : c));
                const created = rest.slice(0, Math.max(0, max - choices.length)).map((l) => newChoice(l));
                updated.splice(index + 1, 0, ...created);
                onChange(updated);
                if (created.length) setFocusId(created[created.length - 1].id);
              }}
            />
          ))}
        </SortableContext>
      </DndContext>
      <Button
        variant="ghost"
        size="sm"
        className="w-full justify-start text-muted-foreground"
        disabled={choices.length >= max}
        onClick={() => insertAfter(choices.length - 1)}
      >
        <Plus /> Adicionar alternativa
      </Button>
      <p className="text-[11px] text-muted-foreground">Dica: cole uma lista (uma por linha) para criar várias de uma vez.</p>
    </div>
  );
}

function ChoiceRow({
  choice,
  index,
  autoFocus,
  canRemove,
  onLabel,
  onRemove,
  onEnter,
  onPasteLines,
}: {
  choice: Choice;
  index: number;
  autoFocus: boolean;
  canRemove: boolean;
  onLabel: (label: string) => void;
  onRemove: () => void;
  onEnter: () => void;
  onPasteLines: (lines: string[]) => void;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: choice.id });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      data-dragging={isDragging}
      className="group flex items-center gap-1 rounded-lg border bg-background pr-1 focus-within:border-ring data-[dragging=true]:z-10 data-[dragging=true]:shadow-lg"
    >
      <button
        ref={setActivatorNodeRef}
        type="button"
        aria-label={`Reordenar alternativa ${index + 1}`}
        className="flex h-8 w-6 cursor-grab touch-none items-center justify-center text-muted-foreground/60 hover:text-foreground"
        {...attributes}
        {...listeners}
      >
        <GripVertical className="size-3.5" />
      </button>
      <span className="flex size-5 shrink-0 items-center justify-center rounded bg-muted text-[10px] font-semibold text-muted-foreground">
        {LETTERS[index] ?? "•"}
      </span>
      <input
        aria-label={`Alternativa ${index + 1}`}
        autoFocus={autoFocus}
        value={choice.label}
        placeholder={`Opção ${index + 1}`}
        maxLength={500}
        className="h-8 min-w-0 flex-1 bg-transparent px-1.5 text-sm outline-none placeholder:text-muted-foreground/60"
        onChange={(e) => onLabel(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onEnter();
          } else if (e.key === "Backspace" && choice.label === "" && canRemove) {
            e.preventDefault();
            onRemove();
          }
        }}
        onPaste={(e) => {
          const lines = e.clipboardData
            .getData("text")
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean);
          if (lines.length > 1) {
            e.preventDefault();
            onPasteLines(lines);
          }
        }}
      />
      <Button variant="ghost" size="icon-xs" aria-label={`Excluir alternativa ${index + 1}`} disabled={!canRemove} onClick={onRemove} className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100">
        <X />
      </Button>
    </div>
  );
}
