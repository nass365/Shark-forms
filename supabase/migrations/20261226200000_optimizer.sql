-- =============================================================================
-- NASS OS — otimização de campanhas: propostas, aprovação, execução e travas.
-- As regras de segurança ficam AQUI: nenhuma alteração sai para a Meta sem que
-- private.optimizer_claim() a libere. O servidor só grava por estas funções.
-- =============================================================================

insert into public.role_permissions (role, permission) values
  ('owner', 'ads.approve'), ('admin', 'ads.approve'), ('traffic_manager', 'ads.approve'),
  ('owner', 'ads.rules'), ('admin', 'ads.rules');

-- ------------------------------------------------------ conexão com escrita
-- Só verdadeiro quando a pessoa escolheu conectar com permissão de edição.
alter table public.meta_connections add column can_write boolean not null default false;

drop function public.save_meta_connection(text, text, timestamptz, text, jsonb);
create function public.save_meta_connection(p_meta_user_id text, p_name text, p_expires_at timestamptz, p_ciphertext text, p_accounts jsonb, p_can_write boolean default false)
returns int language plpgsql security definer set search_path = '' as $$
declare
  conn uuid;
  total int;
begin
  perform private.require_ads_connect();
  insert into public.meta_connections (meta_user_id, name, expires_at, connected_by, can_write)
  values (p_meta_user_id, left(p_name, 200), p_expires_at, auth.uid(), p_can_write)
  on conflict (meta_user_id) do update
    set name = excluded.name, expires_at = excluded.expires_at, connected_by = excluded.connected_by, can_write = excluded.can_write, status = 'active'
  returning id into conn;
  insert into public.meta_connection_tokens (connection_id, ciphertext) values (conn, p_ciphertext)
  on conflict (connection_id) do update set ciphertext = excluded.ciphertext;
  total := private.upsert_ad_accounts(conn, p_accounts);
  insert into public.audit_log (actor_id, action, entity, entity_id, changes)
  values (auth.uid(), 'connect', 'meta_connections', conn::text, jsonb_strip_nulls(jsonb_build_object('contas', total, 'edicao', nullif(p_can_write, false))));
  return total;
end $$;
revoke execute on function public.save_meta_connection(text, text, timestamptz, text, jsonb, boolean) from public, anon;
grant execute on function public.save_meta_connection(text, text, timestamptz, text, jsonb, boolean) to authenticated;

-- ------------------------------------------------------------------- regras
create table public.optimizer_global (
  id boolean primary key default true check (id),
  stopped_at timestamptz, stopped_by uuid references auth.users (id) on delete set null, stop_reason text check (char_length(stop_reason) <= 300)
);
insert into public.optimizer_global default values;

create table public.optimizer_settings (
  client_id           uuid primary key references public.clients (id) on delete cascade,
  mode                text not null default 'approval' check (mode in ('observe', 'approval', 'autonomy')),
  -- Cada mudança de orçamento, em % do valor atual. 30 é o teto absoluto.
  max_change_pct      int not null default 20 check (max_change_pct between 1 and 30),
  max_actions_per_day int not null default 3 check (max_actions_per_day between 1 and 20),
  -- Espera mínima antes de mexer de novo no mesmo item.
  cooldown_hours      int not null default 72 check (cooldown_hours between 24 and 720),
  -- Soma dos orçamentos diários ativos de cada conta, na menor unidade da moeda (centavos).
  max_account_daily   bigint check (max_account_daily > 0),
  min_leads           int not null default 20 check (min_leads between 10 and 1000),
  min_impressions     int not null default 2000 check (min_impressions between 1000 and 1000000),
  min_days            int not null default 14 check (min_days in (14, 21, 28)),
  -- Aumentar orçamento nunca entra aqui: exige sempre uma pessoa.
  autonomy_actions    text[] not null default '{}' check (autonomy_actions <@ array['pause_ad', 'pause_adset', 'decrease_budget']),
  stopped_at timestamptz, stopped_by uuid references auth.users (id) on delete set null, stop_reason text check (char_length(stop_reason) <= 300),
  updated_at          timestamptz not null default now()
);

create table public.optimizer_campaign_rules (
  client_id     uuid not null references public.clients (id) on delete cascade,
  campaign_id   text not null check (campaign_id ~ '^[0-9]{1,32}$'),
  campaign_name text not null check (char_length(campaign_name) <= 400),
  blocked       boolean not null default false,
  autonomy      boolean not null default false,
  min_daily     bigint check (min_daily > 0),
  -- Sem teto definido, o agente não propõe aumento.
  max_daily     bigint check (max_daily > 0),
  updated_at    timestamptz not null default now(),
  primary key (client_id, campaign_id),
  check (max_daily >= min_daily)
);
create trigger optimizer_settings_audit after insert or update on public.optimizer_settings for each row execute function private.audit();
create trigger optimizer_rules_audit after insert or update on public.optimizer_campaign_rules for each row execute function private.audit();

-- ------------------------------------------------------------- avaliações e ações
create table public.optimizer_runs (
  id            uuid primary key default gen_random_uuid(),
  client_id     uuid not null references public.clients (id) on delete cascade,
  ad_account_id uuid references public.ad_accounts (id) on delete set null,
  origin        text not null check (origin in ('manual', 'scheduled')),
  since date, until date,
  created_count int not null default 0,
  notes         jsonb not null default '[]',
  error         text,
  created_by    uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now()
);
create index optimizer_runs_client_idx on public.optimizer_runs (client_id, created_at desc);

create function private.is_executable(p_kind text) returns boolean language sql immutable set search_path = '' as $$
  select p_kind in ('pause_ad', 'pause_adset', 'decrease_budget', 'increase_budget', 'undo')
$$;

create table public.optimizer_actions (
  id            uuid primary key default gen_random_uuid(),
  client_id     uuid not null references public.clients (id) on delete cascade,
  ad_account_id uuid references public.ad_accounts (id) on delete set null,
  run_id        uuid references public.optimizer_runs (id) on delete set null,
  kind          text not null check (kind in ('pause_ad', 'pause_adset', 'decrease_budget', 'increase_budget', 'undo',
                                             'review_budget', 'new_creative', 'lead_quality', 'ab_test', 'improve')),
  level         text not null check (level in ('campaign', 'adset', 'ad')),
  object_id     text not null check (object_id ~ '^[0-9]{1,32}$'),
  object_name   text not null,
  campaign_id   text not null check (campaign_id ~ '^[0-9]{1,32}$'),
  campaign_name text not null,
  currency      text not null check (currency ~ '^[A-Z]{3}$'),
  -- {"status": "ACTIVE"} ou {"daily_budget": 8000}. Vazios quando é só recomendação.
  before        jsonb,
  after         jsonb,
  -- Lidos da Meta: imediatamente antes de alterar e depois de alterar.
  observed      jsonb,
  result        jsonb,
  details       jsonb not null,
  status        text not null default 'proposed'
                check (status in ('proposed', 'rejected', 'accepted', 'expired', 'executing', 'executed', 'failed', 'uncertain', 'undone')),
  origin        text check (origin in ('human', 'autonomy')),
  note          text check (char_length(note) <= 500),
  error         text,
  undo_of       uuid references public.optimizer_actions (id) on delete cascade,
  decided_by    uuid references auth.users (id) on delete set null,
  decided_at    timestamptz,
  finished_at   timestamptz,
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null default now() + interval '72 hours',
  check (private.is_executable(kind) = (before is not null and after is not null)),
  check ((kind = 'undo') = (undo_of is not null)),
  check (kind not in ('pause_ad', 'pause_adset') or (before = '{"status": "ACTIVE"}' and after = '{"status": "PAUSED"}')),
  check (kind <> 'decrease_budget' or (after ->> 'daily_budget')::bigint < (before ->> 'daily_budget')::bigint),
  check (kind <> 'increase_budget' or (after ->> 'daily_budget')::bigint > (before ->> 'daily_budget')::bigint)
);
create index optimizer_actions_client_idx on public.optimizer_actions (client_id, created_at desc);
create index optimizer_actions_object_idx on public.optimizer_actions (client_id, object_id, decided_at desc);
-- A mesma proposta nunca fica aberta duas vezes, nem é desfeita duas vezes.
create unique index optimizer_actions_open_idx on public.optimizer_actions (client_id, kind, object_id) where status in ('proposed', 'executing', 'uncertain') and kind <> 'undo';
create unique index optimizer_actions_undo_idx on public.optimizer_actions (undo_of) where status in ('executing', 'executed', 'uncertain');

-- Cada passo de cada ação. Só o gatilho escreve; ninguém altera ou apaga.
create table public.optimizer_events (
  id         bigint generated always as identity primary key,
  action_id  uuid not null references public.optimizer_actions (id) on delete cascade,
  client_id  uuid not null,
  actor_id   uuid,
  status     text not null,
  details    jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index optimizer_events_action_idx on public.optimizer_events (action_id, id);

create function private.optimizer_action_log() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    -- O que foi proposto não muda depois: a aprovação vale para aqueles valores.
    if (new.client_id, new.kind, new.level, new.object_id, new.campaign_id, new.before, new.after, new.details, new.undo_of)
       is distinct from (old.client_id, old.kind, old.level, old.object_id, old.campaign_id, old.before, old.after, old.details, old.undo_of) then
      raise exception 'Uma proposta registrada não pode ser alterada';
    end if;
    if new.status = old.status then return new; end if;
  end if;
  insert into public.optimizer_events (action_id, client_id, actor_id, status, details)
  values (new.id, new.client_id, auth.uid(), new.status, jsonb_strip_nulls(jsonb_build_object(
    'origem', new.origin, 'antes', coalesce(new.observed, new.before), 'depois', coalesce(new.result, new.after), 'nota', new.note, 'erro', new.error)));
  return new;
end $$;
create trigger optimizer_actions_log after insert or update on public.optimizer_actions for each row execute function private.optimizer_action_log();

-- ---------------------------------------------------- validação para autonomia
-- Por cliente e por tipo de ação: 5 decisões humanas, 80% executadas sem precisar
-- desfazer, e 14 dias desde a primeira.
create function private.optimizer_validation(p_client uuid, p_kind text, out decided int, out executed int, out first_at timestamptz, out ok boolean)
language sql stable security definer set search_path = '' as $$
  select count(*)::int, (count(*) filter (where status = 'executed'))::int, min(decided_at),
         count(*) >= 5 and count(*) filter (where status = 'executed') * 100 >= count(*) * 80 and min(decided_at) <= now() - interval '14 days'
  from public.optimizer_actions
  where client_id = p_client and kind = p_kind and origin = 'human' and decided_at is not null and status <> 'executing'
$$;
create function public.optimizer_validations(p_client uuid) returns table (kind text, decided int, executed int, first_at timestamptz, ok boolean)
language sql stable security definer set search_path = '' as $$
  select k, v.decided, v.executed, v.first_at, v.ok
  from unnest(array['pause_ad', 'pause_adset', 'decrease_budget']) k, private.optimizer_validation(p_client, k) v
  where p_client in (select private.clients_with('ads.analyze'))
$$;

-- -------------------------------------------------------------------- a trava
-- Motivo para NÃO executar, ou null. Chamada com o cliente bloqueado por lock.
create function private.optimizer_block_reason(a public.optimizer_actions, p_autonomous boolean) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  s public.optimizer_settings; r public.optimizer_campaign_rules; acc record;
  day_start timestamptz; b bigint; f bigint;
begin
  if exists (select 1 from public.optimizer_global where stopped_at is not null) then return 'A parada de emergência geral está ligada.'; end if;
  select * into s from public.optimizer_settings where client_id = a.client_id;
  if not found then return 'Salve as regras deste cliente antes de executar.'; end if;
  if s.stopped_at is not null then return 'A parada de emergência deste cliente está ligada.'; end if;
  select x.timezone, c.can_write and c.status = 'active' and coalesce(c.expires_at > now(), true) as writable into acc
  from public.ad_accounts x join public.meta_connections c on c.id = x.connection_id
  where x.id = a.ad_account_id and x.client_id = a.client_id and x.available;
  if not found then return 'A conta de anúncios não está mais ligada a este cliente.'; end if;
  if not acc.writable then return 'A conexão com a Meta é só de leitura ou venceu.'; end if;
  if exists (select 1 from public.optimizer_actions where client_id = a.client_id and id <> a.id and status = 'uncertain') then
    return 'Há uma alteração sem confirmação da Meta. Confira-a antes de fazer outra.';
  end if;
  -- Desfazer volta ao valor anterior por decisão de uma pessoa: não gasta limite nem espera.
  if a.kind = 'undo' then return null; end if;

  if s.mode = 'observe' then return 'O cliente está no modo Observação.'; end if;
  if a.expires_at < now() then return 'A proposta venceu. Avalie de novo para usar dados atuais.'; end if;
  select * into r from public.optimizer_campaign_rules where client_id = a.client_id and campaign_id = a.campaign_id;
  if r.blocked then return 'Esta campanha está protegida contra alterações.'; end if;

  day_start := date_trunc('day', now() at time zone acc.timezone) at time zone acc.timezone;
  if (select count(*) from public.optimizer_actions x where x.client_id = a.client_id and x.id <> a.id and x.kind <> 'undo' and private.is_executable(x.kind)
        and x.status in ('executing', 'executed', 'uncertain', 'undone') and x.decided_at >= day_start) >= s.max_actions_per_day then
    return format('O limite de %s alterações por dia foi atingido.', s.max_actions_per_day);
  end if;
  -- Orçamento conta por campanha: mexer no conjunto e depois na campanha seria repetir.
  if exists (select 1 from public.optimizer_actions x where x.client_id = a.client_id and x.id <> a.id and private.is_executable(x.kind)
      and x.status in ('executing', 'executed', 'uncertain', 'undone') and x.decided_at > now() - make_interval(hours => s.cooldown_hours)
      and (x.object_id = a.object_id or (a.before ? 'daily_budget' and x.before ? 'daily_budget' and x.campaign_id = a.campaign_id))) then
    return format('Este item já foi alterado há menos de %s horas.', s.cooldown_hours);
  end if;

  if a.before ? 'daily_budget' then
    b := (a.before ->> 'daily_budget')::bigint; f := (a.after ->> 'daily_budget')::bigint;
    if abs(f - b) * 100 > b * s.max_change_pct then return format('A mudança passa do limite de %s%% por vez.', s.max_change_pct); end if;
    if f > b and r.max_daily is null then return 'Defina o orçamento máximo da campanha antes de aumentar.'; end if;
    if f > b and f > r.max_daily then return 'O valor passa do orçamento máximo da campanha.'; end if;
    if f < b and f < r.min_daily then return 'O valor fica abaixo do orçamento mínimo da campanha.'; end if;
    -- Redistribuição: o aumento só gasta o que reduções já feitas na conta liberaram em 7 dias.
    if f > b and a.details ? 'group' and f - b > coalesce((
      select sum((x.before ->> 'daily_budget')::bigint - (x.after ->> 'daily_budget')::bigint) from public.optimizer_actions x
      where x.client_id = a.client_id and x.ad_account_id = a.ad_account_id and x.kind in ('decrease_budget', 'increase_budget')
        and x.status = 'executed' and x.decided_at > now() - interval '7 days'), 0) then
      return 'Aprove primeiro a redução que libera este valor.';
    end if;
  end if;

  if p_autonomous then
    if s.mode <> 'autonomy' then return 'A autonomia não está ligada.'; end if;
    if not (a.kind = any (s.autonomy_actions)) then return 'Este tipo de ação exige aprovação.'; end if;
    if r.autonomy is not true then return 'A autonomia não está ligada nesta campanha.'; end if;
    if a.details ->> 'confidence' is distinct from 'high' then return 'Só ações com confiança alta são automáticas.'; end if;
    if not (select v.ok from private.optimizer_validation(a.client_id, a.kind) v) then return 'Este tipo de ação ainda não foi validado.'; end if;
  end if;
  return null;
end $$;

create function private.optimizer_lock(p_client uuid) returns void language sql security definer set search_path = '' as $$
  select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('optimizer'), pg_catalog.hashtext(p_client::text))
$$;

-- ------------------------------------------------------------------- decisões
create function private.optimizer_require(p_client uuid, p_permission text) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_client is null or p_client not in (select private.clients_with(p_permission)) then
    raise exception 'Sem permissão' using errcode = '42501';
  end if;
end $$;

create function public.optimizer_decide(p_action uuid, p_approve boolean, p_note text default null) returns text
language plpgsql security definer set search_path = '' as $$
declare a public.optimizer_actions; reason text; outcome text;
begin
  select * into a from public.optimizer_actions where id = p_action;
  perform private.optimizer_require(a.client_id, 'ads.approve');
  perform private.optimizer_lock(a.client_id);
  select * into a from public.optimizer_actions where id = p_action for update;
  if a.status <> 'proposed' then raise exception 'Esta proposta já foi decidida ou venceu.' using errcode = '22023'; end if;
  outcome := case when not p_approve then 'rejected' when private.is_executable(a.kind) then 'executing' else 'accepted' end;
  if outcome = 'executing' then
    reason := private.optimizer_block_reason(a, false);
    if reason is not null then raise exception '%', reason using errcode = '22023'; end if;
  end if;
  update public.optimizer_actions set status = outcome, origin = 'human', decided_by = auth.uid(), decided_at = now(), note = nullif(trim(left(p_note, 500)), '') where id = a.id;
  return outcome;
end $$;

create function public.optimizer_undo(p_action uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare a public.optimizer_actions; u public.optimizer_actions; reason text;
begin
  select * into a from public.optimizer_actions where id = p_action;
  perform private.optimizer_require(a.client_id, 'ads.approve');
  perform private.optimizer_lock(a.client_id);
  select * into a from public.optimizer_actions where id = p_action for update;
  if a.status <> 'executed' or a.kind = 'undo' then raise exception 'Esta ação não pode ser desfeita.' using errcode = '22023'; end if;
  if a.finished_at < now() - interval '30 days' then raise exception 'Passaram mais de 30 dias. Ajuste direto na Meta.' using errcode = '22023'; end if;
  insert into public.optimizer_actions (client_id, ad_account_id, kind, level, object_id, object_name, campaign_id, campaign_name, currency,
                                        before, after, details, status, origin, undo_of, decided_by, decided_at)
  values (a.client_id, a.ad_account_id, 'undo', a.level, a.object_id, a.object_name, a.campaign_id, a.campaign_name, a.currency,
          a.after, a.before, jsonb_build_object('reason', 'Volta ao valor anterior.'), 'executing', 'human', a.id, auth.uid(), now())
  returning * into u;
  reason := private.optimizer_block_reason(u, false);
  if reason is not null then raise exception '%', reason using errcode = '22023'; end if;
  return u.id;
end $$;

-- ------------------------------------------------------------ só o servidor
-- Devolve o motivo do bloqueio, ou null se a ação foi liberada para execução.
create function public.optimizer_claim_autonomous(p_action uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare a public.optimizer_actions; reason text;
begin
  select * into a from public.optimizer_actions where id = p_action;
  perform private.optimizer_lock(a.client_id);
  select * into a from public.optimizer_actions where id = p_action for update;
  if a.id is null or a.status <> 'proposed' or not private.is_executable(a.kind) then return 'A proposta não está aberta.'; end if;
  reason := private.optimizer_block_reason(a, true);
  if reason is null then update public.optimizer_actions set status = 'executing', origin = 'autonomy', decided_at = now() where id = a.id; end if;
  return reason;
end $$;

-- Última conferência, colada na chamada à Meta: a parada pode ter sido acionada agora.
create function public.optimizer_still_allowed(p_action uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.optimizer_actions a join public.optimizer_settings s on s.client_id = a.client_id
    where a.id = p_action and a.status = 'executing' and s.stopped_at is null
      and not exists (select 1 from public.optimizer_global where stopped_at is not null))
$$;

create function public.optimizer_finish(p_action uuid, p_status text, p_observed jsonb default null, p_result jsonb default null, p_error text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare a public.optimizer_actions; original public.optimizer_actions;
begin
  if p_status not in ('executed', 'failed', 'uncertain') then raise exception 'situação inválida'; end if;
  select * into a from public.optimizer_actions where id = p_action for update;
  if a.id is null or a.status not in ('executing', 'uncertain') then raise exception 'A ação não está em execução'; end if;
  update public.optimizer_actions set status = p_status, observed = coalesce(p_observed, observed), result = coalesce(p_result, result),
         error = left(p_error, 500), finished_at = now() where id = a.id;
  if a.kind = 'undo' and p_status = 'executed' then
    update public.optimizer_actions set status = 'undone' where id = a.undo_of returning * into original;
  end if;
  -- Uma ação automática desfeita ou sem confirmação devolve o cliente à aprovação humana.
  if original.origin = 'autonomy' or (a.origin = 'autonomy' and p_status = 'uncertain') then
    update public.optimizer_settings set mode = 'approval', updated_at = now() where client_id = a.client_id and mode = 'autonomy';
  end if;
end $$;

create function public.optimizer_save_run(p_client uuid, p_account uuid, p_origin text, p_created_by uuid, p_since date, p_until date,
                                          p_actions jsonb default '[]', p_notes jsonb default '[]', p_error text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare run uuid; total int; wait int := coalesce((select cooldown_hours from public.optimizer_settings where client_id = p_client), 72);
begin
  if not exists (select 1 from public.ad_accounts where id = p_account and client_id = p_client) then raise exception 'conta de outro cliente'; end if;
  perform private.optimizer_lock(p_client);
  insert into public.optimizer_runs (client_id, ad_account_id, origin, created_by, since, until, notes, error)
  values (p_client, p_account, p_origin, p_created_by, p_since, p_until, p_notes, left(p_error, 300)) returning id into run;
  if p_error is not null then return run; end if;

  create temporary table if not exists optimizer_new (kind text, level text, object_id text, object_name text, campaign_id text, campaign_name text,
    currency text, before jsonb, after jsonb, details jsonb) on commit drop;
  truncate pg_temp.optimizer_new;
  insert into pg_temp.optimizer_new select x.* from jsonb_to_recordset(p_actions) as x (kind text, level text, object_id text, object_name text, campaign_id text,
    campaign_name text, currency text, before jsonb, after jsonb, details jsonb);
  -- Proposta que os dados novos não sustentam mais sai da fila.
  update public.optimizer_actions a set status = 'expired'
  where a.client_id = p_client and a.ad_account_id = p_account and a.status = 'proposed'
    and (a.expires_at < now() or not exists (select 1 from pg_temp.optimizer_new n where n.kind = a.kind and n.object_id = a.object_id
           and n.before is not distinct from a.before and n.after is not distinct from a.after));
  insert into public.optimizer_actions (client_id, ad_account_id, run_id, kind, level, object_id, object_name, campaign_id, campaign_name, currency, before, after, details, expires_at)
  select p_client, p_account, run, n.kind, n.level, n.object_id, n.object_name, n.campaign_id, n.campaign_name, n.currency, n.before, n.after, n.details,
         now() + case when private.is_executable(n.kind) then interval '72 hours' else interval '30 days' end
  from pg_temp.optimizer_new n
  where n.kind <> 'undo' and not exists (
    select 1 from public.optimizer_actions x where x.client_id = p_client and x.decided_at is not null
      and ((x.kind = n.kind and x.object_id = n.object_id and x.status in ('rejected', 'accepted') and x.decided_at > now() - interval '14 days')
        or (private.is_executable(n.kind) and private.is_executable(x.kind) and x.status in ('executing', 'executed', 'uncertain', 'undone')
            and x.decided_at > now() - make_interval(hours => wait)
            and (x.object_id = n.object_id or (n.before ? 'daily_budget' and x.before ? 'daily_budget' and x.campaign_id = n.campaign_id)))))
  on conflict do nothing;
  get diagnostics total = row_count;
  update public.optimizer_runs set created_count = total where id = run;
  return run;
end $$;

-- Cruzamento para a avaliação diária, que roda sem pessoa logada.
create function public.optimizer_funnel(p_client uuid, p_since date, p_until date, p_tz text) returns jsonb
language sql stable security definer set search_path = '' as $$ select private.campaign_funnel_data(p_client, p_since, p_until, p_tz) $$;

-- Qualidade por anúncio (utm_content), para não pausar um anúncio caro que traz lead bom.
create function public.optimizer_ad_quality(p_client uuid, p_since date, p_until date, p_tz text)
returns table (utm_id text, utm_campaign text, utm_content text, leads int, qualified int, pending int)
language sql stable security definer set search_path = '' as $$
  select o.utm_id, nullif(o.utm_campaign, ''), o.utm_content, count(*)::int, (count(*) filter (where x.qualified_at is not null))::int,
         (count(*) filter (where x.qualified_at is null and s.kind = 'open'))::int
  from public.crm_leads x join public.crm_stages s on s.id = x.stage_id
  join lateral (select l.utm_id, l.utm_campaign, l.utm_content from public.crm_lead_sources l where l.client_id = x.client_id and l.lead_id = x.id order by l.created_at, l.id limit 1) o on true
  where x.client_id = p_client and coalesce(o.utm_content, '') <> ''
    and x.created_at >= p_since::timestamp at time zone p_tz and x.created_at < (p_until + 1)::timestamp at time zone p_tz
  group by 1, 2, 3
$$;

-- -------------------------------------------------------- regras e emergência
create function public.save_optimizer_settings(p_client uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare n record; k text;
begin
  perform private.optimizer_require(p_client, 'ads.rules');
  perform private.optimizer_lock(p_client);
  select * into n from jsonb_to_record(p) as x (mode text, max_change_pct int, max_actions_per_day int, cooldown_hours int, max_account_daily bigint,
    min_leads int, min_impressions int, min_days int, autonomy_actions text[]);
  foreach k in array coalesce(n.autonomy_actions, '{}') loop
    if not (select v.ok from private.optimizer_validation(p_client, k) v) then
      raise exception 'Este tipo de ação ainda não foi validado para a autonomia.' using errcode = '22023';
    end if;
  end loop;
  if n.mode = 'autonomy' and coalesce(cardinality(n.autonomy_actions), 0) = 0 then
    raise exception 'Escolha ao menos uma ação validada para ligar a autonomia.' using errcode = '22023';
  end if;
  insert into public.optimizer_settings as s (client_id, mode, max_change_pct, max_actions_per_day, cooldown_hours, max_account_daily, min_leads, min_impressions, min_days, autonomy_actions)
  values (p_client, n.mode, n.max_change_pct, n.max_actions_per_day, n.cooldown_hours, n.max_account_daily, n.min_leads, n.min_impressions, n.min_days, coalesce(n.autonomy_actions, '{}'))
  on conflict (client_id) do update set mode = excluded.mode, max_change_pct = excluded.max_change_pct, max_actions_per_day = excluded.max_actions_per_day,
    cooldown_hours = excluded.cooldown_hours, max_account_daily = excluded.max_account_daily, min_leads = excluded.min_leads,
    min_impressions = excluded.min_impressions, min_days = excluded.min_days, autonomy_actions = excluded.autonomy_actions, updated_at = now();
end $$;

create function public.save_optimizer_rule(p_client uuid, p_campaign text, p_name text, p_blocked boolean, p_autonomy boolean, p_min bigint default null, p_max bigint default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.optimizer_require(p_client, 'ads.rules');
  perform private.optimizer_lock(p_client);
  insert into public.optimizer_campaign_rules (client_id, campaign_id, campaign_name, blocked, autonomy, min_daily, max_daily)
  values (p_client, p_campaign, left(p_name, 400), p_blocked, p_autonomy, p_min, p_max)
  on conflict (client_id, campaign_id) do update set campaign_name = excluded.campaign_name, blocked = excluded.blocked, autonomy = excluded.autonomy,
    min_daily = excluded.min_daily, max_daily = excluded.max_daily, updated_at = now();
end $$;

-- p_client null: para todos os clientes. Parar é fácil; religar exige quem define as regras.
create function public.optimizer_stop(p_client uuid default null, p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_client is null then
    if not private.is_agency_member() then raise exception 'Sem permissão' using errcode = '42501'; end if;
    update public.optimizer_global set stopped_at = now(), stopped_by = auth.uid(), stop_reason = left(p_reason, 300);
  else
    perform private.optimizer_require(p_client, 'ads.approve');
    insert into public.optimizer_settings (client_id, stopped_at, stopped_by, stop_reason) values (p_client, now(), auth.uid(), left(p_reason, 300))
    on conflict (client_id) do update set stopped_at = excluded.stopped_at, stopped_by = excluded.stopped_by, stop_reason = excluded.stop_reason;
  end if;
  insert into public.audit_log (client_id, actor_id, action, entity) values (p_client, auth.uid(), 'stop', 'optimizer');
end $$;

create function public.optimizer_resume(p_client uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_client is null then
    if not private.is_agency_member() then raise exception 'Sem permissão' using errcode = '42501'; end if;
    update public.optimizer_global set stopped_at = null, stopped_by = null, stop_reason = null;
    update public.optimizer_settings set mode = 'approval' where mode = 'autonomy';
  else
    perform private.optimizer_require(p_client, 'ads.rules');
    -- Volta sempre pela aprovação humana; a autonomia precisa ser religada de propósito.
    update public.optimizer_settings set stopped_at = null, stopped_by = null, stop_reason = null, mode = case when mode = 'autonomy' then 'approval' else mode end
    where client_id = p_client;
  end if;
  insert into public.audit_log (client_id, actor_id, action, entity) values (p_client, auth.uid(), 'resume', 'optimizer');
end $$;

-- ----------------------------------------------------------------------- acesso
alter table public.optimizer_global enable row level security;
alter table public.optimizer_settings enable row level security;
alter table public.optimizer_campaign_rules enable row level security;
alter table public.optimizer_runs enable row level security;
alter table public.optimizer_actions enable row level security;
alter table public.optimizer_events enable row level security;
revoke all on public.optimizer_global, public.optimizer_settings, public.optimizer_campaign_rules, public.optimizer_runs, public.optimizer_actions, public.optimizer_events
  from anon, authenticated, service_role;
grant select on public.optimizer_global, public.optimizer_settings, public.optimizer_campaign_rules, public.optimizer_runs, public.optimizer_actions, public.optimizer_events
  to authenticated, service_role;
create policy optimizer_global_read on public.optimizer_global for select to authenticated using (exists (select private.clients_with('ads.analyze')));
create policy optimizer_settings_read on public.optimizer_settings for select to authenticated using (client_id in (select private.clients_with('ads.analyze')));
create policy optimizer_rules_read on public.optimizer_campaign_rules for select to authenticated using (client_id in (select private.clients_with('ads.analyze')));
create policy optimizer_runs_read on public.optimizer_runs for select to authenticated using (client_id in (select private.clients_with('ads.analyze')));
create policy optimizer_actions_read on public.optimizer_actions for select to authenticated using (client_id in (select private.clients_with('ads.analyze')));
create policy optimizer_events_read on public.optimizer_events for select to authenticated using (client_id in (select private.clients_with('ads.analyze')));

revoke execute on function private.is_executable(text), private.optimizer_action_log(), private.optimizer_validation(uuid, text),
  private.optimizer_block_reason(public.optimizer_actions, boolean), private.optimizer_lock(uuid), private.optimizer_require(uuid, text) from public;
revoke execute on function public.optimizer_validations(uuid), public.optimizer_decide(uuid, boolean, text), public.optimizer_undo(uuid),
  public.save_optimizer_settings(uuid, jsonb), public.save_optimizer_rule(uuid, text, text, boolean, boolean, bigint, bigint),
  public.optimizer_stop(uuid, text), public.optimizer_resume(uuid) from public, anon;
grant execute on function public.optimizer_validations(uuid), public.optimizer_decide(uuid, boolean, text), public.optimizer_undo(uuid),
  public.save_optimizer_settings(uuid, jsonb), public.save_optimizer_rule(uuid, text, text, boolean, boolean, bigint, bigint),
  public.optimizer_stop(uuid, text), public.optimizer_resume(uuid) to authenticated;
revoke execute on function public.optimizer_claim_autonomous(uuid), public.optimizer_still_allowed(uuid), public.optimizer_finish(uuid, text, jsonb, jsonb, text),
  public.optimizer_save_run(uuid, uuid, text, uuid, date, date, jsonb, jsonb, text), public.optimizer_funnel(uuid, date, date, text),
  public.optimizer_ad_quality(uuid, date, date, text) from public, anon, authenticated;
grant execute on function public.optimizer_claim_autonomous(uuid), public.optimizer_still_allowed(uuid), public.optimizer_finish(uuid, text, jsonb, jsonb, text),
  public.optimizer_save_run(uuid, uuid, text, uuid, date, date, jsonb, jsonb, text), public.optimizer_funnel(uuid, date, date, text),
  public.optimizer_ad_quality(uuid, date, date, text) to service_role;
