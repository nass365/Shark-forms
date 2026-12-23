import { BrandDark, NassOsLogo } from "@/components/brand/logo";

/** Cantos Nass: os quatro cantos do N enquadram a entrada. */
const CORNERS = ["top-5 left-5", "top-5 right-5 rotate-90", "right-5 bottom-5 rotate-180", "bottom-5 left-5 -rotate-90"];

export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <main className="relative flex min-h-svh flex-1 items-center justify-center overflow-hidden px-6 py-20">
      <BrandDark />
      {CORNERS.map((place) => (
        <svg key={place} viewBox="0 0 175 175" fill="none" stroke="#ff6d00" strokeWidth="25" aria-hidden className={`pointer-events-none absolute size-10 sm:size-16 ${place}`}>
          <path d="M12.5 172.5 V31 Q12.5 12.5 31 12.5 H172.5" />
        </svg>
      ))}
      <div className="w-full max-w-sm space-y-8">
        <div className="space-y-4">
          <h1><NassOsLogo className="h-9" /></h1>
          <p className="text-sm text-muted-foreground">Energia que move marcas.</p>
        </div>
        {children}
      </div>
    </main>
  );
}
