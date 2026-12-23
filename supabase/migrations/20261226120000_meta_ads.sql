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
