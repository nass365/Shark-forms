-- Execute UMA vez no SQL Editor do Supabase, depois de criar seu usuário em
-- Authentication → Users. Troque o e-mail abaixo pelo da sua conta.
insert into public.app_admins (user_id)
select id from auth.users where email = 'nasscompany2026@gmail.com
on conflict (user_id) do nothing;

-- Conferência: deve retornar exatamente uma linha.
select a.user_id, u.email
from public.app_admins a
join auth.users u on u.id = a.user_id;
