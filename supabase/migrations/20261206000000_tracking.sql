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
