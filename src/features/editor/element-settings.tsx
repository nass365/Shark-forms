"use client";

import { useId } from "react";
import { MousePointerClick } from "lucide-react";
import type { Block, BlockOf, EndingScreen, WelcomeScreen } from "@/lib/form-schema/schema";
import { BLOCK_TYPE_LABELS, FILE_CATEGORIES } from "@/lib/form-schema/schema";
import { FILE_CATEGORY_LABELS } from "@/lib/form-schema/files";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useEditorShallow, useEditorStore } from "./context";
import { selectSelected } from "./store";
import { BLOCK_ICON, BLOCK_TINT } from "./block-meta";
import { ChoicesEditor } from "./choices-editor";
import { ImageField, OptionalNumber, Row, Section, Segmented, SwitchRow } from "./fields";

export function ElementSettings() {
  const selected = useEditorShallow((s) => selectSelected(s));
  if (!selected) {
    return (
      <div className="flex flex-col items-center gap-2 px-6 py-16 text-center text-sm text-muted-foreground">
        <MousePointerClick className="size-6" />
        Selecione um elemento no canvas para editar suas configurações.
      </div>
    );
  }
  if (selected.kind === "welcome") return <WelcomeSettings welcome={selected.item} />;
  if (selected.kind === "ending") return <EndingSettings ending={selected.item} index={selected.index} />;
  return <BlockSettings key={selected.item.id} block={selected.item} index={selected.index} />;
}

/* ------------------------------------------------------------- Pergunta */

function BlockSettings({ block, index }: { block: Block; index: number }) {
  const store = useEditorStore();
  const ids = { title: useId(), description: useId() };
  const update = (mutate: (b: Block) => void, key?: string) => store.getState().updateBlock(block.id, mutate, key);
  const Icon = BLOCK_ICON[block.type];

  return (
    <div>
      <div className="flex items-center gap-2.5 border-b px-4 py-3">
        <span className={`flex size-7 items-center justify-center rounded-md ${BLOCK_TINT[block.type]}`}>
          <Icon className="size-4" />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-semibold">{BLOCK_TYPE_LABELS[block.type]}</p>
          <p className="text-xs text-muted-foreground">Pergunta {index + 1}</p>
        </div>
      </div>

      <Section title="Conteúdo">
        <Row label="Pergunta" htmlFor={ids.title}>
          <Textarea
            id={ids.title}
            rows={2}
            value={block.title}
            placeholder="Escreva sua pergunta…"
            onChange={(e) => update((b) => void (b.title = e.target.value), "title")}
          />
        </Row>
        <Row label="Descrição" htmlFor={ids.description}>
          <Textarea
            id={ids.description}
            rows={2}
            value={block.description ?? ""}
            placeholder="Texto de apoio (opcional)"
            onChange={(e) => update((b) => void (b.description = e.target.value || undefined), "description")}
          />
        </Row>
        <ImageField label="Imagem" value={block.imageUrl} onChange={(v) => update((b) => void (b.imageUrl = v))} />
      </Section>

      {block.type !== "statement" ? (
        <Section title="Resposta">
          <SwitchRow
            label="Resposta obrigatória"
            checked={block.required}
            onChange={(v) => update((b) => void (b.required = v))}
            hint="O respondente não avança sem responder."
          />
          <TypeSettings block={block} update={update} />
        </Section>
      ) : null}
    </div>
  );
}

type Updater = (mutate: (b: Block) => void, key?: string) => void;

function as<T extends Block["type"]>(b: Block, type: T): BlockOf<T> {
  if (b.type !== type) throw new Error(`Bloco ${b.id} não é do tipo ${type}`);
  return b as BlockOf<T>;
}

function PlaceholderRow({ block, update }: { block: Block; update: Updater }) {
  const id = useId();
  if (!("placeholder" in block.properties) && !["short_text", "long_text", "name", "email", "phone", "number", "url", "dropdown"].includes(block.type)) {
    return null;
  }
  const value = (block.properties as { placeholder?: string }).placeholder ?? "";
  return (
    <Row label="Texto de exemplo (placeholder)" htmlFor={id}>
      <Input
        id={id}
        className="h-8"
        value={value}
        maxLength={200}
        onChange={(e) => update((b) => void ((b.properties as { placeholder?: string }).placeholder = e.target.value || undefined), "placeholder")}
      />
    </Row>
  );
}

function TypeSettings({ block, update }: { block: Block; update: Updater }) {
  const ids = { a: useId(), b: useId(), c: useId(), d: useId() };

  switch (block.type) {
    case "short_text":
    case "long_text":
      return (
        <>
          <PlaceholderRow block={block} update={update} />
          <div className="grid grid-cols-2 gap-2">
            <Row label="Mín. de caracteres" htmlFor={ids.a}>
              <OptionalNumber id={ids.a} step={1} min={0} max={20000} value={block.properties.minLength} placeholder="—"
                onChange={(v) => update((b) => void (as(b, "short_text").properties.minLength = v))} />
            </Row>
            <Row label="Máx. de caracteres" htmlFor={ids.b}>
              <OptionalNumber id={ids.b} step={1} min={1} max={20000} value={block.properties.maxLength} placeholder="—"
                onChange={(v) => update((b) => void (as(b, "short_text").properties.maxLength = v))} />
            </Row>
          </div>
        </>
      );

    case "name":
    case "email":
    case "phone":
    case "url":
      return (
        <>
          <PlaceholderRow block={block} update={update} />
          <p className="text-[11px] text-muted-foreground">
            {block.type === "email" && "O formato do e-mail é validado automaticamente."}
            {block.type === "phone" && "Aceita números com DDD e código do país."}
            {block.type === "url" && "Aceita endereços com ou sem https://."}
            {block.type === "name" && "Exige ao menos 2 caracteres."}
          </p>
        </>
      );

    case "number":
      return (
        <>
          <PlaceholderRow block={block} update={update} />
          <div className="grid grid-cols-2 gap-2">
            <Row label="Valor mínimo" htmlFor={ids.a}>
              <OptionalNumber id={ids.a} value={block.properties.min} placeholder="—" onChange={(v) => update((b) => void (as(b, "number").properties.min = v))} />
            </Row>
            <Row label="Valor máximo" htmlFor={ids.b}>
              <OptionalNumber id={ids.b} value={block.properties.max} placeholder="—" onChange={(v) => update((b) => void (as(b, "number").properties.max = v))} />
            </Row>
          </div>
          <SwitchRow label="Somente números inteiros" checked={!!block.properties.integerOnly} onChange={(v) => update((b) => void (as(b, "number").properties.integerOnly = v || undefined))} />
        </>
      );

    case "date":
      return (
        <div className="grid grid-cols-2 gap-2">
          <Row label="Data mínima" htmlFor={ids.a}>
            <Input id={ids.a} type="date" className="h-8 text-xs" value={block.properties.minDate ?? ""}
              onChange={(e) => update((b) => void (as(b, "date").properties.minDate = e.target.value || undefined))} />
          </Row>
          <Row label="Data máxima" htmlFor={ids.b}>
            <Input id={ids.b} type="date" className="h-8 text-xs" value={block.properties.maxDate ?? ""}
              onChange={(e) => update((b) => void (as(b, "date").properties.maxDate = e.target.value || undefined))} />
          </Row>
        </div>
      );

    case "multiple_choice":
      return (
        <>
          <Row label="Alternativas">
            <ChoicesEditor choices={block.properties.choices} onChange={(choices, key) => update((b) => void (as(b, "multiple_choice").properties.choices = choices), key)} />
          </Row>
          <SwitchRow label="Permitir “Outro”" hint="Exibe um campo para resposta livre." checked={!!block.properties.allowOther}
            onChange={(v) => update((b) => void (as(b, "multiple_choice").properties.allowOther = v || undefined))} />
          <SwitchRow label="Embaralhar alternativas" checked={!!block.properties.randomize}
            onChange={(v) => update((b) => void (as(b, "multiple_choice").properties.randomize = v || undefined))} />
        </>
      );

    case "checkboxes":
      return (
        <>
          <Row label="Alternativas">
            <ChoicesEditor choices={block.properties.choices} onChange={(choices, key) => update((b) => void (as(b, "checkboxes").properties.choices = choices), key)} />
          </Row>
          <div className="grid grid-cols-2 gap-2">
            <Row label="Mín. de seleções" htmlFor={ids.a}>
              <OptionalNumber id={ids.a} step={1} min={0} max={100} value={block.properties.minSelections} placeholder="—"
                onChange={(v) => update((b) => void (as(b, "checkboxes").properties.minSelections = v))} />
            </Row>
            <Row label="Máx. de seleções" htmlFor={ids.b}>
              <OptionalNumber id={ids.b} step={1} min={1} max={100} value={block.properties.maxSelections} placeholder="—"
                onChange={(v) => update((b) => void (as(b, "checkboxes").properties.maxSelections = v))} />
            </Row>
          </div>
          <SwitchRow label="Embaralhar alternativas" checked={!!block.properties.randomize}
            onChange={(v) => update((b) => void (as(b, "checkboxes").properties.randomize = v || undefined))} />
        </>
      );

    case "dropdown":
      return (
        <>
          <PlaceholderRow block={block} update={update} />
          <Row label="Opções">
            <ChoicesEditor max={500} choices={block.properties.choices} onChange={(choices, key) => update((b) => void (as(b, "dropdown").properties.choices = choices), key)} />
          </Row>
        </>
      );

    case "rating":
      return (
        <>
          <Row label="Quantidade de pontos">
            <Segmented ariaLabel="Quantidade de pontos" value={String(block.properties.steps) as "3" | "5" | "7" | "10"}
              options={(["3", "5", "7", "10"] as const).map((v) => ({ value: v, label: v }))}
              onChange={(v) => update((b) => void (as(b, "rating").properties.steps = Number(v)))} />
          </Row>
          <Row label="Formato">
            <Segmented ariaLabel="Formato da avaliação" value={block.properties.shape}
              options={[{ value: "star", label: "Estrelas" }, { value: "heart", label: "Corações" }, { value: "number", label: "Números" }]}
              onChange={(v) => update((b) => void (as(b, "rating").properties.shape = v))} />
          </Row>
        </>
      );

    case "opinion_scale":
      return (
        <>
          <div className="grid grid-cols-2 gap-2">
            <Row label="Começa em">
              <Segmented ariaLabel="Início da escala" value={String(block.properties.from) as "0" | "1"}
                options={[{ value: "0", label: "0" }, { value: "1", label: "1" }]}
                onChange={(v) => update((b) => void (as(b, "opinion_scale").properties.from = Number(v)))} />
            </Row>
            <Row label="Termina em">
              <Segmented ariaLabel="Fim da escala" value={String(block.properties.to) as "5" | "7" | "10"}
                options={[{ value: "5", label: "5" }, { value: "7", label: "7" }, { value: "10", label: "10" }]}
                onChange={(v) => update((b) => void (as(b, "opinion_scale").properties.to = Number(v)))} />
            </Row>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Row label="Rótulo à esquerda" htmlFor={ids.a}>
              <Input id={ids.a} className="h-8" maxLength={100} value={block.properties.leftLabel ?? ""}
                onChange={(e) => update((b) => void (as(b, "opinion_scale").properties.leftLabel = e.target.value || undefined), "left")} />
            </Row>
            <Row label="Rótulo à direita" htmlFor={ids.b}>
              <Input id={ids.b} className="h-8" maxLength={100} value={block.properties.rightLabel ?? ""}
                onChange={(e) => update((b) => void (as(b, "opinion_scale").properties.rightLabel = e.target.value || undefined), "right")} />
            </Row>
          </div>
        </>
      );

    case "yes_no":
      return (
        <div className="grid grid-cols-2 gap-2">
          <Row label="Texto do “Sim”" htmlFor={ids.a}>
            <Input id={ids.a} className="h-8" maxLength={40} placeholder="Sim" value={block.properties.yesLabel ?? ""}
              onChange={(e) => update((b) => void (as(b, "yes_no").properties.yesLabel = e.target.value || undefined), "yes")} />
          </Row>
          <Row label="Texto do “Não”" htmlFor={ids.b}>
            <Input id={ids.b} className="h-8" maxLength={40} placeholder="Não" value={block.properties.noLabel ?? ""}
              onChange={(e) => update((b) => void (as(b, "yes_no").properties.noLabel = e.target.value || undefined), "no")} />
          </Row>
        </div>
      );

    case "file_upload": {
      const accept = block.properties.accept;
      const toggle = (cat: (typeof FILE_CATEGORIES)[number], on: boolean) =>
        update((b) => {
          const props = as(b, "file_upload").properties;
          let next = on ? [...props.accept.filter((a) => (cat === "any" ? false : a !== "any")), cat] : props.accept.filter((a) => a !== cat);
          if (next.length === 0) next = ["any"];
          props.accept = Array.from(new Set(next));
        });
      return (
        <>
          <Row label="Tipos permitidos">
            <div className="grid grid-cols-2 gap-1.5">
              {FILE_CATEGORIES.map((cat) => (
                <Label key={cat} className="flex items-center gap-2 rounded-md border px-2 py-1.5 text-xs font-normal">
                  <Checkbox checked={accept.includes(cat)} onCheckedChange={(v) => toggle(cat, Boolean(v))} />
                  {FILE_CATEGORY_LABELS[cat]}
                </Label>
              ))}
            </div>
          </Row>
          <div className="grid grid-cols-2 gap-2">
            <Row label="Tamanho máx. (MB)" htmlFor={ids.a}>
              <OptionalNumber id={ids.a} step={1} min={1} max={10} value={block.properties.maxSizeMb} placeholder="10"
                onChange={(v) => update((b) => void (as(b, "file_upload").properties.maxSizeMb = v ?? 10))} />
            </Row>
            <Row label="Máx. de arquivos" htmlFor={ids.b}>
              <OptionalNumber id={ids.b} step={1} min={1} max={5} value={block.properties.maxFiles} placeholder="1"
                onChange={(v) => update((b) => void (as(b, "file_upload").properties.maxFiles = v ?? 1))} />
            </Row>
          </div>
          <p className="text-[11px] text-muted-foreground">Os arquivos ficam em um bucket privado do Supabase; só você consegue baixá-los.</p>
        </>
      );
    }

    default:
      return null;
  }
}

/* ------------------------------------------------------------- Telas */

function WelcomeSettings({ welcome }: { welcome: WelcomeScreen }) {
  const store = useEditorStore();
  const ids = { title: useId(), desc: useId(), button: useId() };
  const set = (patch: Partial<WelcomeScreen>, key?: string) => store.getState().updateWelcome(patch, key);
  return (
    <div>
      <ScreenHeader title="Boas-vindas" subtitle="Primeira tela do formulário" />
      <Section title="Conteúdo">
        <Row label="Título" htmlFor={ids.title}>
          <Textarea id={ids.title} rows={2} value={welcome.title} onChange={(e) => set({ title: e.target.value }, "title")} />
        </Row>
        <Row label="Descrição" htmlFor={ids.desc}>
          <Textarea id={ids.desc} rows={3} value={welcome.description ?? ""} onChange={(e) => set({ description: e.target.value || undefined }, "description")} />
        </Row>
        <Row label="Texto do botão" htmlFor={ids.button}>
          <Input id={ids.button} className="h-8" maxLength={60} placeholder="Começar" value={welcome.buttonLabel ?? ""}
            onChange={(e) => set({ buttonLabel: e.target.value || undefined }, "button")} />
        </Row>
        <ImageField label="Imagem" value={welcome.imageUrl} onChange={(v) => set({ imageUrl: v })} />
      </Section>
    </div>
  );
}

function EndingSettings({ ending, index }: { ending: EndingScreen; index: number }) {
  const store = useEditorStore();
  const ids = { title: useId(), desc: useId(), button: useId(), url: useId() };
  const set = (patch: Partial<EndingScreen>, key?: string) => store.getState().updateEnding(ending.id, patch, key);
  return (
    <div>
      <ScreenHeader title={`Encerramento ${index + 1}`} subtitle={index === 0 ? "Exibido ao fim do fluxo padrão" : "Usado por regras de lógica"} />
      <Section title="Conteúdo">
        <Row label="Título" htmlFor={ids.title}>
          <Textarea id={ids.title} rows={2} value={ending.title} onChange={(e) => set({ title: e.target.value }, "title")} />
        </Row>
        <Row label="Descrição" htmlFor={ids.desc}>
          <Textarea id={ids.desc} rows={3} value={ending.description ?? ""} onChange={(e) => set({ description: e.target.value || undefined }, "description")} />
        </Row>
        <ImageField label="Imagem" value={ending.imageUrl} onChange={(v) => set({ imageUrl: v })} />
      </Section>
      <Section title="Depois do envio">
        <RedirectField key={ending.redirectUrl ?? ""} value={ending.redirectUrl ?? ""} id={ids.url} onChange={(v) => set({ redirectUrl: v })} />
        <Row label="Texto do botão" htmlFor={ids.button} hint="Com texto, mostra um botão para o link. Sem texto, redireciona automaticamente.">
          <Input id={ids.button} className="h-8" maxLength={60} value={ending.buttonLabel ?? ""} disabled={!ending.redirectUrl}
            onChange={(e) => set({ buttonLabel: e.target.value || undefined }, "button")} />
        </Row>
      </Section>
    </div>
  );
}

function RedirectField({ id, value, onChange }: { id: string; value: string; onChange: (v: string | null) => void }) {
  const valid = !value || /^https?:\/\/[^\s]+\.[^\s]+/.test(value);
  return (
    <Row label="Redirecionar para (URL)" htmlFor={id} hint={valid ? undefined : "Informe uma URL completa começando com https://"}>
      <Input
        id={id}
        className="h-8"
        placeholder="https://"
        defaultValue={value}
        aria-invalid={!valid}
        onBlur={(e) => {
          const v = e.target.value.trim();
          if (!v) return onChange(null);
          try {
            const url = new URL(v);
            if (url.protocol === "http:" || url.protocol === "https:") onChange(url.toString());
          } catch {
            /* mantém o valor anterior */
          }
        }}
      />
    </Row>
  );
}

function ScreenHeader({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="border-b px-4 py-3">
      <p className="text-sm font-semibold">{title}</p>
      <p className="text-xs text-muted-foreground">{subtitle}</p>
    </div>
  );
}
