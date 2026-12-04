"use client";

import { Calendar, ChevronDown, Heart, Star, Upload } from "lucide-react";
import type { Block } from "@/lib/form-schema/schema";
import { FILE_CATEGORY_LABELS } from "@/lib/form-schema/files";

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

const chip =
  "flex items-center gap-2 rounded-[calc(var(--fr-radius)*0.8)] border border-[color-mix(in_oklab,var(--fr-answer)_40%,transparent)] bg-[color-mix(in_oklab,var(--fr-answer)_7%,transparent)] px-2.5 py-1.5 text-sm text-[var(--fr-answer)]";
const line =
  "border-b border-[color-mix(in_oklab,var(--fr-answer)_40%,transparent)] pb-1.5 text-base text-[color-mix(in_oklab,var(--fr-answer)_50%,transparent)]";

/** Representação estática da resposta, usada nos cards do canvas. */
export function AnswerPreview({ block }: { block: Block }) {
  switch (block.type) {
    case "multiple_choice":
    case "checkboxes": {
      const choices = block.properties.choices;
      return (
        <div className="flex max-w-sm flex-col gap-1.5">
          {choices.slice(0, 6).map((c, i) => (
            <div key={c.id} className={chip}>
              <span className="flex size-5 items-center justify-center rounded border border-current/40 text-[10px] font-semibold">{LETTERS[i]}</span>
              <span className={c.label ? "" : "opacity-50"}>{c.label || `Opção ${i + 1}`}</span>
            </div>
          ))}
          {choices.length > 6 ? <p className="text-xs opacity-60">+ {choices.length - 6} alternativas</p> : null}
          {block.type === "multiple_choice" && block.properties.allowOther ? (
            <div className={`${chip} opacity-70`}>
              <span className="flex size-5 items-center justify-center rounded border border-current/40 text-[10px] font-semibold">{LETTERS[choices.length]}</span>
              Outro
            </div>
          ) : null}
          {choices.length === 0 ? <p className="text-sm text-red-500">Adicione alternativas no painel à direita</p> : null}
        </div>
      );
    }
    case "dropdown":
      return (
        <div className={`${line} flex max-w-sm items-center justify-between`}>
          {block.properties.placeholder || "Selecione"} <ChevronDown className="size-4" />
          <span className="sr-only">{block.properties.choices.length} opções</span>
        </div>
      );
    case "yes_no":
      return (
        <div className="flex gap-2">
          <div className={chip}>{block.properties.yesLabel || "Sim"}</div>
          <div className={chip}>{block.properties.noLabel || "Não"}</div>
        </div>
      );
    case "rating": {
      const Icon = block.properties.shape === "heart" ? Heart : Star;
      return (
        <div className="flex gap-1 text-[var(--fr-answer)]">
          {Array.from({ length: block.properties.steps }, (_, i) =>
            block.properties.shape === "number" ? (
              <span key={i} className={`${chip} size-8 justify-center px-0`}>
                {i + 1}
              </span>
            ) : (
              <Icon key={i} className="size-6" strokeWidth={1.5} />
            ),
          )}
        </div>
      );
    }
    case "opinion_scale": {
      const { from, to, leftLabel, rightLabel } = block.properties;
      return (
        <div className="max-w-md space-y-1">
          <div className="flex gap-1">
            {Array.from({ length: to - from + 1 }, (_, i) => (
              <span key={i} className={`${chip} h-8 flex-1 justify-center px-0 text-xs`}>
                {from + i}
              </span>
            ))}
          </div>
          {leftLabel || rightLabel ? (
            <div className="flex justify-between text-xs opacity-60">
              <span>{leftLabel}</span>
              <span>{rightLabel}</span>
            </div>
          ) : null}
        </div>
      );
    }
    case "file_upload":
      return (
        <div className="flex max-w-sm flex-col items-center gap-1 rounded-[var(--fr-radius)] border border-dashed border-[color-mix(in_oklab,var(--fr-answer)_50%,transparent)] py-5 text-sm text-[var(--fr-answer)]">
          <Upload className="size-5" />
          {block.properties.accept.map((a) => FILE_CATEGORY_LABELS[a]).join(", ")} · até {block.properties.maxSizeMb} MB
        </div>
      );
    case "date":
      return (
        <div className={`${line} flex max-w-[12rem] items-center justify-between`}>
          DD/MM/AAAA <Calendar className="size-4" />
        </div>
      );
    case "statement":
      return null;
    default: {
      const placeholder = "placeholder" in block.properties ? (block.properties.placeholder as string | undefined) : undefined;
      return <div className={`${line} max-w-md`}>{placeholder || "Digite sua resposta aqui…"}</div>;
    }
  }
}
