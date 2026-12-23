-- Central de agentes: tarefas, permissões por agente, aprovações, diário e relatórios.
-- A central só restringe: nada aqui libera o que as travas de cada módulo bloqueiam.

-- ------------------------------------------------------------------- catálogo
create table public.orchestrator_settings (
  id          boolean primary key default true check (id),
  stopped_at  timestamptz,
  stopped_by  uuid references auth.users (id) on delete set null,
  last_run_at timestamptz
);
insert into public.orchestrator_settings default values;

-- essential: não pode ser desligado. Só organiza dados internos: nunca fala com clínicas nem com a Meta.
create table public.agents (
  id                text primary key,
  essential         boolean not null default false,
  mode              text not null default 'auto' check (mode in ('auto', 'approval', 'off')),
  max_tasks_per_day int check (max_tasks_per_day between 1 and 1000),
  off_reason        text check (char_length(off_reason) <= 300),
  -- Falhas anteriores a esta data não contam para a pausa automática.
  enabled_at        timestamptz not null default now(),
  check (not essential or mode = 'auto')
);
insert into public.agents (id, essential, max_tasks_per_day) values
  ('intake', true, null), ('supervisor', true, null), ('researcher', false, 10), ('sdr', false, 500), ('analyst', false, 50), ('optimizer', false, 100);

-- O que cada agente pode fazer. As linhas são fixas: a tela só liga e desliga, nunca acrescenta.
create table public.agent_permissions (
  id         text generated always as (agent || ':' || capability) stored primary key,
  agent      text not null references public.agents (id),
  capability text not null,
  granted    boolean not null default true,
  unique (agent, capability)
);
insert into public.agent_permissions (agent, capability) values
  ('intake', 'leads.create'), ('supervisor', 'reports.create'), ('researcher', 'prospects.search'),
  ('sdr', 'messages.reply'), ('sdr', 'messages.start'), ('sdr', 'meetings.book'),
  ('analyst', 'analysis.create'), ('optimizer', 'campaigns.propose'), ('optimizer', 'campaigns.change');

create table public.agent_client_rules (
  id          text generated always as (agent || ':' || client_id::text) stored primary key,
  agent       text not null references public.agents (id) check (agent in ('analyst', 'optimizer')),
  client_id   uuid not null references public.clients (id) on delete cascade,
  paused_at   timestamptz,
  reason      text check (char_length(reason) <= 300),
  released_at timestamptz not null default '-infinity',
  unique (agent, client_id)
);

create table public.agent_task_kinds (
  kind           text primary key,
  agent          text not null,
  capability     text not null,
  priority       int not null,
  budget_seconds int not null,
  max_attempts   int not null,
  foreign key (agent, capability) references public.agent_permissions (agent, capability)
);
insert into public.agent_task_kinds values
  ('intake.process', 'intake', 'leads.create', 10, 5, 3),
  ('sdr.reply', 'sdr', 'messages.reply', 20, 15, 2),
  ('sdr.outreach', 'sdr', 'messages.start', 30, 25, 1),
  ('optimizer.evaluate', 'optimizer', 'campaigns.propose', 40, 20, 3),
  -- Mexe em dinheiro: uma tentativa só. O que ficar sem confirmação vai para uma pessoa.
  ('optimizer.execute', 'optimizer', 'campaigns.change', 50, 25, 1),
  ('analyst.analyze', 'analyst', 'analysis.create', 60, 20, 3),
  ('researcher.search', 'researcher', 'prospects.search', 70, 35, 1),
  ('supervisor.report', 'supervisor', 'reports.create', 80, 5, 3);

-- -------------------------------------------------------------------- tarefas
create table public.agent_tasks (
  id           uuid primary key default gen_random_uuid(),
  kind         text not null references public.agent_task_kinds (kind),
  agent        text not null references public.agents (id),
  client_id    uuid references public.clients (id) on delete cascade,
  -- Só identificadores. Dado pessoal nunca entra na tarefa.
  subject      text not null check (char_length(subject) <= 80),
  once_key     text unique,
  status       text not null check (status in ('waiting', 'queued', 'running', 'done', 'failed', 'blocked', 'rejected', 'cancelled', 'expired')),
  origin       text not null check (origin in ('schedule', 'event', 'agent')),
  parent_id    uuid references public.agent_tasks (id) on delete set null,
  attempts     int not null default 0,
  rerun        boolean not null default false,
  not_before   timestamptz not null default now(),
  lease_until  timestamptz,
  token        uuid,
  summary      text check (char_length(summary) <= 500),
  result       jsonb not null default '{}',
  error        text check (char_length(error) <= 500),
  note         text check (char_length(note) <= 500),
  decided_by   uuid references auth.users (id) on delete set null,
  decided_at   timestamptz,
  started_at   timestamptz,
  finished_at  timestamptz,
  created_at   timestamptz not null default now()
);
-- A mesma tarefa nunca fica aberta duas vezes.
create unique index agent_tasks_open_idx on public.agent_tasks (kind, subject) where status in ('waiting', 'queued', 'running');
create index agent_tasks_created_idx on public.agent_tasks (created_at desc);
create index agent_tasks_agent_idx on public.agent_tasks (agent, started_at desc);
create index agent_tasks_parent_idx on public.agent_tasks (parent_id) where parent_id is not null;

create table public.agent_task_events (
  id         bigint generated always as identity primary key,
  task_id    uuid not null references public.agent_tasks (id) on delete cascade,
  status     text not null,
  detail     text,
  actor_id   uuid,
  created_at timestamptz not null default now()
);
create index agent_task_events_task_idx on public.agent_task_events (task_id, id);

create function private.agent_task_log() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.status = old.status and new.attempts = old.attempts then return null; end if;
  insert into public.agent_task_events (task_id, status, detail, actor_id)
  values (new.id, new.status, coalesce(new.error, case when new.decided_at is distinct from (case when tg_op = 'UPDATE' then old.decided_at end) then new.note end, new.summary), auth.uid());
  return null;
end $$;
create trigger agent_tasks_log after insert or update on public.agent_tasks for each row execute function private.agent_task_log();

create table public.orchestrator_reports (
  id uuid primary key default gen_random_uuid(), since date not null, until date not null, payload jsonb not null, created_at timestamptz not null default now(), unique (since, until)
);

create trigger agents_audit after update on public.agents for each row execute function private.audit();
create trigger agent_permissions_audit after update on public.agent_permissions for each row execute function private.audit();
create trigger agent_client_rules_audit after insert or update on public.agent_client_rules for each row execute function private.audit();

-- -------------------------------------------------------------------- a trava
-- Motivo para o agente NÃO agir, ou null.
create function private.agent_refusal(p_agent text, p_capability text, p_client uuid default null) returns text
language plpgsql stable security definer set search_path = '' as $$
declare a public.agents;
begin
  select * into a from public.agents where id = p_agent;
  if not found or not exists (select 1 from public.agent_permissions where agent = p_agent and capability = p_capability and granted) then return 'O agente não tem permissão para isso'; end if;
  if a.essential then return null; end if;
  if exists (select 1 from public.orchestrator_settings where stopped_at is not null) then return 'A parada geral dos agentes está ligada'; end if;
  if a.mode = 'off' then return 'O agente está desligado'; end if;
  if exists (select 1 from public.agent_client_rules where agent = p_agent and client_id = p_client and paused_at is not null) then return 'O agente está pausado neste cliente'; end if;
  return null;
end $$;

-- Conferida no próprio efeito. Mesmo um erro no coordenador não passa daqui.
create function private.agent_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare why text := private.agent_refusal(tg_argv[0], tg_argv[1], (to_jsonb(new) ->> 'client_id')::uuid);
begin
  if why is not null then raise exception '%', why using errcode = '22023'; end if;
  return new;
end $$;
alter table public.campaign_analyses add column origin text not null default 'person' check (origin in ('person', 'agent'));
create trigger agent_guard before insert on public.campaign_analyses for each row when (new.origin = 'agent') execute function private.agent_guard('analyst', 'analysis.create');
create trigger agent_guard before insert on public.optimizer_runs for each row when (new.origin = 'scheduled') execute function private.agent_guard('optimizer', 'campaigns.propose');
create trigger agent_guard before update on public.optimizer_actions for each row
  when (new.status = 'executing' and old.status <> 'executing' and new.origin = 'autonomy') execute function private.agent_guard('optimizer', 'campaigns.change');
create trigger agent_guard before insert on public.prospecting_searches for each row execute function private.agent_guard('researcher', 'prospects.search');
-- A confirmação de PARAR (optout) e as mensagens de pessoas não dependem do agente.
create trigger agent_guard_reply before insert on public.prospect_messages for each row when (new.direction = 'out' and new.kind = 'reply') execute function private.agent_guard('sdr', 'messages.reply');
create trigger agent_guard_start before insert on public.prospect_messages for each row when (new.direction = 'out' and new.kind in ('first', 'followup')) execute function private.agent_guard('sdr', 'messages.start');
create trigger agent_guard before insert on public.orchestrator_reports for each row execute function private.agent_guard('supervisor', 'reports.create');

-- Reunião marcada pelo agente. A página pública, usada pela clínica, chama prospect_book direto.
create function public.agent_book(p_id uuid, p_starts_at timestamptz) returns timestamptz language plpgsql security definer set search_path = '' as $$
declare why text := private.agent_refusal('sdr', 'meetings.book');
begin
  -- Código próprio: 22023 significa horário ocupado, e isso não pode ser dito à clínica.
  if why is not null then raise exception '%', why using errcode = '42501'; end if;
  return public.prospect_book(p_id, p_starts_at);
end $$;

-- ----------------------------------------------------------------------- fila
create function private.agent_lock() returns void language sql security definer set search_path = '' as $$
  select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('agent-tasks', 0))
$$;

-- Devolve a tarefa nova, ou null se ela já existe.
create function public.agent_enqueue(p_kind text, p_client uuid, p_subject text, p_origin text, p_once_key text default null, p_parent uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare k public.agent_task_kinds; t uuid;
begin
  perform private.agent_lock();
  select * into k from public.agent_task_kinds where kind = p_kind;
  if not found then raise exception 'Tarefa desconhecida' using errcode = '22023'; end if;
  if p_once_key is not null and exists (select 1 from public.agent_tasks where once_key = p_once_key) then return null; end if;
  -- Chegou algo novo enquanto ela roda: repete ao terminar.
  update public.agent_tasks set rerun = true where kind = p_kind and subject = p_subject and status = 'running';
  if exists (select 1 from public.agent_tasks where kind = p_kind and subject = p_subject and status in ('waiting', 'queued', 'running')) then return null; end if;
  insert into public.agent_tasks (kind, agent, client_id, subject, once_key, status, origin, parent_id)
  values (p_kind, k.agent, p_client, p_subject, p_once_key, case when (select mode from public.agents where id = k.agent) = 'approval' then 'waiting' else 'queued' end, p_origin, p_parent)
  returning id into t;
  return t;
end $$;

-- Três falhas seguidas pausam o agente: no cliente, quando a tarefa é de um cliente; se não, inteiro.
create function private.agent_breaker(t public.agent_tasks) returns void language plpgsql security definer set search_path = '' as $$
declare since timestamptz; failures int; why text := 'Pausa automática: três falhas seguidas';
begin
  if (select essential from public.agents where id = t.agent) then return; end if;
  since := case when t.client_id is null then (select enabled_at from public.agents where id = t.agent)
                else coalesce((select released_at from public.agent_client_rules where agent = t.agent and client_id = t.client_id), '-infinity') end;
  select count(*) filter (where status = 'failed') into failures from (
    select status from public.agent_tasks where agent = t.agent and client_id is not distinct from t.client_id and status in ('done', 'failed') and finished_at > since
    order by finished_at desc, id limit 3) x;
  if failures < 3 then return; end if;
  if t.client_id is null then update public.agents set mode = 'off', off_reason = why where id = t.agent and mode <> 'off';
  elsif t.agent in ('analyst', 'optimizer') then
    insert into public.agent_client_rules (agent, client_id, paused_at, reason) values (t.agent, t.client_id, now(), why)
    on conflict (agent, client_id) do update set paused_at = now(), reason = excluded.reason where public.agent_client_rules.paused_at is null;
  end if;
end $$;

-- Entrega a próxima tarefa que cabe no tempo, já conferida. Vencidas e interrompidas são resolvidas aqui.
create function public.agent_claim(p_max_seconds int default 60, p_task uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t public.agent_tasks; k public.agent_task_kinds; why text; stopped boolean; cap int;
begin
  perform private.agent_lock();
  update public.agent_tasks set status = 'expired', error = 'Ninguém aprovou em 24 horas', finished_at = now() where status = 'waiting' and created_at < now() - interval '24 hours';
  for t in select * from public.agent_tasks where status = 'running' and lease_until < now() for update loop
    select * into k from public.agent_task_kinds where kind = t.kind;
    if t.attempts < k.max_attempts then
      update public.agent_tasks set status = 'queued', token = null, error = 'Interrompida no meio. Nova tentativa marcada' where id = t.id;
    else
      update public.agent_tasks set status = 'failed', token = null, error = 'Interrompida no meio. Confira o resultado antes de repetir', finished_at = now() where id = t.id returning * into t;
      perform private.agent_breaker(t);
    end if;
  end loop;

  select stopped_at is not null into stopped from public.orchestrator_settings;
  loop
    select x.* into t from public.agent_tasks x join public.agent_task_kinds y on y.kind = x.kind join public.agents g on g.id = x.agent
    where x.status = 'queued' and x.not_before <= now() and y.budget_seconds <= p_max_seconds and (p_task is null or x.id = p_task) and (g.essential or not stopped)
    order by y.priority, x.created_at, x.id limit 1 for update of x;
    if not found then return null; end if;
    select * into k from public.agent_task_kinds where kind = t.kind;
    why := private.agent_refusal(k.agent, k.capability, t.client_id);
    if why is null and t.client_id is not null and not exists (select 1 from public.clients where id = t.client_id and status = 'active') then why := 'O cliente não está ativo'; end if;
    select max_tasks_per_day into cap from public.agents where id = t.agent;
    if why is null and cap <= (select count(*) from public.agent_tasks where agent = t.agent and id <> t.id
        and started_at >= date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo') then why := 'O limite diário de tarefas do agente foi atingido'; end if;
    if why is not null then
      update public.agent_tasks set status = 'blocked', error = why, finished_at = now() where id = t.id;
      continue;
    end if;
    update public.agent_tasks set status = 'running', attempts = attempts + 1, rerun = false, token = gen_random_uuid(), started_at = now(), error = null, summary = null,
      lease_until = now() + interval '3 minutes' where id = t.id returning * into t;
    return jsonb_build_object('id', t.id, 'kind', t.kind, 'client_id', t.client_id, 'subject', t.subject, 'token', t.token);
  end loop;
end $$;

create function public.agent_finish(p_task uuid, p_token uuid, p_ok boolean, p_summary text default null, p_result jsonb default '{}', p_error text default null, p_retry boolean default false) returns text
language plpgsql security definer set search_path = '' as $$
declare t public.agent_tasks; k public.agent_task_kinds; st text;
begin
  perform private.agent_lock();
  select * into t from public.agent_tasks where id = p_task for update;
  -- Outra execução assumiu esta tarefa: o resultado atrasado não vale.
  if t.id is null or t.status <> 'running' or t.token is distinct from p_token then return 'stale'; end if;
  select * into k from public.agent_task_kinds where kind = t.kind;
  st := case when p_ok then case when t.rerun then 'queued' else 'done' end when p_retry and t.attempts < k.max_attempts then 'queued' else 'failed' end;
  update public.agent_tasks set status = st, token = null, lease_until = null, summary = left(p_summary, 500), result = coalesce(p_result, '{}'), error = case when p_ok then null else left(p_error, 500) end,
    attempts = case when p_ok and st = 'queued' then 0 else attempts end, not_before = case when st = 'queued' and not p_ok then now() + make_interval(mins => 5 * attempts * attempts) else now() end,
    finished_at = case when st <> 'queued' then now() end
  where id = t.id returning * into t;
  if st = 'failed' then perform private.agent_breaker(t); end if;
  return st;
end $$;

-- Distribui o trabalho do momento. Chamar de novo não duplica nada.
create function public.orchestrator_plan() returns int language plpgsql security definer set search_path = '' as $$
declare
  local timestamp := now() at time zone 'America/Sao_Paulo'; day text := to_char(local, 'YYYY-MM-DD'); slot text := to_char(local, 'YYYY-MM-DD HH24'); week text := to_char(local, 'IYYY-IW');
  prospecting boolean; r record; n int := 0;
begin
  perform private.agent_lock();
  update public.orchestrator_settings set last_run_at = now();
  if exists (select 1 from private.crm_intake where processed_at is null and attempts < 6 and next_attempt_at <= now()) then
    n := n + (public.agent_enqueue('intake.process', null, 'respostas', 'event') is not null)::int;
  end if;
  if private.agent_refusal('sdr', 'messages.reply') is null then
    for r in select prospect_id from public.prospect_messages where direction = 'in' and handled_at is null group by 1 order by min(created_at) limit 20 loop
      n := n + (public.agent_enqueue('sdr.reply', null, r.prospect_id::text, 'event') is not null)::int;
    end loop;
  end if;
  select enabled and stopped_at is null and private.is_business_day(local::date) into prospecting from public.prospecting_settings;
  if prospecting and private.agent_refusal('sdr', 'messages.start') is null then
    n := n + (public.agent_enqueue('sdr.outreach', null, 'autorizados', 'schedule', 'sdr.outreach:' || slot) is not null)::int;
  end if;
  if prospecting and private.agent_refusal('researcher', 'prospects.search') is null then
    n := n + (public.agent_enqueue('researcher.search', null, 'google', 'schedule', 'researcher.search:' || slot) is not null)::int;
  end if;
  for r in select a.id, a.client_id, exists (select 1 from public.optimizer_settings s where s.client_id = a.client_id) as managed
           from public.ad_accounts a join public.clients c on c.id = a.client_id and c.status = 'active' join public.meta_connections m on m.id = a.connection_id and m.status = 'active'
           where a.available order by (select max(created_at) from public.optimizer_runs o where o.ad_account_id = a.id) nulls first, a.id loop
    if r.managed and private.agent_refusal('optimizer', 'campaigns.propose', r.client_id) is null then
      n := n + (public.agent_enqueue('optimizer.evaluate', r.client_id, r.id::text, 'schedule', format('optimizer.evaluate:%s:%s', r.id, day)) is not null)::int;
    end if;
    if private.agent_refusal('analyst', 'analysis.create', r.client_id) is null then
      n := n + (public.agent_enqueue('analyst.analyze', r.client_id, r.id::text, 'schedule', format('analyst.analyze:%s:%s', r.id, week)) is not null)::int;
    end if;
  end loop;
  n := n + (public.agent_enqueue('supervisor.report', null, (date_trunc('week', local)::date - 7)::text, 'schedule', 'supervisor.report:' || week) is not null)::int;
  return n;
end $$;

-- Repasse entre agentes: a análise achou problema, o otimizador avalia. No máximo uma avaliação por dia.
create function public.agent_hand_off(p_parent uuid, p_kind text) returns uuid language plpgsql security definer set search_path = '' as $$
declare t public.agent_tasks; k public.agent_task_kinds;
begin
  select * into t from public.agent_tasks where id = p_parent and status = 'running';
  if not found or (t.kind, p_kind) not in (('analyst.analyze', 'optimizer.evaluate'), ('optimizer.evaluate', 'optimizer.execute')) then raise exception 'Repasse não permitido' using errcode = '22023'; end if;
  select * into k from public.agent_task_kinds where kind = p_kind;
  if private.agent_refusal(k.agent, k.capability, t.client_id) is not null or not exists (select 1 from public.optimizer_settings where client_id = t.client_id) then return null; end if;
  return public.agent_enqueue(p_kind, t.client_id, t.subject, 'agent',
    case when p_kind = 'optimizer.evaluate' then format('optimizer.evaluate:%s:%s', t.subject, to_char(now() at time zone 'America/Sao_Paulo', 'YYYY-MM-DD')) end, t.id);
end $$;

-- ------------------------------------------------------------------ relatório
create function private.orchestrator_report_data(p_since date, p_until date) returns jsonb language sql stable security definer set search_path = '' as $$
  with r as (select p_since::timestamp at time zone 'America/Sao_Paulo' as a, (p_until + 1)::timestamp at time zone 'America/Sao_Paulo' as b)
  select jsonb_build_object(
    'agents', (select jsonb_agg(jsonb_build_object('agent', g.id, 'done', x.done, 'failed', x.failed, 'blocked', x.blocked, 'rejected', x.rejected) order by g.id)
      from public.agents g cross join lateral (select count(*) filter (where status = 'done') done, count(*) filter (where status = 'failed') failed, count(*) filter (where status in ('blocked', 'expired')) blocked,
        count(*) filter (where status = 'rejected') rejected from public.agent_tasks t, r where t.agent = g.id and t.created_at >= r.a and t.created_at < r.b) x),
    'clients', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'leads', l.leads, 'qualified', l.qualified, 'won', l.won, 'meetings', m.n, 'analyses', an.n,
        'proposed', o.proposed, 'executed', o.executed, 'automatic', o.automatic, 'undone', o.undone) order by c.kind, c.name)
      from public.clients c, r
      cross join lateral (select count(*) filter (where x.created_at >= r.a and x.created_at < r.b) leads, count(*) filter (where x.qualified_at >= r.a and x.qualified_at < r.b) qualified,
        count(*) filter (where s.kind = 'won' and x.closed_at >= r.a and x.closed_at < r.b) won from public.crm_leads x join public.crm_stages s on s.id = x.stage_id where x.client_id = c.id) l
      cross join lateral (select count(*) n from public.crm_appointments x where x.client_id = c.id and x.status <> 'canceled' and x.created_at >= r.a and x.created_at < r.b) m
      cross join lateral (select count(*) n from public.campaign_analyses x where x.client_id = c.id and x.created_at >= r.a and x.created_at < r.b) an
      cross join lateral (select count(*) filter (where x.created_at >= r.a and x.created_at < r.b and x.kind <> 'undo') proposed,
        count(*) filter (where x.status in ('executed', 'undone') and x.kind <> 'undo' and x.decided_at >= r.a and x.decided_at < r.b) executed,
        count(*) filter (where x.status in ('executed', 'undone') and x.origin = 'autonomy' and x.decided_at >= r.a and x.decided_at < r.b) automatic,
        count(*) filter (where x.kind = 'undo' and x.status = 'executed' and x.decided_at >= r.a and x.decided_at < r.b) undone from public.optimizer_actions x where x.client_id = c.id) o
      where c.status = 'active'), '[]'),
    'prospecting', (select jsonb_build_object('qualified', (select count(*) from public.prospects where qualified_at >= r.a and qualified_at < r.b),
      'calls', (select count(*) from public.prospect_messages where kind = 'call' and created_at >= r.a and created_at < r.b),
      'sent', (select count(*) from public.prospect_messages where direction = 'out' and kind in ('reply', 'first', 'followup') and status in ('sent', 'delivered', 'read') and created_at >= r.a and created_at < r.b),
      'received', (select count(*) from public.prospect_messages where direction = 'in' and created_at >= r.a and created_at < r.b),
      'opted_out', (select count(*) from public.contact_suppressions where kind = 'phone' and created_at >= r.a and created_at < r.b)) from r),
    'people', (select jsonb_build_object('tasks', (select count(*) from public.agent_tasks where decided_at >= r.a and decided_at < r.b),
      'proposals', (select count(*) from public.optimizer_actions where origin = 'human' and kind <> 'undo' and decided_at >= r.a and decided_at < r.b)) from r))
$$;

create function public.orchestrator_report(p_since date, p_until date) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_agency();
  if p_until < p_since or p_until - p_since > 366 then raise exception 'Período inválido' using errcode = '22023'; end if;
  return private.orchestrator_report_data(p_since, p_until);
end $$;
create function public.orchestrator_save_report(p_since date) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  insert into public.orchestrator_reports (since, until, payload) values (p_since, p_since + 6, private.orchestrator_report_data(p_since, p_since + 6))
  on conflict (since, until) do nothing returning id into v;
  return v;
end $$;

-- Falhas e pendências do momento, calculadas na hora: um alerta nunca fica velho.
create function public.orchestrator_alerts() returns table (kind text, client_id uuid, amount int, since timestamptz, detail text)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_agency();
  return query
  select 'silent', null::uuid, 1, s.last_run_at, null::text from public.orchestrator_settings s where s.last_run_at is null or s.last_run_at < now() - interval '26 hours'
  union all select 'agent_off', null, 1, null, a.id from public.agents a where a.mode = 'off' and a.off_reason is not null
  union all select 'client_paused', r.client_id, 1, r.paused_at, r.agent from public.agent_client_rules r where r.paused_at is not null and r.reason is not null
  union all select 'task_failed', x.client_id, count(*)::int, min(x.finished_at), x.agent from (
    select distinct on (t.kind, t.subject) t.* from public.agent_tasks t where t.status in ('done', 'failed') and t.finished_at > now() - interval '7 days' order by t.kind, t.subject, t.finished_at desc) x
    where x.status = 'failed' group by x.client_id, x.agent
  union all select 'intake_failed', null, count(*)::int, min(i.created_at), null from private.crm_intake i where i.processed_at is null and i.attempts > 0 having count(*) > 0
  union all select case when m.status = 'expired' or m.expires_at < now() then 'meta_expired' else 'meta_expiring' end, null, 1, m.expires_at, m.name from public.meta_connections m
    where m.status = 'expired' or m.expires_at < now() + interval '10 days'
  union all select 'action_uncertain', o.client_id, count(*)::int, min(o.decided_at), null from public.optimizer_actions o
    where o.status = 'uncertain' or (o.status = 'executing' and o.decided_at < now() - interval '5 minutes') group by o.client_id
  union all select 'message_uncertain', null, count(*)::int, min(p.created_at), null from public.prospect_messages p where p.status = 'uncertain' and p.created_at > now() - interval '7 days' having count(*) > 0
  union all select 'reply_late', null, count(distinct p.prospect_id)::int, min(p.created_at), null from public.prospect_messages p where p.direction = 'in' and p.handled_at is null and p.created_at < now() - interval '1 hour' having count(*) > 0;
end $$;

-- ------------------------------------------------------------------- pessoas
create function private.require_owner() returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.agency_members where user_id = auth.uid() and role = 'owner') then raise exception 'Só o dono pode mudar isso' using errcode = '42501'; end if;
end $$;

create function public.agent_decide(p_task uuid, p_approve boolean, p_note text default null) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_agency();
  perform private.agent_lock();
  update public.agent_tasks set status = case when p_approve then 'queued' else 'rejected' end, note = nullif(trim(left(p_note, 500)), ''), decided_by = auth.uid(), decided_at = now(),
    finished_at = case when not p_approve then now() end where id = p_task and status = 'waiting' and created_at >= now() - interval '24 hours';
  if not found then raise exception 'Esta tarefa já foi decidida ou venceu' using errcode = '22023'; end if;
end $$;

create function public.agent_retry(p_task uuid) returns void language plpgsql security definer set search_path = '' as $$
declare t public.agent_tasks;
begin
  perform private.require_agency();
  perform private.agent_lock();
  select * into t from public.agent_tasks where id = p_task for update;
  if t.id is null or t.status not in ('failed', 'blocked', 'expired') then raise exception 'Esta tarefa não pode ser repetida' using errcode = '22023'; end if;
  if exists (select 1 from public.agent_tasks where kind = t.kind and subject = t.subject and status in ('waiting', 'queued', 'running')) then raise exception 'Já existe uma tarefa igual em andamento' using errcode = '22023'; end if;
  update public.agent_tasks set status = 'queued', attempts = 0, error = null, note = 'Repetida por uma pessoa', not_before = now(), finished_at = null, decided_by = auth.uid(), decided_at = now() where id = t.id;
end $$;

create function public.agent_cancel(p_task uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_agency();
  perform private.agent_lock();
  update public.agent_tasks set status = 'cancelled', finished_at = now() where id = p_task and status in ('waiting', 'queued');
  if not found then raise exception 'Esta tarefa já começou ou terminou' using errcode = '22023'; end if;
end $$;

create function public.save_agent(p_agent text, p_mode text, p_max int) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_owner();
  update public.agents set enabled_at = case when mode = 'off' and p_mode <> 'off' then now() else enabled_at end, mode = p_mode, off_reason = null, max_tasks_per_day = p_max where id = p_agent and not essential;
  if not found or p_max is null then raise exception 'Este agente não pode ser alterado' using errcode = '22023'; end if;
end $$;

create function public.set_agent_permission(p_agent text, p_capability text, p_granted boolean) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_owner();
  update public.agent_permissions p set granted = p_granted from public.agents a where a.id = p.agent and not a.essential and p.agent = p_agent and p.capability = p_capability;
  if not found then raise exception 'Este agente nunca pode ter esta permissão' using errcode = '22023'; end if;
end $$;

create function public.set_agent_client_pause(p_agent text, p_client uuid, p_paused boolean) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_agency();
  insert into public.agent_client_rules (agent, client_id, paused_at) values (p_agent, p_client, case when p_paused then now() end)
  on conflict (agent, client_id) do update set paused_at = excluded.paused_at, reason = null, released_at = case when p_paused then public.agent_client_rules.released_at else now() end;
end $$;

-- Para tudo, inclusive as travas de cada módulo. Religar a central não religa os módulos.
create function public.orchestrator_stop() returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_agency();
  update public.orchestrator_settings set stopped_at = now(), stopped_by = auth.uid();
  perform public.optimizer_stop(null, 'Parada geral pela Central');
  perform public.prospecting_set_stopped(true);
  insert into public.audit_log (actor_id, action, entity) values (auth.uid(), 'stop', 'orchestrator');
end $$;
create function public.orchestrator_resume() returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_agency();
  update public.orchestrator_settings set stopped_at = null, stopped_by = null;
  insert into public.audit_log (actor_id, action, entity) values (auth.uid(), 'resume', 'orchestrator');
end $$;

-- --------------------------------------------------------------------- acesso
do $$
declare t text;
begin
  foreach t in array array['orchestrator_settings', 'agents', 'agent_permissions', 'agent_client_rules', 'agent_task_kinds', 'agent_tasks', 'agent_task_events', 'orchestrator_reports'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated, service_role', t);
    execute format('grant select on public.%I to authenticated, service_role', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select private.is_agency_member()))', t || '_read', t);
  end loop;
end $$;
revoke execute on function private.agent_task_log(), private.agent_refusal(text, text, uuid), private.agent_guard(), private.agent_lock(), private.agent_breaker(public.agent_tasks),
  private.orchestrator_report_data(date, date), private.require_owner() from public;
revoke execute on function public.agent_book(uuid, timestamptz), public.agent_enqueue(text, uuid, text, text, text, uuid), public.agent_claim(int, uuid), public.agent_finish(uuid, uuid, boolean, text, jsonb, text, boolean),
  public.orchestrator_plan(), public.agent_hand_off(uuid, text), public.orchestrator_save_report(date) from public, anon, authenticated;
grant execute on function public.agent_book(uuid, timestamptz), public.agent_enqueue(text, uuid, text, text, text, uuid), public.agent_claim(int, uuid), public.agent_finish(uuid, uuid, boolean, text, jsonb, text, boolean),
  public.orchestrator_plan(), public.agent_hand_off(uuid, text), public.orchestrator_save_report(date) to service_role;
revoke execute on function public.orchestrator_report(date, date), public.orchestrator_alerts(), public.agent_decide(uuid, boolean, text), public.agent_retry(uuid), public.agent_cancel(uuid), public.save_agent(text, text, int),
  public.set_agent_permission(text, text, boolean), public.set_agent_client_pause(text, uuid, boolean), public.orchestrator_stop(), public.orchestrator_resume() from public, anon;
grant execute on function public.orchestrator_report(date, date), public.orchestrator_alerts(), public.agent_decide(uuid, boolean, text), public.agent_retry(uuid), public.agent_cancel(uuid), public.save_agent(text, text, int),
  public.set_agent_permission(text, text, boolean), public.set_agent_client_pause(text, uuid, boolean), public.orchestrator_stop(), public.orchestrator_resume() to authenticated;
