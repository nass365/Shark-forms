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
