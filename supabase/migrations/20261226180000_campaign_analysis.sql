-- =============================================================================
-- NASS OS — análise de campanhas: Meta × Shark Forms × CRM.
-- Guarda o que faltava para o cruzamento (campanha da visita, ID da campanha,
-- lead qualificado) e o histórico das análises, que ninguém logado altera.
-- =============================================================================

-- Uso interno: o cliente (client_viewer) não recebe.
insert into public.role_permissions (role, permission) values
  ('owner', 'ads.analyze'), ('admin', 'ads.analyze'), ('traffic_manager', 'ads.analyze');

-- ------------------------------------------------------- origem com o ID da Meta
-- O nome da campanha pode mudar ou se repetir; o ID (utm_id) não.
alter table public.crm_lead_sources add column utm_id text;
create function private.source_utm_id() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.utm_id := (select left(nullif(metadata ->> 'utm_id', ''), 200) from public.responses where id = new.response_id);
  return new;
end $$;
create trigger crm_lead_sources_utm_id before insert on public.crm_lead_sources
  for each row execute function private.source_utm_id();

-- Sem a campanha na visita não há taxa de conversão por campanha.
alter table public.form_events
  add column utm_id text check (char_length(utm_id) <= 200),
  add column utm_campaign text check (char_length(utm_campaign) <= 200);
create index form_events_form_created_idx on public.form_events (form_id, created_at) where event_type = 'view';

-- ------------------------------------------------------------- lead qualificado
-- Marcação na etapa, não no nome: renomear ou criar etapas não muda a conta.
alter table public.crm_stages add column is_qualified boolean not null default false,
  add constraint crm_stages_qualified_open check (not is_qualified or kind = 'open');
grant update (is_qualified) on public.crm_stages to authenticated;
update public.crm_stages set is_qualified = true
  where kind = 'open' and name in ('Qualificado', 'Agendado', 'Qualificada', 'Reunião marcada', 'Proposta enviada');

create or replace function private.seed_stages(p_client uuid, p_kind text) returns void
language sql security definer set search_path = '' as $$
  insert into public.crm_stages (client_id, name, kind, position, is_qualified)
  select p_client, v.name, v.kind, v.position, v.qualified from (values
    ('agency', 'Prospecção', 'open', 10, false), ('agency', 'Contato feito', 'open', 20, false), ('agency', 'Qualificada', 'open', 30, true),
    ('agency', 'Reunião marcada', 'open', 40, true), ('agency', 'Proposta enviada', 'open', 50, true),
    ('agency', 'Cliente conquistado', 'won', 1000, false), ('agency', 'Perdido', 'lost', 1010, false),
    ('client', 'Novo', 'open', 10, false), ('client', 'Em contato', 'open', 20, false), ('client', 'Qualificado', 'open', 30, true),
    ('client', 'Agendado', 'open', 40, true), ('client', 'Convertido', 'won', 1000, false), ('client', 'Perdido', 'lost', 1010, false)
  ) v (area, name, kind, position, qualified) where v.area = p_kind
$$;

alter table public.crm_leads add column qualified_at timestamptz;
update public.crm_leads l set qualified_at = l.stage_changed_at
  from public.crm_stages s where s.id = l.stage_id and (s.is_qualified or s.kind = 'won');

-- Perdido depois de qualificado continua contando como qualificado. Voltar para
-- uma etapa anterior é correção e desfaz a marca. Roda depois de crm_leads_before.
create function private.lead_qualify() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s record;
begin
  if tg_op = 'UPDATE' and new.stage_id is not distinct from old.stage_id then return new; end if;
  select kind, is_qualified into s from public.crm_stages where id = new.stage_id and client_id = new.client_id;
  if s.kind = 'won' or s.is_qualified then new.qualified_at := coalesce(new.qualified_at, now());
  elsif s.kind = 'open' then new.qualified_at := null;
  end if;
  return new;
end $$;
create trigger crm_leads_qualify before insert or update on public.crm_leads
  for each row execute function private.lead_qualify();

create function private.stage_qualified_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.crm_leads set qualified_at = case when new.is_qualified then coalesce(qualified_at, stage_changed_at) end
  where client_id = new.client_id and stage_id = new.id;
  return null;
end $$;
create trigger crm_stages_qualified after update of is_qualified on public.crm_stages
  for each row when (old.is_qualified is distinct from new.is_qualified) execute function private.stage_qualified_changed();

-- ------------------------------------------------------------------ cruzamento
-- Só contagens, agrupadas pela campanha anotada na origem. Leads que ENTRARAM no
-- período, com o que aconteceu com eles até agora. Definer porque as visitas só
-- são legíveis pela agência; a permissão é conferida em campaign_funnel().
create function private.campaign_funnel_data(p_client uuid, p_since date, p_until date, p_tz text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  a timestamptz := p_since::timestamp at time zone p_tz;
  b timestamptz := (p_until + 1)::timestamp at time zone p_tz;
begin
  return (
    with l as (
      select x.id, x.qualified_at, x.created_at, x.value_cents, x.lost_reason, s.kind,
             -- Campanha corrigida à mão no cadastro vale mais que o ID original.
             case when x.campaign is not distinct from nullif(src.utm_campaign, '') then src.utm_id end as utm_id,
             coalesce(x.campaign, nullif(src.utm_campaign, '')) as utm_campaign,
             ap.scheduled, ap.done, ap.no_show
      from public.crm_leads x
      join public.crm_stages s on s.id = x.stage_id
      left join lateral (select o.utm_id, o.utm_campaign from public.crm_lead_sources o
                         where x.source = 'form' and o.client_id = x.client_id and o.lead_id = x.id order by o.created_at, o.id limit 1) src on true
      left join lateral (select coalesce(bool_or(p.status <> 'canceled'), false) scheduled, coalesce(bool_or(p.status = 'done'), false) done,
                                coalesce(bool_or(p.status = 'no_show'), false) no_show
                         from public.crm_appointments p where p.client_id = x.client_id and p.lead_id = x.id) ap on true
      where x.client_id = p_client and x.created_at >= a and x.created_at < b
    ),
    v as (
      select e.utm_id, e.utm_campaign,
             exists (select 1 from public.form_events s where s.form_id = e.form_id and s.session_id = e.session_id and s.event_type = 'start') started,
             exists (select 1 from public.form_events c where c.form_id = e.form_id and c.session_id = e.session_id and c.event_type = 'complete') completed
      from public.form_events e join public.forms f on f.id = e.form_id
      where f.client_id = p_client and e.event_type = 'view' and e.created_at >= a and e.created_at < b
    )
    select jsonb_build_object(
      'leads', (select coalesce(jsonb_agg(to_jsonb(g)), '[]') from (
        select utm_id, utm_campaign, count(*) leads,
               count(*) filter (where qualified_at is not null) qualified,
               count(*) filter (where qualified_at is null and kind = 'open') pending,
               count(*) filter (where qualified_at is null and kind = 'lost') discarded,
               count(*) filter (where scheduled) scheduled,
               count(*) filter (where scheduled and qualified_at is null) scheduled_unqualified,
               count(*) filter (where done) done,
               count(*) filter (where no_show and not done) no_show,
               count(*) filter (where kind = 'won') won,
               coalesce(sum(value_cents) filter (where kind = 'won'), 0) won_value_cents,
               count(*) filter (where created_at >= now() - interval '7 days') recent
        from l group by utm_id, utm_campaign) g),
      'reasons', (select coalesce(jsonb_agg(to_jsonb(g)), '[]') from (
        select utm_id, utm_campaign, lost_reason reason, count(*) total from l
        where kind = 'lost' and lost_reason is not null group by utm_id, utm_campaign, lost_reason order by count(*) desc limit 200) g),
      -- Já eram contatos antes do período e responderam de novo: a Meta conta, o CRM não repete.
      'returning', (select coalesce(jsonb_agg(to_jsonb(g)), '[]') from (
        select o.utm_id, nullif(o.utm_campaign, '') utm_campaign, count(distinct o.lead_id) total
        from public.crm_lead_sources o join public.crm_leads x on x.client_id = o.client_id and x.id = o.lead_id
        where o.client_id = p_client and o.created_at >= a and o.created_at < b and x.created_at < a group by 1, 2) g),
      'visits', (select coalesce(jsonb_agg(to_jsonb(g)), '[]') from (
        select utm_id, utm_campaign, count(*) views, count(*) filter (where started) starts, count(*) filter (where completed) completes
        from v group by utm_id, utm_campaign) g))
  );
end $$;

create function public.campaign_funnel(p_client uuid, p_since date, p_until date, p_tz text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_client not in (select private.clients_with('ads.analyze')) then
    raise exception 'Sem permissão para analisar campanhas' using errcode = '42501';
  end if;
  return private.campaign_funnel_data(p_client, p_since, p_until, p_tz);
end $$;

-- ------------------------------------------------------------------- histórico
create table public.campaign_analyses (
  id            uuid primary key default gen_random_uuid(),
  client_id     uuid not null references public.clients (id) on delete cascade,
  ad_account_id uuid references public.ad_accounts (id) on delete set null,
  account_name  text not null check (char_length(account_name) <= 200),
  since         date not null,
  until         date not null check (until >= since),
  -- Números usados e conclusões, como estavam no momento da análise.
  payload       jsonb not null,
  created_by    uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now()
);
create index campaign_analyses_client_idx on public.campaign_analyses (client_id, created_at desc);
alter table public.campaign_analyses enable row level security;
revoke all on public.campaign_analyses from anon, authenticated;
grant select on public.campaign_analyses to authenticated;
revoke update, delete on public.campaign_analyses from service_role;
-- Só o servidor grava: uma análise forjada pela API não entra no histórico.
grant select, insert on public.campaign_analyses to service_role;
create policy campaign_analyses_read on public.campaign_analyses for select to authenticated
  using (client_id in (select private.clients_with('ads.analyze')));

revoke execute on function private.source_utm_id(), private.lead_qualify(), private.stage_qualified_changed(),
  private.campaign_funnel_data(uuid, date, date, text) from public;
revoke execute on function public.campaign_funnel(uuid, date, date, text) from public, anon;
grant execute on function public.campaign_funnel(uuid, date, date, text) to authenticated;
