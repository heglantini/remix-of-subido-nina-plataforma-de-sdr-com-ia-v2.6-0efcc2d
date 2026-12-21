-- nina_telefone_adaptador (envio 5 da telefonia, 08/12/2026; docs/spec-telefonia.md, secao 15.1,
-- e docs/spec-telefonia-desvios-pr2.md, desvios 106, 111 e 120). Tres funcoes do servidor (so o
-- service_role executa) que o adaptador real da linha de telefone usa no lugar de leituras e escritas
-- soltas, para cada uma ser uma instrucao so:
--   1. telefone_gravar_gemeo(uuid, jsonb): o registro do gemeo do telefone de um agente (as colunas
--      linha_* de ligacao_agentes) com as condicoes da linha no mesmo UPDATE, em disputa com a
--      desmontagem. Com p_sincronia.seDaLinha, so grava com a linha existindo e com o id gravado
--      (linhaIdExterno) em parametros.criados (tipo agente; desvio 106). Com p_sincronia.seVez,
--      tambem com a linha numa das situacoes dadas e com a vez (parametros.reconciliando) deste dono,
--      dentro do prazo (reconciliando.ate no futuro no instante da escrita, conferido depois das
--      travas da linha e do agente e de novo depois da escrita; desvio 111). Mais os dois CAS que o
--      servidor ja usa: o atualizado_em do agente (seAtualizadoEm) e a coluna atual
--      (seLinhaIdExterno; null = vazia). Devolve true quando gravou.
--   2. telefone_garantir_atende(uuid): o Receptivo p_agente passa a atender so se ainda nao ha quem
--      atende, numa condicao so (a ativacao da linha garante quem atende; a ligacao_agente_atender
--      desmarcaria a escolha feita por outro pedido depois da leitura). Quem perde a disputa (outro
--      ja atende, ou o indice unico ligacao_agentes_um_atende recusa) nao muda nada. Quando marca e
--      ha linha, liga parametros.atendePendente e troca a revisao, como a telefone_atender (envio 3).
--      Devolve quem atende depois (o id), ou null.
--   3. telefone_janela_prova(uuid, uuid): a prova da janela da Meta numa leitura so (um snapshot): os
--      identificadores de telefone da ficha da conversa, com a conexao de cada um, e o instante mais
--      recente das falas do lead nesta conversa por esta conexao, pelo predicado da
--      telefone_janela_vale (envio 3): a lista fechada de fala e a ligacao pelo WhatsApp do lead ou
--      concluida. Sem a conversa: telefones vazio e ultimaFalaEm null. So le.
-- A ordem das travas e a do envio 3: a linha, depois o agente (a 1 trava a linha for share e o agente
-- for update, e so entao confere o prazo da vez, pelo relogio de agora, e de novo depois da escrita;
-- a 2 trava a linha for no key update, como a telefone_atender). A desmontagem, que toma a vez e
-- apaga a linha, espera a escrita do gemeo, ou ja terminou e e vista, e a escrita entao nao
-- acontece; a vez que vence enquanto a escrita espera uma trava, ou o indice unico, tambem nao
-- grava.
-- Depende de: nina_telefone_regras (o envio 4; a trava confere a telefone_pos_concluir, que so ele
-- cria) e, por ele, dos envios 1 a 3 (a trava confere tambem a telefone_carimbo, do envio 3, a unica
-- funcao que estas tres chamam, e as colunas do envio 1). Ordem: 5o e ultimo envio da telefonia,
-- depois do 4.
-- Nenhuma tabela nem coluna muda, nada e semeado, sem tempo real, sem gatilho em auth.users e sem
-- cron: a preparar_copia() nao muda. So acrescenta. Pode rodar duas vezes. Sem BEGIN/COMMIT. Todo o
-- texto e ASCII.
-- Antes e depois de aplicar, conferir em producao, por SELECT puro (uma instrucao): o texto, os
-- atributos de execucao | o resultado | os argumentos, com os nomes | quem executa (anon,
-- authenticated e service_role) e o dono de cada uma, o mesmo da acordar_motor, com o execute dela:
--   select e.nome, case when p.oid is null then 'ausente'
--   when md5(p.prosrc) <> e.h then 'outro'
--   when p.proowner is distinct from d.dono
--   or not has_function_privilege(d.dono, p.oid, 'execute') then 'deriva'
--   when concat_ws(' | ', concat_ws(' ', p.prosecdef, p.provolatile, p.proisstrict, p.proparallel,
--   p.proleakproof, p.procost, p.prorows, array_to_string(p.proconfig, ',')),
--   pg_get_function_result(p.oid), pg_get_function_arguments(p.oid),
--   concat_ws(' ', has_function_privilege('anon', p.oid, 'execute'),
--   has_function_privilege('authenticated', p.oid, 'execute'),
--   has_function_privilege('service_role', p.oid, 'execute'))) <> e.c then 'deriva'
--   else 'envio' end as estado from (values
--   ('telefone_garantir_atende(uuid)', '3adac2ebde88538f741073210e763937', 't v f u f 100 0 search_path="" | uuid | p_agente uuid | f f t'),
--   ('telefone_gravar_gemeo(uuid, jsonb)', '565ca440ff72f0748a3c05de105af9d2', 't v f u f 100 0 search_path="" | boolean | p_agente uuid, p_sincronia jsonb | f f t'),
--   ('telefone_janela_prova(uuid, uuid)', '7a5ef63395e1ecd80df9a2044c145980', 't s f u f 100 0 search_path="" | jsonb | p_conversa uuid, p_conexao uuid | f f t')
--   ) e(nome, h, c) left join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)
--   left join (select r.proowner as dono from pg_catalog.pg_proc r
--   where r.oid = to_regprocedure('public.acordar_motor(boolean)')) d on true
--   order by 1
-- Antes: as tres 'ausente'. Depois: as tres 'envio'. Se o agente do Lovable reformatar um corpo, sai
-- 'outro': comparar o arquivo de drizzle/ com este e so seguir se a diferenca for de forma.
-- 'deriva': parar e avisar.

-- ---------------------------------------------------------------------
-- Trava do papel (P1-17, como no envio 4), antes de tudo: quem aplica tem de ser o dono da
-- instalacao, o dono da acordar_motor (base 0058). As funcoes nascem com o dono de quem aplica, e a
-- security definer de outro dono le e grava com outros direitos. Outro papel: para
-- (papel_aplicador_diferente). Nada muda antes dela.
-- ---------------------------------------------------------------------
do $$
declare
  v_esperado text := (select pg_catalog.pg_get_userbyid(r.proowner) from pg_catalog.pg_proc r
                       where r.oid = to_regprocedure('public.acordar_motor(boolean)'));
begin
  if v_esperado is distinct from current_user::text then
    raise exception using message = 'papel_aplicador_diferente',
      hint = 'Aplique o nina_telefone_adaptador (envio 5 da telefonia) como o dono da instalacao (o dono da acordar_motor). Papel atual: '
             || current_user || '; esperado: ' || coalesce(v_esperado, 'sem a acordar_motor')
             || '. Nada foi aplicado.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Trava: o que estas funcoes usam dos envios anteriores, conferido como o envio 4 o deixou (P3-1 das
-- revisoes 2 e 3 do adaptador). A telefone_pos_concluir, o marcador do envio 4 (so ele a cria), e a
-- telefone_carimbo (envio 3), a unica funcao que as tres chamam (a telefone_garantir_atende); a
-- telefone_canonico (envio 3) nao entra, porque nenhuma das tres a chama. Sem uma das duas (pela
-- assinatura) ou sem as colunas que as tres leem e gravam (envio 1), para
-- (falta_nina_telefone_regras). Com uma das duas, ou uma das tres deste envio ja criada, de outro dono
-- que o da instalacao (o da acordar_motor), ou com o dono sem o execute dela (o create or replace nao
-- troca o dono nem devolve o execute), para (dono_mudou_na_telefonia). Com uma das duas em outra
-- versao que a dos envios 3 e 4 (o md5 do texto | os atributos de execucao | o resultado | os nomes
-- dos argumentos e quantos tem padrao | o execute de anon, authenticated e service_role; os md5 sao
-- os que o envio 4 confere), para (deriva_nina_telefone_regras). O dono vem antes da deriva, como no
-- envio 4. Nada muda antes dela.
-- ---------------------------------------------------------------------
do $$
declare
  v_ref    oid := (select r.proowner from pg_catalog.pg_proc r
                    where r.oid = to_regprocedure('public.acordar_motor(boolean)'));
  v_faltam text;
  v_dono   text;
  v_deriva text;
begin
  select string_agg(e.nome, ', ' order by e.nome) into v_faltam
    from (values
      ('public.telefone_pos_concluir(uuid, uuid, text, public.ligacao_status, timestamptz, integer, text, text, jsonb, integer, boolean, boolean, uuid)'),
      ('public.telefone_carimbo(text)'),
      ('linhas_telefone.parametros'), ('linhas_telefone.situacao'),
      ('ligacao_agentes.linha_id_externo'), ('ligacao_agentes.linha_versao_config'),
      ('ligacao_agentes.linha_sincronizado_em'), ('ligacao_agentes.linha_erro_sincronia'),
      ('ligacoes.canal')
    ) e(nome)
   where case when e.nome like 'public.%'
              then to_regprocedure(e.nome) is null
              else not exists (
                select 1 from information_schema.columns c
                 where c.table_schema = 'public'
                   and c.table_name = split_part(e.nome, '.', 1)
                   and c.column_name = split_part(e.nome, '.', 2)) end;
  if v_faltam is not null then
    raise exception using message = 'falta_nina_telefone_regras',
      hint = 'Aplique antes os envios 1 a 4 da telefonia (o ultimo e o nina_telefone_regras). Falta: '
             || v_faltam || '. Nada foi aplicado.';
  end if;
  select string_agg(e.nome || ': ' || pg_catalog.pg_get_userbyid(p.proowner)
                    || case when p.proowner = v_ref then ' sem execute' else '' end, '; '
                    order by e.nome)
    into v_dono
    from (values
      ('telefone_pos_concluir(uuid, uuid, text, public.ligacao_status, timestamptz, integer, text, text, jsonb, integer, boolean, boolean, uuid)'),
      ('telefone_carimbo(text)'),
      ('telefone_garantir_atende(uuid)'), ('telefone_gravar_gemeo(uuid, jsonb)'),
      ('telefone_janela_prova(uuid, uuid)')
    ) e(nome)
    join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)
   where p.proowner is distinct from v_ref
      or not pg_catalog.has_function_privilege(v_ref, p.oid, 'execute');
  if v_dono is not null then
    raise exception using message = 'dono_mudou_na_telefonia',
      hint = 'Com outro dono que o da instalacao (' || coalesce(pg_catalog.pg_get_userbyid(v_ref), 'sem a acordar_motor')
             || '), ou o dono sem o execute dela (sem execute): ' || v_dono || '. Nada foi aplicado.';
  end if;
  -- os nomes dos argumentos (so os de entrada) e quantos tem padrao: nenhum tipo com schema, para a
  -- conferencia nao depender do search_path de quem aplica
  select string_agg(e.nome || ': ' || c.achado || ' (esperado: ' || e.versao || ')', '; '
                    order by e.nome)
    into v_deriva
    from (values
      ('telefone_pos_concluir(uuid, uuid, text, public.ligacao_status, timestamptz, integer, text, text, jsonb, integer, boolean, boolean, uuid)', 'cf1ca9dce7fcf0db045a77d2fb0b11d3 | t v f u f 100 1000 search_path="" | TABLE(ligacao_id uuid, conversa_id uuid, oposicao text, decisao text) | p_linha p_ligacao p_id_externo p_status p_encerrada_em p_duracao_s p_motivo_fim p_resumo p_transcricao p_custo_creditos p_nao_ligar p_texto_depois p_conexao (padroes: 0) | f f t'),
      ('telefone_carimbo(text)', 'd687a5bed16b8dd930b1c56a381335a1 | f v f u f 100 0 search_path="" | text | p_anterior (padroes: 0) | f f f')
    ) e(nome, versao)
    join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)
    cross join lateral (
      select concat_ws(' | ',
               md5(p.prosrc),
               concat_ws(' ', p.prosecdef, p.provolatile, p.proisstrict, p.proparallel, p.proleakproof,
                         p.procost, p.prorows, array_to_string(p.proconfig, ',')),
               pg_catalog.pg_get_function_result(p.oid),
               array_to_string((p.proargnames)[1:p.pronargs], ' ') || ' (padroes: '
                 || p.pronargdefaults || ')',
               concat_ws(' ', pg_catalog.has_function_privilege('anon', p.oid, 'execute'),
                         pg_catalog.has_function_privilege('authenticated', p.oid, 'execute'),
                         pg_catalog.has_function_privilege('service_role', p.oid, 'execute'))) as achado) c
   where c.achado is distinct from e.versao;
  if v_deriva is not null then
    raise exception using message = 'deriva_nina_telefone_regras',
      hint = 'Os envios 3 e 4 estao aplicados, mas em outra versao (md5 do texto | atributos | resultado | nomes dos argumentos e quantos tem padrao | execute de anon, authenticated e service_role): '
             || v_deriva || '. Mudanca direta no banco: pare e avise. Nada foi aplicado.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- telefone_gravar_gemeo: grava as colunas do gemeo do telefone do agente p_agente, com as condicoes
-- de p_sincronia (o SincroniaGemeo do servidor), tudo na mesma escrita. As chaves:
--   linhaIdExterno, linhaVersaoConfig, linhaSincronizadoEm, linhaErroSincronia: o valor de cada
--     coluna (ausente = nao muda). Sem nenhuma, a escrita so renova o atualizado_em (o gatilho).
--   seAtualizadoEm: so grava se o atualizado_em do agente ainda e este (a trava, L33).
--   seLinhaIdExterno: so grava se a coluna ainda e esta (null = vazia).
--   seDaLinha (desvio 106): o id da linha; so grava com ela existindo e com linhaIdExterno em
--     parametros.criados (tipo agente).
--   seVez (desvio 111), {dono, situacoes}: so grava com a linha (a de seDaLinha; sem ela, a unica)
--     numa das situacoes e com parametros.reconciliando.dono = dono e reconciliando.ate no futuro
--     no instante da escrita.
-- Devolve true quando gravou, false quando nada mudou.
-- Travas, nesta ordem: a linha (for share, so com seDaLinha ou seVez: a desmontagem, que toma a vez
-- e apaga a linha, espera esta escrita, ou ja terminou e e vista; o for share rele a linha mudada e
-- confere de novo); o agente (for update: a trava que o update pede quando muda a linha_id_externo,
-- coluna unica, e que espera tambem o for key share do pos e da chave estrangeira de
-- ligacoes.agente_id). O prazo da vez so e conferido depois das duas, pelo relogio de agora
-- (clock_timestamp; o now() e o do inicio da transacao), de novo no update e uma terceira vez depois
-- dele, numa subtransacao que desfaz so esta escrita: a vez que vence enquanto esta funcao espera
-- uma trava, ou o indice unico, nao grava (P2-1 das revisoes 2 e 3 do adaptador). Os dois CAS ficam
-- no update.
-- ---------------------------------------------------------------------
create or replace function public.telefone_gravar_gemeo(p_agente uuid, p_sincronia jsonb)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_s     jsonb := coalesce(p_sincronia, '{}'::jsonb);
  v_lt    public.linhas_telefone%rowtype;
  v_vez   jsonb;
  v_ate   text;
  v_prazo timestamptz;
  v_n     integer;
begin
  if p_agente is null or jsonb_typeof(v_s) <> 'object' then
    raise exception using message = 'argumento_invalido', errcode = 'P0001';
  end if;
  if v_s ? 'seDaLinha' or v_s ? 'seVez' then
    -- 1. a linha, travada para leitura ate o fim desta escrita (a ordem do envio 3: a linha, depois o
    -- agente). A que saiu, ou que outra transacao mudou e o for share rele, decide aqui
    if v_s ? 'seDaLinha' then
      select lt.* into v_lt from public.linhas_telefone lt
       where lt.id = (v_s ->> 'seDaLinha')::uuid for share;
    else
      select lt.* into v_lt from public.linhas_telefone lt limit 1 for share;
    end if;
    if not found then
      return false;
    end if;
    -- desvio 106: o id que grava esta nos criados da linha
    if v_s ? 'seDaLinha' and not exists (
      select 1 from jsonb_array_elements(
               case when jsonb_typeof(v_lt.parametros -> 'criados') = 'array'
                    then v_lt.parametros -> 'criados' else '[]'::jsonb end) c
       where c ->> 'tipo' = 'agente' and c ->> 'id' = v_s ->> 'linhaIdExterno') then
      return false;
    end if;
    -- desvio 111: a situacao e a vez deste dono (o prazo dela vem depois das travas)
    if v_s ? 'seVez' then
      v_vez := v_lt.parametros -> 'reconciliando';
      v_ate := case when jsonb_typeof(v_vez) = 'object' then v_vez ->> 'ate' end;
      if jsonb_typeof(v_s -> 'seVez' -> 'situacoes') is distinct from 'array'
         or not exists (select 1 from jsonb_array_elements_text(v_s -> 'seVez' -> 'situacoes') s
                         where s = v_lt.situacao)
         or jsonb_typeof(v_vez) is distinct from 'object'
         or (v_vez ->> 'dono') is distinct from (v_s -> 'seVez' ->> 'dono')
         or v_ate is null
         or v_ate !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-][0-9]{2}:?[0-9]{2})$' then
        return false;
      end if;
      v_prazo := v_ate::timestamptz;
    end if;
  end if;
  -- 2. o agente, com a trava forte (for update), antes de conferir o prazo: o update que muda a
  -- linha_id_externo (coluna unica) precisa dela, e ela espera quem segura o agente por for key
  -- share (o pos, a chave estrangeira de ligacoes.agente_id), que o for no key update nao espera
  perform 1 from public.ligacao_agentes a where a.id = p_agente for update;
  if not found then
    return false;
  end if;
  -- 3. desvio 111: o prazo da vez, pelo relogio de agora, com as duas travas ja obtidas
  if v_prazo is not null and v_prazo <= clock_timestamp() then
    return false;
  end if;
  -- 4. a escrita, com o prazo e os dois CAS, e o prazo de novo depois dela, numa subtransacao (o
  -- bloco com exception): o update ainda pode esperar (o indice unico da linha_id_externo espera a
  -- transacao que grava o mesmo id), e o relogio do where nao e reavaliado depois da espera. Com o
  -- prazo vencido, o bloco desfaz so esta escrita e devolve false
  begin
    update public.ligacao_agentes a
       set linha_id_externo = case when v_s ? 'linhaIdExterno' then v_s ->> 'linhaIdExterno'
                                   else a.linha_id_externo end,
           linha_versao_config = case when v_s ? 'linhaVersaoConfig'
                                      then (v_s ->> 'linhaVersaoConfig')::integer
                                      else a.linha_versao_config end,
           linha_sincronizado_em = case when v_s ? 'linhaSincronizadoEm'
                                        then (v_s ->> 'linhaSincronizadoEm')::timestamptz
                                        else a.linha_sincronizado_em end,
           linha_erro_sincronia = case when v_s ? 'linhaErroSincronia' then v_s ->> 'linhaErroSincronia'
                                       else a.linha_erro_sincronia end
     where a.id = p_agente
       and (v_prazo is null or v_prazo > clock_timestamp())
       and (not v_s ? 'seAtualizadoEm'
            or a.atualizado_em = (v_s ->> 'seAtualizadoEm')::timestamptz)
       and (not v_s ? 'seLinhaIdExterno'
            or a.linha_id_externo is not distinct from (v_s ->> 'seLinhaIdExterno'));
    get diagnostics v_n = row_count;
    if v_n = 1 and v_prazo is not null and v_prazo <= clock_timestamp() then
      raise exception using message = 'telefone_gemeo_vez_vencida', errcode = 'P0001';
    end if;
  exception
    when sqlstate 'P0001' then
      if sqlerrm = 'telefone_gemeo_vez_vencida' then
        return false;
      end if;
      raise;
  end;
  return v_n = 1;
end;
$$;
revoke execute on function public.telefone_gravar_gemeo(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.telefone_gravar_gemeo(uuid, jsonb) to service_role;

-- ---------------------------------------------------------------------
-- telefone_garantir_atende: o Receptivo p_agente passa a atender, so se ainda nao ha quem atende
-- (a garantia da ativacao da linha, L2: nunca desfaz a escolha de outro pedido). A condicao e o
-- indice unico ligacao_agentes_um_atende decidem a disputa na mesma instrucao: quem chega depois de
-- outro marcar nao muda nada. Quando marca e ha linha, liga parametros.atendePendente e troca a
-- revisao (telefone_carimbo), como a telefone_atender: a sincronia leva o agente novo para a linha.
-- Devolve quem atende depois (o id; o de outro pedido, se ele ganhou), ou null (p_agente nao existe
-- ou nao e Receptivo, e ninguem atende).
-- Travas: a linha (for no key update, como a telefone_atender: o Atender da linha espera esta
-- garantia, ou ja gravou e e visto); o agente (a do update).
-- ---------------------------------------------------------------------
create or replace function public.telefone_garantir_atende(p_agente uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lt   public.linhas_telefone%rowtype;
  v_n    integer := 0;
  v_quem uuid;
begin
  if p_agente is null then
    raise exception using message = 'argumento_invalido', errcode = 'P0001';
  end if;
  select lt.* into v_lt from public.linhas_telefone lt limit 1 for no key update;
  begin
    update public.ligacao_agentes a
       set atende = true
     where a.id = p_agente
       and a.uso = 'receber'
       and not a.atende
       and not exists (select 1 from public.ligacao_agentes b where b.atende);
    get diagnostics v_n = row_count;
  exception when unique_violation then
    -- outro pedido marcou quem atende depois da leitura desta instrucao: vale o dele
    v_n := 0;
  end;
  if v_n = 1 and v_lt.id is not null then
    update public.linhas_telefone lt
       set parametros = lt.parametros
                        || jsonb_build_object(
                             'atendePendente', true,
                             'atualizadaEm', public.telefone_carimbo(v_lt.parametros ->> 'atualizadaEm'))
     where lt.id = v_lt.id;
  end if;
  select a.id into v_quem from public.ligacao_agentes a where a.atende;
  return v_quem;
end;
$$;
revoke execute on function public.telefone_garantir_atende(uuid) from public, anon, authenticated;
grant execute on function public.telefone_garantir_atende(uuid) to service_role;

-- ---------------------------------------------------------------------
-- telefone_janela_prova: a prova da janela da Meta da conversa p_conversa por esta conexao, numa
-- instrucao so (o texto depois, secao 9.5, P2-5 e Y3 com o P1-9). Devolve
--   {"telefones": [{"valor", "conexaoId"}], "ultimaFalaEm": instante ou null}:
-- os identificadores de telefone da ficha da conversa (na ordem de criacao), cada um com a conexao
-- dele (nula = de nenhuma), e o instante mais recente das falas do lead nesta conversa com esta
-- conexao, pelo predicado da telefone_janela_vale (envio 3): a lista fechada de fala (sem a bolha de
-- ligacao e sem a resposta ao pedido de permissao) e a ligacao pelo WhatsApp por esta conexao, a do
-- lead mesmo sem ser atendida (base 0028) e a da empresa so concluida (base 0035), pelo inicio. A
-- janela_vale devolve so se vale agora; o servidor precisa do instante (e dos numeros) para decidir
-- e dizer o motivo, por isso a regra das falas e repetida aqui, igual (os testes comparam as duas).
-- Sem a conversa: telefones vazio e ultimaFalaEm null. So le.
-- ---------------------------------------------------------------------
create or replace function public.telefone_janela_prova(p_conversa uuid, p_conexao uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
           'telefones', coalesce((
             select jsonb_agg(jsonb_build_object('valor', ci.valor, 'conexaoId', ci.conexao_id)
                              order by ci.criado_em, ci.id)
               from public.contato_identificadores ci
              where ci.contato_id = cv.contato_id and ci.tipo = 'telefone'), '[]'::jsonb),
           'ultimaFalaEm', greatest(
             (select max(m.momento) from public.mensagens m
               where m.conversa_id = cv.id and m.conexao_id = p_conexao
                 and m.direcao = 'entrada' and m.origem = 'lead'
                 and m.tipo::text in ('texto', 'imagem', 'audio', 'video', 'documento',
                                      'figurinha', 'outro')),
             (select max(w.iniciada_em) from public.ligacoes w
               where w.conversa_id = cv.id and w.canal = 'whatsapp'
                 and w.conexao_id = p_conexao
                 and (w.direcao = 'entrada' or w.status = 'concluida'))))
    from (select 1) x
    left join public.conversas cv on cv.id = p_conversa;
$$;
revoke execute on function public.telefone_janela_prova(uuid, uuid) from public, anon, authenticated;
grant execute on function public.telefone_janela_prova(uuid, uuid) to service_role;
