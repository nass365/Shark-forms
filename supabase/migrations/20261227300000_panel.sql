-- Painel central e resumo de cada cliente. Só leitura: nenhuma tabela nova.
-- Leads, qualificados e vendas são "dos que chegaram no período", como na Análise.

create function private.client_panel_data(p_client uuid, p_since date, p_until date, p_ads boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  with r as (select p_since::timestamp at time zone 'America/Sao_Paulo' as a, (p_until + 1)::timestamp at time zone 'America/Sao_Paulo' as b),
  l as (
    select (x.created_at at time zone 'America/Sao_Paulo')::date as d, x.qualified_at is not null as qualified, s.kind = 'won' as won, x.value_cents
    from public.crm_leads x join public.crm_stages s on s.id = x.stage_id, r
    where x.client_id = p_client and x.created_at >= r.a and x.created_at < r.b
  )
  select jsonb_build_object(
    'id', p_client,
    'leads', (select count(*) from l),
    'qualified', (select count(*) from l where qualified),
    'won', (select count(*) from l where won),
    'won_value_cents', (select coalesce(sum(value_cents), 0) from l where won),
    'meetings', (select count(*) from public.crm_appointments x, r where x.client_id = p_client and x.status <> 'canceled' and x.created_at >= r.a and x.created_at < r.b),
    'days', (select coalesce(jsonb_agg(jsonb_build_object('d', d, 'leads', n, 'qualified', q) order by d), '[]')
             from (select d, count(*) n, count(*) filter (where qualified) q from l group by d) g),
    'forms', (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'title', f.title, 'slug', f.slug, 'published', f.status = 'published', 'views', e.views, 'completes', e.completes)
                       order by e.completes desc, f.title), '[]')
              from public.forms f, r cross join lateral (
                select count(distinct x.session_id) filter (where x.event_type = 'view') views, count(distinct x.session_id) filter (where x.event_type = 'complete') completes
                from public.form_events x where x.form_id = f.id and x.created_at >= r.a and x.created_at < r.b) e
              where f.client_id = p_client),
    -- Mesma base da Análise: o custo por qualificado sai igual nas duas telas.
    'funnel', case when p_ads then private.campaign_funnel_data(p_client, p_since, p_until, 'America/Sao_Paulo') end)
$$;

create function private.check_panel_period(p_since date, p_until date) returns void language plpgsql immutable set search_path = '' as $$
begin
  if p_since is null or p_until is null or p_until < p_since or p_until - p_since > 1100 then raise exception 'Período inválido' using errcode = '22023'; end if;
end $$;

-- Área do cliente: cada pessoa vê só os clientes dela. Sem ads.read, nada de campanha.
create function public.client_panel(p_client uuid, p_since date, p_until date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.check_panel_period(p_since, p_until);
  if p_client is null or p_client not in (select private.clients_with('leads.read')) then raise exception 'Sem permissão' using errcode = '42501'; end if;
  return private.client_panel_data(p_client, p_since, p_until, p_client in (select private.clients_with('ads.read')));
end $$;

create function public.agency_panel(p_since date, p_until date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  a timestamptz := p_since::timestamp at time zone 'America/Sao_Paulo';
  b timestamptz := (p_until + 1)::timestamp at time zone 'America/Sao_Paulo';
  nass uuid := private.agency_client_id();
begin
  perform private.require_agency();
  perform private.check_panel_period(p_since, p_until);
  return jsonb_build_object(
    'clients', (select coalesce(jsonb_agg(private.client_panel_data(c.id, p_since, p_until, true) order by c.name), '[]')
                from public.clients c where c.kind = 'client' and c.status <> 'archived'),
    'commercial_meetings', (select count(*) from public.crm_appointments x where x.client_id = nass and x.status <> 'canceled' and x.created_at >= a and x.created_at < b),
    -- Até onde chegou cada clínica encontrada no período.
    'clinics', (
      select jsonb_build_object('found', count(*), 'qualified', count(*) filter (where p.qualified_at is not null), 'contacted', count(*) filter (where p.contacted_at is not null),
        'replied', count(*) filter (where m.replied), 'meetings', count(*) filter (where ap.booked), 'won', count(*) filter (where s.kind = 'won'))
      from public.prospects p
      left join public.crm_leads l on l.id = p.lead_id and l.client_id = nass
      left join public.crm_stages s on s.id = l.stage_id
      cross join lateral (select exists (select 1 from public.prospect_messages x where x.prospect_id = p.id
        and (x.direction = 'in' or (x.kind = 'call' and x.intent <> 'no_answer'))) replied) m
      cross join lateral (select exists (select 1 from public.crm_appointments x where x.client_id = nass and x.lead_id = p.lead_id and x.status <> 'canceled') booked) ap
      where p.created_at >= a and p.created_at < b),
    -- O que aconteceu no período, com clínicas encontradas em qualquer data.
    'activity', (
      select jsonb_build_object(
        'contacts', count(distinct x.prospect_id) filter (where x.direction = 'out' and x.kind in ('call', 'first', 'followup', 'reply', 'human') and x.status not in ('failed', 'uncertain', 'sending')),
        'replies', count(distinct x.prospect_id) filter (where x.direction = 'in' or (x.kind = 'call' and x.intent <> 'no_answer')),
        'meetings', (select count(*) from public.crm_appointments y where y.client_id = nass and y.status <> 'canceled' and y.created_at >= a and y.created_at < b
                     and exists (select 1 from public.prospects p where p.lead_id = y.lead_id)))
      from public.prospect_messages x where x.created_at >= a and x.created_at < b));
end $$;

revoke execute on function private.client_panel_data(uuid, date, date, boolean), private.check_panel_period(date, date) from public, anon, authenticated;
revoke execute on function public.client_panel(uuid, date, date), public.agency_panel(date, date) from public, anon;
grant execute on function public.client_panel(uuid, date, date), public.agency_panel(date, date) to authenticated;
