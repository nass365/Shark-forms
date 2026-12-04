"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronDown, Heart, Loader2, Paperclip, Star, Upload, X } from "lucide-react";
import type { Block, BlockOf, DesignSettings } from "@/lib/form-schema/schema";
import { acceptAttribute, formatBytes, isAllowedFileType, isFileAnswer, type FileAnswer } from "@/lib/form-schema/files";
import { CHOICE_CLASS, KEY_BADGE_CLASS, inputClass } from "./theme";
import { uploadFile } from "./live-client";

export type InputProps<T extends Block = Block> = {
  block: T;
  value: unknown;
  onChange: (value: unknown) => void;
  /** Avança para o próximo passo (Enter ou seleção com avanço automático). */
  onAdvance: (valueOverride?: unknown) => void;
  design: DesignSettings;
  mode: "preview" | "live";
  slug?: string;
  active: boolean;
};

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/* -------------------------------------------------------------- Texto */

const TEXT_INPUT_TYPE: Partial<Record<Block["type"], { type: string; inputMode?: "decimal" | "tel" | "email" | "url"; autoComplete?: string }>> = {
  short_text: { type: "text" },
  name: { type: "text", autoComplete: "name" },
  email: { type: "email", inputMode: "email", autoComplete: "email" },
  phone: { type: "tel", inputMode: "tel", autoComplete: "tel" },
  url: { type: "url", inputMode: "url", autoComplete: "url" },
  number: { type: "text", inputMode: "decimal" },
};

function TextInput({ block, value, onChange, onAdvance, design, active }: InputProps) {
  const ref = useRef<HTMLInputElement>(null);
  const config = TEXT_INPUT_TYPE[block.type] ?? { type: "text" };
  const placeholder = "placeholder" in block.properties ? (block.properties.placeholder as string | undefined) : undefined;

  useEffect(() => {
    if (active) ref.current?.focus({ preventScroll: true });
  }, [active]);

  return (
    <input
      ref={ref}
      type={config.type}
      inputMode={config.inputMode}
      autoComplete={config.autoComplete ?? "off"}
      className={inputClass(design.inputStyle)}
      placeholder={placeholder || "Digite sua resposta aqui…"}
      value={typeof value === "string" || typeof value === "number" ? String(value) : ""}
      maxLength={block.type === "short_text" ? block.properties.maxLength : undefined}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          onAdvance();
        }
      }}
    />
  );
}

function LongTextInput({ block, value, onChange, onAdvance, design, active }: InputProps<BlockOf<"long_text">>) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (active) ref.current?.focus({ preventScroll: true });
  }, [active]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 320)}px`;
  }, [value]);

  return (
    <div className="space-y-2">
      <textarea
        ref={ref}
        rows={1}
        className={`${inputClass(design.inputStyle)} resize-none`}
        placeholder={block.properties.placeholder || "Digite sua resposta aqui…"}
        maxLength={block.properties.maxLength}
        value={typeof value === "string" ? value : ""}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            onAdvance();
          }
        }}
      />
      <p className="text-xs opacity-60">
        <kbd className="font-semibold">Shift</kbd> + <kbd className="font-semibold">Enter</kbd> para quebrar linha
      </p>
    </div>
  );
}

function DateInput({ block, value, onChange, onAdvance, design, active }: InputProps<BlockOf<"date">>) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (active) ref.current?.focus({ preventScroll: true });
  }, [active]);
  return (
    <input
      ref={ref}
      type="date"
      min={block.properties.minDate}
      max={block.properties.maxDate}
      className={`${inputClass(design.inputStyle)} max-w-xs [color-scheme:light]`}
      value={typeof value === "string" ? value : ""}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          onAdvance();
        }
      }}
    />
  );
}

/* -------------------------------------------------------------- Escolhas */

/**
 * Embaralha no cliente (após montar), para não divergir da renderização do
 * servidor. Enquanto não embaralhou, mostra a ordem original.
 */
function useShuffled<T>(items: T[], enabled: boolean | undefined): T[] {
  const [shuffled, setShuffled] = useState<{ source: T[]; order: T[] } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const frame = requestAnimationFrame(() => {
      const copy = [...items];
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      setShuffled({ source: items, order: copy });
    });
    return () => cancelAnimationFrame(frame);
  }, [items, enabled]);
  return enabled && shuffled?.source === items ? shuffled.order : items;
}

/** Atalhos de teclado A, B, C… para alternativas. */
function useLetterKeys(active: boolean, count: number, onPick: (index: number) => void) {
  useEffect(() => {
    if (!active) return;
    const handler = (e: globalThis.KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const index = LETTERS.indexOf(e.key.toUpperCase());
      if (e.key.length === 1 && index >= 0 && index < count) {
        e.preventDefault();
        onPick(index);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [active, count, onPick]);
}

function MultipleChoiceInput({ block, value, onChange, onAdvance, design, active }: InputProps<BlockOf<"multiple_choice">>) {
  const choices = useShuffled(block.properties.choices, block.properties.randomize);
  const isChoice = typeof value === "string" && choices.some((c) => c.id === value);
  const otherValue = typeof value === "string" && !isChoice ? value : "";
  const [otherOpen, setOtherOpen] = useState(otherValue !== "");
  const count = choices.length + (block.properties.allowOther ? 1 : 0);

  const pick = (index: number) => {
    if (index === choices.length) {
      setOtherOpen(true);
      return;
    }
    const id = choices[index].id;
    setOtherOpen(false);
    onChange(id);
    setTimeout(() => onAdvance(id), 280);
  };
  useLetterKeys(active, count, pick);

  return (
    <div className="flex max-w-md flex-col gap-2">
      {choices.map((choice, i) => (
        <button key={choice.id} type="button" data-selected={value === choice.id} className={CHOICE_CLASS} onClick={() => pick(i)}>
          <span className={KEY_BADGE_CLASS}>{LETTERS[i]}</span>
          <span className="flex-1 text-base">{choice.label || `Opção ${i + 1}`}</span>
          {value === choice.id ? <Check className="size-4" /> : null}
        </button>
      ))}
      {block.properties.allowOther ? (
        otherOpen ? (
          <input
            autoFocus
            className={inputClass(design.inputStyle)}
            style={{ fontSize: "1rem" }}
            placeholder="Escreva outra opção"
            value={otherValue}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                onAdvance();
              }
            }}
          />
        ) : (
          <button type="button" className={CHOICE_CLASS} data-selected={false} onClick={() => pick(choices.length)}>
            <span className={KEY_BADGE_CLASS}>{LETTERS[choices.length]}</span>
            <span className="flex-1 text-base">Outro</span>
          </button>
        )
      ) : null}
    </div>
  );
}

function CheckboxesInput({ block, value, onChange, active }: InputProps<BlockOf<"checkboxes">>) {
  const choices = useShuffled(block.properties.choices, block.properties.randomize);
  const selected = Array.isArray(value) ? (value as string[]) : [];
  const { maxSelections, minSelections } = block.properties;

  const toggle = (index: number) => {
    const id = choices[index].id;
    if (selected.includes(id)) onChange(selected.filter((v) => v !== id));
    else if (!maxSelections || selected.length < maxSelections) onChange([...selected, id]);
  };
  useLetterKeys(active, choices.length, toggle);

  const hint =
    minSelections && maxSelections
      ? minSelections === maxSelections
        ? `Escolha ${minSelections}`
        : `Escolha de ${minSelections} a ${maxSelections}`
      : maxSelections
        ? `Escolha até ${maxSelections}`
        : minSelections
          ? `Escolha ao menos ${minSelections}`
          : "Escolha quantas quiser";

  return (
    <div className="flex max-w-md flex-col gap-2">
      <p className="text-sm opacity-70">{hint}</p>
      {choices.map((choice, i) => {
        const isSelected = selected.includes(choice.id);
        return (
          <button key={choice.id} type="button" data-selected={isSelected} className={CHOICE_CLASS} onClick={() => toggle(i)} aria-pressed={isSelected}>
            <span className={KEY_BADGE_CLASS}>{LETTERS[i]}</span>
            <span className="flex-1 text-base">{choice.label || `Opção ${i + 1}`}</span>
            {isSelected ? <Check className="size-4" /> : null}
          </button>
        );
      })}
    </div>
  );
}

function DropdownInput({ block, value, onChange, onAdvance, design, active }: InputProps<BlockOf<"dropdown">>) {
  const selected = block.properties.choices.find((c) => c.id === value);
  const [query, setQuery] = useState(selected?.label ?? "");
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const ref = useRef<HTMLInputElement>(null);
  const listboxId = useId();

  useEffect(() => {
    if (active) ref.current?.focus({ preventScroll: true });
  }, [active]);

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase("pt-BR");
    if (!q || selected?.label === query) return block.properties.choices;
    return block.properties.choices.filter((c) => c.label.toLocaleLowerCase("pt-BR").includes(q));
  }, [block.properties.choices, query, selected]);

  const choose = (id: string) => {
    const choice = block.properties.choices.find((c) => c.id === id);
    setQuery(choice?.label ?? "");
    setOpen(false);
    onChange(id);
    setTimeout(() => onAdvance(id), 200);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setHighlight((h) => Math.min(h + 1, filtered.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (open && filtered[highlight]) choose(filtered[highlight].id);
      else onAdvance();
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  };

  return (
    <div className="relative max-w-md">
      <div className="relative">
        <input
          ref={ref}
          role="combobox"
          aria-expanded={open}
          aria-controls={listboxId}
          className={`${inputClass(design.inputStyle)} pr-10`}
          placeholder={block.properties.placeholder || "Digite ou selecione uma opção"}
          value={query}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setHighlight(0);
            if (selected) onChange(undefined);
          }}
          onKeyDown={onKeyDown}
        />
        <ChevronDown className="pointer-events-none absolute top-1/2 right-2 size-5 -translate-y-1/2 opacity-60" />
      </div>
      {open && filtered.length > 0 ? (
        <ul
          role="listbox"
          id={listboxId}
          className="absolute z-20 mt-2 max-h-64 w-full overflow-auto rounded-[var(--fr-radius)] border-[length:var(--fr-border)] border-[color-mix(in_oklab,var(--fr-answer)_30%,transparent)] bg-[var(--fr-bg)] p-1 shadow-xl"
        >
          {filtered.map((c, i) => (
            <li key={c.id}>
              <button
                type="button"
                role="option"
                aria-selected={value === c.id}
                data-selected={i === highlight || value === c.id}
                className="w-full rounded-[calc(var(--fr-radius)*0.6)] px-3 py-2 text-left text-[var(--fr-answer)] data-[selected=true]:bg-[color-mix(in_oklab,var(--fr-answer)_14%,transparent)]"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(c.id)}
              >
                {c.label || `Opção ${i + 1}`}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function YesNoInput({ block, value, onChange, onAdvance, active }: InputProps<BlockOf<"yes_no">>) {
  const options = [
    { key: "S", label: block.properties.yesLabel || "Sim", value: true },
    { key: "N", label: block.properties.noLabel || "Não", value: false },
  ];
  const pick = (v: boolean) => {
    onChange(v);
    setTimeout(() => onAdvance(v), 280);
  };
  useEffect(() => {
    if (!active) return;
    const handler = (e: globalThis.KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      const k = e.key.toUpperCase();
      if (k === "S" || k === "Y") pick(true);
      if (k === "N") pick(false);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  return (
    <div className="flex max-w-xs flex-col gap-2">
      {options.map((o) => (
        <button key={o.key} type="button" data-selected={value === o.value} className={CHOICE_CLASS} onClick={() => pick(o.value)}>
          <span className={KEY_BADGE_CLASS}>{o.key}</span>
          <span className="flex-1 text-base">{o.label}</span>
          {value === o.value ? <Check className="size-4" /> : null}
        </button>
      ))}
    </div>
  );
}

/* -------------------------------------------------------------- Escalas */

function RatingInput({ block, value, onChange, onAdvance }: InputProps<BlockOf<"rating">>) {
  const [hover, setHover] = useState<number | null>(null);
  const current = typeof value === "number" ? value : 0;
  const shown = hover ?? current;
  const Icon = block.properties.shape === "heart" ? Heart : Star;

  return (
    <div className="flex flex-wrap gap-2" onMouseLeave={() => setHover(null)} role="radiogroup">
      {Array.from({ length: block.properties.steps }, (_, i) => i + 1).map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={current === n}
          aria-label={`${n} de ${block.properties.steps}`}
          onMouseEnter={() => setHover(n)}
          onClick={() => {
            onChange(n);
            setTimeout(() => onAdvance(n), 300);
          }}
          className={
            block.properties.shape === "number"
              ? `flex size-12 items-center justify-center rounded-[var(--fr-radius)] border-[length:var(--fr-border)] border-[color-mix(in_oklab,var(--fr-answer)_45%,transparent)] text-lg font-semibold text-[var(--fr-answer)] transition-colors ${n <= shown ? "bg-[var(--fr-answer)] text-[var(--fr-bg)]" : "bg-[color-mix(in_oklab,var(--fr-answer)_7%,transparent)]"}`
              : "p-1 text-[var(--fr-answer)] transition-transform hover:scale-110"
          }
        >
          {block.properties.shape === "number" ? (
            n
          ) : (
            <Icon className="size-10" strokeWidth={1.5} fill={n <= shown ? "currentColor" : "transparent"} />
          )}
        </button>
      ))}
    </div>
  );
}

function OpinionScaleInput({ block, value, onChange, onAdvance }: InputProps<BlockOf<"opinion_scale">>) {
  const { from, to, leftLabel, rightLabel } = block.properties;
  const values = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  return (
    <div className="max-w-2xl space-y-2">
      <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${values.length}, minmax(0, 1fr))` }} role="radiogroup">
        {values.map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={value === n}
            data-selected={value === n}
            onClick={() => {
              onChange(n);
              setTimeout(() => onAdvance(n), 300);
            }}
            className="h-12 rounded-[var(--fr-radius)] border-[length:var(--fr-border)] border-[color-mix(in_oklab,var(--fr-answer)_45%,transparent)] bg-[color-mix(in_oklab,var(--fr-answer)_7%,transparent)] text-sm font-semibold text-[var(--fr-answer)] transition-colors hover:bg-[color-mix(in_oklab,var(--fr-answer)_16%,transparent)] data-[selected=true]:bg-[var(--fr-answer)] data-[selected=true]:text-[var(--fr-bg)] sm:text-base"
          >
            {n}
          </button>
        ))}
      </div>
      {leftLabel || rightLabel ? (
        <div className="flex justify-between text-sm opacity-70">
          <span>{leftLabel}</span>
          <span>{rightLabel}</span>
        </div>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------- Upload */

type PendingFile = { id: string; name: string; size: number; status: "uploading" | "error"; error?: string };

function FileUploadInput({ block, value, onChange, mode, slug }: InputProps<BlockOf<"file_upload">>) {
  const files = Array.isArray(value) ? (value as unknown[]).filter(isFileAnswer) : [];
  const [pending, setPending] = useState<PendingFile[]>([]);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const { maxFiles, maxSizeMb, accept } = block.properties;
  async function handle(list: FileList | null) {
    if (!list) return;
    // Acumula localmente: vários arquivos do mesmo envio entram em sequência.
    let current = files;
    const room = maxFiles - current.length;
    const chosen = Array.from(list).slice(0, Math.max(0, room));
    for (const file of chosen) {
      const id = crypto.randomUUID();
      const type = file.type || "application/octet-stream";
      if (file.size > maxSizeMb * 1024 * 1024 || !isAllowedFileType(type, accept)) {
        setPending((p) => [
          ...p,
          { id, name: file.name, size: file.size, status: "error", error: file.size > maxSizeMb * 1024 * 1024 ? `Maior que ${maxSizeMb} MB` : "Tipo não permitido" },
        ]);
        continue;
      }
      if (mode === "preview" || !slug) {
        // Pré-visualização: nada é enviado ao servidor.
        const fake: FileAnswer = { path: `preview/${block.id}/${file.name}`, name: file.name, size: file.size, type };
        current = [...current, fake];
        onChange(current);
        continue;
      }
      setPending((p) => [...p, { id, name: file.name, size: file.size, status: "uploading" }]);
      const result = await uploadFile(slug, block.id, file);
      if (result.ok) {
        setPending((p) => p.filter((x) => x.id !== id));
        current = [...current, result.file];
        onChange(current);
      } else {
        setPending((p) => p.map((x) => (x.id === id ? { ...x, status: "error", error: result.error } : x)));
      }
    }
    if (inputRef.current) inputRef.current.value = "";
  }

  const full = files.length >= maxFiles;

  return (
    <div className="max-w-md space-y-3">
      {!full ? (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            void handle(e.dataTransfer.files);
          }}
          data-dragging={dragging}
          className="flex w-full flex-col items-center gap-2 rounded-[var(--fr-radius)] border-[length:var(--fr-border)] border-dashed border-[color-mix(in_oklab,var(--fr-answer)_50%,transparent)] bg-[color-mix(in_oklab,var(--fr-answer)_5%,transparent)] px-6 py-10 text-[var(--fr-answer)] transition-colors hover:bg-[color-mix(in_oklab,var(--fr-answer)_10%,transparent)] data-[dragging=true]:bg-[color-mix(in_oklab,var(--fr-answer)_16%,transparent)]"
        >
          <Upload className="size-7" />
          <span className="text-base font-medium">Escolha um arquivo ou arraste aqui</span>
          <span className="text-xs opacity-70">
            Até {maxSizeMb} MB{maxFiles > 1 ? ` · máximo de ${maxFiles} arquivos` : ""}
          </span>
        </button>
      ) : null}
      <input
        ref={inputRef}
        type="file"
        hidden
        multiple={maxFiles > 1}
        accept={acceptAttribute(accept)}
        onChange={(e) => void handle(e.target.files)}
      />
      <ul className="space-y-2">
        {files.map((f) => (
          <li key={f.path} className="flex items-center gap-3 rounded-[var(--fr-radius)] bg-[color-mix(in_oklab,var(--fr-answer)_8%,transparent)] px-3 py-2 text-sm text-[var(--fr-answer)]">
            <Paperclip className="size-4 shrink-0" />
            <span className="min-w-0 flex-1 truncate">{f.name}</span>
            <span className="text-xs opacity-60">{formatBytes(f.size)}</span>
            <button type="button" aria-label={`Remover ${f.name}`} onClick={() => onChange(files.filter((x) => x.path !== f.path))}>
              <X className="size-4" />
            </button>
          </li>
        ))}
        {pending.map((p) => (
          <li key={p.id} className="flex items-center gap-3 rounded-[var(--fr-radius)] px-3 py-2 text-sm opacity-80">
            {p.status === "uploading" ? <Loader2 className="size-4 animate-spin" /> : <X className="size-4 text-red-500" />}
            <span className="min-w-0 flex-1 truncate">{p.name}</span>
            <span className="text-xs">{p.status === "uploading" ? "Enviando…" : p.error}</span>
            {p.status === "error" ? (
              <button type="button" aria-label="Dispensar" onClick={() => setPending((list) => list.filter((x) => x.id !== p.id))}>
                <X className="size-4" />
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

/* -------------------------------------------------------------- Despacho */

export function BlockInput(props: InputProps) {
  const { block } = props;
  switch (block.type) {
    case "long_text":
      return <LongTextInput {...(props as InputProps<BlockOf<"long_text">>)} />;
    case "date":
      return <DateInput {...(props as InputProps<BlockOf<"date">>)} />;
    case "multiple_choice":
      return <MultipleChoiceInput {...(props as InputProps<BlockOf<"multiple_choice">>)} />;
    case "checkboxes":
      return <CheckboxesInput {...(props as InputProps<BlockOf<"checkboxes">>)} />;
    case "dropdown":
      return <DropdownInput {...(props as InputProps<BlockOf<"dropdown">>)} />;
    case "yes_no":
      return <YesNoInput {...(props as InputProps<BlockOf<"yes_no">>)} />;
    case "rating":
      return <RatingInput {...(props as InputProps<BlockOf<"rating">>)} />;
    case "opinion_scale":
      return <OpinionScaleInput {...(props as InputProps<BlockOf<"opinion_scale">>)} />;
    case "file_upload":
      return <FileUploadInput {...(props as InputProps<BlockOf<"file_upload">>)} />;
    case "statement":
      return null;
    default:
      return <TextInput {...props} />;
  }
}

/** Tipos que avançam sozinhos ao escolher (não exibem o botão OK por padrão). */
export function autoAdvances(block: Block): boolean {
  return (
    block.type === "yes_no" ||
    block.type === "rating" ||
    block.type === "opinion_scale" ||
    block.type === "dropdown" ||
    (block.type === "multiple_choice" && !block.properties.allowOther)
  );
}
