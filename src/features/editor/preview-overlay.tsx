"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { motion } from "framer-motion";
import { Monitor, RotateCcw, Smartphone, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FormRenderer } from "@/features/renderer/form-renderer";
import { useEditor } from "./context";
import { Segmented } from "./fields";

/**
 * Pré-visualização como respondente, com o renderizador real e o rascunho
 * atual (inclusive lógica). Nada é gravado no Supabase.
 */
export function PreviewOverlay({ onClose }: { onClose: () => void }) {
  const schema = useEditor((s) => s.doc.schema);
  const design = useEditor((s) => s.doc.design);
  const selectedId = useEditor((s) => s.selectedId);
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  const [fromSelected, setFromSelected] = useState(false);
  const [run, setRun] = useState(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [onClose]);

  return createPortal(
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label="Pré-visualização do formulário"
      className="fixed inset-0 z-50 flex flex-col bg-neutral-950/95 backdrop-blur"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.15 }}
    >
      <div className="flex h-14 shrink-0 items-center justify-between gap-3 px-4 text-white">
        <div className="flex items-center gap-2 text-sm">
          <span className="rounded-full bg-white/10 px-2.5 py-1 text-xs font-medium">Pré-visualização</span>
          <span className="hidden text-white/60 sm:inline">As respostas não são salvas.</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-52 [&_[role=radiogroup]]:bg-white/10 [&_button]:text-white/70 [&_button[aria-checked=true]]:bg-white [&_button[aria-checked=true]]:text-neutral-900">
            <Segmented
              ariaLabel="Dispositivo"
              value={device}
              onChange={setDevice}
              options={[
                { value: "desktop", label: <><Monitor className="size-3.5" /> Desktop</> },
                { value: "mobile", label: <><Smartphone className="size-3.5" /> Celular</> },
              ]}
            />
          </div>
          {selectedId ? (
            <Button
              size="sm"
              variant="ghost"
              className="hidden text-white hover:bg-white/10 hover:text-white md:inline-flex"
              aria-pressed={fromSelected}
              onClick={() => {
                setFromSelected((v) => !v);
                setRun((r) => r + 1);
              }}
            >
              {fromSelected ? "Começar do início" : "Começar do selecionado"}
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" className="text-white hover:bg-white/10 hover:text-white" onClick={() => setRun((r) => r + 1)}>
            <RotateCcw /> Reiniciar
          </Button>
          <Button size="icon-sm" variant="ghost" className="text-white hover:bg-white/10 hover:text-white" aria-label="Fechar pré-visualização" onClick={onClose}>
            <X />
          </Button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center p-3 sm:p-6">
        <motion.div
          layout
          data-form-surface
          transition={{ type: "spring", stiffness: 260, damping: 30 }}
          className={
            device === "mobile"
              ? "h-[min(780px,100%)] w-[390px] max-w-full overflow-hidden rounded-[2.25rem] border-[6px] border-neutral-800 shadow-2xl"
              : "h-full w-full overflow-hidden rounded-xl shadow-2xl"
          }
        >
          <FormRenderer
            key={`${run}-${device}`}
            schema={schema}
            design={design}
            mode="preview"
            layout="contained"
            startAt={fromSelected ? selectedId : null}
          />
        </motion.div>
      </div>
    </motion.div>,
    document.body,
  );
}
