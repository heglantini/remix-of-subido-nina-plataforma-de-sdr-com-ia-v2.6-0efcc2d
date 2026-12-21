-- nina_ia_reservas_funcoes (envio 2 de 2 do "Nao entendi" e do "Melhorar", 07/12/2026;
-- docs/spec-melhorar-e-nao-entendi.md, secao 6.2). Os tetos diarios dos pedidos a IA da conversa
-- com ajuda do onboarding (uso 'conversa') e do botao "Melhorar" (uso 'melhorar'), reservados antes
-- de chamar o provedor e a prova de chamadas ao mesmo tempo, e o registro do custo real. No molde
-- das funcoes da consultora (base 0061), que nao mudam:
--   1. nina_ia_tetos(p_uso) (servidor): os tetos por dia (Sao Paulo) de um uso, {instalacao, membro}.
--      'conversa': {300, null} (sem teto por membro: so o admin usa); 'melhorar': {300, 100}. Uso
--      desconhecido: parametro_invalido. Mudar um numero = recriar esta funcao numa migration nova.
--   2. nina_ia_reservar(p_membro, p_uso) (servidor): confere o uso e que o membro esta ativo; com uma
--      trava por uso (advisory lock da transacao), confere que o membro nao tem outra reserva no ar
--      naquele uso (reservada e dentro do prazo, 1 min), que o dia ainda tem vaga na instalacao e,
--      no 'melhorar', que o membro ainda tem vaga dele; entao grava a reserva e devolve o id, o
--      prazo e quantas restam (o menor entre o que sobra a instalacao e o que sobra ao membro). O
--      relogio (clock_timestamp), o dia em Sao Paulo e o prazo sao lidos DEPOIS de pegar a trava:
--      uma reserva que esperou outra nao nasce vencida nem conta no dia anterior. Recusa sem gravar:
--      'ocupada' (com o prazo da que esta no ar), 'teto' ou 'teto_membro' (com a hora em que o dia
--      vira). Toda reserva do dia conta no teto, qualquer que seja o status: reservada, respondida,
--      falhou ou vencida.
--   3. nina_ia_registrar(p_reserva, p_resultado, p_chamadas) (servidor): o mesmo contrato da
--      consultora_registrar. Trava a reserva e, se ela ainda esta 'reservada', grava as chamadas em
--      ia_chamadas com o tipo do uso ('onboarding' na conversa, 'consultora' no Melhorar), sem
--      rodada nem conversa (o tipo, a rodada, a conversa e o carimbo nao vem de quem chama), e fecha
--      a reserva como 'respondida' ou 'falhou', com o uso somado (o token nulo conta zero na soma e
--      fica nulo em ia_chamadas). Aceita depois do prazo (o custo aconteceu; volta atrasada = true,
--      pelo relogio depois de travar a reserva). A 2a chamada para a mesma reserva nao grava nada
--      (repetida).
-- Depende de: nina_ia_reservas_tabela (a trava confere a tabela e os valores 'onboarding' e
-- 'consultora' do chamada_tipo, das bases 0000 e 0059). Ordem: o 2o dos 2. Com o codigo de hoje no
-- ar, nada muda: ninguem chama as funcoes novas. O types.ts ganha as 3 funcoes. Nada e semeado, sem
-- tempo real, sem gatilho em auth.users e sem cron: a preparar_copia() nao muda. So acrescenta.
-- Pode rodar duas vezes. Sem BEGIN/COMMIT.
-- Antes e depois de aplicar, conferir em producao, por SELECT puro (uma instrucao):
--   select e.nome, case when p.oid is null then 'ausente' when md5(p.prosrc) = e.he then 'envio'
--   else 'outro' end as estado, concat_ws(' ', p.prosecdef, p.provolatile, p.proisstrict,
--   p.proparallel, p.proleakproof, p.procost, p.prorows, array_to_string(p.proconfig, ',')) as a,
--   pg_catalog.pg_get_function_result(p.oid) as resultado, (select string_agg(r.rolname, ' '
--   order by r.rolname) from pg_catalog.pg_roles r where r.rolname in ('anon', 'authenticated',
--   'service_role') and has_function_privilege(r.oid, p.oid, 'execute')) as papeis,
--   has_function_privilege('public', p.oid, 'execute') as publico from (values
--   ('nina_ia_tetos(text)', '059d4c6ebc5e52a0f7c2deada08e42d6'),
--   ('nina_ia_reservar(uuid,text)', 'e30748940f72c03b1e1a76ce0ef75a61'),
--   ('nina_ia_registrar(uuid,text,jsonb)', 'd790a8515065974b55bc146126505682')) e(nome, he)
--   left join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome) order by 1
-- Antes: as 3 'ausente'. Depois: as 3 'envio', resultado jsonb, papeis service_role e publico
-- false; na coluna a, 't v f u f 100 0 search_path=""' na nina_ia_registrar e na nina_ia_reservar,
-- e 't i f u f 100 0 search_path=""' na nina_ia_tetos. Se o agente do Lovable reformatar um corpo,
-- sai 'outro': comparar o arquivo de drizzle/ com este e so seguir se a diferenca for de forma.

-- ---------------------------------------------------------------------
-- Trava: sem o nina_ia_reservas_tabela (ou sem os tipos de custo que o registro usa), este envio
-- para aqui. Tambem para se uma das funcoes novas ja existir com outro texto ou com outros
-- atributos de execucao: foi recriada por outra entrega, e este envio desfaria a mudanca dela. O
-- plpgsql so confere o valor do enum quando a funcao roda; sem a trava, o registro entraria sem erro
-- e daria 22P02 no 1o pedido. Nada muda antes dela.
-- ---------------------------------------------------------------------
do $$
declare
  v_mudou text;
begin
  if (select count(*) from pg_catalog.pg_enum e
       where e.enumtypid = to_regtype('public.chamada_tipo')
         and e.enumlabel in ('onboarding', 'consultora')) < 2 then
    raise exception using message = 'falta_o_tipo_de_custo',
      hint = 'O chamada_tipo precisa dos valores onboarding (base 0000) e consultora (nina_consultora_enums, base 0059).';
  end if;
  if to_regclass('public.nina_ia_reservas') is null
     or (select count(*) from pg_catalog.pg_attribute a
          where a.attrelid = to_regclass('public.nina_ia_reservas') and a.attnum > 0
            and not a.attisdropped
            and a.attname in ('id', 'membro_id', 'uso', 'dia', 'status', 'reservada_em', 'prazo_em',
                              'registrada_em', 'passos', 'tokens_entrada', 'tokens_saida')) < 11 then
    raise exception using message = 'falta_nina_ia_reservas_tabela',
      hint = 'Aplique antes o nina_ia_reservas_tabela: a tabela public.nina_ia_reservas com as 11 colunas.';
  end if;
  -- uma funcao nova que ja existe tem de ter o texto e os atributos deste envio (aplicado de novo)
  select string_agg(e.nome, ', ' order by e.nome) into v_mudou
    from (values
      ('nina_ia_tetos(text)', '059d4c6ebc5e52a0f7c2deada08e42d6', 't i f u f 100 0 search_path=""'),
      ('nina_ia_reservar(uuid,text)', 'e30748940f72c03b1e1a76ce0ef75a61', 't v f u f 100 0 search_path=""'),
      ('nina_ia_registrar(uuid,text,jsonb)', 'd790a8515065974b55bc146126505682', 't v f u f 100 0 search_path=""')
    ) e(nome, h_envio, atributos)
    join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)
   where md5(p.prosrc) is distinct from e.h_envio
      or concat_ws(' ', p.prosecdef, p.provolatile, p.proisstrict, p.proparallel, p.proleakproof,
                   p.procost, p.prorows, array_to_string(p.proconfig, ',')) is distinct from e.atributos;
  if v_mudou is not null then
    raise exception using message = 'funcao_mudou_antes_do_nina_ia_reservas',
      hint = 'Ja existem com outro texto ou outros atributos (recriadas por outra entrega): ' || v_mudou
             || '. Refaca este envio a partir do texto e dos atributos em vigor de cada uma (CLAUDE.md, item 12) e troque os hashes e os atributos da lista.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 1. Os tetos por dia (Sao Paulo) de cada uso
-- ---------------------------------------------------------------------
-- {instalacao, membro}: instalacao soma todos os membros; membro nulo = sem teto por membro.
-- 'conversa' (a conversa com ajuda do onboarding, so do admin): {300, null}.
-- 'melhorar' (o botao Melhorar, de todo membro): {300, 100}.
-- Uso nulo ou desconhecido: parametro_invalido (22023; o detalhe diz o parametro).
create or replace function public.nina_ia_tetos(p_uso text)
returns jsonb
language plpgsql
immutable
security definer
set search_path = ''
as $$
begin
  if p_uso = 'conversa' then
    return jsonb_build_object('instalacao', 300, 'membro', null);
  elsif p_uso = 'melhorar' then
    return jsonb_build_object('instalacao', 300, 'membro', 100);
  end if;
  raise exception using message = 'parametro_invalido', errcode = '22023', detail = 'p_uso';
end;
$$;
revoke execute on function public.nina_ia_tetos(text) from public, anon, authenticated;
grant execute on function public.nina_ia_tetos(text) to service_role;

-- ---------------------------------------------------------------------
-- 2. A reserva (servidor), antes de chamar o provedor
-- ---------------------------------------------------------------------
-- O servidor confere o login da pessoa e passa o id do membro dela. A trava e uma por uso
-- (pg_advisory_xact_lock, solta no fim da transacao): duas reservas do mesmo uso ao mesmo tempo nao
-- leem a mesma contagem, entao nem o dia nem o membro passam do teto, e o membro nunca fica com duas
-- reservas no ar no mesmo uso. A hora da reserva, o dia e o prazo saem do clock_timestamp() lido
-- depois da trava, nunca do now() (o comeco da transacao, de antes da espera). Devolve:
--   {ok: true, reserva, prazo, restantes}: restantes e o menor entre o que sobra a instalacao e o
--   que sobra ao membro, ja contando esta;
--   {ok: false, motivo: 'ocupada', prazo}: o membro ja tem uma reserva no ar neste uso;
--   {ok: false, motivo: 'teto', voltaEm}: a instalacao acabou as vagas do dia neste uso;
--   {ok: false, motivo: 'teto_membro', voltaEm}: o membro acabou as vagas dele no dia (voltaEm =
--   00:00 de amanha em Sao Paulo).
-- Uso nulo ou desconhecido: parametro_invalido. Membro nulo, inexistente ou inativo: sem_acesso
-- (lancados, nada gravado).
create or replace function public.nina_ia_reservar(p_membro uuid, p_uso text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tetos       jsonb := public.nina_ia_tetos(p_uso);
  v_teto        integer := (v_tetos ->> 'instalacao')::integer;
  v_teto_membro integer := (v_tetos ->> 'membro')::integer;
  v_agora       timestamptz;
  v_dia         date;
  v_usadas      integer;
  v_do_membro   integer;
  v_prazo       timestamptz;
  v_id          uuid;
begin
  if p_membro is null
     or not exists (select 1 from public.membros m where m.id = p_membro and m.ativo) then
    raise exception using message = 'sem_acesso', errcode = 'P0001';
  end if;

  -- uma reserva por vez em cada uso: a contagem e a gravacao abaixo nao se cruzam com as de outra
  -- chamada do mesmo uso, que espera aqui e depois le o que esta gravou
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('public.nina_ia_reservas:' || p_uso, 0));

  -- o relogio so depois da trava (o now() e o comeco da transacao, de antes da espera): a reserva
  -- que esperou outra nasce com o prazo inteiro e no dia em que foi gravada
  v_agora := pg_catalog.clock_timestamp();
  v_dia := (v_agora at time zone 'America/Sao_Paulo')::date;

  -- o membro ja tem uma reserva no ar neste uso: espera ela (ou o prazo dela)
  select max(r.prazo_em) into v_prazo
    from public.nina_ia_reservas r
   where r.membro_id = p_membro and r.uso = p_uso and r.status = 'reservada' and r.prazo_em > v_agora;
  if v_prazo is not null then
    return jsonb_build_object('ok', false, 'motivo', 'ocupada', 'prazo', v_prazo);
  end if;

  -- toda reserva do dia conta, qualquer que seja o status (a vencida tambem)
  select count(*) into v_usadas
    from public.nina_ia_reservas r
   where r.dia = v_dia and r.uso = p_uso;
  if v_usadas >= v_teto then
    return jsonb_build_object('ok', false, 'motivo', 'teto',
                              'voltaEm', ((v_dia + 1)::timestamp at time zone 'America/Sao_Paulo'));
  end if;

  if v_teto_membro is not null then
    select count(*) into v_do_membro
      from public.nina_ia_reservas r
     where r.membro_id = p_membro and r.uso = p_uso and r.dia = v_dia;
    if v_do_membro >= v_teto_membro then
      return jsonb_build_object('ok', false, 'motivo', 'teto_membro',
                                'voltaEm', ((v_dia + 1)::timestamp at time zone 'America/Sao_Paulo'));
    end if;
  end if;

  insert into public.nina_ia_reservas (membro_id, uso, dia, reservada_em, prazo_em)
  values (p_membro, p_uso, v_dia, v_agora, v_agora + interval '1 minute')
  returning id, prazo_em into v_id, v_prazo;

  -- sem teto por membro, v_teto_membro e v_do_membro sao nulos, e o least ignora o nulo
  return jsonb_build_object('ok', true, 'reserva', v_id, 'prazo', v_prazo,
                            'restantes', least(v_teto - v_usadas - 1, v_teto_membro - v_do_membro - 1));
end;
$$;
revoke execute on function public.nina_ia_reservar(uuid, text) from public, anon, authenticated;
grant execute on function public.nina_ia_reservar(uuid, text) to service_role;

-- ---------------------------------------------------------------------
-- 3. O registro (servidor), depois da resposta ou da falha
-- ---------------------------------------------------------------------
-- p_resultado: 'respondida' (com ao menos uma chamada) ou 'falhou' (com as chamadas que chegaram a
-- acontecer, ou nenhuma). p_chamadas: ate 8 objetos, um por passo, numerados pelo servidor na ordem
-- das chamadas, com os campos de ia_chamadas que ele calcula (provedor, modelo, passo, tokens_*,
-- custo_usd, custo_origem, preco_id, request_id e uso_bruto); os outros campos do objeto sao
-- ignorados. Os tokens de um passo podem vir nulos (o provedor nao informou): ficam nulos em
-- ia_chamadas e contam zero na soma da reserva. O check de ia_chamadas (custo nulo se e so se
-- sem_preco) vale aqui tambem. Devolve:
--   {ok: true, repetida: false, status, chamadas, atrasada}: gravou agora (atrasada = depois do prazo);
--   {ok: true, repetida: true, status}: a reserva ja estava registrada; nada gravado.
-- Lanca: parametro_invalido (22023; o detalhe diz o parametro) e nao_encontrada. Num erro, nada
-- fica gravado (nem as chamadas nem o fechamento da reserva).
create or replace function public.nina_ia_registrar(p_reserva uuid, p_resultado text, p_chamadas jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uso     text;
  v_status  text;
  v_prazo   timestamptz;
  v_tipo    public.chamada_tipo;
  v_n       integer;
  v_entrada bigint;
  v_saida   bigint;
begin
  if p_resultado is null or p_resultado not in ('respondida', 'falhou') then
    raise exception using message = 'parametro_invalido', errcode = '22023', detail = 'p_resultado';
  end if;
  if p_chamadas is null
     or jsonb_typeof(p_chamadas) <> 'array'
     or jsonb_array_length(p_chamadas) > 8
     or (p_resultado = 'respondida' and jsonb_array_length(p_chamadas) = 0)
     or exists (select 1 from jsonb_array_elements(p_chamadas) x(v) where jsonb_typeof(x.v) <> 'object') then
    raise exception using message = 'parametro_invalido', errcode = '22023', detail = 'p_chamadas';
  end if;

  select r.uso, r.status, r.prazo_em into v_uso, v_status, v_prazo
    from public.nina_ia_reservas r
   where r.id = p_reserva
     for update;
  if not found then
    raise exception using message = 'nao_encontrada', errcode = 'P0001';
  end if;
  if v_status <> 'reservada' then
    return jsonb_build_object('ok', true, 'repetida', true, 'status', v_status);
  end if;

  -- o tipo de custo vem do uso da reserva, nunca de quem chama
  v_tipo := case v_uso
              when 'conversa' then 'onboarding'::public.chamada_tipo
              when 'melhorar' then 'consultora'::public.chamada_tipo
            end;

  with novas as (
    insert into public.ia_chamadas (rodada_id, conversa_id, tipo, provedor, modelo, passo,
                                    tokens_entrada, tokens_cache_leitura, tokens_cache_escrita,
                                    tokens_saida, tokens_raciocinio, custo_usd, custo_origem,
                                    preco_id, request_id, uso_bruto)
    select null, null, v_tipo, x.provedor, x.modelo, x.passo,
           x.tokens_entrada, x.tokens_cache_leitura, x.tokens_cache_escrita,
           x.tokens_saida, x.tokens_raciocinio, x.custo_usd, x.custo_origem,
           x.preco_id, x.request_id, x.uso_bruto
      from jsonb_to_recordset(p_chamadas) as x(
             provedor public.ia_provedor, modelo text, passo integer, tokens_entrada integer,
             tokens_cache_leitura integer, tokens_cache_escrita integer, tokens_saida integer,
             tokens_raciocinio integer, custo_usd numeric, custo_origem public.custo_origem,
             preco_id uuid, request_id text, uso_bruto jsonb)
    returning tokens_entrada, tokens_saida
  )
  select count(*), coalesce(sum(n.tokens_entrada), 0), coalesce(sum(n.tokens_saida), 0)
    into v_n, v_entrada, v_saida
    from novas n;

  update public.nina_ia_reservas r
     set status = p_resultado,
         registrada_em = now(),
         passos = v_n,
         tokens_entrada = least(greatest(v_entrada, 0), 2147483647),
         tokens_saida = least(greatest(v_saida, 0), 2147483647)
   where r.id = p_reserva;

  return jsonb_build_object('ok', true, 'repetida', false, 'status', p_resultado, 'chamadas', v_n,
                            'atrasada', pg_catalog.clock_timestamp() > v_prazo);
end;
$$;
revoke execute on function public.nina_ia_registrar(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.nina_ia_registrar(uuid, text, jsonb) to service_role;