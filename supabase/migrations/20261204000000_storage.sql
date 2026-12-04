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
