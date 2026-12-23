-- Limite de requisições compartilhado entre todas as instâncias da Vercel.
-- O schema `private` não é exposto pela API do Supabase.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.rate_limits (
  key      text primary key,
  count    integer not null,
  reset_at timestamptz not null
);
create index if not exists rate_limits_reset_idx on private.rate_limits (reset_at);
alter table private.rate_limits enable row level security;

create or replace function public.consume_rate_limit(p_key text, p_limit int, p_window_seconds int)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  allowed boolean;
begin
  -- Limpeza ocasional: evita uma tarefa agendada só para isso.
  if random() < 0.01 then
    delete from private.rate_limits where reset_at < now() - interval '1 hour';
  end if;

  insert into private.rate_limits as r (key, count, reset_at)
  values (p_key, 1, now() + make_interval(secs => p_window_seconds))
  on conflict (key) do update set
    count    = case when r.reset_at <= now() then 1 else r.count + 1 end,
    reset_at = case when r.reset_at <= now() then excluded.reset_at else r.reset_at end
  returning r.count <= p_limit into allowed;
  return allowed;
end;
$$;

revoke execute on function public.consume_rate_limit(text, int, int) from public, anon, authenticated;
grant execute on function public.consume_rate_limit(text, int, int) to service_role;
