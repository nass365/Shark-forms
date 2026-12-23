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
