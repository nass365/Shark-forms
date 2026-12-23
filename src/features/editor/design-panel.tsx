"use client";

import { AlignCenter, AlignLeft } from "lucide-react";
import type { DesignSettings } from "@/lib/form-schema/schema";
import { FONT_FAMILIES } from "@/lib/form-schema/schema";
import { Slider } from "@/components/ui/slider";
import { FONT_CLASS, FONT_LABELS } from "@/features/renderer/fonts";
import { useEditor, useEditorStore } from "./context";
import { ColorField, ImageField, Row, Section, Segmented, SwitchRow } from "./fields";

type Preset = { name: string } & Pick<DesignSettings, "backgroundColor" | "questionColor" | "answerColor" | "buttonColor" | "buttonTextColor">;

const PRESETS: Preset[] = [
  { name: "Nass", backgroundColor: "#111111", questionColor: "#f5f2ee", answerColor: "#ff7a1a", buttonColor: "#ff6d00", buttonTextColor: "#111111" },
  { name: "Nass claro", backgroundColor: "#ffffff", questionColor: "#111111", answerColor: "#b83d00", buttonColor: "#ff6d00", buttonTextColor: "#111111" },
  { name: "Petróleo", backgroundColor: "#ffffff", questionColor: "#0a1a2f", answerColor: "#0f6e8c", buttonColor: "#0f6e8c", buttonTextColor: "#ffffff" },
  { name: "Abismo", backgroundColor: "#0a1a2f", questionColor: "#e7f0f4", answerColor: "#3fb6d3", buttonColor: "#3fb6d3", buttonTextColor: "#04121c" },
  { name: "Grafite", backgroundColor: "#0b0d12", questionColor: "#f4f4f5", answerColor: "#a5b4fc", buttonColor: "#818cf8", buttonTextColor: "#0b0d12" },
  { name: "Areia", backgroundColor: "#f6f1e9", questionColor: "#3b2f24", answerColor: "#b4532a", buttonColor: "#b4532a", buttonTextColor: "#ffffff" },
  { name: "Oceano", backgroundColor: "#0c2d48", questionColor: "#e8f4fd", answerColor: "#7dd3fc", buttonColor: "#38bdf8", buttonTextColor: "#0c2d48" },
  { name: "Floresta", backgroundColor: "#eef4ee", questionColor: "#1c3324", answerColor: "#2f7d4f", buttonColor: "#2f7d4f", buttonTextColor: "#ffffff" },
  { name: "Lavanda", backgroundColor: "#f3effc", questionColor: "#2e1f4f", answerColor: "#7c3aed", buttonColor: "#7c3aed", buttonTextColor: "#ffffff" },
];

export function DesignPanel() {
  const store = useEditorStore();
  const design = useEditor((s) => s.doc.design);
  const set = (patch: Partial<DesignSettings>, key?: string) => store.getState().updateDesign(patch, key);
  const sliderValue = (v: number | readonly number[]) => (Array.isArray(v) ? v[0] : (v as number));

  return (
    <div>
      <Section title="Temas">
        <div className="grid grid-cols-3 gap-2">
          {PRESETS.map((p) => {
            const active = p.backgroundColor === design.backgroundColor && p.buttonColor === design.buttonColor;
            return (
              <button
                key={p.name}
                type="button"
                onClick={() => {
                  const { name: _name, ...colors } = p;
                  void _name;
                  set(colors);
                }}
                aria-pressed={active}
                className="group overflow-hidden rounded-lg border text-left transition-shadow hover:shadow-md aria-pressed:ring-2 aria-pressed:ring-primary"
              >
                <div className="space-y-1 p-2" style={{ backgroundColor: p.backgroundColor }}>
                  <div className="h-1.5 w-3/4 rounded-full" style={{ backgroundColor: p.questionColor }} />
                  <div className="h-1.5 w-1/2 rounded-full opacity-60" style={{ backgroundColor: p.answerColor }} />
                  <div className="h-2.5 w-6 rounded" style={{ backgroundColor: p.buttonColor }} />
                </div>
                <p className="border-t bg-card px-2 py-1 text-[11px] font-medium">{p.name}</p>
              </button>
            );
          })}
        </div>
      </Section>

      <Section title="Tipografia">
        <div className="grid grid-cols-2 gap-1.5">
          {FONT_FAMILIES.map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={design.fontFamily === f}
              onClick={() => set({ fontFamily: f })}
              className={`rounded-lg border px-2.5 py-2 text-left transition-colors hover:bg-muted aria-pressed:border-primary aria-pressed:bg-primary/5 ${FONT_CLASS[f]}`}
            >
              <span className="block text-lg leading-none">Aa</span>
              <span className="mt-1 block truncate text-[11px] text-muted-foreground">{FONT_LABELS[f]}</span>
            </button>
          ))}
        </div>
      </Section>

      <Section title="Cores">
        <ColorField label="Fundo" value={design.backgroundColor} onChange={(v) => set({ backgroundColor: v }, "bg")} />
        <ColorField label="Perguntas" value={design.questionColor} onChange={(v) => set({ questionColor: v }, "question")} />
        <ColorField label="Respostas" value={design.answerColor} onChange={(v) => set({ answerColor: v }, "answer")} />
        <ColorField label="Botões" value={design.buttonColor} onChange={(v) => set({ buttonColor: v }, "button")} />
        <ColorField label="Texto dos botões" value={design.buttonTextColor} onChange={(v) => set({ buttonTextColor: v }, "buttonText")} />
      </Section>

      <Section title="Fundo e imagens">
        <ImageField label="Imagem de fundo" value={design.backgroundImageUrl} onChange={(v) => set({ backgroundImageUrl: v })} />
        {design.backgroundImageUrl ? (
          <Row label={`Sobreposição da cor de fundo: ${Math.round(design.backgroundOverlay * 100)}%`}>
            <Slider
              value={[design.backgroundOverlay]}
              min={0}
              max={0.9}
              step={0.05}
              aria-label="Opacidade da sobreposição"
              onValueChange={(v) => set({ backgroundOverlay: sliderValue(v) }, "overlay")}
            />
          </Row>
        ) : null}
        <ImageField label="Logotipo" value={design.logoUrl} onChange={(v) => set({ logoUrl: v })} />
        {design.logoUrl ? (
          <Row label="Tamanho do logotipo">
            <Segmented ariaLabel="Tamanho do logotipo" value={design.logoSize}
              options={[{ value: "sm", label: "P" }, { value: "md", label: "M" }, { value: "lg", label: "G" }]}
              onChange={(v) => set({ logoSize: v })} />
          </Row>
        ) : null}
      </Section>

      <Section title="Botões, campos e bordas">
        <Row label="Estilo dos botões">
          <Segmented ariaLabel="Estilo dos botões" value={design.buttonStyle}
            options={[{ value: "filled", label: "Preenchido" }, { value: "outline", label: "Contorno" }, { value: "soft", label: "Suave" }]}
            onChange={(v) => set({ buttonStyle: v })} />
        </Row>
        <Row label="Campos de texto">
          <Segmented ariaLabel="Estilo dos campos" value={design.inputStyle}
            options={[{ value: "underline", label: "Linha" }, { value: "box", label: "Caixa" }]}
            onChange={(v) => set({ inputStyle: v })} />
        </Row>
        <Row label="Espessura das bordas">
          <Segmented ariaLabel="Espessura das bordas" value={String(design.borderWidth) as "1" | "2" | "3"}
            options={[{ value: "1", label: "Fina" }, { value: "2", label: "Média" }, { value: "3", label: "Grossa" }]}
            onChange={(v) => set({ borderWidth: Number(v) })} />
        </Row>
        <Row label={`Arredondamento: ${design.radius}px`}>
          <Slider value={[design.radius]} min={0} max={32} step={1} aria-label="Arredondamento"
            onValueChange={(v) => set({ radius: Math.round(sliderValue(v)) }, "radius")} />
        </Row>
      </Section>

      <Section title="Layout e progresso">
        <Row label="Alinhamento">
          <Segmented ariaLabel="Alinhamento" value={design.alignment}
            options={[
              { value: "left", label: <><AlignLeft className="size-3.5" /> Esquerda</> },
              { value: "center", label: <><AlignCenter className="size-3.5" /> Centro</> },
            ]}
            onChange={(v) => set({ alignment: v })} />
        </Row>
        <SwitchRow label="Barra de progresso" checked={design.showProgressBar} onChange={(v) => set({ showProgressBar: v })} />
        {design.showProgressBar ? (
          <Row label="Posição da barra">
            <Segmented ariaLabel="Posição da barra" value={design.progressPosition}
              options={[{ value: "top", label: "Topo" }, { value: "bottom", label: "Rodapé" }]}
              onChange={(v) => set({ progressPosition: v })} />
          </Row>
        ) : null}
        <SwitchRow label="Numerar perguntas" checked={design.showQuestionNumbers} onChange={(v) => set({ showQuestionNumbers: v })} />
      </Section>
    </div>
  );
}
