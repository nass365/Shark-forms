"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, ScanSearch } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { analyzeCampaigns } from "../actions";

export function RunAnalysisButton({ clientId, slug, input }: { clientId: string; slug: string; input: { account: string; period: string; from?: string; to?: string } }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  async function run() {
    setPending(true);
    const result = await analyzeCampaigns(clientId, input);
    if (result.ok) return router.push(`/c/${slug}/analise/${result.data.id}`);
    toast.error(result.error);
    setPending(false);
  }
  return <Button disabled={pending} onClick={run}>{pending ? <Spinner /> : <ScanSearch />} Analisar agora</Button>;
}

export function CopyText({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      toast.error("Não foi possível copiar. Selecione o texto e copie.");
    }
  }
  return (
    <div className="flex items-start gap-2">
      <code className="min-w-0 flex-1 rounded-md bg-muted px-3 py-2 text-xs break-all">{text}</code>
      <Button variant="outline" size="sm" onClick={copy}>{copied ? <Check /> : <Copy />} {copied ? "Copiado" : "Copiar"}</Button>
    </div>
  );
}
