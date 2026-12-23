import { useId } from "react";
import { cn } from "@/lib/utils";

/** Letras do NASS em curvas, copiadas do logo oficial. Não redesenhar nem trocar de fonte. */
const NASS = [
  "M224.65 458.96C224.65 453.95 227.57 450.81 233.21 450.81C237.60 450.81 240.11 452.69 241.99 456.87L283.14 546.90C288.99 562.99 297.97 573.01 317.60 573.01C339.33 573.01 349.98 560.69 349.98 542.10L349.98 429.51L325.12 429.51L325.12 541.05C325.12 545.86 321.99 548.99 316.77 548.99C312.17 548.99 309.46 546.48 307.79 543.14L266.64 453.11C260.79 437.03 252.01 427 232.38 427C210.44 427 200 439.32 200 457.71L200 570.51L224.65 570.51Z",
  "M460.86 457.08C462.32 453.74 464.62 452.28 467.96 452.28C471.30 452.28 473.60 453.74 474.85 457.08L517.68 570.51L545.04 570.51L497.41 445.17C492.40 432.01 482.79 427 468.17 427C453.34 427 443.73 432.01 438.51 445.17L389 570.51L416.16 570.51Z",
  "M632.87 427C601.53 427 589 444.13 589 467.52C589 487.16 597.77 508.26 635.37 508.26L668.17 508.26C685.51 508.26 690.31 516.61 690.31 525.80C690.31 536.04 684.25 543.35 670.88 543.35L591.51 543.35L591.51 568L670.05 568C702.22 568 714.96 550.45 714.96 526.64C714.96 506.38 705.98 485.07 667.54 485.07L634.54 485.07C618.04 485.07 613.65 476.92 613.65 468.36C613.65 458.54 619.29 451.65 632.03 451.65L704.31 451.65L704.31 427Z",
  "M805.87 427C774.53 427 762 444.13 762 467.52C762 487.16 770.77 508.26 808.37 508.26L841.17 508.26C858.51 508.26 863.31 516.61 863.31 525.80C863.31 536.04 857.25 543.35 843.88 543.35L764.51 543.35L764.51 568L843.05 568C875.22 568 887.96 550.45 887.96 526.64C887.96 506.38 878.98 485.07 840.54 485.07L807.54 485.07C791.04 485.07 786.65 476.92 786.65 468.36C786.65 458.54 792.29 451.65 805.03 451.65L877.31 451.65L877.31 427Z",
];

function Gradient({ id }: { id: string }) {
  return (
    <linearGradient id={id} x1="0" y1="427" x2="0" y2="568" gradientUnits="userSpaceOnUse">
      <stop offset="0" stopColor="#ff6d00" />
      <stop offset="1" stopColor="#ff5700" />
    </linearGradient>
  );
}

/** Monograma N: preto sobre laranja, para o menu recolhido. */
export function NassIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 512 512" aria-hidden className={cn("size-8 shrink-0", className)}>
      <rect width="512" height="512" rx="112" fill="#ff6d00" />
      <path transform="translate(256 256) scale(1.75) translate(-275 -499)" fill="#111111" d={NASS[0]} />
    </svg>
  );
}

/** NASS | OS: mesma construção do logo horizontal NASS | COMPANY. Usar sobre fundo escuro. */
export function NassOsLogo({ className }: { className?: string }) {
  const id = useId();
  return (
    <svg viewBox="196 423 1012 151" role="img" aria-label="Nass OS" className={cn("h-5 w-auto shrink-0", className)}>
      <defs><Gradient id={id} /></defs>
      <g fill={`url(#${id})`}>{NASS.map((d) => <path key={d.slice(0, 16)} d={d} />)}</g>
      <rect x="938" y="427" width="4" height="141" fill="#ff7600" />
      <text x="988" y="541" fontSize="122" fontWeight="400" textLength="216" lengthAdjust="spacing" fill="#ff7600" style={{ fontFamily: "var(--font-manrope), Arial, sans-serif" }}>OS</text>
    </svg>
  );
}

/** Marca a página como escura (ver globals.css). */
export function BrandDark() {
  return <span hidden data-brand-dark />;
}
