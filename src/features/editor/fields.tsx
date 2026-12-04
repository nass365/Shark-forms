"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { nanoid } from "nanoid";
import { ImagePlus, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { createClient } from "@/lib/supabase/client";
import { useFormId } from "./context";

/** Estado local que acompanha a prop quando ela muda por fora (ex.: desfazer). */
export function useSyncedState<T>(value: T) {
  const [state, setState] = useState(value);
  const [prev, setPrev] = useState(value);
  if (prev !== value) {
    setPrev(value);
    setState(value);
  }
  return [state, setState] as const;
}

export function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="space-y-3 border-b px-4 py-4 last:border-b-0">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Row({ label, htmlFor, children, hint }: { label: string; htmlFor?: string; children: ReactNode; hint?: string }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={htmlFor} className="text-xs font-medium">
        {label}
      </Label>
      {children}
      {hint ? <p className="text-[11px] leading-snug text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export function SwitchRow({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="space-y-0.5">
        <Label htmlFor={id} className="text-sm font-normal">
          {label}
        </Label>
        {hint ? <p className="text-[11px] leading-snug text-muted-foreground">{hint}</p> : null}
      </div>
      <Switch id={id} checked={checked} onCheckedChange={(v) => onChange(Boolean(v))} />
    </div>
  );
}

/** Controle segmentado simples (alternativa ao ToggleGroup). */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: T;
  options: { value: T; label: ReactNode; title?: string }[];
  onChange: (v: T) => void;
  ariaLabel: string;
}) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} className="grid auto-cols-fr grid-flow-col gap-0.5 rounded-lg bg-muted p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          title={o.title}
          onClick={() => onChange(o.value)}
          className="flex h-7 items-center justify-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground aria-checked:bg-background aria-checked:text-foreground aria-checked:shadow-sm"
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Número opcional: campo vazio = sem limite (undefined). */
export function OptionalNumber({
  id,
  value,
  onChange,
  min,
  max,
  placeholder = "Sem limite",
  step,
}: {
  id?: string;
  value: number | undefined;
  onChange: (v: number | undefined) => void;
  min?: number;
  max?: number;
  placeholder?: string;
  step?: number;
}) {
  const [text, setText] = useState(value === undefined ? "" : String(value));
  const [prev, setPrev] = useState(value);
  if (prev !== value) {
    setPrev(value);
    const parsed = text.trim() === "" ? undefined : Number(text.replace(",", "."));
    if (parsed !== value) setText(value === undefined ? "" : String(value));
  }
  return (
    <Input
      id={id}
      inputMode="decimal"
      className="h-8"
      value={text}
      placeholder={placeholder}
      onChange={(e) => {
        const raw = e.target.value.replace(",", ".");
        setText(e.target.value);
        if (raw.trim() === "") return onChange(undefined);
        const n = Number(raw);
        if (!Number.isFinite(n)) return;
        let clamped = n;
        if (min !== undefined) clamped = Math.max(min, clamped);
        if (max !== undefined) clamped = Math.min(max, clamped);
        onChange(step === 1 ? Math.round(clamped) : clamped);
      }}
    />
  );
}

export function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const id = useId();
  const [text, setText] = useSyncedState(value);
  return (
    <div className="flex items-center justify-between gap-3">
      <Label htmlFor={id} className="text-sm font-normal">
        {label}
      </Label>
      <div className="flex items-center gap-1.5 rounded-lg border bg-background p-1 pr-2">
        <input
          type="color"
          aria-label={`${label} — seletor`}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="size-6 cursor-pointer rounded-md border-0 bg-transparent p-0 [&::-webkit-color-swatch]:rounded-md [&::-webkit-color-swatch]:border-0 [&::-webkit-color-swatch-wrapper]:p-0"
        />
        <input
          id={id}
          value={text}
          maxLength={7}
          spellCheck={false}
          className="w-16 bg-transparent font-mono text-xs uppercase outline-none"
          onChange={(e) => {
            const v = e.target.value.startsWith("#") ? e.target.value : `#${e.target.value}`;
            setText(v);
            if (/^#[0-9a-fA-F]{6}$/.test(v)) onChange(v.toLowerCase());
          }}
          onBlur={() => setText(value)}
        />
      </div>
    </div>
  );
}

const ALLOWED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"];

/**
 * Imagem por upload (Supabase Storage, bucket público form-assets) ou por URL.
 * Somente o administrador consegue enviar (política de Storage).
 */
export function ImageField({ label, value, onChange, hint }: { label: string; value: string | null | undefined; onChange: (v: string | null) => void; hint?: string }) {
  const formId = useFormId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [url, setUrl] = useSyncedState(value ?? "");
  const id = useId();

  async function upload(file: File) {
    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) return toast.error("Use PNG, JPG, WebP, GIF ou AVIF.");
    if (file.size > 5 * 1024 * 1024) return toast.error("A imagem deve ter até 5 MB.");
    setUploading(true);
    try {
      const supabase = createClient();
      const ext = file.name.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") || "png";
      const path = `${formId}/${nanoid(12)}.${ext}`;
      const { error } = await supabase.storage.from("form-assets").upload(path, file, { contentType: file.type, cacheControl: "31536000" });
      if (error) throw error;
      const { data } = supabase.storage.from("form-assets").getPublicUrl(path);
      onChange(data.publicUrl);
      toast.success("Imagem enviada");
    } catch (error) {
      console.error(error);
      toast.error("Falha no envio. Verifique se a migração de Storage foi aplicada.");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <Row label={label} htmlFor={id} hint={hint}>
      {value ? (
        <div className="group relative overflow-hidden rounded-lg border bg-muted">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={value} alt="" className="h-24 w-full object-cover" />
          <Button
            size="icon-xs"
            variant="secondary"
            className="absolute top-1.5 right-1.5 shadow"
            aria-label={`Remover ${label.toLowerCase()}`}
            onClick={() => onChange(null)}
          >
            <Trash2 />
          </Button>
        </div>
      ) : null}
      <div className="flex gap-1.5">
        <Input
          id={id}
          className="h-8 text-xs"
          placeholder="https://… ou envie um arquivo"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onBlur={() => {
            const v = url.trim();
            if (v === (value ?? "")) return;
            if (!v) return onChange(null);
            try {
              const parsed = new URL(v);
              if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new Error();
              onChange(parsed.toString());
            } catch {
              toast.error("URL de imagem inválida");
              setUrl(value ?? "");
            }
          }}
        />
        <Button variant="outline" size="icon-sm" className="shrink-0" aria-label={`Enviar ${label.toLowerCase()}`} disabled={uploading} onClick={() => fileRef.current?.click()}>
          {uploading ? <Loader2 className="animate-spin" /> : <ImagePlus />}
        </Button>
        <input ref={fileRef} type="file" hidden accept={ALLOWED_IMAGE_TYPES.join(",")} onChange={(e) => e.target.files?.[0] && void upload(e.target.files[0])} />
      </div>
    </Row>
  );
}
