"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Cookie } from "lucide-react";
import type { ConsentState } from "./consent";

/**
 * Aviso de cookies da página pública. Não bloqueia o formulário: enquanto o
 * visitante não decide, o Pixel simplesmente não é carregado.
 */
export function ConsentBanner({ state, onDecide }: { state: ConsentState; onDecide: (value: "granted" | "denied") => void }) {
  const [reopened, setReopened] = useState(false);
  const open = state === "unknown" || reopened;

  const decide = (value: "granted" | "denied") => {
    setReopened(false);
    onDecide(value);
  };

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-start p-3 font-sans sm:p-5">
      <AnimatePresence mode="wait" initial={false}>
        {open ? (
          <motion.div
            key="banner"
            role="region"
            aria-label="Aviso de cookies"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0, transition: { delay: 0.4, duration: 0.25 } }}
            exit={{ opacity: 0, y: 16, transition: { duration: 0.15 } }}
            className="pointer-events-auto w-full max-w-sm rounded-2xl border border-black/10 bg-white p-4 text-sm text-neutral-800 shadow-2xl"
          >
            <p className="flex items-center gap-2 font-semibold text-neutral-900">
              <Cookie className="size-4" /> Cookies
            </p>
            <p className="mt-1.5 leading-snug text-neutral-600">
              Usamos cookies do Meta (Facebook) para medir o desempenho deste formulário. Suas respostas não são compartilhadas.
            </p>
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                onClick={() => decide("denied")}
                className="flex-1 rounded-lg border border-neutral-200 px-3 py-2 font-medium hover:bg-neutral-50"
              >
                Recusar
              </button>
              <button
                type="button"
                onClick={() => decide("granted")}
                className="flex-1 rounded-lg bg-neutral-900 px-3 py-2 font-medium text-white hover:bg-neutral-800"
              >
                Aceitar
              </button>
            </div>
          </motion.div>
        ) : (
          <motion.button
            key="reopen"
            type="button"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setReopened(true)}
            className="pointer-events-auto flex items-center gap-1 rounded-full bg-black/5 px-2.5 py-1 text-[11px] text-neutral-500 backdrop-blur hover:bg-black/10"
            aria-label="Preferências de cookies"
          >
            <Cookie className="size-3" /> Cookies
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
}
