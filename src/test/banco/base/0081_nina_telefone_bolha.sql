-- nina_telefone_bolha (envio 2 de 4 da telefonia, 02/12/2026; docs/spec-telefonia.md, secao 5.5). A
-- bolha da ligacao por telefone na conversa nao aponta para conexao (ela nao e do WhatsApp).
--   1. mensagens.conexao_id aceita nulo (so afrouxa a regra; o tipo gerado no types.ts passa a ser
--      nulavel, por isso este envio vai sozinho e com o aviso do item 4 do CLAUDE.md).
--   2. O check mensagens_sem_conexao_so_ligacao: o nulo so vale para a mensagem de entrada do tipo
--      'ligacao'. Toda mensagem que existe hoje tem conexao e passa.
--   3. O indice UNIQUE mensagens_id_externo_sem_conexao (id_externo das bolhas sem conexao): o
--      indice mensagens_id_externo (conexao_id, id_externo) nao pega o nulo. Quem impede a
--      repeticao de verdade e o ligacoes.id_externo unico; este indice e a ultima barreira.
-- Com o codigo de hoje no ar, nada muda: toda entrada que o servidor de hoje grava tem conexao, o
-- gatilho mensagens_antes_inserir (que nao muda) continua pondo a conexao nas saidas, e so as
-- funcoes do envio 3 gravam a bolha sem conexao. Os leitores do SQL comparam conexao_id por
-- igualdade ou leem so saidas: o nulo nao casa nem entra na fila (docs/spec-telefonia.md, secao
-- 5.5).
-- Depende de: nina_telefone_tabelas (a trava confere). Ordem: 2o dos 4 envios da telefonia.
-- Nada e semeado, sem tempo real, sem gatilho em auth.users e sem cron: a preparar_copia() nao
-- muda. Pode rodar duas vezes. Sem BEGIN/COMMIT. Todo o texto e ASCII.
-- Antes e depois de aplicar, conferir em producao, por SELECT puro (uma instrucao):
--   select a.attnotnull, (select count(*) from pg_catalog.pg_constraint k where k.conrelid =
--   a.attrelid and k.conname = 'mensagens_sem_conexao_so_ligacao') as checks, (select count(*) from
--   pg_catalog.pg_indexes i where i.schemaname = 'public' and i.indexname =
--   'mensagens_id_externo_sem_conexao') as indices from pg_catalog.pg_attribute a where a.attrelid =
--   to_regclass('public.mensagens') and a.attname = 'conexao_id'
-- Antes: t 0 0. Depois: f 1 1.

-- ---------------------------------------------------------------------
-- Trava: sem o nina_telefone_tabelas, para (falta_nina_telefone_tabelas). Nada muda antes dela.
-- ---------------------------------------------------------------------
do $$
begin
  if to_regclass('public.linhas_telefone') is null
     or to_regclass('public.telefone_oposicoes') is null
     or not exists (select 1 from pg_catalog.pg_attribute a
                     where a.attrelid = to_regclass('public.ligacoes')
                       and a.attname = 'canal' and a.attnum > 0 and not a.attisdropped) then
    raise exception using message = 'falta_nina_telefone_tabelas',
      hint = 'Aplique antes o nina_telefone_tabelas (envio 1 da telefonia).';
  end if;
end;
$$;

-- 1. a bolha do telefone sem conexao
alter table public.mensagens alter column conexao_id drop not null;

-- 2. o nulo so na entrada do tipo ligacao
alter table public.mensagens drop constraint if exists mensagens_sem_conexao_so_ligacao;
alter table public.mensagens
  add constraint mensagens_sem_conexao_so_ligacao
  check (conexao_id is not null or (tipo = 'ligacao' and direcao = 'entrada'));

-- 3. a ultima barreira contra a bolha repetida
create unique index if not exists mensagens_id_externo_sem_conexao on public.mensagens (id_externo)
  where conexao_id is null and id_externo is not null;
