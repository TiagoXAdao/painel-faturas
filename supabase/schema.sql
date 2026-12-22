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

-- ===== Compartilhamento: só contas autorizadas (tabela membros) veem e importam tudo =====
create table if not exists public.membros (
  email text primary key check (email = lower(email)),
  adicionado_por uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
alter table public.membros enable row level security;

create or replace function public.eh_membro()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
     and exists (select 1 from public.membros m where m.email = lower(auth.jwt() ->> 'email'));
$$;
revoke execute on function public.eh_membro() from public, anon;
grant execute on function public.eh_membro() to authenticated;

create policy "membros veem a lista" on public.membros for select to authenticated using ((select public.eh_membro()));
create policy "membros adicionam" on public.membros for insert to authenticated with check ((select public.eh_membro()));
create policy "membros removem" on public.membros for delete to authenticated using ((select public.eh_membro()));
grant select, insert, delete on public.membros to authenticated;

drop policy if exists "faturas do dono" on public.faturas;
drop policy if exists "lancamentos do dono" on public.lancamentos;
create policy "faturas dos membros" on public.faturas for all to authenticated
  using ((select public.eh_membro())) with check ((select public.eh_membro()));
create policy "lancamentos dos membros" on public.lancamentos for all to authenticated
  using ((select public.eh_membro())) with check ((select public.eh_membro()));

alter table public.faturas drop constraint if exists faturas_user_id_cartao_mes_ref_key;
alter table public.faturas add constraint faturas_cartao_mes_ref_key unique (cartao, mes_ref);
drop function if exists public.assumir_faturas_iniciais();
-- Os e-mails autorizados são cadastrados pelo próprio painel (menu da conta → Pessoas com acesso).

-- Pagamento da fatura anterior, lido da própria fatura ("Pagamentos efetuados" no Itaú,
-- "PAGAMENTO RECEBIDO - OBRIGADO" no Bradesco). O painel usa isso para dar baixa na fatura do mês anterior.
alter table public.faturas add column if not exists pagamento_anterior_em date;
alter table public.faturas add column if not exists pagamento_anterior_valor numeric(12,2);

-- Previsão de fechamento da próxima fatura (lida do PDF). Define qual fatura está em aberto.
alter table public.faturas add column if not exists proximo_fechamento date;

-- Contas a pensar (simulações), investimentos e configurações compartilhadas (teto de gastos).
-- Todas liberadas para qualquer conta que esteja em public.membros.
create table if not exists public.simulacoes (
  id uuid primary key default gen_random_uuid(), user_id uuid default auth.uid(),
  descricao text not null, valor numeric(12,2) not null check (valor > 0),
  parcelas int not null default 1 check (parcelas between 1 and 120),
  cartao text not null check (cartao in ('bradesco','itau')), created_at timestamptz not null default now());
create table if not exists public.investimentos (
  id uuid primary key default gen_random_uuid(), user_id uuid default auth.uid(),
  tipo text not null, descricao text not null default '', valor numeric(14,2) not null default 0,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table if not exists public.configuracoes (
  chave text primary key, valor jsonb, atualizado_por uuid default auth.uid(), updated_at timestamptz not null default now());
alter table public.simulacoes enable row level security;
alter table public.investimentos enable row level security;
alter table public.configuracoes enable row level security;
create policy "simulacoes dos membros" on public.simulacoes for all to authenticated using ((select public.eh_membro())) with check ((select public.eh_membro()));
create policy "investimentos dos membros" on public.investimentos for all to authenticated using ((select public.eh_membro())) with check ((select public.eh_membro()));
create policy "configuracoes dos membros" on public.configuracoes for all to authenticated using ((select public.eh_membro())) with check ((select public.eh_membro()));
grant select, insert, update, delete on public.simulacoes, public.investimentos, public.configuracoes to authenticated;

-- Contas a pensar: compra desistida (mostra "quanto você economizou")
alter table public.simulacoes add column if not exists desistiu_em timestamptz;

-- Desejo: compra marcada como comprada (vai para o histórico, mais recente primeiro)
alter table public.simulacoes add column if not exists comprado_em timestamptz;

-- Financeiro (orçamento mensal): SOMENTE o e-mail do dono. A trava é a policy; a aba do painel só esconde o menu.
create or replace function public.eh_dono_financeiro()
returns boolean language sql stable security definer set search_path = ''
as $$ select coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
         and lower(auth.jwt() ->> 'email') = 'tiagoaraujox@hotmail.com'; $$;
revoke execute on function public.eh_dono_financeiro() from public, anon;
grant execute on function public.eh_dono_financeiro() to authenticated;
create table public.financeiro_itens (
  id uuid primary key default gen_random_uuid(),
  tipo text not null check (tipo in ('entrada','despesa')),
  categoria text not null default '', ordem int not null default 0, ano int not null default 2027,
  valores jsonb not null default '[0,0,0,0,0,0,0,0,0,0,0,0]'::jsonb check (jsonb_typeof(valores) = 'array' and jsonb_array_length(valores) = 12),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
alter table public.financeiro_itens enable row level security;
create policy "financeiro so do dono" on public.financeiro_itens for all to authenticated
  using ((select public.eh_dono_financeiro())) with check ((select public.eh_dono_financeiro()));
grant select, insert, update, delete on public.financeiro_itens to authenticated;

-- Fatura em aberto (importada da planilha xlsx do Itaú, valor parcial). O PDF final do mês substitui.
alter table public.faturas add column if not exists aberta boolean not null default false;

-- Despesas do Financeiro: marca cada mês como pago (célula verde)
alter table public.financeiro_itens
  add column if not exists pagos jsonb not null default '[false,false,false,false,false,false,false,false,false,false,false,false]'::jsonb;
alter table public.financeiro_itens drop constraint if exists financeiro_itens_pagos_check;
alter table public.financeiro_itens add constraint financeiro_itens_pagos_check
  check (jsonb_typeof(pagos) = 'array' and jsonb_array_length(pagos) = 12);

-- Investimentos: indexador (CDI, CDB, Prefixado, IPCA+, Poupança, Outro) e percentual de rentabilidade.
-- A meta (valor, prazo em anos e data-alvo) fica em public.configuracoes, chave "meta_investimentos".
alter table public.investimentos add column if not exists indexador text not null default 'Outro';
alter table public.investimentos add column if not exists percentual numeric(6,2);

-- Periodicidade do percentual (Dia/Mês/Ano). Quando "Dia", o painel aplica o rendimento composto
-- a cada dia que se passa (no carregamento) e soma ao valor investido; rendimento_atualizado_em
-- guarda até quando esse rendimento já foi aplicado, pra não contar o mesmo dia duas vezes.
alter table public.investimentos add column if not exists periodicidade text not null default 'Ano';
alter table public.investimentos add column if not exists rendimento_atualizado_em date;

-- Financeiro passa a ser por usuário: cada conta (dono e convidados) só vê e edita as próprias linhas.
-- As linhas que já existiam (cadastradas antes desta migração) ficam com o dono (tiagoaraujox@hotmail.com).
alter table public.financeiro_itens add column if not exists user_id uuid default auth.uid();
update public.financeiro_itens set user_id = '37197073-a07f-401e-b9f3-364485e4062a'::uuid where user_id is null;
alter table public.financeiro_itens alter column user_id set not null;
alter table public.financeiro_itens add constraint financeiro_itens_user_id_fkey foreign key (user_id) references auth.users(id);
drop policy if exists "financeiro so do dono" on public.financeiro_itens;
create policy "financeiro por usuario" on public.financeiro_itens for all to authenticated
  using ((select public.eh_membro()) and user_id = auth.uid())
  with check ((select public.eh_membro()) and user_id = auth.uid());
-- eh_dono_financeiro() deixa de ser usada por qualquer policy; mantida apenas por compatibilidade.

-- Aviso por e-mail às 8h e às 22h (Brasília). O agendamento chama a função avisar-email com um
-- código aleatório do Vault; só com ele dá para ler os dados do aviso sem login.
create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$ begin
  if not exists (select 1 from vault.secrets where name = 'aviso_email_token') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'aviso_email_token', 'Código do agendamento do aviso por e-mail');
  end if;
end $$;

create or replace function public.dados_aviso_email(p_token text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if p_token is null or not exists (
    select 1 from vault.decrypted_secrets s where s.name = 'aviso_email_token' and s.decrypted_secret = p_token
  ) then return null; end if;
  return jsonb_build_object(
    'faturas', (select coalesce(jsonb_agg(to_jsonb(f) order by f.mes_ref), '[]') from public.faturas f),
    'lancamentos', (select coalesce(jsonb_agg(to_jsonb(l)), '[]') from public.lancamentos l),
    'para', (select c.valor from public.configuracoes c where c.chave = 'avisos_email'));
end $$;
revoke execute on function public.dados_aviso_email(text) from public, authenticated;
grant execute on function public.dados_aviso_email(text) to anon;

select cron.schedule('aviso-email-fatura', '0 1,11 * * *', $$
  select net.http_post(
    url := 'https://eejpneqfmiwradhwtwsc.supabase.co/functions/v1/avisar-email',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-aviso-token', (select decrypted_secret from vault.decrypted_secrets where name = 'aviso_email_token')),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000);
$$);
