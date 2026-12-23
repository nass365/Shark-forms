import type { Metadata } from "next";

export const metadata: Metadata = { title: "Exclusão de dados", robots: { index: false } };

/** Endereço devolvido à Meta: a exclusão é imediata, então não há andamento a consultar. */
export default function DataDeletionPage() {
  return (
    <main className="mx-auto max-w-xl space-y-4 px-6 py-16">
      <h1 className="font-heading text-2xl font-semibold tracking-tight">Exclusão de dados da Meta</h1>
      <p>Quando você remove o app ou pede a exclusão pela Meta, apagamos na hora a autorização de acesso, a lista de contas de anúncios e as métricas guardadas temporariamente.</p>
      <p className="text-muted-foreground">Se você recebeu um código de confirmação, o pedido já foi concluído. Nada mais precisa ser feito.</p>
    </main>
  );
}
