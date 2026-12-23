"use client";

import { Button } from "@/components/ui/button";

/** O formulário existe, mas não deu para carregar agora (banco fora do ar, por exemplo). */
export default function PublicFormError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-2 p-6 text-center">
      <h1 className="text-xl font-semibold">Não foi possível abrir o formulário</h1>
      <p className="max-w-sm text-sm text-muted-foreground">O problema é nosso, não do seu link. Tente de novo em alguns instantes.</p>
      <Button className="mt-3" onClick={() => retry()}>
        Tentar de novo
      </Button>
    </main>
  );
}
