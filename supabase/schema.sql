create table public.faturas (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade default auth.uid(),
  cartao text not null check (cartao in ('bradesco','itau')),
  vencimento date not null,
  mes_ref text not null,            -- 'YYYY-MM' do vencimento
  total numeric(12,2),
  soma_lancamentos numeric(12,2),
  banco_proxima numeric(12,2),      -- "Próxima fatura" informado pelo banco
  banco_demais numeric(12,2),       -- "Demais faturas" informado pelo banco
  arquivo text,
  created_at timestamptz not null default now(),
  unique (user_id, cartao, mes_ref)
);

create table public.lancamentos (
  id bigint generated always as identity primary key,
  fatura_id uuid not null references public.faturas(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade default auth.uid(),
  data_compra text,                 -- 'MM-DD'
  descricao text not null,
  valor numeric(12,2) not null,
  parcela int,
  total_parcelas int
);
create index on public.lancamentos (fatura_id);
create index on public.lancamentos (user_id);
create index on public.faturas (user_id);

alter table public.faturas enable row level security;
alter table public.lancamentos enable row level security;

create policy "faturas do dono" on public.faturas for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "lancamentos do dono" on public.lancamentos for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- Assume as faturas carregadas inicialmente (sem dono) para o primeiro usuário que entrar.
create or replace function public.assumir_faturas_iniciais()
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if auth.uid() is null then return 0; end if;
  update public.faturas set user_id = auth.uid() where user_id is null;
  get diagnostics n = row_count;
  update public.lancamentos set user_id = auth.uid() where user_id is null;
  return n;
end $$;
revoke execute on function public.assumir_faturas_iniciais() from public, anon;
grant execute on function public.assumir_faturas_iniciais() to authenticated;

-- Correção: liberar acesso das tabelas para usuários logados (o projeto não concede automaticamente)
grant select, insert, update, delete on public.faturas to authenticated;
grant select, insert, update, delete on public.lancamentos to authenticated;

-- Sessões anônimas não assumem as faturas iniciais
create or replace function public.assumir_faturas_iniciais()
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if auth.uid() is null or coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then return 0; end if;
  update public.faturas set user_id = auth.uid() where user_id is null;
  get diagnostics n = row_count;
  update public.lancamentos set user_id = auth.uid() where user_id is null;
  return n;
end $$;

-- Data de pagamento da fatura (vazia = em aberto)
alter table public.faturas add column if not exists pago_em date;
