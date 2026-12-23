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
