"use client";

import { useEffect, type ReactNode } from "react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type Modifier,
} from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Copy, GitBranch, GripVertical, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { Block, DesignSettings, EndingScreen, WelcomeScreen } from "@/lib/form-schema/schema";
import { BLOCK_TYPE_LABELS } from "@/lib/form-schema/schema";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { FONT_CLASS } from "@/features/renderer/fonts";
import { buttonClass, themeStyle } from "@/features/renderer/theme";
import { useEditor, useEditorShallow, useEditorStore } from "./context";
import { BLOCK_ICON, BLOCK_TINT, SCREEN_ICON, SCREEN_TINT } from "./block-meta";
import { AutoTextarea } from "./auto-textarea";
import { AnswerPreview } from "./answer-preview";
import { AddElementMenu } from "./add-element-menu";

/** Arraste apenas no eixo vertical. */
const verticalOnly: Modifier = ({ transform }) => ({ ...transform, x: 0 });

function useUndoToast() {
  const store = useEditorStore();
  return (message: string) =>
    toast(message, { action: { label: "Desfazer", onClick: () => store.getState().undo() }, duration: 5000 });
}

export function Canvas() {
  const store = useEditorStore();
  const blockIds = useEditorShallow((s) => s.doc.schema.blocks.map((b) => b.id));
  const welcome = useEditor((s) => s.doc.schema.welcome);
  const endings = useEditor((s) => s.doc.schema.endings);
  const design = useEditor((s) => s.doc.design);
  const selectedId = useEditor((s) => s.selectedId);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  useEffect(() => {
    if (!selectedId) return;
    document.getElementById(`card-${selectedId}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [selectedId]);

  function onDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (over && active.id !== over.id) store.getState().moveBlock(String(active.id), String(over.id));
  }

  return (
    <div
      className="h-full overflow-y-auto bg-[radial-gradient(circle,color-mix(in_oklch,var(--foreground)_9%,transparent)_1px,transparent_1px)] [background-size:18px_18px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) store.getState().select(null);
      }}
    >
      <div data-form-surface className={`mx-auto flex max-w-2xl flex-col gap-3 px-4 py-8 sm:px-6 ${FONT_CLASS[design.fontFamily]}`} style={themeStyle(design)}>
        {welcome ? <WelcomeCard welcome={welcome} design={design} selected={selectedId === welcome.id} /> : null}

        <DndContext id="canvas" sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd} modifiers={[verticalOnly]}>
          <SortableContext items={blockIds} strategy={verticalListSortingStrategy}>
            {blockIds.map((id, index) => (
              <SortableBlockCard key={id} id={id} index={index} selected={selectedId === id} />
            ))}
          </SortableContext>
        </DndContext>

        {blockIds.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border bg-card/70 px-6 py-12 text-center font-sans text-foreground">
            <p className="text-base font-medium">Comece adicionando uma pergunta</p>
            <p className="mt-1 text-sm text-muted-foreground">Escolha um elemento na lista à esquerda ou use o botão abaixo.</p>
          </div>
        ) : null}

        <div className="flex justify-center py-1 font-sans text-foreground">
          <AddElementMenu />
        </div>

        {endings.map((ending, i) => (
          <EndingCard key={ending.id} ending={ending} index={i} design={design} selected={selectedId === ending.id} />
        ))}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- Cards */

function CardShell({
  id,
  selected,
  label,
  icon,
  toolbar,
  handle,
  children,
  design,
  style,
  innerRef,
  dragging,
}: {
  id: string;
  selected: boolean;
  label: ReactNode;
  icon: ReactNode;
  toolbar?: ReactNode;
  handle?: ReactNode;
  children: ReactNode;
  design: DesignSettings;
  style?: React.CSSProperties;
  innerRef?: (el: HTMLElement | null) => void;
  dragging?: boolean;
}) {
  const store = useEditorStore();
  return (
    <section
      id={`card-${id}`}
      ref={innerRef}
      style={{ ...style, backgroundColor: design.backgroundColor, color: design.questionColor }}
      data-selected={selected}
      data-dragging={dragging}
      aria-label={typeof label === "string" ? label : undefined}
      onMouseDown={() => {
        if (!selected) store.getState().select(id);
      }}
      onFocus={() => {
        if (!selected) store.getState().select(id);
      }}
      className="group/card relative rounded-2xl border border-black/5 shadow-[0_1px_2px_rgba(0,0,0,0.04),0_4px_16px_-8px_rgba(0,0,0,0.12)] ring-2 ring-transparent transition-[box-shadow,ring-color] hover:ring-primary/25 data-[dragging=true]:z-20 data-[dragging=true]:shadow-2xl data-[selected=true]:ring-primary"
    >
      <header className="flex h-10 items-center gap-2 border-b border-black/5 px-2 font-sans text-xs text-slate-500">
        {handle}
        {icon}
        <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
        <div className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover/card:opacity-100 group-data-[selected=true]/card:opacity-100 focus-within:opacity-100">
          {toolbar}
        </div>
      </header>
      <div className="space-y-3 px-5 pt-4 pb-5">{children}</div>
    </section>
  );
}

function ToolButton({ label, onClick, children, destructive }: { label: string; onClick: () => void; children: ReactNode; destructive?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={label}
            className={destructive ? "text-slate-500 hover:bg-red-500/10 hover:text-red-600" : "text-slate-500 hover:bg-black/5 hover:text-slate-900"}
            onClick={(e) => {
              e.stopPropagation();
              onClick();
            }}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function SortableBlockCard({ id, index, selected }: { id: string; index: number; selected: boolean }) {
  const store = useEditorStore();
  const block = useEditor((s) => s.doc.schema.blocks.find((b) => b.id === id)) as Block;
  const design = useEditor((s) => s.doc.design);
  const ruleCount = useEditor((s) => s.doc.schema.logic.filter((r) => r.from === id).length);
  const undoToast = useUndoToast();
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id });

  if (!block) return null;
  const Icon = BLOCK_ICON[block.type];
  const update = (mutate: (b: Block) => void, key: string) => store.getState().updateBlock(id, mutate, key);

  return (
    <CardShell
      id={id}
      selected={selected}
      design={design}
      innerRef={setNodeRef}
      dragging={isDragging}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      label={`${index + 1}. ${BLOCK_TYPE_LABELS[block.type]}`}
      handle={
        <button
          ref={setActivatorNodeRef}
          type="button"
          aria-label={`Arrastar pergunta ${index + 1}`}
          className="flex size-6 cursor-grab touch-none items-center justify-center rounded-md text-slate-400 hover:bg-black/5 hover:text-slate-700 active:cursor-grabbing"
          {...attributes}
          {...listeners}
        >
          <GripVertical className="size-4" />
        </button>
      }
      icon={
        <span className={`flex size-6 items-center justify-center rounded-md ${BLOCK_TINT[block.type]}`}>
          <Icon className="size-3.5" />
        </span>
      }
      toolbar={
        <>
          {ruleCount > 0 ? (
            <ToolButton label={`${ruleCount} regra(s) de lógica`} onClick={() => store.getState().select(id, "logic")}>
              <GitBranch className="text-primary" />
            </ToolButton>
          ) : null}
          <ToolButton label="Duplicar" onClick={() => store.getState().duplicateBlock(id)}>
            <Copy />
          </ToolButton>
          <ToolButton
            label="Excluir"
            destructive
            onClick={() => {
              store.getState().removeBlock(id);
              undoToast("Pergunta excluída");
            }}
          >
            <Trash2 />
          </ToolButton>
        </>
      }
    >
      {ruleCount > 0 ? (
        <span className="absolute top-2.5 right-28 hidden items-center gap-1 rounded-full bg-primary px-2 py-0.5 font-sans text-[10px] font-medium text-primary-foreground group-hover/card:hidden sm:flex">
          <GitBranch className="size-3" /> lógica
        </span>
      ) : null}
      {block.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={block.imageUrl} alt="" className="max-h-40 rounded-[var(--fr-radius)] object-cover" />
      ) : null}
      <div className="flex gap-2">
        {design.showQuestionNumbers && block.type !== "statement" ? (
          <span className="mt-1 shrink-0 text-sm font-medium text-[var(--fr-answer)]">{index + 1}→</span>
        ) : null}
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-start gap-1">
            <AutoTextarea
              aria-label={`Título da pergunta ${index + 1}`}
              value={block.title}
              placeholder="Escreva sua pergunta…"
              className="text-lg leading-snug font-medium"
              onChange={(e) => update((b) => void (b.title = e.target.value), "title")}
            />
            {block.required && block.type !== "statement" ? <span className="text-lg text-[var(--fr-answer)]">*</span> : null}
          </div>
          <AutoTextarea
            aria-label={`Descrição da pergunta ${index + 1}`}
            value={block.description ?? ""}
            placeholder="Descrição (opcional)"
            className="text-sm opacity-70"
            onChange={(e) => update((b) => void (b.description = e.target.value || undefined), "description")}
          />
        </div>
      </div>
      <div className={design.showQuestionNumbers && block.type !== "statement" ? "pl-7" : ""}>
        <AnswerPreview block={block} />
      </div>
    </CardShell>
  );
}

function WelcomeCard({ welcome, design, selected }: { welcome: WelcomeScreen; design: DesignSettings; selected: boolean }) {
  const store = useEditorStore();
  const undoToast = useUndoToast();
  const Icon = SCREEN_ICON.welcome;
  return (
    <CardShell
      id={welcome.id}
      selected={selected}
      design={design}
      label="Boas-vindas"
      icon={
        <span className={`ml-1 flex size-6 items-center justify-center rounded-md ${SCREEN_TINT}`}>
          <Icon className="size-3.5" />
        </span>
      }
      toolbar={
        <ToolButton
          label="Remover boas-vindas"
          destructive
          onClick={() => {
            store.getState().removeWelcome();
            undoToast("Tela de boas-vindas removida");
          }}
        >
          <Trash2 />
        </ToolButton>
      }
    >
      <ScreenBody
        imageUrl={welcome.imageUrl}
        title={welcome.title}
        description={welcome.description}
        onTitle={(v) => store.getState().updateWelcome({ title: v }, "title")}
        onDescription={(v) => store.getState().updateWelcome({ description: v || undefined }, "description")}
        titleLabel="Título das boas-vindas"
      />
      <span className={`${buttonClass(design.buttonStyle)} pointer-events-none h-9 text-sm`}>{welcome.buttonLabel || "Começar"}</span>
    </CardShell>
  );
}

function EndingCard({ ending, index, design, selected }: { ending: EndingScreen; index: number; design: DesignSettings; selected: boolean }) {
  const store = useEditorStore();
  const undoToast = useUndoToast();
  const Icon = SCREEN_ICON.ending;
  return (
    <CardShell
      id={ending.id}
      selected={selected}
      design={design}
      label={`Encerramento ${index + 1}${index === 0 ? " · padrão" : ""}`}
      icon={
        <span className={`ml-1 flex size-6 items-center justify-center rounded-md ${SCREEN_TINT}`}>
          <Icon className="size-3.5" />
        </span>
      }
      toolbar={
        <>
          <ToolButton label="Duplicar" onClick={() => store.getState().duplicateEnding(ending.id)}>
            <Copy />
          </ToolButton>
          <ToolButton
            label="Excluir"
            destructive
            onClick={() => {
              store.getState().removeEnding(ending.id);
              undoToast("Encerramento excluído");
            }}
          >
            <Trash2 />
          </ToolButton>
        </>
      }
    >
      <ScreenBody
        imageUrl={ending.imageUrl}
        title={ending.title}
        description={ending.description}
        onTitle={(v) => store.getState().updateEnding(ending.id, { title: v }, "title")}
        onDescription={(v) => store.getState().updateEnding(ending.id, { description: v || undefined }, "description")}
        titleLabel={`Título do encerramento ${index + 1}`}
      />
      {ending.redirectUrl ? <p className="font-sans text-xs opacity-60">Redireciona para {ending.redirectUrl}</p> : null}
    </CardShell>
  );
}

function ScreenBody({
  imageUrl,
  title,
  description,
  onTitle,
  onDescription,
  titleLabel,
}: {
  imageUrl?: string | null;
  title: string;
  description?: string;
  onTitle: (v: string) => void;
  onDescription: (v: string) => void;
  titleLabel: string;
}) {
  return (
    <>
      {imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={imageUrl} alt="" className="max-h-40 rounded-[var(--fr-radius)] object-cover" />
      ) : null}
      <AutoTextarea aria-label={titleLabel} value={title} placeholder="Título" className="text-xl leading-snug font-semibold" onChange={(e) => onTitle(e.target.value)} />
      <AutoTextarea aria-label={`${titleLabel} — descrição`} value={description ?? ""} placeholder="Descrição (opcional)" className="text-sm opacity-70" onChange={(e) => onDescription(e.target.value)} />
    </>
  );
}
