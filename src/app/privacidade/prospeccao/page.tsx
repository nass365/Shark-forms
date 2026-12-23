import { Suspense } from "react";
import type { Metadata } from "next";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadSettings } from "@/modules/prospecting/run";
import { connection } from "next/server";

export const metadata: Metadata = { title: "Como usamos os dados de clínicas" };

/** Informações exigidas pelo art. 9º da LGPD. É também o endereço que o robô de leitura informa. */
export default function ProspectingPrivacyPage() {
  return (
    <main className="mx-auto max-w-2xl space-y-6 px-6 py-16 leading-relaxed [&_h2]:font-heading [&_h2]:text-lg [&_h2]:font-semibold">
      <h1 className="font-heading text-2xl font-semibold tracking-tight">Como usamos os dados de clínicas</h1>
      <Suspense fallback={<p>Carregando…</p>}><Who /></Suspense>
      <h2>De onde vêm</h2>
      <p>Encontramos clínicas pela busca oficial do Google e lemos o site da própria clínica, no máximo três páginas, respeitando o arquivo robots.txt. Nosso leitor se identifica como ClinicProspector; para bloqueá-lo, inclua esse nome no robots.txt.</p>
      <h2>O que guardamos</h2>
      <p>Nome da clínica, cidade, site, telefone e e-mail comerciais, Instagram, serviços anunciados e características do site. Guardamos também as conversas e o registro de cada autorização.</p>
      <h2>Para quê e com que base</h2>
      <p>Para oferecer nossos serviços a empresas que podem se interessar. O primeiro telefonema usa o interesse legítimo (LGPD, art. 7º, IX). Mensagens por WhatsApp ou e-mail só são enviadas com autorização, ou quando a clínica nos escreve.</p>
      <h2>Avaliação automática</h2>
      <p>Uma nota calculada por regras, com o que está no site, define a ordem dos contatos. As respostas automáticas se identificam como assistente virtual. Você pode pedir a revisão ou falar com uma pessoa a qualquer momento.</p>
      <h2>Compartilhamento e prazo</h2>
      <p>Os dados ficam nos nossos fornecedores de hospedagem, banco de dados e envio de mensagens, e não são vendidos. Ficam guardados enquanto houver relação comercial ou possibilidade dela, ou até você pedir a exclusão.</p>
      <h2>Seus direitos</h2>
      <p>Responda PARAR a qualquer mensagem para não receber mais nenhuma. Pelo contato acima você pode pedir acesso, correção ou exclusão, sem custo. Depois da exclusão, guardamos só um código que impede um novo contato.</p>
    </main>
  );
}

async function Who() {
  await connection();
  const settings = await loadSettings(createAdminClient());
  return <p>Responsável: <strong>{settings.sender_name}</strong>.{settings.privacy_email ? <> Contato para assuntos de privacidade: <a className="text-brand-text underline" href={`mailto:${settings.privacy_email}`}>{settings.privacy_email}</a>.</> : null}</p>;
}
