-- Atualização do Shark Forms para o NASS OS. Gerado por scripts/build-update-sql.mjs: não edite à mão.
-- Execute UMA vez, no SQL Editor. Se algo falhar, nada é aplicado.
begin;

-- ===== 20261224000000_rate_limits.sql =====
-- Limite de requisições compartilhado entre todas as instâncias da Vercel.
-- O schema `private` não é exposto pela API do Supabase.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.rate_limits (
  key      text primary key,
  count    integer not null,
  reset_at timestamptz not null
);
create index if not exists rate_limits_reset_idx on private.rate_limits (reset_at);
alter table private.rate_limits enable row level security;

create or replace function public.consume_rate_limit(p_key text, p_limit int, p_window_seconds int)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  allowed boolean;
begin
  -- Limpeza ocasional: evita uma tarefa agendada só para isso.
  if random() < 0.01 then
    delete from private.rate_limits where reset_at < now() - interval '1 hour';
  end if;

  insert into private.rate_limits as r (key, count, reset_at)
  values (p_key, 1, now() + make_interval(secs => p_window_seconds))
  on conflict (key) do update set
    count    = case when r.reset_at <= now() then 1 else r.count + 1 end,
    reset_at = case when r.reset_at <= now() then excluded.reset_at else r.reset_at end
  returning r.count <= p_limit into allowed;
  return allowed;
end;
$$;

revoke execute on function public.consume_rate_limit(text, int, int) from public, anon, authenticated;
grant execute on function public.consume_rate_limit(text, int, int) to service_role;

-- ===== 20261225000000_nass_core.sql =====
-- =============================================================================
-- NASS OS — núcleo: clientes, equipe, permissões e auditoria.
-- Todo dado de cliente tem client_id e é isolado por RLS.
-- Compatível com o código anterior: is_admin() e forms continuam funcionando.
-- =============================================================================

-- ------------------------------------------------------------------ clientes
-- A própria NASS é uma linha (kind = 'agency'): o CRM comercial dela usa a mesma
-- estrutura, com o mesmo isolamento, dos CRMs dos clientes.
create table public.clients (
  id            uuid primary key default gen_random_uuid(),
  kind          text not null default 'client' check (kind in ('agency', 'client')),
  name          text not null check (char_length(name) between 1 and 120),
  slug          text not null unique check (char_length(slug) between 2 and 60 and slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  status        text not null default 'active' check (status in ('active', 'paused', 'archived')),
  segment       text check (char_length(segment) <= 80),
  city          text check (char_length(city) <= 80),
  contact_name  text check (char_length(contact_name) <= 120),
  contact_email text check (char_length(contact_email) <= 200),
  contact_phone text check (char_length(contact_phone) <= 40),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint clients_agency_active check (kind <> 'agency' or status = 'active')
);
create unique index clients_single_agency on public.clients (kind) where kind = 'agency';
create trigger clients_set_updated_at before update on public.clients
  for each row execute function public.set_updated_at();

insert into public.clients (kind, name, slug) values ('agency', 'NASS Company', 'nass-company');

-- -------------------------------------------------------------------- equipe
create table public.profiles (
  user_id   uuid primary key references auth.users (id) on delete cascade,
  full_name text not null check (char_length(full_name) between 1 and 120)
);

-- Papéis da agência: enxergam todos os clientes.
create table public.agency_members (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  role       text not null check (role in ('owner', 'admin')),
  created_at timestamptz not null default now()
);

-- Papéis por cliente: enxergam só os clientes em que estão.
create table public.client_members (
  client_id  uuid not null references public.clients (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  role       text not null check (role in ('traffic_manager', 'sdr', 'client_viewer')),
  created_at timestamptz not null default now(),
  primary key (client_id, user_id)
);
create index client_members_user_idx on public.client_members (user_id);

create table public.role_permissions (
  role       text not null,
  permission text not null,
  primary key (role, permission)
);
insert into public.role_permissions (role, permission)
select r, p from unnest(array['owner', 'admin']) r,
  unnest(array['leads.read', 'leads.write', 'leads.delete', 'leads.export', 'stages.manage',
               'clients.manage', 'members.manage', 'audit.read']) p
union all values
  ('traffic_manager', 'leads.read'),
  ('sdr', 'leads.read'), ('sdr', 'leads.write'),
  ('client_viewer', 'leads.read');

-- Administradores atuais viram donos; quem for incluído em app_admins depois também.
insert into public.agency_members (user_id, role) select user_id, 'owner' from public.app_admins;
insert into public.profiles (user_id, full_name)
select u.id, left(coalesce(nullif(split_part(u.email, '@', 1), ''), 'Administrador'), 120)
from auth.users u join public.app_admins a on a.user_id = u.id;

create function private.app_admin_to_owner() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.agency_members (user_id, role) values (new.user_id, 'owner') on conflict (user_id) do nothing;
  insert into public.profiles (user_id, full_name)
  select u.id, left(coalesce(nullif(split_part(u.email, '@', 1), ''), 'Administrador'), 120)
  from auth.users u where u.id = new.user_id
  on conflict (user_id) do nothing;
  return new;
end $$;
create trigger app_admins_to_owner after insert on public.app_admins
  for each row execute function private.app_admin_to_owner();

-- --------------------------------------------------------- funções de acesso
-- Única fonte das permissões: usada pelo RLS e pelo código.
create function private.clients_with(p_permission text) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select c.id from public.clients c
  where exists (
    select 1 from public.agency_members m join public.role_permissions p on p.role = m.role
    where m.user_id = (select auth.uid()) and p.permission = p_permission)
  union
  select m.client_id from public.client_members m
  join public.role_permissions p on p.role = m.role
  join public.clients c on c.id = m.client_id and c.status <> 'archived'
  where m.user_id = (select auth.uid()) and p.permission = p_permission
$$;

create function private.is_agency_member() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.agency_members where user_id = (select auth.uid()))
$$;

create function private.can_access_client(p_user uuid, p_client uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.agency_members where user_id = p_user)
      or exists (select 1 from public.client_members where user_id = p_user and client_id = p_client)
$$;

create function private.agency_client_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.clients where kind = 'agency'
$$;

create function private.visible_profiles() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select user_id from public.agency_members
  where exists (select 1 from public.client_members where user_id = (select auth.uid())) or private.is_agency_member()
  union select user_id from public.client_members where private.is_agency_member()
  union select o.user_id from public.client_members me
    join public.client_members o on o.client_id = me.client_id where me.user_id = (select auth.uid())
  union select (select auth.uid())
$$;

revoke execute on all functions in schema private from public;
grant usage on schema private to authenticated, service_role;
grant execute on function private.clients_with(text), private.is_agency_member(),
  private.agency_client_id(), private.visible_profiles() to authenticated;
grant execute on function private.agency_client_id() to service_role;

-- is_admin() mantém o significado (administra tudo), agora lendo a equipe da agência.
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.agency_members where user_id = (select auth.uid()))
$$;

-- O que o usuário logado pode fazer, por cliente. Vazio = sem acesso.
create function public.my_access()
returns table (client_id uuid, kind text, name text, slug text, status text, role text, permissions text[])
language sql stable security definer set search_path = '' as $$
  with mine as (
    select c.id, coalesce(a.role, m.role) as role
    from public.clients c
    left join public.agency_members a on a.user_id = (select auth.uid())
    left join public.client_members m on m.client_id = c.id and m.user_id = (select auth.uid())
    where a.role is not null or (m.role is not null and c.status <> 'archived')
  )
  select c.id, c.kind, c.name, c.slug, c.status, mine.role,
         array(select p.permission from public.role_permissions p where p.role = mine.role order by 1)
  from mine join public.clients c on c.id = mine.id
  order by (c.kind = 'agency') desc, c.name
$$;
revoke execute on function public.my_access() from public, anon;
grant execute on function public.my_access() to authenticated;

-- ----------------------------------------------------------------- auditoria
-- Só o banco escreve, por gatilhos. Ninguém altera ou apaga pela API.
create table public.audit_log (
  id         bigint generated always as identity primary key,
  client_id  uuid,
  actor_id   uuid,
  action     text not null,
  entity     text not null,
  entity_id  text,
  changes    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index audit_log_client_idx on public.audit_log (client_id, created_at desc);
create index audit_log_created_idx on public.audit_log (created_at desc);

-- Dados pessoais não são copiados para a auditoria: registra apenas que mudaram.
create function private.audit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  hidden constant text[] := array['name', 'company', 'email', 'phone', 'city', 'notes', 'contact_name', 'contact_email',
                                  'contact_phone', 'full_name', 'lost_reason', 'title', 'location', 'url'];
  ignored constant text[] := array['updated_at', 'stage_changed_at', 'search'];
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) else '{}' end;
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) else '{}' end;
  row_data jsonb := case when tg_op = 'DELETE' then o else n end;
  diff jsonb := '{}';
  k text;
begin
  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(n) loop
      if not (k = any (ignored)) and n -> k is distinct from o -> k then
        diff := diff || jsonb_build_object(k,
          case when k = any (hidden) and not (tg_table_name = 'clients' and k = 'name') then '"(alterado)"'::jsonb
               else jsonb_build_object('de', o -> k, 'para', n -> k) end);
      end if;
    end loop;
    if diff = '{}' then return null; end if;
  elsif row_data ? 'role' then
    diff := jsonb_build_object('role', row_data -> 'role', 'user_id', row_data -> 'user_id');
  end if;
  insert into public.audit_log (client_id, actor_id, action, entity, entity_id, changes)
  values (
    case when tg_table_name = 'clients' then (row_data ->> 'id')::uuid else (row_data ->> 'client_id')::uuid end,
    auth.uid(), lower(tg_op), tg_table_name, coalesce(row_data ->> 'id', row_data ->> 'user_id'), diff);
  return null;
end $$;

create trigger clients_audit after insert or update or delete on public.clients
  for each row execute function private.audit();
create trigger agency_members_audit after insert or update or delete on public.agency_members
  for each row execute function private.audit();
create trigger client_members_audit after insert or update or delete on public.client_members
  for each row execute function private.audit();

-- --------------------------------------------------------- gestão da equipe
-- Funções em vez de escrita direta: concentram as regras de quem pode o quê.
create function public.add_member(p_email text, p_full_name text, p_role text, p_client_id uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  caller text := (select role from public.agency_members where user_id = auth.uid());
  target uuid := (select id from auth.users where lower(email) = lower(trim(p_email)));
begin
  if caller is null then raise exception 'Sem permissão para gerenciar a equipe' using errcode = '42501'; end if;
  if target is null then raise exception 'Usuário não encontrado' using errcode = 'P0002'; end if;
  if target = auth.uid() then raise exception 'Você não pode alterar o próprio acesso' using errcode = '42501'; end if;
  insert into public.profiles (user_id, full_name) values (target, trim(p_full_name))
    on conflict (user_id) do update set full_name = excluded.full_name;
  if p_role in ('owner', 'admin') then
    if caller <> 'owner' then raise exception 'Só o dono pode conceder acesso da agência' using errcode = '42501'; end if;
    insert into public.agency_members (user_id, role) values (target, p_role)
      on conflict (user_id) do update set role = excluded.role;
  else
    if p_client_id is null then raise exception 'Escolha o cliente' using errcode = '22023'; end if;
    -- O CRM comercial é interno: uma pessoa do cliente nunca entra nele.
    if p_role = 'client_viewer' and p_client_id = private.agency_client_id() then
      raise exception 'O papel Cliente não pode ver o CRM comercial da agência' using errcode = '22023';
    end if;
    insert into public.client_members (client_id, user_id, role) values (p_client_id, target, p_role)
      on conflict (client_id, user_id) do update set role = excluded.role;
  end if;
  return target;
end $$;

create function public.remove_member(p_user_id uuid, p_client_id uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  caller text := (select role from public.agency_members where user_id = auth.uid());
begin
  if caller is null then raise exception 'Sem permissão para gerenciar a equipe' using errcode = '42501'; end if;
  if p_user_id = auth.uid() then raise exception 'Você não pode remover o próprio acesso' using errcode = '42501'; end if;
  if p_client_id is null then
    if caller <> 'owner' then raise exception 'Só o dono pode remover acesso da agência' using errcode = '42501'; end if;
    delete from public.agency_members where user_id = p_user_id;
    delete from public.app_admins where user_id = p_user_id;
  else
    delete from public.client_members where user_id = p_user_id and client_id = p_client_id;
  end if;
end $$;

create function public.list_team()
returns table (user_id uuid, full_name text, email text, role text, client_id uuid, client_name text)
language sql stable security definer set search_path = '' as $$
  select m.user_id, p.full_name, u.email::text, m.role, m.client_id, c.name
  from (select a.user_id, a.role, null::uuid as client_id from public.agency_members a
        union all select cm.user_id, cm.role, cm.client_id from public.client_members cm) m
  join auth.users u on u.id = m.user_id
  left join public.profiles p on p.user_id = m.user_id
  left join public.clients c on c.id = m.client_id
  where private.is_agency_member()
  order by (m.client_id is null) desc, c.name, p.full_name
$$;
revoke execute on function public.add_member(text, text, text, uuid), public.remove_member(uuid, uuid), public.list_team() from public, anon;
grant execute on function public.add_member(text, text, text, uuid), public.remove_member(uuid, uuid), public.list_team() to authenticated;

-- --------------------------------------------------------------------- RLS
alter table public.clients enable row level security;
alter table public.profiles enable row level security;
alter table public.agency_members enable row level security;
alter table public.client_members enable row level security;
alter table public.role_permissions enable row level security;
alter table public.audit_log enable row level security;

revoke all on public.clients, public.profiles, public.agency_members, public.client_members,
  public.role_permissions, public.audit_log from anon, authenticated;

grant select on public.clients, public.profiles, public.audit_log to authenticated;
grant insert (name, slug, segment, city, contact_name, contact_email, contact_phone),
      update (name, status, segment, city, contact_name, contact_email, contact_phone)
  on public.clients to authenticated;

create policy clients_read on public.clients for select to authenticated
  using ((select private.is_agency_member()) or id in (select private.clients_with('leads.read')));
create policy clients_insert on public.clients for insert to authenticated
  with check (kind = 'client' and (select private.is_agency_member()));
create policy clients_update on public.clients for update to authenticated
  using (id in (select private.clients_with('clients.manage')))
  with check (id in (select private.clients_with('clients.manage')));
create policy profiles_read on public.profiles for select to authenticated
  using (user_id in (select private.visible_profiles()));
create policy audit_read on public.audit_log for select to authenticated
  using ((select private.is_agency_member()));

-- --------------------------------------------------- formulários por cliente
-- O padrão mantém o código atual funcionando: formulário novo nasce na NASS.
-- Preenchido pelo valor padrão, sem UPDATE: não mexe em updated_at dos formulários.
alter table public.forms add column client_id uuid not null default private.agency_client_id() references public.clients (id);
alter table public.forms add constraint forms_client_id_id_key unique (client_id, id);

-- ===== 20261226000000_crm.sql =====
-- =============================================================================
-- NASS OS — CRM. O mesmo motor atende duas operações, separadas por client_id:
--   A. comercial da NASS (cliente kind = 'agency'): prospecção, propostas, conversão;
--   B. leads das campanhas de cada cliente.
-- Chaves compostas (client_id, ...) impedem ligar dados de clientes diferentes.
-- =============================================================================

-- "(11) 90000-0000" → "+5511900000000". Devolve null se não parecer telefone.
create function private.normalize_phone(p text) returns text
language sql immutable set search_path = '' as $$
  select case
    when d is null then null
    when intl and length(d) between 8 and 15 then '+' || d
    when length(d) in (10, 11) then '+55' || d
    when length(d) between 12 and 15 then '+' || d
  end
  from (select ltrim(regexp_replace(p, '\D', '', 'g'), '0') as d, trim(p) like '+%' as intl) x
$$;

create function private.can_attend(p_user uuid, p_client uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.agency_members where user_id = p_user)
      or exists (select 1 from public.client_members m join public.role_permissions p on p.role = m.role
                 where m.user_id = p_user and m.client_id = p_client and p.permission = 'leads.write')
$$;

-- --------------------------------------------------------------------- etapas
create table public.crm_stages (
  id         uuid primary key default gen_random_uuid(),
  client_id  uuid not null references public.clients (id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 60),
  kind       text not null default 'open' check (kind in ('open', 'won', 'lost')),
  position   integer not null,
  created_at timestamptz not null default now(),
  unique (client_id, id)
);
create index crm_stages_client_idx on public.crm_stages (client_id, position);
create unique index crm_stages_final_uidx on public.crm_stages (client_id, kind) where kind <> 'open';

create function private.seed_stages(p_client uuid, p_kind text) returns void
language sql security definer set search_path = '' as $$
  insert into public.crm_stages (client_id, name, kind, position)
  select p_client, v.name, v.kind, v.position from (values
    ('agency', 'Prospecção', 'open', 10), ('agency', 'Contato feito', 'open', 20), ('agency', 'Qualificada', 'open', 30),
    ('agency', 'Reunião marcada', 'open', 40), ('agency', 'Proposta enviada', 'open', 50),
    ('agency', 'Cliente conquistado', 'won', 1000), ('agency', 'Perdido', 'lost', 1010),
    ('client', 'Novo', 'open', 10), ('client', 'Em contato', 'open', 20), ('client', 'Qualificado', 'open', 30),
    ('client', 'Agendado', 'open', 40), ('client', 'Convertido', 'won', 1000), ('client', 'Perdido', 'lost', 1010)
  ) v (area, name, kind, position) where v.area = p_kind
$$;
select private.seed_stages(id, kind) from public.clients;

create function private.client_created() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.seed_stages(new.id, new.kind);
  return null;
end $$;
create trigger clients_seed_stages after insert on public.clients
  for each row execute function private.client_created();

create function private.keep_one_open_stage() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.kind = 'open' and not exists (
    select 1 from public.crm_stages where client_id = old.client_id and kind = 'open' and id <> old.id) then
    raise exception 'O funil precisa de ao menos uma etapa em aberto' using errcode = '23514';
  end if;
  return old;
end $$;
create trigger crm_stages_keep_one before delete on public.crm_stages
  for each row execute function private.keep_one_open_stage();

-- ---------------------------------------------------------------------- leads
create table public.crm_leads (
  id                  uuid primary key default gen_random_uuid(),
  client_id           uuid not null references public.clients (id),
  stage_id            uuid not null,
  name                text not null check (char_length(name) between 1 and 160),
  company             text check (char_length(company) <= 160),
  phone               text check (phone ~ '^\+[0-9]{8,15}$'),
  email               text check (char_length(email) <= 200),
  city                text check (char_length(city) <= 80),
  value_cents         bigint check (value_cents >= 0),
  owner_id            uuid references auth.users (id) on delete set null,
  source              text not null default 'manual'
                        check (source in ('manual', 'form', 'prospecting', 'referral', 'whatsapp', 'instagram', 'event', 'other')),
  -- Primeira origem. As seguintes ficam em crm_lead_sources.
  form_id             uuid,
  form_title          text,
  campaign            text check (char_length(campaign) <= 200),
  notes               text check (char_length(notes) <= 5000),
  lost_reason         text check (char_length(lost_reason) <= 300),
  converted_client_id uuid references public.clients (id),
  created_by          uuid default auth.uid(),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  stage_changed_at    timestamptz not null default now(),
  closed_at           timestamptz,
  search              text generated always as (translate(lower(
                        coalesce(name, '') || ' ' || coalesce(company, '') || ' ' || coalesce(phone, '') || ' ' || coalesce(email, '')),
                        'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc')) stored,
  unique (client_id, id),
  foreign key (client_id, stage_id) references public.crm_stages (client_id, id),
  foreign key (client_id, form_id) references public.forms (client_id, id) on delete set null (form_id)
);
create unique index crm_leads_phone_uidx on public.crm_leads (client_id, phone) where phone is not null;
create index crm_leads_email_idx on public.crm_leads (client_id, email) where email is not null;
create index crm_leads_stage_idx on public.crm_leads (client_id, stage_id, stage_changed_at desc);
create index crm_leads_created_idx on public.crm_leads (client_id, created_at desc);
create index crm_leads_form_idx on public.crm_leads (client_id, form_id) where form_id is not null;

create table public.crm_lead_sources (
  id           uuid primary key default gen_random_uuid(),
  client_id    uuid not null,
  lead_id      uuid not null,
  form_id      uuid,
  form_title   text,
  response_id  uuid unique,
  utm_source   text, utm_medium text, utm_campaign text, utm_content text, utm_term text,
  created_at   timestamptz not null default now(),
  foreign key (client_id, lead_id) references public.crm_leads (client_id, id) on delete cascade
);
create index crm_lead_sources_lead_idx on public.crm_lead_sources (client_id, lead_id);

-- Histórico: só acrescenta. As linhas do sistema vêm dos gatilhos.
create table public.crm_activities (
  id         uuid primary key default gen_random_uuid(),
  client_id  uuid not null,
  lead_id    uuid not null,
  type       text not null check (type in ('note', 'call', 'whatsapp', 'email', 'meeting',
                                           'created', 'form_response', 'stage_change', 'assigned', 'appointment', 'proposal', 'converted')),
  body       text check (char_length(body) <= 5000),
  meta       jsonb not null default '{}'::jsonb,
  author_id  uuid default auth.uid(),
  created_at timestamptz not null default now(),
  foreign key (client_id, lead_id) references public.crm_leads (client_id, id) on delete cascade
);
create index crm_activities_lead_idx on public.crm_activities (client_id, lead_id, created_at desc);

create table public.crm_appointments (
  id               uuid primary key default gen_random_uuid(),
  client_id        uuid not null,
  lead_id          uuid not null,
  title            text not null check (char_length(title) between 1 and 160),
  starts_at        timestamptz not null,
  duration_minutes integer not null default 30 check (duration_minutes between 5 and 1440),
  location         text check (char_length(location) <= 300),
  status           text not null default 'scheduled' check (status in ('scheduled', 'done', 'no_show', 'canceled')),
  owner_id         uuid references auth.users (id) on delete set null,
  created_by       uuid default auth.uid(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  foreign key (client_id, lead_id) references public.crm_leads (client_id, id) on delete cascade
);
create index crm_appointments_when_idx on public.crm_appointments (client_id, starts_at);
create index crm_appointments_lead_idx on public.crm_appointments (client_id, lead_id);

-- Propostas existem só no comercial da NASS (garantido pela política).
create table public.crm_proposals (
  id          uuid primary key default gen_random_uuid(),
  client_id   uuid not null,
  lead_id     uuid not null,
  title       text not null check (char_length(title) between 1 and 160),
  amount_cents bigint not null check (amount_cents >= 0),
  billing     text not null default 'monthly' check (billing in ('monthly', 'one_time')),
  status      text not null default 'draft' check (status in ('draft', 'sent', 'accepted', 'rejected')),
  valid_until date,
  url         text check (url ~* '^https?://' and char_length(url) <= 500),
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  foreign key (client_id, lead_id) references public.crm_leads (client_id, id) on delete cascade
);
create index crm_proposals_lead_idx on public.crm_proposals (client_id, lead_id);

create trigger crm_leads_set_updated_at before update on public.crm_leads for each row execute function public.set_updated_at();
create trigger crm_appointments_set_updated_at before update on public.crm_appointments for each row execute function public.set_updated_at();
create trigger crm_proposals_set_updated_at before update on public.crm_proposals for each row execute function public.set_updated_at();

-- ------------------------------------------------------------ regras do lead
create function private.lead_before() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  stage_kind text;
begin
  if new.phone is not null and new.phone !~ '^\+[0-9]{8,15}$' then
    new.phone := private.normalize_phone(new.phone);
    if new.phone is null then raise exception 'Telefone inválido' using errcode = '22023'; end if;
  end if;
  new.email := nullif(lower(trim(new.email)), '');
  if new.stage_id is null then
    select id into new.stage_id from public.crm_stages
    where client_id = new.client_id and kind = 'open' order by position limit 1;
  end if;
  if new.owner_id is not null and (tg_op = 'INSERT' or new.owner_id is distinct from old.owner_id)
     and not private.can_attend(new.owner_id, new.client_id) then
    raise exception 'O responsável não atende este cliente' using errcode = '22023';
  end if;
  if tg_op = 'INSERT' or new.stage_id is distinct from old.stage_id then
    select kind into stage_kind from public.crm_stages where id = new.stage_id and client_id = new.client_id;
    new.stage_changed_at := now();
    new.closed_at := case when stage_kind in ('won', 'lost') then now() end;
    if stage_kind is distinct from 'lost' then new.lost_reason := null; end if;
  end if;
  return new;
end $$;
create trigger crm_leads_before before insert or update on public.crm_leads
  for each row execute function private.lead_before();

create function private.lead_after() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    -- Lead de formulário ganha a atividade "form_response" logo em seguida.
    if new.source <> 'form' then
      insert into public.crm_activities (client_id, lead_id, type) values (new.client_id, new.id, 'created');
    end if;
    return null;
  end if;
  if new.stage_id is distinct from old.stage_id then
    insert into public.crm_activities (client_id, lead_id, type, body, meta)
    select new.client_id, new.id, 'stage_change', new.lost_reason,
           jsonb_build_object('from', (select name from public.crm_stages where id = old.stage_id),
                              'to', (select name from public.crm_stages where id = new.stage_id));
  end if;
  if new.owner_id is distinct from old.owner_id then
    insert into public.crm_activities (client_id, lead_id, type, meta)
    values (new.client_id, new.id, 'assigned',
            jsonb_build_object('to', (select full_name from public.profiles where user_id = new.owner_id)));
  end if;
  return null;
end $$;
create trigger crm_leads_after after insert or update on public.crm_leads
  for each row execute function private.lead_after();

create function private.appointment_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_when = 'BEFORE' then
    if new.owner_id is not null and (tg_op = 'INSERT' or new.owner_id is distinct from old.owner_id)
       and not private.can_attend(new.owner_id, new.client_id) then
      raise exception 'O responsável não atende este cliente' using errcode = '22023';
    end if;
    return new;
  end if;
  if tg_op = 'INSERT' or new.status is distinct from old.status or new.starts_at is distinct from old.starts_at then
    insert into public.crm_activities (client_id, lead_id, type, body, meta)
    values (new.client_id, new.lead_id, 'appointment', new.title,
            jsonb_build_object('status', new.status, 'starts_at', new.starts_at));
  end if;
  return null;
end $$;
create trigger crm_appointments_before before insert or update on public.crm_appointments
  for each row execute function private.appointment_change();
create trigger crm_appointments_after after insert or update on public.crm_appointments
  for each row execute function private.appointment_change();

create function private.proposal_after() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    insert into public.crm_activities (client_id, lead_id, type, body, meta)
    values (new.client_id, new.lead_id, 'proposal', new.title,
            jsonb_build_object('status', new.status, 'amount_cents', new.amount_cents));
  end if;
  return null;
end $$;
create trigger crm_proposals_after after insert or update on public.crm_proposals
  for each row execute function private.proposal_after();

create trigger crm_leads_audit after insert or update or delete on public.crm_leads for each row execute function private.audit();
create trigger crm_stages_audit after insert or update or delete on public.crm_stages for each row execute function private.audit();
create trigger crm_appointments_audit after insert or update or delete on public.crm_appointments for each row execute function private.audit();
create trigger crm_proposals_audit after insert or update or delete on public.crm_proposals for each row execute function private.audit();

-- ---------------------------------------------------- resposta → lead (fila)
-- O gatilho só enfileira, na mesma transação da resposta. O processamento é
-- separado: se falhar, a resposta continua salva e a fila tenta de novo.
create table private.crm_intake (
  response_id     uuid primary key,
  attempts        integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  processed_at    timestamptz,
  last_error      text,
  created_at      timestamptz not null default now()
);
create index crm_intake_pending_idx on private.crm_intake (next_attempt_at) where processed_at is null;
alter table private.crm_intake enable row level security;

create function private.enqueue_response() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into private.crm_intake (response_id) values (new.id) on conflict do nothing;
  return null;
end $$;
create trigger responses_to_crm_insert after insert on public.responses
  for each row when (new.status = 'completed') execute function private.enqueue_response();
create trigger responses_to_crm_update after update of status on public.responses
  for each row when (new.status = 'completed' and old.status <> 'completed') execute function private.enqueue_response();

create function private.lead_from_response(p_response uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  r record; b jsonb; v text; t text;
  v_name text; v_first_text text; v_company text; v_city text; v_email text; v_phone text; v_lead uuid;
begin
  select resp.answers, resp.metadata, resp.completed_at, f.id as form_id, f.title, f.client_id,
         coalesce(f.published_schema, f.schema) -> 'blocks' as blocks
    into r
    from public.responses resp join public.forms f on f.id = resp.form_id where resp.id = p_response;
  if not found or exists (select 1 from public.crm_lead_sources where response_id = p_response) then return null; end if;

  for b in select * from jsonb_array_elements(case when jsonb_typeof(r.blocks) = 'array' then r.blocks else '[]' end) loop
    v := nullif(trim(r.answers ->> (b ->> 'id')), '');
    t := lower(coalesce(b ->> 'title', ''));
    continue when v is null;
    case b ->> 'type'
      when 'name' then v_name := coalesce(v_name, v);
      when 'email' then v_email := coalesce(v_email, v);
      when 'phone' then v_phone := coalesce(v_phone, private.normalize_phone(v));
      when 'short_text' then
        if t ~ 'whats|telefone|celular' then v_phone := coalesce(v_phone, private.normalize_phone(v));
        elsif t ~ 'e-?mail' then v_email := coalesce(v_email, v);
        elsif t ~ 'empresa|cl[ií]nica|consult[óo]rio|neg[óo]cio' then v_company := coalesce(v_company, v);
        elsif t ~ 'cidade' then v_city := coalesce(v_city, v);
        elsif t ~ 'nome' then v_name := coalesce(v_name, v);
        end if;
      else null;
    end case;
  end loop;
  v_email := left(lower(v_email), 200);

  -- Uma resposta por vez em cada cliente: evita dois leads para a mesma pessoa.
  perform pg_advisory_xact_lock(hashtextextended(r.client_id::text, 0));
  if v_phone is not null then
    select id into v_lead from public.crm_leads where client_id = r.client_id and phone = v_phone;
  end if;
  if v_lead is null and v_email is not null then
    select id into v_lead from public.crm_leads
    where client_id = r.client_id and email = v_email and (phone is null or v_phone is null) order by created_at limit 1;
  end if;

  if v_lead is null then
    insert into public.crm_leads (client_id, name, company, phone, email, city, source, form_id, form_title, campaign, created_at)
    values (r.client_id, left(coalesce(v_name, v_company, v_email, v_phone, 'Lead sem nome'), 160), left(v_company, 160), v_phone, v_email,
            left(v_city, 80), 'form', r.form_id, r.title, left(nullif(r.metadata ->> 'utm_campaign', ''), 200), coalesce(r.completed_at, now()))
    returning id into v_lead;
  else
    -- Só completa o que falta: uma resposta pública nunca sobrescreve o cadastro.
    update public.crm_leads set phone = coalesce(phone, v_phone), email = coalesce(email, v_email),
      company = coalesce(company, left(v_company, 160)), city = coalesce(city, left(v_city, 80)) where id = v_lead;
  end if;

  insert into public.crm_lead_sources (client_id, lead_id, form_id, form_title, response_id, utm_source, utm_medium, utm_campaign, utm_content, utm_term, created_at)
  values (r.client_id, v_lead, r.form_id, r.title, p_response, left(r.metadata ->> 'utm_source', 200), left(r.metadata ->> 'utm_medium', 200),
          left(r.metadata ->> 'utm_campaign', 200), left(r.metadata ->> 'utm_content', 200), left(r.metadata ->> 'utm_term', 200),
          coalesce(r.completed_at, now()));
  insert into public.crm_activities (client_id, lead_id, type, body, meta, created_at)
  values (r.client_id, v_lead, 'form_response', r.title, jsonb_build_object('response_id', p_response), coalesce(r.completed_at, now()));
  return v_lead;
end $$;

create function public.process_crm_intake(p_limit int default 20) returns int
language plpgsql security definer set search_path = '' as $$
declare
  item record; done int := 0;
begin
  for item in select response_id, attempts from private.crm_intake
              where processed_at is null and attempts < 6 and next_attempt_at <= now()
              order by created_at limit p_limit for update skip locked loop
    begin
      perform private.lead_from_response(item.response_id);
      update private.crm_intake set processed_at = now(), last_error = null where response_id = item.response_id;
      done := done + 1;
    exception when others then
      -- 1, 5, 25 min, ~2 h, ~10 h. Depois fica parado em "falhou", visível em crm_intake_failures().
      update private.crm_intake set attempts = item.attempts + 1, last_error = left(sqlerrm, 500),
        next_attempt_at = now() + make_interval(mins => power(5, item.attempts)::int) where response_id = item.response_id;
    end;
  end loop;
  return done;
end $$;
revoke execute on function public.process_crm_intake(int) from public, anon, authenticated;
grant execute on function public.process_crm_intake(int) to service_role;

-- Respostas que ainda não viraram lead por erro (só a agência vê) e nova tentativa.
create function public.crm_intake_failures() returns table (response_id uuid, attempts int, last_error text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select response_id, attempts, last_error, created_at from private.crm_intake
  where processed_at is null and attempts > 0 and private.is_agency_member() order by created_at desc limit 100
$$;
create function public.retry_crm_intake() returns int
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_agency_member() then raise exception 'Sem permissão' using errcode = '42501'; end if;
  update private.crm_intake set attempts = 0, next_attempt_at = now() where processed_at is null and attempts > 0;
  return public.process_crm_intake(100);
end $$;

-- Respostas já concluídas entram na fila uma vez.
insert into private.crm_intake (response_id, created_at)
select id, coalesce(completed_at, created_at) from public.responses where status = 'completed' on conflict do nothing;

-- Garantia gratuita, dentro do próprio banco: a cada minuto processa o que sobrou.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    execute 'create extension if not exists pg_cron';
    execute $q$select cron.schedule('nass-crm-intake', '* * * * *', 'select public.process_crm_intake(100)')$q$;
  end if;
end $$;

-- ------------------------------------------------------------ ações compostas
-- Oportunidade da NASS → cliente da agência, numa só transação.
create function public.convert_lead_to_client(p_lead uuid, p_slug text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  l public.crm_leads; v_client uuid;
begin
  select * into l from public.crm_leads where id = p_lead for update;
  if not found or not private.is_agency_member() or l.client_id <> private.agency_client_id() then
    raise exception 'Sem permissão para converter' using errcode = '42501';
  end if;
  if l.converted_client_id is not null then raise exception 'Esta oportunidade já virou cliente' using errcode = '22023'; end if;
  insert into public.clients (name, slug, city, contact_name, contact_email, contact_phone)
  values (left(coalesce(l.company, l.name), 120), p_slug, l.city, left(l.name, 120), l.email, l.phone) returning id into v_client;
  update public.crm_leads set converted_client_id = v_client,
    stage_id = (select id from public.crm_stages where client_id = l.client_id and kind = 'won') where id = p_lead;
  insert into public.crm_activities (client_id, lead_id, type, meta)
  values (l.client_id, p_lead, 'converted', jsonb_build_object('client_id', v_client, 'slug', p_slug));
  return v_client;
end $$;

create function public.assignable_people(p_client uuid) returns table (user_id uuid, full_name text)
language sql stable security definer set search_path = '' as $$
  select p.user_id, p.full_name from public.profiles p
  where p_client in (select private.clients_with('leads.read')) and private.can_attend(p.user_id, p_client)
  order by p.full_name
$$;

-- Exportar tira dados do sistema: confere a permissão e registra antes.
create function public.log_crm_export(p_client uuid, p_rows int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_client not in (select private.clients_with('leads.export')) then
    raise exception 'Sem permissão para exportar' using errcode = '42501';
  end if;
  insert into public.audit_log (client_id, actor_id, action, entity, changes)
  values (p_client, auth.uid(), 'export', 'crm_leads', jsonb_build_object('linhas', p_rows));
end $$;

-- Leitura com a permissão de quem chama (security invoker): o RLS vale aqui dentro.
create function public.crm_filter_options(p_client uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'campaigns', coalesce((select jsonb_agg(c order by c) from (
      select distinct campaign c from public.crm_leads where client_id = p_client and campaign is not null limit 200) x), '[]'),
    'forms', coalesce((select jsonb_agg(jsonb_build_object('id', form_id, 'title', title) order by title) from (
      select form_id, max(form_title) title from public.crm_leads where client_id = p_client and form_id is not null group by form_id) x), '[]'))
$$;

create function public.crm_report(p_client uuid, p_from timestamptz default null, p_to timestamptz default null) returns jsonb
language sql stable set search_path = '' as $$
  with l as (
    select x.*, s.kind, s.name as stage_name, s.position as stage_position, p.full_name as owner_name
    from public.crm_leads x
    join public.crm_stages s on s.id = x.stage_id
    left join public.profiles p on p.user_id = x.owner_id
    where x.client_id = p_client and (p_from is null or x.created_at >= p_from) and (p_to is null or x.created_at < p_to)
  ),
  dims as (
    select 'source' dim, source label, kind, value_cents from l
    union all select 'campaign', coalesce(campaign, 'Sem campanha'), kind, value_cents from l
    union all select 'form', coalesce(form_title, 'Sem formulário'), kind, value_cents from l
    union all select 'owner', coalesce(owner_name, 'Sem responsável'), kind, value_cents from l
    union all select 'lost_reason', coalesce(lost_reason, 'Não informado'), kind, value_cents from l where kind = 'lost'
  ),
  grouped as (
    select dim, label, count(*) total, count(*) filter (where kind = 'won') won,
           coalesce(sum(value_cents) filter (where kind = 'won'), 0) won_value,
           row_number() over (partition by dim order by count(*) desc, label) rn
    from dims group by dim, label
  )
  select jsonb_build_object(
    'total', (select count(*) from l),
    'open', (select count(*) from l where kind = 'open'),
    'won', (select count(*) from l where kind = 'won'),
    'lost', (select count(*) from l where kind = 'lost'),
    'open_value', (select coalesce(sum(value_cents), 0) from l where kind = 'open'),
    'won_value', (select coalesce(sum(value_cents), 0) from l where kind = 'won'),
    'stages', (select coalesce(jsonb_agg(jsonb_build_object('label', s.name, 'kind', s.kind,
                 'total', (select count(*) from l where l.stage_id = s.id)) order by s.position), '[]')
               from public.crm_stages s where s.client_id = p_client),
    'groups', (select coalesce(jsonb_object_agg(dim, items), '{}') from (
                 select dim, jsonb_agg(jsonb_build_object('label', label, 'total', total, 'won', won, 'won_value', won_value) order by rn) items
                 from grouped where rn <= 10 group by dim) g),
    'appointments', (select jsonb_build_object('total', count(*), 'done', count(*) filter (where status = 'done'),
                       'no_show', count(*) filter (where status = 'no_show'))
                     from public.crm_appointments a where a.client_id = p_client
                       and (p_from is null or a.starts_at >= p_from) and (p_to is null or a.starts_at < p_to)))
$$;

revoke execute on all functions in schema private from public;
revoke execute on function public.crm_intake_failures(), public.retry_crm_intake(), public.convert_lead_to_client(uuid, text),
  public.assignable_people(uuid), public.log_crm_export(uuid, int), public.crm_filter_options(uuid),
  public.crm_report(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function public.crm_intake_failures(), public.retry_crm_intake(), public.convert_lead_to_client(uuid, text),
  public.assignable_people(uuid), public.log_crm_export(uuid, int), public.crm_filter_options(uuid),
  public.crm_report(uuid, timestamptz, timestamptz) to authenticated;

-- ----------------------------------------------------------------------- RLS
alter table public.crm_stages enable row level security;
alter table public.crm_leads enable row level security;
alter table public.crm_lead_sources enable row level security;
alter table public.crm_activities enable row level security;
alter table public.crm_appointments enable row level security;
alter table public.crm_proposals enable row level security;

revoke all on public.crm_stages, public.crm_leads, public.crm_lead_sources, public.crm_activities,
  public.crm_appointments, public.crm_proposals from anon, authenticated;

-- Privilégio por coluna: client_id e os vínculos de origem não mudam depois de criados.
grant select on public.crm_stages, public.crm_leads, public.crm_lead_sources, public.crm_activities,
  public.crm_appointments, public.crm_proposals to authenticated;
grant insert (client_id, name, position), update (name, position), delete on public.crm_stages to authenticated;
grant insert (client_id, stage_id, name, company, phone, email, city, value_cents, owner_id, source, campaign, notes),
      update (stage_id, name, company, phone, email, city, value_cents, owner_id, source, campaign, notes, lost_reason),
      delete on public.crm_leads to authenticated;
grant insert (client_id, lead_id, type, body) on public.crm_activities to authenticated;
grant insert (client_id, lead_id, title, starts_at, duration_minutes, location, owner_id),
      update (title, starts_at, duration_minutes, location, owner_id, status) on public.crm_appointments to authenticated;
grant insert (client_id, lead_id, title, amount_cents, billing, status, valid_until, url),
      update (title, amount_cents, billing, status, valid_until, url) on public.crm_proposals to authenticated;

create policy stages_read on public.crm_stages for select to authenticated using (client_id in (select private.clients_with('leads.read')));
create policy stages_insert on public.crm_stages for insert to authenticated with check (client_id in (select private.clients_with('stages.manage')));
create policy stages_update on public.crm_stages for update to authenticated
  using (client_id in (select private.clients_with('stages.manage'))) with check (client_id in (select private.clients_with('stages.manage')));
create policy stages_delete on public.crm_stages for delete to authenticated
  using (kind = 'open' and client_id in (select private.clients_with('stages.manage')));

create policy leads_read on public.crm_leads for select to authenticated using (client_id in (select private.clients_with('leads.read')));
create policy leads_insert on public.crm_leads for insert to authenticated
  with check (source <> 'form' and client_id in (select private.clients_with('leads.write')));
create policy leads_update on public.crm_leads for update to authenticated
  using (client_id in (select private.clients_with('leads.write'))) with check (client_id in (select private.clients_with('leads.write')));
create policy leads_delete on public.crm_leads for delete to authenticated using (client_id in (select private.clients_with('leads.delete')));

create policy sources_read on public.crm_lead_sources for select to authenticated using (client_id in (select private.clients_with('leads.read')));

create policy activities_read on public.crm_activities for select to authenticated using (client_id in (select private.clients_with('leads.read')));
create policy activities_insert on public.crm_activities for insert to authenticated
  with check (type in ('note', 'call', 'whatsapp', 'email', 'meeting') and author_id = (select auth.uid())
              and client_id in (select private.clients_with('leads.write')));

create policy appointments_read on public.crm_appointments for select to authenticated using (client_id in (select private.clients_with('leads.read')));
create policy appointments_insert on public.crm_appointments for insert to authenticated with check (client_id in (select private.clients_with('leads.write')));
create policy appointments_update on public.crm_appointments for update to authenticated
  using (client_id in (select private.clients_with('leads.write'))) with check (client_id in (select private.clients_with('leads.write')));

create policy proposals_read on public.crm_proposals for select to authenticated
  using (client_id = (select private.agency_client_id()) and client_id in (select private.clients_with('leads.read')));
create policy proposals_insert on public.crm_proposals for insert to authenticated
  with check (client_id = (select private.agency_client_id()) and client_id in (select private.clients_with('leads.write')));
create policy proposals_update on public.crm_proposals for update to authenticated
  using (client_id = (select private.agency_client_id()) and client_id in (select private.clients_with('leads.write')))
  with check (client_id = (select private.agency_client_id()) and client_id in (select private.clients_with('leads.write')));

-- ===== 20261226120000_meta_ads.sql =====
-- =============================================================================
-- NASS OS — Meta Marketing API, somente leitura.
-- Um login na Meta (da agência) enxerga contas de vários clientes: cada conta de
-- anúncios só aparece para o cliente a que for atribuída. O token fica cifrado
-- pelo servidor e nenhuma pessoa logada consegue lê-lo.
-- =============================================================================

insert into public.role_permissions (role, permission) values
  ('owner', 'ads.read'), ('admin', 'ads.read'), ('traffic_manager', 'ads.read'), ('client_viewer', 'ads.read'),
  ('owner', 'ads.connect'), ('admin', 'ads.connect');

create table public.meta_connections (
  id           uuid primary key default gen_random_uuid(),
  meta_user_id text not null unique check (meta_user_id ~ '^[0-9]{1,32}$'),
  name         text not null check (char_length(name) between 1 and 200),
  -- 'expired': a Meta recusou o token. É preciso conectar de novo.
  status       text not null default 'active' check (status in ('active', 'expired')),
  expires_at   timestamptz,
  connected_by uuid references auth.users (id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create trigger meta_connections_set_updated_at before update on public.meta_connections
  for each row execute function public.set_updated_at();

-- Separada da conexão para que nenhum select de tela alcance o token.
create table public.meta_connection_tokens (
  connection_id uuid primary key references public.meta_connections (id) on delete cascade,
  ciphertext    text not null check (ciphertext like 'v1.%' and char_length(ciphertext) <= 4000)
);

create table public.ad_accounts (
  id              uuid primary key default gen_random_uuid(),
  connection_id   uuid not null references public.meta_connections (id) on delete cascade,
  client_id       uuid references public.clients (id) on delete set null,
  meta_account_id text not null unique check (meta_account_id ~ '^[0-9]{1,32}$'),
  name            text not null check (char_length(name) between 1 and 200),
  currency        text not null check (currency ~ '^[A-Z]{3}$'),
  timezone        text not null check (char_length(timezone) between 1 and 64),
  account_status  integer not null,
  -- false: a Meta deixou de listar a conta para esta conexão.
  available       boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index ad_accounts_client_idx on public.ad_accounts (client_id) where client_id is not null;
create index ad_accounts_connection_idx on public.ad_accounts (connection_id);
create trigger ad_accounts_set_updated_at before update on public.ad_accounts
  for each row execute function public.set_updated_at();
-- Só a troca de cliente interessa à auditoria; a atualização de nomes, não.
create trigger ad_accounts_audit after update of client_id on public.ad_accounts
  for each row when (old.client_id is distinct from new.client_id) execute function private.audit();

-- Respostas recentes da Meta: poupa o limite de chamadas e cobre instabilidades.
create table public.meta_cache (
  ad_account_id uuid not null references public.ad_accounts (id) on delete cascade,
  key           text not null check (char_length(key) <= 200),
  payload       jsonb not null,
  fetched_at    timestamptz not null default now(),
  primary key (ad_account_id, key)
);

-- ------------------------------------------------------------------- escrita
create function private.require_ads_connect() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.agency_members m join public.role_permissions p on p.role = m.role
    where m.user_id = auth.uid() and p.permission = 'ads.connect'
  ) then raise exception 'Sem permissão para conectar contas de anúncios' using errcode = '42501'; end if;
end $$;

create function private.upsert_ad_accounts(p_connection uuid, p_accounts jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare total int;
begin
  insert into public.ad_accounts as a (connection_id, meta_account_id, name, currency, timezone, account_status)
  select distinct on (x.meta_account_id) p_connection, x.meta_account_id, left(x.name, 200), x.currency, x.timezone, x.account_status
  from jsonb_to_recordset(p_accounts) as x (meta_account_id text, name text, currency text, timezone text, account_status int)
  on conflict (meta_account_id) do update
    set connection_id = excluded.connection_id, name = excluded.name, currency = excluded.currency,
        timezone = excluded.timezone, account_status = excluded.account_status, available = true
    -- Visível em duas conexões: fica com a atual enquanto ela funcionar.
    where a.connection_id = excluded.connection_id or not a.available
       or exists (select 1 from public.meta_connections c where c.id = a.connection_id and c.status <> 'active');

  update public.ad_accounts set available = false
  where connection_id = p_connection and available
    and meta_account_id not in (select e ->> 'meta_account_id' from jsonb_array_elements(p_accounts) e);

  select count(*) into total from public.ad_accounts where connection_id = p_connection and available;
  return total;
end $$;

-- Conexão, token e contas numa transação só: nunca sobra conexão pela metade.
create function public.save_meta_connection(p_meta_user_id text, p_name text, p_expires_at timestamptz, p_ciphertext text, p_accounts jsonb)
returns int language plpgsql security definer set search_path = '' as $$
declare
  conn uuid;
  total int;
begin
  perform private.require_ads_connect();
  insert into public.meta_connections (meta_user_id, name, expires_at, connected_by)
  values (p_meta_user_id, left(p_name, 200), p_expires_at, auth.uid())
  on conflict (meta_user_id) do update
    set name = excluded.name, expires_at = excluded.expires_at, connected_by = excluded.connected_by, status = 'active'
  returning id into conn;
  insert into public.meta_connection_tokens (connection_id, ciphertext) values (conn, p_ciphertext)
  on conflict (connection_id) do update set ciphertext = excluded.ciphertext;
  total := private.upsert_ad_accounts(conn, p_accounts);
  insert into public.audit_log (actor_id, action, entity, entity_id, changes)
  values (auth.uid(), 'connect', 'meta_connections', conn::text, jsonb_build_object('contas', total));
  return total;
end $$;

create function public.sync_ad_accounts(p_connection uuid, p_accounts jsonb) returns int
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_ads_connect();
  return private.upsert_ad_accounts(p_connection, p_accounts);
end $$;

create function public.delete_meta_connection(p_connection uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_ads_connect();
  delete from public.meta_connections where id = p_connection;
  if found then
    insert into public.audit_log (actor_id, action, entity, entity_id) values (auth.uid(), 'disconnect', 'meta_connections', p_connection::text);
  end if;
end $$;

-- Aviso da própria Meta: a pessoa removeu o app ou pediu a exclusão dos dados.
create function public.forget_meta_user(p_meta_user_id text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare conn uuid;
begin
  delete from public.meta_connections where meta_user_id = p_meta_user_id returning id into conn;
  if conn is null then return false; end if;
  insert into public.audit_log (action, entity, entity_id) values ('disconnect', 'meta_connections', conn::text);
  return true;
end $$;

revoke execute on function private.require_ads_connect(), private.upsert_ad_accounts(uuid, jsonb) from public;
revoke execute on function public.save_meta_connection(text, text, timestamptz, text, jsonb), public.sync_ad_accounts(uuid, jsonb),
  public.delete_meta_connection(uuid), public.forget_meta_user(text) from public, anon, authenticated;
grant execute on function public.save_meta_connection(text, text, timestamptz, text, jsonb), public.sync_ad_accounts(uuid, jsonb),
  public.delete_meta_connection(uuid) to authenticated;
grant execute on function public.forget_meta_user(text) to service_role;

-- ----------------------------------------------------------------------- RLS
alter table public.meta_connections enable row level security;
alter table public.meta_connection_tokens enable row level security;
alter table public.ad_accounts enable row level security;
alter table public.meta_cache enable row level security;

revoke all on public.meta_connections, public.meta_connection_tokens, public.ad_accounts, public.meta_cache from anon, authenticated;
grant select on public.meta_connections, public.ad_accounts to authenticated;
grant update (client_id) on public.ad_accounts to authenticated;
-- Token e cache não têm política: só o servidor, com a chave secreta, alcança.
grant select, insert, update, delete on public.meta_connections, public.meta_connection_tokens, public.ad_accounts, public.meta_cache to service_role;

create policy meta_connections_read on public.meta_connections for select to authenticated
  using ((select private.is_agency_member()));
create policy ad_accounts_read on public.ad_accounts for select to authenticated
  using ((select private.is_agency_member()) or client_id in (select private.clients_with('ads.read')));
create policy ad_accounts_assign on public.ad_accounts for update to authenticated
  using ((select private.is_agency_member()))
  with check (client_id is null or client_id in (select private.clients_with('ads.connect')));

-- ===== 20261226180000_campaign_analysis.sql =====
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

-- ===== 20261226200000_optimizer.sql =====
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

-- ===== 20261227100000_prospecting.sql =====
-- =============================================================================
-- NASS OS — prospecção de clínicas. Só a agência vê e usa.
-- Nenhuma mensagem sai sem private/public.prospect_claim_send(): ali ficam base
-- legal, opt-out, janela do WhatsApp, horários, limites e parada de emergência.
-- Do Google só se guarda o place_id; os demais dados vêm do site da clínica.
-- =============================================================================

create table public.prospecting_settings (
  id               boolean primary key default true check (id),
  enabled          boolean not null default false,
  daily_target     int not null default 30 check (daily_target between 1 and 100),
  -- Chamadas à Places API. O teto mensal (900) fica abaixo da faixa gratuita (1.000).
  searches_per_day int not null default 25 check (searches_per_day between 1 and 100),
  min_score        int not null default 50 check (min_score between 30 and 90),
  ufs              text[] not null default '{}',
  contacts_per_day int not null default 30 check (contacts_per_day between 1 and 100),
  sender_name      text not null default 'NASS Company' check (char_length(sender_name) between 2 and 80),
  offer            text not null default 'gestão de tráfego pago para clínicas de estética' check (char_length(offer) between 5 and 200),
  privacy_email    text check (char_length(privacy_email) <= 200),
  meeting_owner    uuid references auth.users (id) on delete set null,
  meeting_minutes  int not null default 30 check (meeting_minutes in (15, 30, 45, 60)),
  meeting_from     int not null default 9 check (meeting_from between 7 and 20),
  meeting_to       int not null default 18 check (meeting_to between 8 and 21),
  search_cursor    int not null default 0,
  stopped_at       timestamptz,
  updated_at       timestamptz not null default now(),
  check (meeting_to > meeting_from)
);
insert into public.prospecting_settings default values;

create table public.prospecting_searches (
  id bigint generated always as identity primary key,
  term text not null, city text not null, uf text not null, page int not null default 1,
  found int, added int, created_at timestamptz not null default now()
);
create index prospecting_searches_when_idx on public.prospecting_searches (created_at desc);

create table public.prospects (
  id              uuid primary key default gen_random_uuid(),
  place_id        text unique,
  source          text not null default 'google' check (source in ('google', 'inbound')),
  status          text not null default 'found' check (status in
                    ('found', 'no_site', 'unreachable', 'rejected', 'qualified', 'talking', 'human', 'meeting', 'opted_out', 'lost')),
  domain          text unique,
  site_url        text check (char_length(site_url) <= 500),
  name            text check (char_length(name) <= 160),
  phone           text unique check (phone ~ '^\+[0-9]{8,15}$'),
  email           text unique check (char_length(email) <= 200),
  instagram       text check (char_length(instagram) <= 60),
  city            text, uf text,
  signals         jsonb not null default '{}',
  score           int, tier text check (tier in ('A', 'B', 'C')),
  reasons         jsonb not null default '[]',
  strategy        jsonb not null default '{}',
  -- O que a própria clínica respondeu, e a pergunta em aberto.
  answers         jsonb not null default '{}',
  pending         text,
  human_reason    text check (char_length(human_reason) <= 300),
  auto_replies    int not null default 0,
  retry_at        timestamptz,
  lead_id         uuid references public.crm_leads (id) on delete set null,
  qualified_at    timestamptz, contacted_at timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index prospects_status_idx on public.prospects (status, score desc);
create index prospects_lead_idx on public.prospects (lead_id);
create trigger prospects_set_updated_at before update on public.prospects for each row execute function public.set_updated_at();

-- Registro das bases legais por canal, com a evidência.
create table public.contact_permissions (
  id          uuid primary key default gen_random_uuid(),
  prospect_id uuid not null references public.prospects (id) on delete cascade,
  channel     text not null check (channel in ('phone', 'whatsapp', 'email')),
  basis       text not null check (basis in ('legitimate_interest', 'consent', 'inbound')),
  evidence    text not null check (char_length(evidence) between 5 and 500),
  recorded_by uuid, created_at timestamptz not null default now(), revoked_at timestamptz,
  -- Interesse legítimo só vale para o telefone comercial publicado.
  check (basis <> 'legitimate_interest' or channel = 'phone')
);
create unique index contact_permissions_active_uidx on public.contact_permissions (prospect_id, channel, basis) where revoked_at is null;

-- Quem pediu para não ser contatado. Só o hash: sobrevive à exclusão dos dados.
create table public.contact_suppressions (
  hash text primary key, kind text not null, reason text not null, created_by uuid, created_at timestamptz not null default now()
);

create table public.prospect_messages (
  id          uuid primary key default gen_random_uuid(),
  prospect_id uuid not null references public.prospects (id) on delete cascade,
  direction   text not null check (direction in ('in', 'out')),
  channel     text not null check (channel in ('phone', 'whatsapp', 'email')),
  kind        text not null check (kind in ('inbound', 'reply', 'first', 'followup', 'human', 'optout', 'call')),
  body        text not null check (char_length(body) <= 4000),
  status      text not null check (status in ('received', 'sending', 'sent', 'delivered', 'read', 'failed', 'uncertain', 'done')),
  intent      text, error text check (char_length(error) <= 300),
  external_id text unique,
  -- Uma resposta automática por mensagem recebida.
  reply_to    uuid unique references public.prospect_messages (id) on delete set null,
  author_id   uuid,
  handled_at  timestamptz,
  created_at  timestamptz not null default now()
);
create index prospect_messages_prospect_idx on public.prospect_messages (prospect_id, created_at);
create index prospect_messages_pending_idx on public.prospect_messages (created_at) where direction = 'in' and handled_at is null;

-- Diário dos agentes: só acrescenta.
create table public.prospect_events (
  id bigint generated always as identity primary key,
  prospect_id uuid not null references public.prospects (id) on delete cascade,
  agent text not null check (agent in ('researcher', 'qualifier', 'strategist', 'sdr', 'scheduler', 'person', 'system')),
  action text not null, detail text check (char_length(detail) <= 500),
  actor_id uuid default auth.uid(), created_at timestamptz not null default now()
);
create index prospect_events_prospect_idx on public.prospect_events (prospect_id, id desc);

-- ------------------------------------------------------------------ internas
-- Dia útil: sem fim de semana, feriado nacional, carnaval e Corpus Christi. Espelhado em schedule.ts.
create function private.is_business_day(d date) returns boolean language plpgsql immutable set search_path = '' as $$
declare
  y int := extract(year from d); a int := y % 19; b int := y / 100; c int := y % 100;
  h int := (19 * a + b - b / 4 - (b - (b + 8) / 25 + 1) / 3 + 15) % 30;
  l int := (32 + 2 * (b % 4) + 2 * (c / 4) - h - c % 4) % 7;
  m int := (a + 11 * h + 22 * l) / 451;
  easter date := make_date(y, (h + l - 7 * m + 114) / 31, (h + l - 7 * m + 114) % 31 + 1);
begin
  return extract(isodow from d) < 6 and to_char(d, 'MM-DD') <> all (array['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '12-25'])
    and d - easter <> all (array[-48, -47, -2, 60]);
end $$;
-- Celular com e sem o nono dígito é o mesmo contato.
create function private.contact_hash(p_kind text, p_value text) returns text language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(p_kind || ':' || regexp_replace(lower(trim(p_value)), case p_kind when 'phone' then '^(\+55[0-9]{2})([6-9][0-9]{7})$' else '^()()$' end, case p_kind when 'phone' then '\19\2' else '' end), 'UTF8')), 'hex')
$$;
create function private.suppressed(p_phone text, p_email text, p_domain text, p_place text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.contact_suppressions where hash = any (array[
    private.contact_hash('phone', p_phone), private.contact_hash('email', p_email),
    private.contact_hash('domain', p_domain), private.contact_hash('place', p_place)]))
$$;
create function private.prospect_log(p_id uuid, p_agent text, p_action text, p_detail text default null) returns void
language sql security definer set search_path = '' as $$
  insert into public.prospect_events (prospect_id, agent, action, detail) values (p_id, p_agent, p_action, left(p_detail, 500))
$$;
create function private.require_agency() returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_agency_member() then raise exception 'Sem permissão' using errcode = '42501'; end if;
end $$;

-- Só anda para a frente no funil, e nunca mexe em cadastro já encerrado.
create function private.prospect_stage(p_lead uuid, p_stage text) returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.crm_leads l set stage_id = t.id
  from public.crm_stages t, public.crm_stages c
  where l.id = p_lead and c.id = l.stage_id and c.kind = 'open'
    and t.client_id = l.client_id and t.name = p_stage and t.kind = 'open' and t.position > c.position;
end $$;
create function private.prospect_activity(p_lead uuid, p_type text, p_body text, p_agent text) returns void
language sql security definer set search_path = '' as $$
  insert into public.crm_activities (client_id, lead_id, type, body, meta)
  select client_id, id, p_type, left(p_body, 5000), jsonb_build_object('agent', p_agent) from public.crm_leads where id = p_lead
$$;

create function private.prospect_block(p_id uuid, p_reason text, p_agent text) returns void language plpgsql security definer set search_path = '' as $$
declare
  r public.prospects;
begin
  select * into r from public.prospects where id = p_id for update;
  if not found then return; end if;
  insert into public.contact_suppressions (hash, kind, reason, created_by)
  select private.contact_hash(v.kind, v.value), v.kind, left(p_reason, 200), auth.uid()
  from (values ('phone', r.phone), ('email', r.email), ('domain', r.domain), ('place', r.place_id)) v (kind, value)
  where v.value is not null on conflict do nothing;
  update public.contact_permissions set revoked_at = now() where prospect_id = p_id and revoked_at is null;
  update public.prospects set status = 'opted_out', pending = null, human_reason = null where id = p_id;
  update public.crm_leads l set stage_id = t.id, lost_reason = 'Pediu para não ser contatada'
  from public.crm_stages t, public.crm_stages c
  where l.id = r.lead_id and c.id = l.stage_id and c.kind = 'open' and t.client_id = l.client_id and t.kind = 'lost';
  perform private.prospect_log(p_id, p_agent, 'opt_out', p_reason);
end $$;

create function private.prospect_permit(p_id uuid, p_channel text, p_basis text, p_evidence text) returns void
language sql security definer set search_path = '' as $$
  insert into public.contact_permissions (prospect_id, channel, basis, evidence, recorded_by)
  values (p_id, p_channel, p_basis, left(p_evidence, 500), auth.uid()) on conflict do nothing
$$;

-- ------------------------------------------------------ Researcher e Qualifier
-- Autoriza UMA chamada à Places API e avança a fila de cidades. null: chega por hoje.
create function public.prospect_claim_search(p_term text, p_city text, p_uf text, p_page int, p_force boolean default false) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  s public.prospecting_settings; today date := (now() at time zone 'America/Sao_Paulo')::date; result bigint;
begin
  select * into s from public.prospecting_settings for update;
  if not s.enabled or s.stopped_at is not null then return null; end if;
  if (select count(*) from public.prospecting_searches where created_at >= now() - interval '31 days') >= 900 then return null; end if;
  if (select count(*) from public.prospecting_searches where (created_at at time zone 'America/Sao_Paulo')::date = today) >= s.searches_per_day then return null; end if;
  if not p_force and (select count(*) from public.prospects where (qualified_at at time zone 'America/Sao_Paulo')::date = today) >= s.daily_target then return null; end if;
  if p_page = 1 then update public.prospecting_settings set search_cursor = search_cursor + 1; end if;
  insert into public.prospecting_searches (term, city, uf, page) values (p_term, p_city, p_uf, p_page) returning id into result;
  return result;
end $$;

create function public.prospect_register(p_search bigint, p_places jsonb) returns table (id uuid, place_id text)
language plpgsql security definer set search_path = '' as $$
declare
  n int;
begin
  return query
  with s as (select * from public.prospecting_searches x where x.id = p_search),
  added as (
    insert into public.prospects as p (place_id, city, uf, status)
    select distinct on (v ->> 'id') v ->> 'id', s.city, s.uf, case when (v ->> 'site')::boolean then 'found' else 'no_site' end
    from jsonb_array_elements(p_places) v, s
    where not private.suppressed(null, null, null, v ->> 'id')
    on conflict do nothing returning p.id, p.place_id)
  select added.id, added.place_id from added;
  get diagnostics n = row_count;
  update public.prospecting_searches x set found = jsonb_array_length(p_places), added = n where x.id = p_search;
end $$;

-- Resultado da pesquisa. Só clínica qualificada tem contato guardado.
create function public.prospect_save_research(p_id uuid, p jsonb) returns text
language plpgsql security definer set search_path = '' as $$
declare
  r public.prospects; st text := p ->> 'status'; agency uuid := private.agency_client_id();
  v_phone text := private.normalize_phone(p ->> 'phone'); v_email text := lower(nullif(trim(p ->> 'email'), '')); v_domain text := lower(p ->> 'domain');
  v_lead uuid; v_kind text; why text;
begin
  perform pg_advisory_xact_lock(hashtextextended('prospect', 0));
  select * into r from public.prospects where id = p_id for update;
  if not found or r.status <> 'found' then return null; end if;
  if st <> 'qualified' then
    update public.prospects set status = st, score = (p ->> 'score')::int, tier = p ->> 'tier', reasons = coalesce(p -> 'reasons', '[]') where id = p_id;
    perform private.prospect_log(p_id, case st when 'rejected' then 'qualifier' else 'researcher' end, st, p ->> 'why');
    return st;
  end if;

  if private.suppressed(v_phone, v_email, v_domain, null) then why := 'Está na lista de não contatar';
  elsif exists (select 1 from public.prospects x where x.id <> p_id and (x.domain = v_domain or x.phone = v_phone or x.email = v_email)) then why := 'Mesma clínica já cadastrada';
  end if;
  if why is null then
    select l.id, s.kind into v_lead, v_kind from public.crm_leads l join public.crm_stages s on s.id = l.stage_id
    where l.client_id = agency and (l.phone = v_phone or (v_email is not null and l.email = v_email)) order by l.created_at limit 1;
    if v_kind in ('won', 'lost') then why := 'Já passou pelo comercial';
    elsif v_lead is not null and exists (select 1 from public.prospects x where x.lead_id = v_lead) then why := 'Mesma clínica já cadastrada';
    end if;
  end if;
  if why is not null then
    update public.prospects set status = 'rejected', reasons = jsonb_build_array(why) where id = p_id;
    perform private.prospect_log(p_id, 'qualifier', 'rejected', why);
    return 'rejected';
  end if;

  if v_lead is null then
    insert into public.crm_leads (client_id, name, company, phone, email, city, source, notes)
    values (agency, left(p ->> 'name', 160), left(p ->> 'name', 160), v_phone, v_email, left(r.city, 80), 'prospecting', left(p ->> 'notes', 5000))
    returning id into v_lead;
  end if;
  update public.prospects set status = 'qualified', domain = v_domain, site_url = p ->> 'site_url', name = left(p ->> 'name', 160), phone = v_phone, email = v_email,
    instagram = left(p ->> 'instagram', 60), signals = coalesce(p -> 'signals', '{}'), score = (p ->> 'score')::int, tier = p ->> 'tier',
    reasons = coalesce(p -> 'reasons', '[]'), strategy = coalesce(p -> 'strategy', '{}'), lead_id = v_lead, qualified_at = now() where id = p_id;
  if v_phone is not null then
    perform private.prospect_permit(p_id, 'phone', 'legitimate_interest', 'Telefone comercial publicado pela clínica em ' || v_domain || ', lido em ' || to_char(now() at time zone 'America/Sao_Paulo', 'DD/MM/YYYY'));
  end if;
  perform private.prospect_log(p_id, 'researcher', 'researched', 'Dados lidos em ' || v_domain);
  perform private.prospect_log(p_id, 'qualifier', 'qualified', 'Nota ' || (p ->> 'score') || ', grupo ' || (p ->> 'tier'));
  perform private.prospect_log(p_id, 'strategist', 'planned', p -> 'strategy' ->> 'angle');
  return 'qualified';
end $$;

-- ------------------------------------------------------------ mensagens (SDR)
-- Recebida. Repetição do mesmo aviso devolve null.
create function public.prospect_inbound(p_channel text, p_address text, p_external_id text, p_body text, p_name text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  r public.prospects; msg uuid; addr text := case when p_channel = 'whatsapp' then private.normalize_phone('+' || ltrim(p_address, '+')) else lower(trim(p_address)) end;
  alt text;
begin
  if addr is null then return null; end if;
  -- O WhatsApp às vezes omite o nono dígito de celulares brasileiros.
  alt := case when addr ~ '^\+55[0-9]{2}[6-9][0-9]{7}$' then left(addr, 5) || '9' || substr(addr, 6) when addr ~ '^\+55[0-9]{2}9[0-9]{8}$' then left(addr, 5) || substr(addr, 7) end;
  perform pg_advisory_xact_lock(hashtextextended('inbound' || addr, 0));
  if exists (select 1 from public.prospect_messages where external_id = p_external_id) then return null; end if;
  select * into r from public.prospects where case when p_channel = 'whatsapp' then phone in (addr, alt) else email = addr end limit 1 for update;
  if not found then
    -- E-mail de desconhecido não é guardado. No WhatsApp, foi a pessoa que procurou a agência.
    if p_channel <> 'whatsapp' then return null; end if;
    insert into public.prospects (source, status, phone, name) values ('inbound', 'human', addr, left(coalesce(nullif(trim(p_name), ''), 'Contato pelo WhatsApp'), 160)) returning * into r;
    update public.prospects set human_reason = 'Procurou a agência pelo WhatsApp' where id = r.id;
  end if;
  insert into public.prospect_messages (prospect_id, direction, channel, kind, body, status, external_id, created_at)
  values (r.id, 'in', p_channel, 'inbound', left(p_body, 4000), 'received', p_external_id, now()) returning id into msg;
  if r.status <> 'opted_out' then
    perform private.prospect_permit(r.id, p_channel, 'inbound', 'A clínica escreveu para a agência em ' || to_char(now() at time zone 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI'));
    update public.prospects set status = case when status in ('qualified', 'lost') then 'talking' else status end, contacted_at = coalesce(contacted_at, now()) where id = r.id;
  end if;
  perform private.prospect_activity(r.lead_id, p_channel, 'Recebida: ' || left(p_body, 4000), 'sdr');
  return msg;
end $$;

create function private.send_refusal(r public.prospects, p_channel text, p_kind text, p_template boolean) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  s public.prospecting_settings := (select x from public.prospecting_settings x);
  local timestamp := now() at time zone 'America/Sao_Paulo';
  last_in timestamptz := (select max(created_at) from public.prospect_messages where prospect_id = r.id and direction = 'in' and channel = p_channel);
begin
  if s.stopped_at is not null then return 'A parada de emergência está ligada'; end if;
  if not s.enabled and p_kind <> 'human' and p_kind <> 'optout' then return 'A prospecção está desligada'; end if;
  if p_channel not in ('whatsapp', 'email') then return 'Canal sem envio pelo sistema'; end if;
  if p_kind = 'optout' then
    if last_in is null or last_in < now() - interval '23 hours 50 minutes' or exists (select 1 from public.prospect_messages where prospect_id = r.id and kind = 'optout') then return 'Confirmação já enviada'; end if;
    return null;
  end if;
  if r.status = 'opted_out' or private.suppressed(r.phone, r.email, r.domain, r.place_id) then return 'Esta clínica pediu para não ser contatada'; end if;
  if not exists (select 1 from public.contact_permissions where prospect_id = r.id and channel = p_channel and basis in ('consent', 'inbound') and revoked_at is null) then
    return 'Falta autorização registrada para este canal';
  end if;
  if p_channel = 'whatsapp' and not p_template and (last_in is null or last_in < now() - interval '23 hours 50 minutes') then
    return 'Passaram 24 horas da última mensagem da clínica: o WhatsApp só aceita modelo aprovado';
  end if;
  if p_kind = 'human' then return null; end if;

  if exists (select 1 from public.prospect_messages where prospect_id = r.id and direction = 'out' and status in ('sending', 'uncertain')) then return 'Há uma mensagem sem confirmação'; end if;
  if p_kind = 'reply' then
    if r.status not in ('talking', 'meeting') then return 'A conversa está com uma pessoa'; end if;
    if r.auto_replies >= 10 then return 'Limite de respostas automáticas'; end if;
    return null;
  end if;
  -- Iniciativa nossa: dia útil, das 9h às 18h, com teto diário.
  if not private.is_business_day(local::date) or local::time < '09:00' or local::time >= '18:00' then return 'Fora do horário comercial'; end if;
  if (select count(*) from public.prospect_messages where direction = 'out' and kind in ('first', 'followup') and (created_at at time zone 'America/Sao_Paulo')::date = local::date) >= s.contacts_per_day then return 'Limite diário de contatos'; end if;
  if r.status not in ('qualified', 'talking') then return 'A conversa está com uma pessoa'; end if;
  if p_kind = 'first' then
    if exists (select 1 from public.prospect_messages where prospect_id = r.id and channel = p_channel and direction = 'out' and status <> 'failed') then return 'A primeira mensagem já foi enviada'; end if;
  elsif last_in is not null or exists (select 1 from public.prospect_messages where prospect_id = r.id and kind = 'followup')
     or not exists (select 1 from public.prospect_messages where prospect_id = r.id and channel = p_channel and kind = 'first' and status in ('sent', 'delivered', 'read') and created_at < now() - interval '3 days') then
    return 'Sem novo contato permitido';
  end if;
  return null;
end $$;

-- Reserva o envio ANTES de chamar o provedor. Erro 22023 traz o motivo da recusa.
create function public.prospect_claim_send(p_id uuid, p_channel text, p_kind text, p_body text, p_reply_to uuid default null, p_template boolean default false, p_author uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  r public.prospects; why text; msg uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('prospect-send', 0));
  select * into r from public.prospects where id = p_id for update;
  if not found then raise exception 'Clínica não encontrada' using errcode = 'P0002'; end if;
  if (p_kind = 'human') <> (p_author is not null) then raise exception 'Autor inválido' using errcode = '22023'; end if;
  why := private.send_refusal(r, p_channel, p_kind, p_template);
  if why is null and p_reply_to is not null and exists (select 1 from public.prospect_messages where reply_to = p_reply_to) then why := 'Já respondida'; end if;
  if why is not null then raise exception '%', why using errcode = '22023'; end if;
  insert into public.prospect_messages (prospect_id, direction, channel, kind, body, status, reply_to, author_id)
  values (p_id, 'out', p_channel, p_kind, p_body, 'sending', p_reply_to, p_author) returning id into msg;
  return msg;
end $$;

create function public.prospect_finish_send(p_message uuid, p_status text, p_external_id text default null, p_error text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  m public.prospect_messages; r public.prospects;
begin
  update public.prospect_messages set status = p_status, external_id = p_external_id, error = left(p_error, 300)
  where id = p_message and status = 'sending' returning * into m;
  if not found then return; end if;
  if p_status = 'sent' then
    update public.prospects set contacted_at = coalesce(contacted_at, now()), auto_replies = case when m.kind = 'human' then 0 when m.kind = 'reply' then auto_replies + 1 else auto_replies end
    where id = m.prospect_id returning * into r;
    if m.kind <> 'optout' then perform private.prospect_stage(r.lead_id, 'Contato feito'); end if;
    perform private.prospect_activity(r.lead_id, m.channel, 'Enviada: ' || m.body, case when m.kind = 'human' then 'person' else 'sdr' end);
  elsif p_status = 'uncertain' then
    update public.prospects set status = 'human', human_reason = 'Mensagem sem confirmação de envio' where id = m.prospect_id and status not in ('opted_out', 'human');
  end if;
  perform private.prospect_log(m.prospect_id, case when m.kind = 'human' then 'person' else 'sdr' end, 'send_' || p_status, coalesce(p_error, m.channel));
end $$;

-- Aviso do provedor. Só avança: "lida" não volta a "entregue".
create function public.prospect_delivery(p_external_id text, p_status text, p_error text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  rank constant jsonb := '{"sending":0,"uncertain":0,"sent":1,"failed":2,"delivered":2,"read":3}'; m public.prospect_messages;
begin
  select * into m from public.prospect_messages where external_id = p_external_id and direction = 'out' for update;
  if not found then return; end if;
  if p_status = 'complained' then perform private.prospect_block(m.prospect_id, 'Marcou a mensagem como spam', 'system'); return; end if;
  if (rank ->> p_status)::int > (rank ->> m.status)::int then
    update public.prospect_messages set status = p_status, error = left(p_error, 300) where id = m.id;
    if p_status = 'failed' then
      update public.contact_permissions set revoked_at = now() where prospect_id = m.prospect_id and channel = m.channel and revoked_at is null and m.channel = 'email';
      perform private.prospect_log(m.prospect_id, 'system', 'send_failed', p_error);
    end if;
  end if;
end $$;

-- Resultado da interpretação de uma mensagem recebida.
create function public.prospect_apply(p_message uuid, p_intent text, p jsonb default '{}') returns text
language plpgsql security definer set search_path = '' as $$
declare
  m public.prospect_messages; r public.prospects;
begin
  update public.prospect_messages set intent = p_intent, handled_at = now() where id = p_message and handled_at is null returning * into m;
  if not found then return null; end if;
  perform private.prospect_log(m.prospect_id, 'sdr', 'understood', p_intent);
  if p ->> 'status' = 'opted_out' then perform private.prospect_block(m.prospect_id, 'Pediu pelo canal ' || m.channel, 'sdr'); return 'opted_out'; end if;
  update public.prospects set
    status = case when status = 'opted_out' then status else coalesce(p ->> 'status', status) end,
    human_reason = case when p ->> 'status' = 'human' then left(p ->> 'why', 300) else human_reason end,
    answers = answers || coalesce(p -> 'answers', '{}'),
    pending = case when p ? 'pending' then p ->> 'pending' else pending end
  where id = m.prospect_id returning * into r;
  if p ->> 'status' = 'human' then perform private.prospect_log(r.id, 'sdr', 'handoff', p ->> 'why'); end if;
  if p ->> 'status' = 'lost' then
    update public.crm_leads l set stage_id = t.id, lost_reason = 'Sem interesse no momento' from public.crm_stages t, public.crm_stages c
    where l.id = r.lead_id and c.id = l.stage_id and c.kind = 'open' and t.client_id = l.client_id and t.kind = 'lost';
  end if;
  if (p ->> 'opportunity')::boolean then perform private.prospect_stage(r.lead_id, 'Qualificada'); end if;
  if p ? 'objection' then perform private.prospect_activity(r.lead_id, 'note', 'Objeção identificada: ' || (p ->> 'objection'), 'sdr'); end if;
  return r.status;
end $$;

-- ----------------------------------------------------------------- Scheduler
create function public.prospect_busy() returns table (starts_at timestamptz, minutes int)
language sql stable security definer set search_path = '' as $$
  select starts_at, duration_minutes from public.crm_appointments
  where client_id = private.agency_client_id() and status = 'scheduled' and starts_at between now() - interval '1 day' and now() + interval '30 days'
$$;
-- Confere tudo de novo na hora de marcar: horário, antecedência e conflito.
create function public.prospect_book(p_id uuid, p_starts_at timestamptz) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  r public.prospects; s public.prospecting_settings; agency uuid := private.agency_client_id(); local timestamp := p_starts_at at time zone 'America/Sao_Paulo'; mins int;
begin
  perform pg_advisory_xact_lock(hashtextextended('prospect-book', 0));
  select * into r from public.prospects where id = p_id for update;
  select * into s from public.prospecting_settings;
  if r.id is null or r.status in ('opted_out', 'rejected', 'found', 'no_site', 'unreachable') or s.stopped_at is not null then raise exception 'Este link não está mais disponível' using errcode = '22023'; end if;
  mins := extract(hour from local)::int * 60 + extract(minute from local)::int;
  if p_starts_at < now() + interval '2 hours' or p_starts_at > now() + interval '21 days' or not private.is_business_day(local::date) or extract(second from local) <> 0
     or mins < s.meeting_from * 60 or mins + s.meeting_minutes > s.meeting_to * 60 or (mins - s.meeting_from * 60) % s.meeting_minutes <> 0 then
    raise exception 'Horário indisponível' using errcode = '22023';
  end if;
  if exists (select 1 from public.crm_appointments a where a.client_id = agency and a.status = 'scheduled' and a.lead_id is distinct from r.lead_id
             and a.starts_at < p_starts_at + make_interval(mins => s.meeting_minutes) and a.starts_at + make_interval(mins => a.duration_minutes) > p_starts_at) then
    raise exception 'Este horário acabou de ser ocupado' using errcode = '22023';
  end if;
  if r.lead_id is null then
    select id into r.lead_id from public.crm_leads where client_id = agency and phone = r.phone;
    if r.lead_id is null then
      insert into public.crm_leads (client_id, name, phone, source) values (agency, coalesce(r.name, 'Clínica'), r.phone, 'whatsapp') returning id into r.lead_id;
    end if;
  end if;
  -- Remarcar troca a reunião em vez de criar outra.
  update public.crm_appointments set starts_at = p_starts_at, duration_minutes = s.meeting_minutes where client_id = agency and lead_id = r.lead_id and status = 'scheduled' and starts_at > now();
  if not found then
    insert into public.crm_appointments (client_id, lead_id, title, starts_at, duration_minutes, owner_id)
    values (agency, r.lead_id, 'Conversa inicial', p_starts_at, s.meeting_minutes, (select user_id from public.agency_members where user_id = s.meeting_owner));
  end if;
  update public.prospects set status = case when status = 'human' then status else 'meeting' end, lead_id = r.lead_id, pending = null where id = p_id;
  perform private.prospect_stage(r.lead_id, 'Reunião marcada');
  perform private.prospect_log(p_id, 'scheduler', 'booked', to_char(local, 'DD/MM/YYYY HH24:MI'));
  return p_starts_at;
end $$;

-- ------------------------------------------------------------ ações da equipe
create function public.save_prospecting_settings(p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare
  n public.prospecting_settings;
begin
  perform private.require_agency();
  select (jsonb_populate_record(x, p - 'id' - 'search_cursor' - 'stopped_at' - 'updated_at')).* into n from public.prospecting_settings x;
  if n.enabled and coalesce(n.privacy_email, '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Informe o e-mail de privacidade antes de ligar' using errcode = '22023'; end if;
  if n.meeting_owner is not null and not exists (select 1 from public.agency_members where user_id = n.meeting_owner) then raise exception 'Responsável inválido' using errcode = '22023'; end if;
  update public.prospecting_settings set enabled = n.enabled, daily_target = n.daily_target, searches_per_day = n.searches_per_day, min_score = n.min_score, ufs = n.ufs,
    contacts_per_day = n.contacts_per_day, sender_name = n.sender_name, offer = n.offer, privacy_email = n.privacy_email, meeting_owner = n.meeting_owner,
    meeting_minutes = n.meeting_minutes, meeting_from = n.meeting_from, meeting_to = n.meeting_to, updated_at = now();
  insert into public.audit_log (actor_id, action, entity, changes) values (auth.uid(), 'update', 'prospecting_settings', jsonb_build_object('enabled', n.enabled));
end $$;

create function public.prospecting_set_stopped(p_stopped boolean) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_agency();
  update public.prospecting_settings set stopped_at = case when p_stopped then coalesce(stopped_at, now()) end;
  insert into public.audit_log (actor_id, action, entity) values (auth.uid(), case when p_stopped then 'stop' else 'resume' end, 'prospecting');
end $$;

-- O que aconteceu na ligação. É aqui que nasce a autorização para WhatsApp e e-mail.
create function public.prospect_record_call(p_id uuid, p_outcome text, p_note text default null, p_who text default null, p_email text default null, p_phone text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r public.prospects; label text; proof text; v_phone text := private.normalize_phone(p_phone); v_email text := lower(nullif(trim(p_email), ''));
begin
  perform private.require_agency();
  select * into r from public.prospects where id = p_id for update;
  if not found then raise exception 'Clínica não encontrada' using errcode = 'P0002'; end if;
  if r.status not in ('qualified', 'talking', 'human', 'lost') then raise exception 'Esta clínica não está disponível para contato' using errcode = '22023'; end if;
  label := case p_outcome when 'no_answer' then 'Não atendeu' when 'whatsapp' then 'Autorizou contato por WhatsApp' when 'email' then 'Autorizou contato por e-mail'
    when 'later' then 'Pediu para falar depois' when 'not_interested' then 'Sem interesse' when 'opt_out' then 'Não quer ser contatada' end;
  if label is null then raise exception 'Resultado inválido' using errcode = '22023'; end if;
  if p_outcome in ('whatsapp', 'email') then
    if coalesce(char_length(trim(p_who)), 0) < 2 then raise exception 'Informe quem autorizou' using errcode = '22023'; end if;
    if p_outcome = 'whatsapp' and coalesce(v_phone, r.phone) is null then raise exception 'Informe o WhatsApp autorizado' using errcode = '22023'; end if;
    if p_outcome = 'email' and coalesce(v_email, r.email) is null then raise exception 'Informe o e-mail autorizado' using errcode = '22023'; end if;
    if private.suppressed(v_phone, v_email, null, null) then raise exception 'Este contato está na lista de não contatar' using errcode = '22023'; end if;
    if exists (select 1 from public.prospects x where x.id <> p_id and (x.phone = v_phone or x.email = v_email)) then raise exception 'Este contato já pertence a outra clínica' using errcode = '22023'; end if;
    proof := label || ' por telefone. Quem autorizou: ' || trim(p_who);
    update public.prospects set phone = case when p_outcome = 'whatsapp' then coalesce(v_phone, phone) else phone end, email = case when p_outcome = 'email' then coalesce(v_email, email) else email end,
      status = 'talking', human_reason = null, auto_replies = 0 where id = p_id;
    perform private.prospect_permit(p_id, p_outcome, 'consent', proof);
  elsif p_outcome = 'opt_out' then
    perform private.prospect_block(p_id, 'Pediu por telefone', 'person');
  elsif p_outcome = 'not_interested' then
    update public.prospects set status = 'lost' where id = p_id;
    update public.crm_leads l set stage_id = t.id, lost_reason = 'Sem interesse no momento' from public.crm_stages t, public.crm_stages c
    where l.id = r.lead_id and c.id = l.stage_id and c.kind = 'open' and t.client_id = l.client_id and t.kind = 'lost';
  elsif p_outcome in ('no_answer', 'later') then
    -- Três tentativas sem resposta encerram: não insistir.
    if p_outcome = 'no_answer' and (select count(*) from public.prospect_messages where prospect_id = p_id and kind = 'call' and intent = 'no_answer') >= 2 then
      update public.prospects set status = 'lost' where id = p_id;
    else
      update public.prospects set retry_at = now() + case when p_outcome = 'later' then interval '7 days' else interval '2 days' end where id = p_id;
    end if;
  end if;
  insert into public.prospect_messages (prospect_id, direction, channel, kind, body, status, intent, author_id, handled_at)
  values (p_id, 'out', 'phone', 'call', label || coalesce('. ' || nullif(trim(p_note), ''), ''), 'done', p_outcome, auth.uid(), now());
  update public.prospects set contacted_at = coalesce(contacted_at, now()) where id = p_id;
  if p_outcome in ('whatsapp', 'email', 'later') then perform private.prospect_stage(r.lead_id, 'Contato feito'); end if;
  perform private.prospect_activity(r.lead_id, 'call', label || coalesce('. ' || nullif(trim(p_note), ''), ''), 'person');
  perform private.prospect_log(p_id, 'person', 'call', label);
end $$;

-- Pessoa assume a conversa ou devolve ao agente.
create function public.prospect_assign(p_id uuid, p_human boolean) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_agency();
  update public.prospects set status = case when p_human then 'human' else 'talking' end, human_reason = case when p_human then 'Assumida pela equipe' end, auto_replies = 0
  where id = p_id and status = any (case when p_human then array['qualified', 'talking', 'meeting'] else array['human'] end);
  if not found then raise exception 'Esta conversa não pode mudar de responsável agora' using errcode = '22023'; end if;
  -- Quem confere uma mensagem sem confirmação encerra a dúvida ao devolver.
  if not p_human then update public.prospect_messages set status = 'failed', error = 'Encerrada pela equipe' where prospect_id = p_id and status in ('sending', 'uncertain'); end if;
  perform private.prospect_log(p_id, 'person', case when p_human then 'took_over' else 'gave_back' end);
end $$;

create function public.prospect_opt_out(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_agency();
  perform private.prospect_block(p_id, 'Registrado pela equipe', 'person');
end $$;

-- LGPD: apaga os dados e mantém só o hash que impede novo contato.
create function public.prospect_erase(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_lead uuid := (select lead_id from public.prospects where id = p_id);
begin
  perform private.require_agency();
  perform private.prospect_block(p_id, 'Dados excluídos a pedido', 'person');
  delete from public.prospects where id = p_id;
  if not found then raise exception 'Clínica não encontrada' using errcode = 'P0002'; end if;
  delete from public.crm_leads where id = v_lead and converted_client_id is null and source in ('prospecting', 'whatsapp');
  insert into public.audit_log (actor_id, action, entity, entity_id) values (auth.uid(), 'delete', 'prospects', p_id::text);
end $$;

create function public.prospecting_summary() returns jsonb language sql stable security definer set search_path = '' as $$
  with d as (select (now() at time zone 'America/Sao_Paulo')::date as today)
  select case when private.is_agency_member() then jsonb_build_object(
    'qualified_today', (select count(*) from public.prospects, d where (qualified_at at time zone 'America/Sao_Paulo')::date = d.today),
    'searches_today', (select count(*) from public.prospecting_searches, d where (created_at at time zone 'America/Sao_Paulo')::date = d.today),
    'searches_month', (select count(*) from public.prospecting_searches where created_at >= now() - interval '31 days'),
    'by_status', (select coalesce(jsonb_object_agg(status, n), '{}') from (select status, count(*) n from public.prospects group by status) x)) end
$$;

-- ----------------------------------------------------------------------- RLS
alter table public.prospecting_settings enable row level security;
alter table public.prospecting_searches enable row level security;
alter table public.prospects enable row level security;
alter table public.contact_permissions enable row level security;
alter table public.contact_suppressions enable row level security;
alter table public.prospect_messages enable row level security;
alter table public.prospect_events enable row level security;
revoke all on public.prospecting_settings, public.prospecting_searches, public.prospects, public.contact_permissions, public.contact_suppressions, public.prospect_messages, public.prospect_events from anon, authenticated;
-- O servidor lê direto e só grava pelas funções acima.
revoke insert, update, delete, truncate on public.prospecting_settings, public.prospecting_searches, public.prospects, public.contact_permissions, public.contact_suppressions, public.prospect_messages, public.prospect_events from service_role;
grant select on public.prospecting_settings, public.prospecting_searches, public.prospects, public.contact_permissions, public.prospect_messages, public.prospect_events to authenticated, service_role;
create policy prospecting_settings_read on public.prospecting_settings for select to authenticated using ((select private.is_agency_member()));
create policy prospecting_searches_read on public.prospecting_searches for select to authenticated using ((select private.is_agency_member()));
create policy prospects_read on public.prospects for select to authenticated using ((select private.is_agency_member()));
create policy contact_permissions_read on public.contact_permissions for select to authenticated using ((select private.is_agency_member()));
create policy prospect_messages_read on public.prospect_messages for select to authenticated using ((select private.is_agency_member()));
create policy prospect_events_read on public.prospect_events for select to authenticated using ((select private.is_agency_member()));

revoke execute on function private.is_business_day(date), private.contact_hash(text, text), private.suppressed(text, text, text, text), private.prospect_log(uuid, text, text, text), private.require_agency(),
  private.prospect_stage(uuid, text), private.prospect_activity(uuid, text, text, text), private.prospect_block(uuid, text, text), private.prospect_permit(uuid, text, text, text),
  private.send_refusal(public.prospects, text, text, boolean) from public;
revoke execute on function public.prospect_claim_search(text, text, text, int, boolean), public.prospect_register(bigint, jsonb), public.prospect_save_research(uuid, jsonb),
  public.prospect_inbound(text, text, text, text, text), public.prospect_claim_send(uuid, text, text, text, uuid, boolean, uuid), public.prospect_finish_send(uuid, text, text, text),
  public.prospect_delivery(text, text, text), public.prospect_apply(uuid, text, jsonb), public.prospect_busy(), public.prospect_book(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.prospect_claim_search(text, text, text, int, boolean), public.prospect_register(bigint, jsonb), public.prospect_save_research(uuid, jsonb),
  public.prospect_inbound(text, text, text, text, text), public.prospect_claim_send(uuid, text, text, text, uuid, boolean, uuid), public.prospect_finish_send(uuid, text, text, text),
  public.prospect_delivery(text, text, text), public.prospect_apply(uuid, text, jsonb), public.prospect_busy(), public.prospect_book(uuid, timestamptz) to service_role;
revoke execute on function public.save_prospecting_settings(jsonb), public.prospecting_set_stopped(boolean), public.prospect_record_call(uuid, text, text, text, text, text),
  public.prospect_assign(uuid, boolean), public.prospect_opt_out(uuid), public.prospect_erase(uuid), public.prospecting_summary() from public, anon;
grant execute on function public.save_prospecting_settings(jsonb), public.prospecting_set_stopped(boolean), public.prospect_record_call(uuid, text, text, text, text, text),
  public.prospect_assign(uuid, boolean), public.prospect_opt_out(uuid), public.prospect_erase(uuid), public.prospecting_summary() to authenticated;

-- ===== 20261227200000_orchestrator.sql =====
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

-- ===== 20261227300000_panel.sql =====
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

-- ===== 20261228000000_server_grants.sql =====
-- Projetos novos do Supabase (e tabelas novas em projetos antigos) não dão mais
-- acesso automático às tabelas. O servidor recebe aqui só o que usa diretamente;
-- o restante do CRM passa por funções próprias. Onde o acesso já existe, não muda nada.
grant select on public.forms, public.clients, public.profiles to service_role;
grant select, insert, update on public.responses, public.form_events to service_role;

commit;
