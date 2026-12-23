-- Projetos novos do Supabase (e tabelas novas em projetos antigos) não dão mais
-- acesso automático às tabelas. O servidor recebe aqui só o que usa diretamente;
-- o restante do CRM passa por funções próprias. Onde o acesso já existe, não muda nada.
grant select on public.forms, public.clients, public.profiles to service_role;
grant select, insert, update on public.responses, public.form_events to service_role;
