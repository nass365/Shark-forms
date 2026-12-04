-- Gerado a partir de supabase/migrations (execute UMA vez, num projeto novo).

-- ===== 20261203000000_initial_schema.sql =====
-- =============================================================================
-- Meu Form Builder — schema inicial
-- Uso privado (um único administrador). Segurança garantida por RLS.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Administradores autorizados
-- Apenas usuários presentes nesta tabela administram formulários.
-- -----------------------------------------------------------------------------
create table if not exists public.app_admins (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.app_admins enable row level security;

revoke all on public.app_admins from anon, authenticated;
grant select on public.app_admins to authenticated;

drop policy if exists "admins_read_self" on public.app_admins;
create policy "admins_read_self" on public.app_admins
  for select to authenticated
  using (user_id = (select auth.uid()));

-- Função usada pelas políticas. SECURITY DEFINER para consultar app_admins
-- sem depender das políticas da própria tabela.
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.app_admins where user_id = (select auth.uid())
  );
$$;

revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- -----------------------------------------------------------------------------
-- updated_at automático
-- -----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- forms
-- `schema` / `design_settings`: rascunho editado no painel (privado).
-- `published_schema` / `published_design_settings`: cópia congelada no momento
-- da publicação. Somente essas colunas são expostas publicamente.
-- -----------------------------------------------------------------------------
create table if not exists public.forms (
  id                        uuid primary key default gen_random_uuid(),
  title                     text not null check (char_length(title) between 1 and 200),
  slug                      text not null unique
                              check (char_length(slug) between 3 and 80
                                     and slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  description               text check (description is null or char_length(description) <= 1000),
  status                    text not null default 'draft' check (status in ('draft', 'published')),
  schema                    jsonb not null default '{}'::jsonb,
  design_settings           jsonb not null default '{}'::jsonb,
  meta_pixel_id             text check (meta_pixel_id is null or meta_pixel_id ~ '^[0-9]{5,20}$'),
  published_schema          jsonb,
  published_design_settings jsonb,
  published_at              timestamptz,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  constraint forms_published_has_snapshot
    check (status <> 'published' or (published_schema is not null and published_at is not null))
);

create index if not exists forms_status_idx on public.forms (status);
create index if not exists forms_updated_at_idx on public.forms (updated_at desc);

drop trigger if exists forms_set_updated_at on public.forms;
create trigger forms_set_updated_at
  before update on public.forms
  for each row execute function public.set_updated_at();

alter table public.forms enable row level security;

-- Privilégios por coluna: o público (anon) só enxerga dados de publicação.
revoke all on public.forms from anon, authenticated;
grant select, insert, update, delete on public.forms to authenticated;
grant select (id, slug, title, description, status, published_schema,
              published_design_settings, meta_pixel_id, published_at)
  on public.forms to anon;

drop policy if exists "forms_admin_all" on public.forms;
create policy "forms_admin_all" on public.forms
  for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

drop policy if exists "forms_public_read_published" on public.forms;
create policy "forms_public_read_published" on public.forms
  for select to anon
  using (status = 'published');

-- -----------------------------------------------------------------------------
-- responses
-- Sem acesso público algum. Inserções acontecem somente pelo endpoint do
-- servidor (service role), depois de validar o formulário publicado.
-- -----------------------------------------------------------------------------
create table if not exists public.responses (
  id           uuid primary key default gen_random_uuid(),
  form_id      uuid not null references public.forms (id) on delete cascade,
  answers      jsonb not null default '{}'::jsonb,
  status       text not null default 'completed' check (status in ('in_progress', 'completed')),
  session_id   text check (session_id is null or char_length(session_id) <= 64),
  metadata     jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  completed_at timestamptz
);

create index if not exists responses_form_created_idx on public.responses (form_id, created_at desc);
create index if not exists responses_created_idx on public.responses (created_at desc);
create unique index if not exists responses_form_session_uidx
  on public.responses (form_id, session_id) where session_id is not null;

drop trigger if exists responses_set_updated_at on public.responses;
create trigger responses_set_updated_at
  before update on public.responses
  for each row execute function public.set_updated_at();

alter table public.responses enable row level security;

revoke all on public.responses from anon, authenticated;
grant select, update, delete on public.responses to authenticated;

drop policy if exists "responses_admin_read" on public.responses;
create policy "responses_admin_read" on public.responses
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists "responses_admin_update" on public.responses;
create policy "responses_admin_update" on public.responses
  for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

drop policy if exists "responses_admin_delete" on public.responses;
create policy "responses_admin_delete" on public.responses
  for delete to authenticated
  using ((select public.is_admin()));

-- -----------------------------------------------------------------------------
-- form_events
-- Funil: view → start → complete. Um evento de cada tipo por sessão.
-- -----------------------------------------------------------------------------
create table if not exists public.form_events (
  id         uuid primary key default gen_random_uuid(),
  form_id    uuid not null references public.forms (id) on delete cascade,
  event_type text not null check (event_type in ('view', 'start', 'complete')),
  session_id text not null check (char_length(session_id) between 8 and 64),
  created_at timestamptz not null default now(),
  unique (form_id, session_id, event_type)
);

create index if not exists form_events_form_type_idx on public.form_events (form_id, event_type);

alter table public.form_events enable row level security;

revoke all on public.form_events from anon, authenticated;
grant select, delete on public.form_events to authenticated;

drop policy if exists "form_events_admin_read" on public.form_events;
create policy "form_events_admin_read" on public.form_events
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists "form_events_admin_delete" on public.form_events;
create policy "form_events_admin_delete" on public.form_events
  for delete to authenticated
  using ((select public.is_admin()));


-- ===== 20261204000000_storage.sql =====
-- =============================================================================
-- Storage: imagens do editor (públicas) e arquivos enviados por respondentes
-- (privados). Execute depois de 20261203000000_initial_schema.sql.
-- =============================================================================

-- Imagens usadas no design (logotipo, fundo, imagens de perguntas).
-- Leitura pública pela URL; somente o administrador envia/remove.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('form-assets', 'form-assets', true, 5242880,
        array['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Arquivos enviados nas respostas. Privado: nunca há leitura pública.
-- O envio acontece por URL assinada gerada no servidor (/api/public/.../uploads).
insert into storage.buckets (id, name, public, file_size_limit)
values ('form-uploads', 'form-uploads', false, 10485760)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit;

drop policy if exists "form_assets_admin_insert" on storage.objects;
create policy "form_assets_admin_insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'form-assets' and (select public.is_admin()));

drop policy if exists "form_assets_admin_update" on storage.objects;
create policy "form_assets_admin_update" on storage.objects
  for update to authenticated
  using (bucket_id = 'form-assets' and (select public.is_admin()));

drop policy if exists "form_assets_admin_delete" on storage.objects;
create policy "form_assets_admin_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'form-assets' and (select public.is_admin()));

drop policy if exists "form_uploads_admin_read" on storage.objects;
create policy "form_uploads_admin_read" on storage.objects
  for select to authenticated
  using (bucket_id = 'form-uploads' and (select public.is_admin()));

drop policy if exists "form_uploads_admin_delete" on storage.objects;
create policy "form_uploads_admin_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'form-uploads' and (select public.is_admin()));


-- ===== 20261205000000_responses_antispam.sql =====
-- Etapa 3: apoio ao limite de envios por IP (anti-spam) e aos filtros por período.
-- O IP nunca é guardado: apenas um hash com segredo em metadata->>'ip_hash'.

create index if not exists responses_form_ip_completed_idx
  on public.responses (form_id, (metadata ->> 'ip_hash'), completed_at)
  where status = 'completed';

create index if not exists responses_created_at_idx
  on public.responses (created_at desc);


-- ===== 20261206000000_tracking.sql =====
-- Etapa 4: rastreamento (Meta Pixel + Conversions API) por formulário.
-- O ID do Pixel continua em forms.meta_pixel_id; os demais ajustes ficam aqui.
-- Tokens da Conversions API NUNCA ficam no banco: apenas em variáveis de
-- ambiente privadas do servidor.

alter table public.forms
  add column if not exists tracking_settings jsonb not null default '{}'::jsonb;

-- A página pública (anon) precisa saber se o Pixel está ativo e quais eventos
-- disparar. Não há nada sensível aqui: o ID do Pixel já aparece no código da página.
grant select (tracking_settings) on public.forms to anon;

-- Funil de analytics: consultas por período.
create index if not exists form_events_created_idx on public.form_events (created_at desc);

