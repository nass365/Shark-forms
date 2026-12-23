"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { FormField, OptionSelect, useAction, useActionForm } from "@/modules/core/components/form-kit";
import type { OptimizerMode } from "@/types/database";
import { saveCampaignRule, saveSettings } from "../actions";
import { KIND_LABELS, MODES, type Settings } from "../model";

export type Validation = { kind: string; decided: number; executed: number; first: string | null; ok: boolean };

export function SettingsForm({ clientId, settings, accountMax, currency, validations }: { clientId: string; settings: Settings; accountMax: string; currency: string; validations: Validation[] }) {
  const [mode, setMode] = useState<OptimizerMode>(settings.mode);
  const [picked, setPicked] = useState<string[]>(settings.autonomy_actions);
  const { pending, errors, onSubmit } = useActionForm((values) => saveSettings(clientId, { ...values, mode, autonomy_actions: picked }), () => toast.success("Regras salvas"));
  const anyValid = validations.some((v) => v.ok);
  return (
    <form onSubmit={onSubmit} className="space-y-6">
      <fieldset className="space-y-3">
        <legend className="mb-2 font-medium">Modo</legend>
        <RadioGroup value={mode} onValueChange={(v) => setMode(v as OptimizerMode)} aria-label="Modo">
          {MODES.map((m) => (
            <Label key={m.value} className="flex items-start gap-3 rounded-lg border p-3 font-normal has-data-disabled:opacity-60">
              <RadioGroupItem value={m.value} disabled={m.value === "autonomy" && !anyValid} className="mt-0.5" />
              <span><span className="block font-medium">{m.label}</span><span className="block text-sm text-muted-foreground">{m.hint}{m.value === "autonomy" && !anyValid ? " Bloqueada: nenhuma ação foi validada ainda." : ""}</span></span>
            </Label>
          ))}
        </RadioGroup>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="mb-1 font-medium">Ações que podem ser automáticas</legend>
        <p className="text-sm text-muted-foreground">Cada tipo só é liberado depois de 5 decisões suas, com pelo menos 80% aprovadas, executadas e mantidas, ao longo de 14 dias. Aumentar orçamento nunca é automático.</p>
        {validations.map((v) => (
          <Label key={v.kind} className="flex items-start gap-3 font-normal">
            <Checkbox className="mt-0.5" disabled={!v.ok && !picked.includes(v.kind)} checked={picked.includes(v.kind)} onCheckedChange={(on) => setPicked((list) => (on ? [...list, v.kind] : list.filter((k) => k !== v.kind)))} />
            <span><span className="block">{KIND_LABELS[v.kind]}</span><span className="block text-xs text-muted-foreground">{v.ok ? "Validada" : "Em validação"}: {v.decided} de 5 decisões, {v.executed} mantidas{v.first ? `, desde ${v.first}` : ""}</span></span>
          </Label>
        ))}
      </fieldset>

      <fieldset>
        <legend className="mb-3 font-medium">Limites</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField id="max_change_pct" label="Mudança máxima de orçamento por vez (%)" hint="De 1 a 30." errors={errors.max_change_pct}><Input id="max_change_pct" name="max_change_pct" type="number" min={1} max={30} defaultValue={settings.max_change_pct} /></FormField>
          <FormField id="max_actions_per_day" label="Alterações por dia" hint="Soma todas as campanhas do cliente." errors={errors.max_actions_per_day}><Input id="max_actions_per_day" name="max_actions_per_day" type="number" min={1} max={20} defaultValue={settings.max_actions_per_day} /></FormField>
          <FormField id="cooldown_hours" label="Espera antes de mexer no mesmo item (horas)" hint="No mínimo 24." errors={errors.cooldown_hours}><Input id="cooldown_hours" name="cooldown_hours" type="number" min={24} max={720} defaultValue={settings.cooldown_hours} /></FormField>
          <FormField id="max_account_daily" label={`Orçamento diário máximo da conta (${currency})`} hint="Soma dos orçamentos diários ativos. Vazio: sem limite por conta." errors={errors.max_account_daily}><Input id="max_account_daily" name="max_account_daily" inputMode="decimal" defaultValue={accountMax} /></FormField>
        </div>
      </fieldset>

      <fieldset>
        <legend className="mb-3 font-medium">Mínimo de dados para propor</legend>
        <div className="grid gap-4 sm:grid-cols-3">
          <FormField id="min_leads" label="Leads" errors={errors.min_leads}><Input id="min_leads" name="min_leads" type="number" min={10} max={1000} defaultValue={settings.min_leads} /></FormField>
          <FormField id="min_impressions" label="Impressões" errors={errors.min_impressions}><Input id="min_impressions" name="min_impressions" type="number" min={1000} max={1000000} defaultValue={settings.min_impressions} /></FormField>
          <FormField id="min_days" label="Tempo no ar" errors={errors.min_days}><OptionSelect id="min_days" name="min_days" defaultValue={String(settings.min_days)} items={[14, 21, 28].map((d) => ({ value: String(d), label: `${d} dias` }))} /></FormField>
        </div>
      </fieldset>
      <Button type="submit" disabled={pending}>{pending ? <Spinner /> : null} Salvar regras</Button>
    </form>
  );
}

export function CampaignRuleForm({ clientId, accountId, campaign }: { clientId: string; accountId: string; campaign: { id: string; name: string; status: string; budget: string; blocked: boolean; autonomy: boolean; min: string; max: string } }) {
  const [blocked, setBlocked] = useState(campaign.blocked);
  const [autonomy, setAutonomy] = useState(campaign.autonomy);
  const [min, setMin] = useState(campaign.min);
  const [max, setMax] = useState(campaign.max);
  const { pending, run } = useAction();
  const changed = blocked !== campaign.blocked || autonomy !== campaign.autonomy || min !== campaign.min || max !== campaign.max;
  const field = `regra-${campaign.id}`;
  return (
    <li className="space-y-4 p-4 sm:p-6">
      <div><p className="font-medium break-words">{campaign.name}</p><p className="text-xs text-muted-foreground">{campaign.status} · {campaign.budget}</p></div>
      <div className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto_auto_auto]">
        <div className="space-y-2"><Label htmlFor={`${field}-min`}>Orçamento diário mínimo</Label><Input id={`${field}-min`} inputMode="decimal" placeholder="Sem mínimo" value={min} onChange={(e) => setMin(e.target.value)} /></div>
        <div className="space-y-2"><Label htmlFor={`${field}-max`}>Orçamento diário máximo</Label><Input id={`${field}-max`} inputMode="decimal" placeholder="Vazio: nunca aumenta" value={max} onChange={(e) => setMax(e.target.value)} /></div>
        <Label className="flex h-9 items-center gap-2 font-normal"><Switch checked={blocked} onCheckedChange={setBlocked} /> Não mexer</Label>
        <Label className="flex h-9 items-center gap-2 font-normal"><Switch checked={autonomy} disabled={blocked} onCheckedChange={setAutonomy} /> Permitir autonomia</Label>
        <Button variant="outline" disabled={!changed || pending} onClick={() => run(() => saveCampaignRule(clientId, accountId, { campaign_id: campaign.id, blocked, autonomy, min_daily: min, max_daily: max }), "Regra da campanha salva")}>{pending ? <Spinner /> : null} Salvar</Button>
      </div>
    </li>
  );
}
