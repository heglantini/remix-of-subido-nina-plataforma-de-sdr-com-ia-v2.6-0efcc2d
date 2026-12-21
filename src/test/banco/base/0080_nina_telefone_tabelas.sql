-- nina_telefone_tabelas (envio 1 de 4 da telefonia, 03/12/2026; docs/spec-telefonia.md, secoes 5 e 6,
-- com as decisoes R3, R4, R7 e R12 da revisao 1, a W9 e as Y2 e Y5). A linha de telefone comum,
-- separada do WhatsApp. O numero canonico da telefonia e so do Brasil (Y2): 55 + DDD + 9 + 8 digitos
-- no celular, 55 + DDD + 8 digitos de 2 a 5 no fixo.
--   1. Tipos novos: linha_provedor ('twilio', 'sip') e ligacao_canal ('whatsapp', 'telefone'). Sao
--      tipos novos (nenhum valor entra em enum que ja existe), criados no mesmo envio das tabelas.
--   2. linhas_telefone: uma linha por instalacao (indice unico de constante). O membro ativo le as
--      colunas sem segredos (grant por coluna, depois do revoke all); so o servidor grava
--      (service_role). Os segredos (o token e o HMAC que a Nina gera, cifrados pelo servidor) tem o
--      mesmo formato e o mesmo gatilho de conferencia das conexoes. Fica fora do tempo real.
--   3. ligacoes: canal (nasce 'whatsapp' em todas as que existem, sem UPDATE), linha_id,
--      numero_externo (o numero do lead na ligacao por telefone: o canonico do Brasil, ou o de fora
--      do Brasil em E.164 com o '+', so para mostrar), id_chamada (o callSid da Twilio ou o id SIP),
--      texto_depois (a decisao do pos-chamada do telefone; nula no WhatsApp), o destino autorizado
--      do texto depois (texto_conexao_id e texto_numero, so com texto_depois true) e marco_fim_em
--      (Y5: o fim da chamada, gravado uma vez so, na primeira vez que ela encerra; dele conta o
--      prazo de 30 min do texto depois). A ligacao por telefone nunca aponta para conexao, e as
--      colunas do telefone ficam nulas no WhatsApp. Os indices do teto do canal, das tentativas por
--      numero discado, da conferencia da linha e do teto fixo da ligacao em andamento.
--   4. telefone_oposicoes: o "nao ligar", pelo numero canonico do Brasil (so digitos), e nao por
--      contato: sobrevive a contato apagado e a contato duplicado. situacao
--      'ativa' bloqueia a saida por telefone; 'liberada' guarda quem liberou e quando (a liberacao
--      mais nova que o comeco de uma ligacao vence o evento velho da voz). O membro ativo le;
--      ninguem grava direto (nem o service_role): so as funcoes do envio 3.
--   5. ligacao_agentes: as colunas do gemeo do telefone (linha_id_externo, linha_versao_config,
--      linha_sincronizado_em, linha_erro_sincronia), espelhos das do WhatsApp.
--   6. O indice da chave do telefone (numero_chave do identificador), para a busca tolerante da
--      entrada.
--   7. rodadas: o destino preso da rodada (W9, restrita pela Y1 a rodada pos-telefone pura),
--      telefone_conexao_id e telefone_numero (o canonico do Brasil), nulos por padrao. A
--      telefone_prender_destino (envio 3) grava os dois uma vez so, antes de gerar; o envio de cada
--      mensagem da rodada confere por eles.
-- Depende de: a base ate a 0077 (qr_pendentes, numero_chave(text), ligacao_agentes.uso e
-- configuracao.modo_teste; a trava confere). Ordem: 1o dos 4 envios da telefonia, antes do
-- nina_telefone_bolha. Com o codigo de hoje no ar, nada muda: ninguem le nem grava as tabelas
-- novas, e as colunas novas nascem com o padrao do WhatsApp (as de rodadas, nulas). O types.ts ganha
-- as 2 tabelas, os 2 tipos e as colunas.
-- Nada e semeado, sem tempo real, sem gatilho em auth.users e sem cron: a preparar_copia() nao
-- muda; o remix leva as tabelas vazias. So acrescenta (colunas novas com padrao ou nulas). Pode
-- rodar duas vezes. Sem BEGIN/COMMIT. Todo o texto e ASCII.
-- Antes e depois de aplicar, conferir em producao, por SELECT puro (uma instrucao):
--   select c.relname, c.relrowsecurity, (select count(*) from pg_catalog.pg_policy p
--   where p.polrelid = c.oid) as policies, has_table_privilege('authenticated', c.oid, 'select') as
--   le_tabela, has_table_privilege('authenticated', c.oid, 'insert') as grava from pg_catalog.pg_class c
--   where c.oid in (to_regclass('public.linhas_telefone'), to_regclass('public.telefone_oposicoes'))
--   order by 1
-- Antes: nenhuma linha. Depois: linhas_telefone t 1 f f (le so por coluna) e telefone_oposicoes
-- t 1 t f.

-- ---------------------------------------------------------------------
-- Trava: sem a base ate a 0077, para (falta_a_base_0077). Com um dos tipos novos ja criado com
-- outros valores, para (tipo_mudou_antes_da_telefonia). Com uma das tabelas novas ja criada com
-- outras colunas, ou com uma coluna nova ja criada com outro tipo, para
-- (tabela_mudou_antes_da_telefonia): outra entrega mexeu nelas, e este envio nao as recriaria.
-- Nada muda antes dela.
-- ---------------------------------------------------------------------
do $$
declare
  v_mudou text;
begin
  if to_regclass('public.qr_pendentes') is null
     or to_regprocedure('public.numero_chave(text)') is null
     or to_regprocedure('public.tg_conexoes_segredos_formato()') is null
     or to_regprocedure('public.tg_tocar_atualizado_em()') is null
     or not exists (select 1 from pg_catalog.pg_attribute a
                     where a.attrelid = to_regclass('public.ligacao_agentes')
                       and a.attname = 'uso' and a.attnum > 0 and not a.attisdropped)
     or not exists (select 1 from pg_catalog.pg_attribute a
                     where a.attrelid = to_regclass('public.configuracao')
                       and a.attname = 'modo_teste' and a.attnum > 0 and not a.attisdropped) then
    raise exception using message = 'falta_a_base_0077',
      hint = 'Este banco precisa das migrations ate a base 0077 (nina_qr_pendente), com o modo teste e a ligacao com agente.';
  end if;

  select string_agg(x.tipo, ', ' order by x.tipo) into v_mudou
    from (values
      ('linha_provedor', 'twilio,sip'),
      ('ligacao_canal', 'whatsapp,telefone')
    ) x(tipo, valores)
   where to_regtype('public.' || x.tipo) is not null
     and (select string_agg(e.enumlabel, ',' order by e.enumsortorder)
            from pg_catalog.pg_enum e
           where e.enumtypid = to_regtype('public.' || x.tipo)) is distinct from x.valores;
  if v_mudou is not null then
    raise exception using message = 'tipo_mudou_antes_da_telefonia',
      hint = 'Ja existe com outros valores: ' || v_mudou || '. Refaca este envio a partir do banco em vigor.';
  end if;

  select string_agg(x.tabela, ', ' order by x.tabela) into v_mudou
    from (values
      ('linhas_telefone',
       'atualizado_em timestamp with time zone,criado_em timestamp with time zone,criado_por uuid,'
       || 'id uuid,id_externo text,nome_empresa text,numero text,parametros jsonb,preset text,'
       || 'provedor linha_provedor,sabado_fim smallint,sabado_inicio smallint,saida_ligada boolean,'
       || 'segredos jsonb,semana_fim smallint,semana_inicio smallint,situacao text,'
       || 'tentativas_por_contato integer,teto_diario integer'),
      ('telefone_oposicoes',
       'atualizado_em timestamp with time zone,desde timestamp with time zone,'
       || 'liberado_em timestamp with time zone,liberado_por uuid,ligacao_id uuid,marcado_por uuid,'
       || 'numero text,origem text,situacao text')
    ) x(tabela, colunas)
   where to_regclass('public.' || x.tabela) is not null
     and (select string_agg(a.attname || ' ' || replace(pg_catalog.format_type(a.atttypid, a.atttypmod), 'public.', ''),
                            ',' order by a.attname)
            from pg_catalog.pg_attribute a
           where a.attrelid = to_regclass('public.' || x.tabela) and a.attnum > 0 and not a.attisdropped)
         is distinct from x.colunas;
  if v_mudou is null then
    select string_agg(x.tabela || '.' || x.coluna, ', ' order by x.tabela, x.coluna) into v_mudou
      from (values
        ('ligacoes', 'canal', 'ligacao_canal'),
        ('ligacoes', 'linha_id', 'uuid'),
        ('ligacoes', 'numero_externo', 'text'),
        ('ligacoes', 'id_chamada', 'text'),
        ('ligacoes', 'texto_depois', 'boolean'),
        ('ligacoes', 'texto_conexao_id', 'uuid'),
        ('ligacoes', 'texto_numero', 'text'),
        ('ligacoes', 'marco_fim_em', 'timestamp with time zone'),
        ('ligacao_agentes', 'linha_id_externo', 'text'),
        ('ligacao_agentes', 'linha_versao_config', 'integer'),
        ('ligacao_agentes', 'linha_sincronizado_em', 'timestamp with time zone'),
        ('ligacao_agentes', 'linha_erro_sincronia', 'text'),
        ('rodadas', 'telefone_conexao_id', 'uuid'),
        ('rodadas', 'telefone_numero', 'text')
      ) x(tabela, coluna, tipo)
      join pg_catalog.pg_attribute a
        on a.attrelid = to_regclass('public.' || x.tabela) and a.attname = x.coluna
       and a.attnum > 0 and not a.attisdropped
     where replace(pg_catalog.format_type(a.atttypid, a.atttypmod), 'public.', '') is distinct from x.tipo;
  end if;
  if v_mudou is not null then
    raise exception using message = 'tabela_mudou_antes_da_telefonia',
      hint = 'Ja existe com outras colunas ou com outro tipo: ' || v_mudou || '. Refaca este envio a partir do banco em vigor.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 1. Tipos novos (cada um so e criado se ainda nao existe)
-- ---------------------------------------------------------------------
do $$
begin
  create type public.linha_provedor as enum ('twilio', 'sip');
exception when duplicate_object then null;
end;
$$;
do $$
begin
  create type public.ligacao_canal as enum ('whatsapp', 'telefone');
exception when duplicate_object then null;
end;
$$;

-- ---------------------------------------------------------------------
-- 2. linhas_telefone: a linha de telefone da instalacao (uma so, pelo indice de constante).
--   numero: o numero da linha, so digitos, E.164 sem o '+'.
--   id_externo: o numero importado na ElevenLabs (phnum_...), nulo antes de importar.
--   situacao: o estado, no formato do das ligacoes da Meta (ativando, ativa, desativando,
--     com_pendencias).
--   nome_empresa: o nome que a voz fala na abertura.
--   saida_ligada, teto_diario, tentativas_por_contato e o horario: as regras da saida por telefone
--     (padroes do produto). Sabado com os dois nulos = nao liga no sabado; domingo nunca.
--   parametros: o estado sem segredo (versao, atualizadaEm, ativadaEm, os ids da ElevenLabs, o
--     reenvio, a conexao, o que esta ativacao criou e as pendencias). O servidor grava com trava pelo
--     parametros->>'atualizadaEm'.
--   segredos: o token e o HMAC que a Nina gera, cifrados pelo servidor (o formato e o das conexoes).
--     As credenciais da operadora nunca ficam aqui.
-- ---------------------------------------------------------------------
create table if not exists public.linhas_telefone (
  id uuid primary key default gen_random_uuid(),
  provedor public.linha_provedor not null,
  preset text constraint linhas_telefone_preset
    check (preset is null or (provedor = 'sip' and preset in ('zadarma', 'generico'))),
  numero text not null constraint linhas_telefone_numero check (numero ~ '^[1-9][0-9]{7,14}$'),
  id_externo text unique constraint linhas_telefone_id_externo
    check (id_externo is null or id_externo ~ '^phnum_[A-Za-z0-9]+$'),
  situacao text not null default 'ativando' constraint linhas_telefone_situacao
    check (situacao in ('ativando', 'ativa', 'desativando', 'com_pendencias')),
  nome_empresa text not null constraint linhas_telefone_empresa
    check (char_length(btrim(nome_empresa)) between 1 and 60),
  saida_ligada boolean not null default true,
  teto_diario integer not null default 50
    constraint linhas_telefone_teto check (teto_diario between 1 and 500),
  tentativas_por_contato integer not null default 3
    constraint linhas_telefone_tentativas check (tentativas_por_contato between 1 and 5),
  semana_inicio smallint not null default 9,
  semana_fim smallint not null default 20,
  sabado_inicio smallint default 10,
  sabado_fim smallint default 16,
  parametros jsonb not null default '{}'::jsonb
    constraint linhas_telefone_parametros check (jsonb_typeof(parametros) = 'object'),
  segredos jsonb not null default '{}'::jsonb
    constraint linhas_telefone_segredos_objeto check (jsonb_typeof(segredos) = 'object'),
  criado_por uuid references public.membros (id) on delete set null,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  constraint linhas_telefone_semana
    check (semana_inicio >= 8 and semana_fim <= 21 and semana_inicio < semana_fim),
  constraint linhas_telefone_sabado
    check ((sabado_inicio is null) = (sabado_fim is null)
           and (sabado_inicio is null
                or (sabado_inicio >= 8 and sabado_fim <= 21 and sabado_inicio < sabado_fim))),
  -- o mesmo formato dos segredos das conexoes (base 0000): nome no padrao dos campos do app e valor
  -- no formato da cifra. O gatilho linhas_telefone_segredos_formato_cifra confere antes, sem citar
  -- o valor; este check fica como ultima barreira
  constraint linhas_telefone_segredos_formato check (
    not jsonb_path_exists(
      segredos,
      'strict $.* ? (@.type() != "string" || !(@ like_regex "^v[0-9]+:[A-Za-z0-9+/]+={0,2}:[A-Za-z0-9+/]+={0,2}$"))',
      '{}'::jsonb,
      true
    )
    and not jsonb_path_exists(
      segredos,
      'strict $.keyvalue() ? (!(@.key like_regex "^[a-z][A-Za-z0-9_]{0,39}$"))',
      '{}'::jsonb,
      true
    )
  )
);
-- uma linha por instalacao
create unique index if not exists linhas_telefone_uma on public.linhas_telefone ((true));

-- Permissoes e RLS, logo depois de criar: tira o padrao do Supabase antes do grant por coluna. O
-- membro ativo le tudo menos os segredos; so o servidor grava.
revoke all on table public.linhas_telefone from anon, authenticated;
grant all on table public.linhas_telefone to service_role;
grant select (id, provedor, preset, numero, id_externo, situacao, nome_empresa, saida_ligada,
              teto_diario, tentativas_por_contato, semana_inicio, semana_fim, sabado_inicio,
              sabado_fim, parametros, criado_por, criado_em, atualizado_em)
  on public.linhas_telefone to authenticated;
alter table public.linhas_telefone enable row level security;
drop policy if exists linhas_telefone_membro_le on public.linhas_telefone;
create policy linhas_telefone_membro_le on public.linhas_telefone
  for select to authenticated using ((select public.eh_membro()));

-- atualizado_em e o formato dos segredos conferido antes dos checks (a mesma funcao das conexoes:
-- o erro dela tem mensagem fixa, sem o valor que o servidor tentou gravar)
create or replace trigger linhas_telefone_atualizado before update on public.linhas_telefone
  for each row execute function public.tg_tocar_atualizado_em();
create or replace trigger linhas_telefone_segredos_formato_cifra
  before insert or update of segredos on public.linhas_telefone
  for each row execute function public.tg_conexoes_segredos_formato();

-- ---------------------------------------------------------------------
-- 3. ligacoes: o canal e as colunas da ligacao por telefone.
-- ---------------------------------------------------------------------
alter table public.ligacoes
  add column if not exists canal public.ligacao_canal not null default 'whatsapp',
  add column if not exists linha_id uuid references public.linhas_telefone (id) on delete set null,
  add column if not exists numero_externo text
    constraint ligacoes_numero_externo check (
      numero_externo is null
      or numero_externo ~ '^55[1-9]{2}([2-5][0-9]{7}|9[0-9]{8})$'
      or (numero_externo ~ '^[+][1-9][0-9]{7,14}$' and numero_externo !~ '^[+]55')),
  add column if not exists id_chamada text
    constraint ligacoes_id_chamada check (id_chamada is null or char_length(btrim(id_chamada)) between 1 and 200),
  add column if not exists texto_depois boolean,
  add column if not exists texto_conexao_id uuid references public.conexoes (id) on delete set null,
  add column if not exists texto_numero text
    constraint ligacoes_texto_numero check (texto_numero is null or texto_numero ~ '^55[1-9]{2}9[0-9]{8}$'),
  add column if not exists marco_fim_em timestamptz;
-- a ligacao por telefone nunca aponta para conexao; as colunas do telefone ficam nulas no WhatsApp
alter table public.ligacoes drop constraint if exists ligacoes_canal_conexao;
alter table public.ligacoes
  add constraint ligacoes_canal_conexao check (canal = 'whatsapp' or conexao_id is null);
alter table public.ligacoes drop constraint if exists ligacoes_texto_depois_canal;
alter table public.ligacoes
  add constraint ligacoes_texto_depois_canal check (
    canal = 'telefone' or (texto_depois is null and texto_conexao_id is null and texto_numero is null));
-- o destino autorizado so existe com a decisao true (com false ou sem decisao, as duas nulas; com
-- true, a conexao pode ficar nula depois, se for apagada)
alter table public.ligacoes drop constraint if exists ligacoes_texto_autorizado;
alter table public.ligacoes
  add constraint ligacoes_texto_autorizado check (
    texto_depois is true or (texto_conexao_id is null and texto_numero is null));
alter table public.ligacoes drop constraint if exists ligacoes_canal_telefone;
alter table public.ligacoes
  add constraint ligacoes_canal_telefone check (
    canal = 'telefone'
    or (linha_id is null and numero_externo is null and id_chamada is null and marco_fim_em is null));
-- o teto diario do canal, as tentativas por numero discado, a conferencia da linha ao desativar e o
-- teto fixo da ligacao por telefone em andamento (ligacao_teto, envio 4). A decisao do texto depois
-- nao fica pendente (Y5: a telefone_pos_concluir encerra e decide na mesma transacao), entao nao ha
-- indice das concluidas sem decisao
create index if not exists ligacoes_telefone_saida on public.ligacoes (iniciada_em)
  where canal = 'telefone' and direcao = 'saida';
create index if not exists ligacoes_telefone_agente on public.ligacoes (agente_id, iniciada_em)
  where canal = 'telefone';
create index if not exists ligacoes_telefone_numero on public.ligacoes (numero_externo, iniciada_em)
  where canal = 'telefone' and direcao = 'saida';
create index if not exists ligacoes_linha on public.ligacoes (linha_id) where linha_id is not null;
create index if not exists ligacoes_texto_conexao on public.ligacoes (texto_conexao_id)
  where texto_conexao_id is not null;

-- ---------------------------------------------------------------------
-- 4. telefone_oposicoes: o "nao ligar", pelo numero canonico do Brasil (Y2; o formato da
-- telefone_canonico do envio 3: 55 + DDD + 9 + 8 digitos no celular, 55 + DDD + 8 digitos de 2 a 5
-- no fixo). Uma linha por numero; nunca apagada pelas funcoes (a liberacao muda a situacao).
--   situacao 'ativa': a saida por telefone para este numero e recusada. 'liberada': o admin liberou
--     (liberado_em e liberado_por).
--   desde e origem: quando e por quem (a voz, na ligacao ligacao_id, ou a equipe, marcado_por)
--     ficou ativa da ultima vez. liberado_em fica depois de uma nova marca: e ele que faz a
--     liberacao vencer o evento velho da voz.
-- ---------------------------------------------------------------------
create table if not exists public.telefone_oposicoes (
  numero text primary key
    constraint telefone_oposicoes_numero check (numero ~ '^55[1-9]{2}([2-5][0-9]{7}|9[0-9]{8})$'),
  situacao text not null default 'ativa'
    constraint telefone_oposicoes_situacao check (situacao in ('ativa', 'liberada')),
  desde timestamptz not null default now(),
  origem text not null
    constraint telefone_oposicoes_origem check (origem in ('voz', 'equipe')),
  ligacao_id uuid references public.ligacoes (id) on delete set null,
  marcado_por uuid references public.membros (id) on delete set null,
  liberado_por uuid references public.membros (id) on delete set null,
  liberado_em timestamptz,
  atualizado_em timestamptz not null default now(),
  constraint telefone_oposicoes_liberada check (situacao <> 'liberada' or liberado_em is not null)
);
create index if not exists telefone_oposicoes_ligacao on public.telefone_oposicoes (ligacao_id)
  where ligacao_id is not null;

-- Permissoes e RLS: o membro ativo le; o servidor so le (grava pelas funcoes, que rodam como dono).
revoke all on table public.telefone_oposicoes from anon, authenticated, service_role;
grant select on table public.telefone_oposicoes to authenticated, service_role;
alter table public.telefone_oposicoes enable row level security;
drop policy if exists telefone_oposicoes_membro_le on public.telefone_oposicoes;
create policy telefone_oposicoes_membro_le on public.telefone_oposicoes
  for select to authenticated using ((select public.eh_membro()));
create or replace trigger telefone_oposicoes_atualizado before update on public.telefone_oposicoes
  for each row execute function public.tg_tocar_atualizado_em();

-- ---------------------------------------------------------------------
-- 5. ligacao_agentes: o gemeo do telefone de cada agente (espelhos de id_externo, versao_config,
-- sincronizado_em e erro_sincronia, base 0023). Nulo/0 enquanto a linha nao existe.
-- ---------------------------------------------------------------------
alter table public.ligacao_agentes
  add column if not exists linha_id_externo text unique
    constraint ligacao_agentes_linha_id_externo check (linha_id_externo is null or linha_id_externo <> ''),
  add column if not exists linha_versao_config integer not null default 0
    constraint ligacao_agentes_linha_versao check (linha_versao_config >= 0),
  add column if not exists linha_sincronizado_em timestamptz,
  add column if not exists linha_erro_sincronia text;

-- ---------------------------------------------------------------------
-- 6. A chave do telefone dos identificadores (a busca tolerante da entrada por telefone).
-- ---------------------------------------------------------------------
create index if not exists contato_identificadores_chave_telefone
  on public.contato_identificadores (public.numero_chave(valor))
  where tipo = 'telefone';

-- ---------------------------------------------------------------------
-- 7. rodadas: o destino preso da rodada (W9, so na rodada pos-telefone pura desde a Y1). O
-- responder grava os dois, uma vez so, pela telefone_prender_destino (envio 3), antes de gerar, com
-- o par que a telefone_depois autorizou (texto_conexao_id e texto_numero). O envio de cada mensagem
-- da rodada, em toda tentativa, so sai por eles (telefone_destino_autorizado). Nulos = a rodada
-- normal ou mista: o envio segue como hoje.
--   telefone_numero: o numero para onde a resposta pode sair, na forma canonica do Brasil (Y2; o
--     mesmo formato das oposicoes). A mensagem so sai pelo identificador da ficha com essa forma
--     canonica (o valor do proprio identificador: o de 12 digitos fica com 12).
--   telefone_conexao_id: a conexao de texto presa junto. Nula com o numero preenchido = a conexao foi
--     apagada depois: o envio falha (destino_da_ligacao_mudou).
-- ---------------------------------------------------------------------
alter table public.rodadas
  add column if not exists telefone_conexao_id uuid references public.conexoes (id) on delete set null,
  add column if not exists telefone_numero text
    constraint rodadas_telefone_numero check (
      telefone_numero is null or telefone_numero ~ '^55[1-9]{2}([2-5][0-9]{7}|9[0-9]{8})$');
-- a conexao so existe junto com o numero (o numero fica quando a conexao e apagada)
alter table public.rodadas drop constraint if exists rodadas_telefone_destino;
alter table public.rodadas
  add constraint rodadas_telefone_destino check (telefone_numero is not null or telefone_conexao_id is null);
-- o apagar da conexao acha as rodadas presas a ela sem varrer a tabela
create index if not exists rodadas_telefone_conexao on public.rodadas (telefone_conexao_id)
  where telefone_conexao_id is not null;
