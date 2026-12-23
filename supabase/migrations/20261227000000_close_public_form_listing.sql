-- ATENÇÃO: aplicar só DEPOIS de publicar a versão do site que lê o formulário
-- público pelo servidor. Antes disso, os links /f/... deixariam de abrir.
--
-- Até aqui, quem tivesse a chave pública (visível em qualquer página) podia
-- listar todos os formulários publicados: títulos, perguntas e IDs de Pixel de
-- todos os clientes. A página pública agora é montada no servidor, um link por vez.
drop policy if exists "forms_public_read_published" on public.forms;
revoke all on public.forms from anon;
-- Privilégios por coluna precisam de revogação própria.
revoke select (id, slug, title, description, status, published_schema,
               published_design_settings, meta_pixel_id, published_at, tracking_settings)
  on public.forms from anon;
