-- nina_ia_reservas_tabela (envio 1 de 2 do "Nao entendi" e do "Melhorar", 07/12/2026;
-- docs/spec-melhorar-e-nao-entendi.md, secao 6.1). A tabela nina_ia_reservas: cada pedido a IA da
-- conversa com ajuda do onboarding (uso 'conversa') e do botao "Melhorar" (uso 'melhorar') reserva
-- uma vaga no teto diario ANTES de o servidor chamar o provedor de IA, e o servidor registra depois
-- o resultado e o uso. No molde da consultora_perguntas (base 0060), com um teto proprio: as funcoes
-- e a tabela da consultora nao mudam. Guarda so contagens e carimbos: nenhum texto do pedido nem da
-- resposta e nenhum dado de lead.
-- - membro_id: quem pediu (nulo se o membro for apagado; o pedido continua contando no teto da
--   instalacao).
-- - uso: 'conversa' ou 'melhorar'. Cada uso tem os seus tetos (nina_ia_tetos, no envio 2).
-- - dia: o dia em Sao Paulo da reserva; os tetos contam por ele.
-- - status: 'reservada' (no ar) ate o registro, que a fecha como 'respondida' ou 'falhou'.
-- - prazo_em: ate quando a reserva ocupa a vez do membro naquele uso (uma reserva no ar por membro
--   e uso); depois dele, o membro pode pedir de novo, e a reservada vencida continua contando no
--   teto.
-- - passos, tokens_entrada e tokens_saida: o uso somado das chamadas registradas; o token que o
--   provedor nao informou conta zero (o custo em dinheiro fica em ia_chamadas, tipo 'onboarding' na
--   conversa e 'consultora' no Melhorar).
-- Gravada e lida so pelas funcoes do nina_ia_reservas_funcoes (security definer): RLS ligado, sem
-- policy, e nenhum privilegio para anon, authenticated nem service_role (como a
-- consultora_perguntas).
-- Depende de: a estrutura inicial (a tabela membros, base 0000; a trava confere). Ordem: o 1o dos 2,
-- antes do nina_ia_reservas_funcoes. Com o codigo de hoje no ar, nada muda: ninguem le nem grava a
-- tabela. O types.ts ganha a tabela. Nada e semeado, sem tempo real, sem gatilho em auth.users e
-- sem cron: a preparar_copia() nao muda; o remix leva a tabela vazia, que e o comeco certo da copia.
-- So acrescenta. Pode rodar duas vezes. Sem BEGIN/COMMIT.
-- Antes e depois de aplicar, conferir em producao, por SELECT puro (uma instrucao; nao le a
-- tabela):
--   select c.relname, c.relrowsecurity as rls, (select count(*) from pg_catalog.pg_policy p
--   where p.polrelid = c.oid) as policies, (select count(*) from pg_catalog.pg_attribute a
--   where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped) as colunas,
--   (select string_agg(k.conname, ' ' order by k.conname) from pg_catalog.pg_constraint k
--   where k.conrelid = c.oid and k.contype = 'c') as checks, (select string_agg(i.relname || ':'
--   || pg_catalog.pg_get_indexdef(x.indexrelid), ' | ' order by i.relname)
--   from pg_catalog.pg_index x join pg_catalog.pg_class i on i.oid = x.indexrelid
--   where x.indrelid = c.oid and not x.indisprimary) as indices, (select string_agg(r.rolname, ' '
--   order by r.rolname) from pg_catalog.pg_roles r where r.rolname in ('anon', 'authenticated',
--   'service_role') and has_table_privilege(r.oid, c.oid, 'select,insert,update,delete,truncate'))
--   as papeis_com_acesso from pg_catalog.pg_class c where c.oid = to_regclass('public.nina_ia_reservas')
-- Antes: nenhuma linha. Depois, uma linha: nina_ia_reservas | true | 0 | 11 |
-- nina_ia_reservas_consumo nina_ia_reservas_prazo nina_ia_reservas_registro nina_ia_reservas_status
-- nina_ia_reservas_uso | os 3 indices abaixo, cada um com a definicao | nulo (nenhum papel do app).

-- ---------------------------------------------------------------------
-- Trava: sem a tabela membros (a estrutura inicial), este envio para aqui sem mudar nada.
-- ---------------------------------------------------------------------
do $$
begin
  if to_regclass('public.membros') is null then
    raise exception using message = 'falta_a_estrutura_inicial',
      hint = 'Este banco precisa da tabela public.membros (base 0000).';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- nina_ia_reservas
-- ---------------------------------------------------------------------
create table if not exists public.nina_ia_reservas (
  id uuid primary key default gen_random_uuid(),
  membro_id uuid references public.membros (id) on delete set null,
  uso text not null,
  dia date not null,
  status text not null default 'reservada',
  reservada_em timestamptz not null default now(),
  prazo_em timestamptz not null,
  registrada_em timestamptz,
  passos smallint,
  tokens_entrada integer,
  tokens_saida integer,
  constraint nina_ia_reservas_uso check (uso in ('conversa', 'melhorar')),
  constraint nina_ia_reservas_status check (status in ('reservada', 'respondida', 'falhou')),
  constraint nina_ia_reservas_registro check ((status = 'reservada') = (registrada_em is null)),
  constraint nina_ia_reservas_consumo check (
    (status = 'reservada' and passos is null and tokens_entrada is null and tokens_saida is null)
    or (status <> 'reservada'
        and passos is not null and tokens_entrada is not null and tokens_saida is not null
        and passos between 0 and 8 and tokens_entrada >= 0 and tokens_saida >= 0)),
  constraint nina_ia_reservas_prazo check (prazo_em > reservada_em)
);

-- o teto da instalacao conta as reservas do dia em cada uso; o do membro, as dele no dia em cada
-- uso; a reserva no ar e procurada por membro e uso
create index if not exists nina_ia_reservas_dia_uso on public.nina_ia_reservas (dia, uso);
create index if not exists nina_ia_reservas_membro on public.nina_ia_reservas (membro_id, uso, dia);
create index if not exists nina_ia_reservas_no_ar on public.nina_ia_reservas (membro_id, uso)
  where status = 'reservada';

-- so as funcoes do envio 2 (security definer) leem e gravam: nem o servidor faz SELECT
alter table public.nina_ia_reservas enable row level security;
revoke all on table public.nina_ia_reservas from public, anon, authenticated, service_role;
-- GRANT explicito (regra do agente do Lovable para toda tabela nova): so para o postgres, o dono
-- das funcoes security definer que leem e gravam a tabela. Nenhum papel do app ganha acesso.
grant select, insert, update, delete on table public.nina_ia_reservas to postgres;
