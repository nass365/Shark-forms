import { cn } from "@/lib/utils";

/**
 * Símbolo Shark Forms: barbatana sobre a linha d'água (o sublinhado de um campo),
 * com a "mordida" coral no fim da linha. Usa currentColor para a barbatana e a linha.
 */
export function SharkMark({ className, bite = true }: { className?: string; bite?: boolean }) {
  return (
    <svg viewBox="0 0 48 48" fill="currentColor" aria-hidden className={cn("size-6", className)}>
      <path d="M6 36 C12 22 23 9 40 4 C33 15 32 26 36 36 Z" />
      <rect x="2" y="39" width="44" height="5" rx="2.5" />
      {bite && <rect x="36" y="39" width="10" height="5" rx="2.5" className="fill-bite" />}
    </svg>
  );
}

/** Ícone do app: barbatana branca sobre quadrado azul-petróleo. */
export function SharkIcon({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "flex aspect-square size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground",
        className,
      )}
    >
      <SharkMark className="size-[70%]" />
    </span>
  );
}

/** Logo completo: símbolo + "sharkforms". */
export function SharkWordmark({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2 font-display text-xl font-extrabold tracking-tight", className)}>
      <SharkMark className="size-[1.4em] text-primary" />
      <span>
        shark<span className="text-primary">forms</span>
      </span>
    </span>
  );
}
