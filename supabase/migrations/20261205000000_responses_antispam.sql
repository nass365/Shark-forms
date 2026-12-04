-- Etapa 3: apoio ao limite de envios por IP (anti-spam) e aos filtros por período.
-- O IP nunca é guardado: apenas um hash com segredo em metadata->>'ip_hash'.

create index if not exists responses_form_ip_completed_idx
  on public.responses (form_id, (metadata ->> 'ip_hash'), completed_at)
  where status = 'completed';

create index if not exists responses_created_at_idx
  on public.responses (created_at desc);
