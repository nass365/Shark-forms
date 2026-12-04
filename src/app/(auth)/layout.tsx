import { SharkIcon } from "@/components/brand/logo";

export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <main className="relative flex min-h-svh flex-1 items-center justify-center overflow-hidden px-4 py-12">
      {/* faixa "abyss" com a linha d'água da marca */}
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-1/2 bg-abyss">
        <div className="absolute inset-x-0 bottom-0 h-1 bg-primary" />
      </div>
      <div className="w-full max-w-sm space-y-8">
        <div className="flex flex-col items-center gap-3 text-center text-on-abyss">
          <SharkIcon className="size-12 rounded-xl" />
          <div>
            <h1 className="font-display text-2xl font-extrabold tracking-tight">
              shark<span className="text-[#3FB6D3]">forms</span>
            </h1>
            <p className="text-sm opacity-80">Formulários afiados. Respostas rápidas.</p>
          </div>
        </div>
        {children}
      </div>
    </main>
  );
}
