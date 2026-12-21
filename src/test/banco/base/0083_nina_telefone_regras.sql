-- nina_telefone_regras (envio 4 de 4 da telefonia, 03/12/2026; docs/spec-telefonia.md, secao 7.2,
-- com as decisoes R3, S9, U1, W7, Y5, AA1, AA2 e AA4 e as revisoes 1 a 5 do PR 1). As regras que
-- ja existem passam a conhecer a ligacao por telefone, o pos-chamada numa transacao so nasce, e as
-- funcoes que escrevem a bolha passam a ser do servidor. Recria 8 funcoes, a partir do texto mais
-- recente de cada uma na base, com a mesma assinatura, os mesmos atributos e os mesmos grants (os
-- acrescimos marcados "novo (telefonia)"; os comentarios de dentro, sem acento):
--   1. tg_mensagens_apos_inserir (base 0076): a bolha sem conexao (v_telefone) nao grava
--      ultima_do_lead_em (a ligacao por telefone nao abre a janela da Meta) e nao arma a Nina de
--      texto (a bolha ja nasce consumida, mas o gatilho arma por qualquer entrada); continua somando
--      as nao lidas e pondo a conversa humana sem ninguem em "Precisam de voce", como a ligacao pelo
--      WhatsApp. A rodada 'suprimida' que consome a bolha nao conta no corte da 1a pendente do lote
--      (a ligacao no meio do lote do WhatsApp nao reinicia o teto de 60 s).
--   2. ligacao_encerrar (base 0068): so a ligacao pelo WhatsApp abre a janela de 24 h; o rotulo vem
--      da funcao do canal; a ligacao por telefone grava o marco do fim (marco_fim_em, Y5) na
--      primeira vez que encerra, e o reenvio do pos nao o move; e, na ligacao por telefone, a
--      conversa e travada antes da mensagem (P1-2: o pegar_rodadas trava a conversa e depois a bolha
--      solta; o reenvio que muda o rotulo travava a bolha e depois a conversa, e os dois se
--      esperavam). O corpo dela passa para a ligacao_encerrar_pelo_uuid (nova, abaixo), e ela acha a
--      ligacao pelo id, travada, como antes, e a chama sem o id real: o mesmo efeito nos dois canais.
--   3. ligacao_avisar_falha (base 0068): a ligacao por telefone nao avisa nada por texto (nulo).
--   4. devolver_para_nina (base 0067): nenhuma bolha da ligacao por telefone conta como a ultima
--      entrada (o devolver decide so pelo WhatsApp, como sem a ligacao).
--   5. ligacao_teto (base 0031): a ligacao por telefone em andamento conta pelo teto fixo de 32 min,
--      o mesmo da ligacao_teto_canal (envio 3), e nao pela duracao atual do agente (W7). Recriar so
--      ela cobre as 5 funcoes que a chamam hoje, sem recriar nenhuma: o "uma Nina por vez" da
--      pegar_rodadas (e da pegar_rodadas_com_retornos, que passa por ela), a espera do
--      motor_pendencias, a retorno_conversa_livre e as duas ligacao_iniciar_saida da Meta (a de 4
--      argumentos e a antiga, de 3). A ligacao pelo WhatsApp continua pela duracao do agente: para
--      ela, a ligacao_teto_canal e esta funcao devolvem o mesmo que hoje, salvo a coincidencia do
--      mesmo agente no mesmo microssegundo nas duas (o residual aceito no desvio 4: o teto maior, o
--      lado seguro).
--   6. rodada_tem_fala_do_lead (base 0043): a bolha da ligacao por telefone so e fala do lead com o
--      texto depois autorizado (texto_depois true; S9 e P1-6).
--   7. pegar_rodadas_com_retornos (base 0051): o levar junto, a mesma regra (S9 e P1-6).
--   8. manutencao_nina (base 0030, AA4): o relogio de hora em hora tambem acorda o worker quando uma
--      linha de telefone tem o Atender pendente (parametros.atendePendente true). O job nao muda.
-- E cria duas. A ligacao_encerrar_pelo_uuid (interna, P1-14): o corpo da ligacao_encerrar, pela
-- ligacao ja achada, que grava o id real da reserva provisoria na mesma atualizacao do encerramento.
-- E a telefone_pos_concluir (Y5, P1-4 e P1-8): o pos-chamada da ligacao por telefone numa
-- transacao so (a oposicao da analise, o encerrar, a decisao do texto depois e, com a decisao armada,
-- o toque no worker), tambem nas presas, achando a ligacao pelo uuid da reserva (a variavel
-- nina_ligacao) ou pelo id da conversa da ElevenLabs, com a trava do id antes da busca. Por ultimo,
-- libera para o servidor as quatro do envio 3 que escrevem a bolha (P1-8).
-- O resto que le as entradas nao muda: a bolha da ligacao por telefone nasce consumida, numa rodada
-- 'suprimida' so dela (envio 3), e so a telefone_depois com o texto depois autorizado a solta. Os
-- caminhos que leem as entradas soltas (pegar_rodadas e a agregacao, retornos_prontos e
-- retornos_varrer, concluir_rodada, lembrete_ao_concluir, concluir_envio) nao a veem sem o texto
-- depois. Os que leem as rodadas por status (as rodadas presas, a tentativa, o corte do
-- concluir_envio, o dashboard_problemas) nao contam a 'suprimida'.
-- A ligacao_rearmar_depois nao muda: a ligacao por telefone arma pela telefone_depois (envio 3).
-- O tg_mensagens_antes_inserir (base 0000) nao muda: ele so preenche a conexao das saidas, e a bolha
-- e uma entrada.
-- Com o codigo de hoje no ar, nada muda: toda ligacao e toda bolha que existem sao do WhatsApp e tem
-- conexao, e o servidor de hoje nunca grava entrada do tipo 'ligacao' sem conexao.
-- Depende de: nina_telefone_funcoes, com o texto deste envio (a trava confere, em cada funcao nova do
-- envio 3, o md5 do corpo, os atributos de execucao, o resultado e quem executa). Ordem: 4o e ultimo
-- envio da telefonia.
-- Nenhuma tabela nem coluna muda, nada e semeado, sem tempo real, sem gatilho em auth.users e sem
-- cron: a preparar_copia() nao muda. So acrescenta (as recriadas mantem a assinatura). Pode rodar
-- duas vezes. Sem BEGIN/COMMIT. Todo o texto e ASCII.
-- Antes e depois de aplicar, conferir em producao, por SELECT puro (uma instrucao). O catalogo: os
-- atributos de execucao | quem executa (anon, authenticated e service_role), os mesmos antes e
-- depois nas 8 recriadas; e o dono de cada uma, o mesmo da acordar_motor (P1-16 e P1-18), com o
-- execute dela:
--   select e.nome, case when p.oid is null then 'ausente'
--   when md5(p.prosrc) is distinct from e.hp and md5(p.prosrc) <> e.he then 'outro'
--   when p.proowner is distinct from d.dono
--   or not has_function_privilege(d.dono, p.oid, 'execute') then 'deriva'
--   when concat_ws(' | ', concat_ws(' ', p.prosecdef, p.provolatile, p.proisstrict, p.proparallel,
--   p.proleakproof, p.procost, p.prorows, array_to_string(p.proconfig, ',')),
--   concat_ws(' ', has_function_privilege('anon', p.oid, 'execute'),
--   has_function_privilege('authenticated', p.oid, 'execute'),
--   has_function_privilege('service_role', p.oid, 'execute'))) <> e.c then 'deriva'
--   when md5(p.prosrc) = e.he then 'envio' else 'partida' end as estado from (values
--   ('tg_mensagens_apos_inserir()', '42ef63170d9f0d548943449468282119', 'b3959b2948b525bf1b8ad318b188a217', 't v f u f 100 0 search_path="" | f f f'),
--   ('ligacao_encerrar(text, public.ligacao_status, timestamptz, integer, text, text, jsonb, integer)', 'c8e3fea872db9071360544d8f49771d1', 'dc84a2ee2f1f96578b54ba5fc6d6e1b0', 't v f u f 100 1000 search_path="" | f f t'),
--   ('ligacao_avisar_falha(uuid, text)', 'f6d5cf30b57d9bfd5f175af81de6bcda', '0ec955c277f79e1bb166639d396f044a', 't v f u f 100 0 search_path="" | f f t'),
--   ('devolver_para_nina(uuid)', 'fb851bdb62cd3e1277cec87832fa0986', '24d650293d33f00223da5e8eb609127a', 't v f u f 100 0 search_path="" | f t t'),
--   ('ligacao_teto(timestamptz, uuid)', 'a2d020858d1312f393f60a2fe7855f54', '0c2c20129e0cc850882bfc52700681e5', 't s f u f 100 0 search_path="" | f f f'),
--   ('rodada_tem_fala_do_lead(uuid)', '091f79195dd9fc2dc5604f1efcedcfd8', 'cee6d874129ad77698bde0565f88b2d6', 't s f u f 100 0 search_path="" | f f f'),
--   ('pegar_rodadas_com_retornos(integer, integer)', '81d524c15d0ce27d1eb4cc0594c18d3f', '409cb4513b958d02e8aa13249ff0ffb0', 't v f u f 100 1000 search_path="" | f f t'),
--   ('manutencao_nina()', '5c1e2df51150fd6bf554413579fcc416', '5be3d1f34d0625e15ebef035da036025', 't v f u f 100 0 search_path="" | f f f'),
--   ('ligacao_encerrar_pelo_uuid(uuid, text, public.ligacao_status, timestamptz, integer, text, text, jsonb, integer)', null, '9c8df63006206034c321a85f2e8bce79', 't v f u f 100 1000 search_path="" | f f f'),
--   ('telefone_pos_concluir(uuid, uuid, text, public.ligacao_status, timestamptz, integer, text, text, jsonb, integer, boolean, boolean, uuid)', null, 'cf1ca9dce7fcf0db045a77d2fb0b11d3', 't v f u f 100 1000 search_path="" | f f t')
--   ) e(nome, hp, he, c) left join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)
--   left join (select r.proowner as dono from pg_catalog.pg_proc r
--   where r.oid = to_regprocedure('public.acordar_motor(boolean)')) d on true
--   order by 1
-- Antes: as 8 recriadas 'partida' e as duas novas 'ausente'. Depois: as 10 'envio', e o
-- SELECT do nina_telefone_funcoes com as 24 'envio' (as quatro que escrevem a bolha passam a ser do
-- servidor). Se o agente do Lovable reformatar um corpo, sai 'outro': comparar o arquivo de drizzle/
-- com este e so seguir se a diferenca for de forma. 'deriva': parar e avisar.

-- ---------------------------------------------------------------------
-- Trava do papel (P1-17), antes de tudo: quem aplica tem de ser o dono da instalacao, o dono da
-- acordar_motor (base 0058), lido do catalogo sem fixar o nome do papel (em producao, o postgres, o
-- dono de todas as funcoes de public). As funcoes que este envio cria nascem com o dono de quem
-- aplica, e o create or replace nao troca o dono das que ja existem. Outro papel (mesmo um que herda
-- o dono e pode criar funcoes) deixaria as novas com outro dono, e uma security definer que chama a
-- interna de outro dono falha com 42501 (no envio 4, a ligacao_encerrar do WhatsApp chama a
-- ligacao_encerrar_pelo_uuid). Outro papel: para (papel_aplicador_diferente), com o papel atual e o
-- esperado. Nada muda antes dela.
-- ---------------------------------------------------------------------
do $$
declare
  v_esperado text := (select pg_catalog.pg_get_userbyid(r.proowner) from pg_catalog.pg_proc r
                       where r.oid = to_regprocedure('public.acordar_motor(boolean)'));
begin
  if v_esperado is distinct from current_user::text then
    raise exception using message = 'papel_aplicador_diferente',
      hint = 'Aplique o nina_telefone_regras (envio 4 da telefonia) como o dono da instalacao (o dono da acordar_motor). Papel atual: '
             || current_user || '; esperado: ' || coalesce(v_esperado, 'sem a acordar_motor')
             || '. Nada foi aplicado.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Trava: sem o nina_telefone_funcoes, ou com uma funcao dele com outro texto (o envio 3 que este
-- envio conhece: as que ele chama e as que ele libera), para (falta_nina_telefone_funcoes). Com o
-- texto certo, mas com outro catalogo (P1-12: outro atributo de execucao, como o security definer, a
-- volatilidade ou o search_path; outro resultado; ou outro execute de anon, authenticated ou
-- service_role, inclusive as quatro que escrevem a bolha ja do servidor antes deste envio), ou com
-- outros argumentos (P1-22: so o p_atualizada_em da telefone_linha_desativar tem padrao, e ele e
-- NULL::text; o padrao trocado passa pelo texto, pelos tipos e pelo resultado), para
-- (deriva_nina_telefone_funcoes), com o achado e o esperado de cada uma. Com uma
-- das 8 recriadas mudada por outra entrega (nem o texto de partida nem o deste envio, ou com outros
-- atributos de execucao), ou com uma das duas novas ja criada com outro texto, para
-- (funcao_mudou_antes_da_telefonia). Com uma funcao (do envio 3, security definer ou nao; recriada;
-- ou nova, quando ja existe) de outro dono que o da instalacao, lido do catalogo na acordar_motor
-- (base 0058), sem fixar o nome do papel, para (dono_mudou_na_telefonia, P1-16 e P1-18): o create or
-- replace nao troca o dono. Na security definer, outro dono muda o que ela pode ler e chamar, mesmo
-- com os mesmos grants; na invoker interna (a telefone_carimbo, a telefone_canonico), a troca leva o
-- execute do dono para o papel novo, e a security definer da instalacao que a chama falha com 42501.
-- Pelo mesmo motivo, o dono da instalacao sem o execute de uma delas (o dono que tirou o proprio
-- execute; o revoke deste envio e do 3 nao tira o do dono, e o create or replace nao o devolve)
-- para com o mesmo erro, com "sem execute" na dica. O dono vem antes da deriva (P1-21): com os dois,
-- reaplicar o envio 3 nao conserta, porque a trava dele tambem para pelo dono. Nada muda antes dela.
-- ---------------------------------------------------------------------
do $$
declare
  v_pos    text := case when to_regprocedure('public.telefone_pos_concluir(uuid, uuid, text, public.ligacao_status, timestamptz, integer, text, text, jsonb, integer, boolean, boolean, uuid)') is null then 'f' else 't' end;
  v_mudou  text;
  v_deriva text;
  v_dono   text;
  v_dono4  text;
  -- P1-16: o dono da instalacao (o de uma funcao da base, de quem aplica as migrations)
  v_ref    oid := (select r.proowner from pg_catalog.pg_proc r
                    where r.oid = to_regprocedure('public.acordar_motor(boolean)'));
begin
  -- o envio 3 (P1-8 e P1-12): o texto de cada funcao e, com o texto certo, o catalogo: os atributos
  -- de execucao (security definer, volatilidade, strict, parallel, leakproof, custo, linhas,
  -- search_path), o resultado e quem executa (anon, authenticated e service_role: nas quatro que
  -- escrevem a bolha, 'pos', o servidor so com a telefone_pos_concluir ja criada, isto e, depois
  -- deste envio)
  select string_agg(e.nome, ', ' order by e.nome)
           filter (where p.oid is null or md5(p.prosrc) is distinct from e.h_envio),
         string_agg(e.nome || ': ' || c.achado || ' (esperado: ' || c.esperado || ')'
                    || case when c.args is distinct from c.args_esperados
                            then ', com os argumentos ' || c.args || ' (esperado: ' || c.args_esperados || ')'
                            else '' end, '; '
                    order by e.nome)
           filter (where p.oid is not null and md5(p.prosrc) = e.h_envio
                     and (c.achado is distinct from c.esperado
                          or c.args is distinct from c.args_esperados)),
         string_agg(e.nome || ': ' || pg_catalog.pg_get_userbyid(p.proowner)
                    || case when p.proowner = v_ref then ' sem execute' else '' end, '; '
                    order by e.nome)
           filter (where p.oid is not null and md5(p.prosrc) = e.h_envio
                     and (p.proowner is distinct from v_ref
                          or not pg_catalog.has_function_privilege(v_ref, p.oid, 'execute')))
    into v_mudou, v_deriva, v_dono
    from (values
      ('telefone_numero_discavel(text)', '651242d7e03dd655c8ca90dc624b10b0', 'f i f u f 100 0 search_path="" | text | f f t'),
      ('telefone_canonico(text)', 'ad9d9f3f1849837c5c47d4435e671122', 'f i f u f 100 0 search_path="" | text | f f f'),
      ('telefone_no_horario(smallint, smallint, smallint, smallint, timestamptz)', '25e28f38173555a4dd5754e292f98886', 'f s f u f 100 0 search_path="" | boolean | f f f'),
      ('rotulo_da_ligacao_telefone(public.ligacao_status, integer)', '4da9e70d251d74e66f9095cca2b90cd4', 'f i f u f 100 0 search_path="" | text | f f t'),
      ('contato_do_telefone_achar(text)', '01661cba20e7dd59985a5cdf5e9f5d22', 't s f u f 100 0 search_path="" | uuid | f f f'),
      ('ligacao_teto_canal(public.ligacao_canal, timestamptz, uuid)', '8041d3428c66790cd7d2d99da5da3a02', 't s f u f 100 0 search_path="" | timestamp with time zone | f f f'),
      ('telefone_numero_no_teste(uuid, text)', 'b8cdddc13f80d6685306c9867b89f38d', 't s f u f 100 0 search_path="" | boolean | f f f'),
      ('telefone_janela_vale(uuid, uuid, text)', '88c7131843afdd31019b2e93f4c72fdd', 't s f u f 100 0 search_path="" | boolean | f f f'),
      ('telefone_iniciar_entrada(uuid, text, text, text, uuid, text, boolean)', '0e9761ae38c29e40b8151e0266c0dd0c', 't v f u f 100 1000 search_path="" | TABLE(ligacao_id uuid, conversa_id uuid, permitida boolean, motivo text) | f f pos'),
      ('telefone_iniciar_saida(uuid, uuid, text, text)', 'bdb058bf64d18ce4bcc1829d7f730336', 't v f u f 100 1000 search_path="" | TABLE(ligacao_id uuid, id_externo text, permitida boolean, motivo text) | f f pos'),
      ('telefone_pode_discar(uuid)', '60a5ed14d56013987d9495c5db4b3e51', 't v f u f 100 0 search_path="" | text | f f t'),
      ('telefone_saida_confirmar(uuid, uuid, text, text)', '4be61323aa910e6927bd5bd90c2f0ce4', 't v f u f 100 0 search_path="" | boolean | f f pos'),
      ('telefone_depois(uuid, boolean, uuid)', 'f215e9d93dc0586fecdee81ff7e6ece6', 't v f u f 100 0 search_path="" | text | f f pos'),
      ('telefone_oposicao_marcar(text, text, uuid, uuid)', '90eb45f3f84a6b5faa86114ab5cbc13d', 't v f u f 100 0 search_path="" | text | f f t'),
      ('telefone_oposicao_liberar(text, uuid)', 'cac4c0e6cc19d866a2a5df91dc40a176', 't v f u f 100 0 search_path="" | text | f f t'),
      ('telefone_linha_desativar(uuid, text)', 'cfd5abcec86a7d4c70a6f2ea148a26e6', 't v f u f 100 0 search_path="" | text | f f t'),
      ('ligacao_agente_soltar_canais(uuid)', 'd71226e2e87af47f010a447512dd212d', 't v f u f 100 1000 search_path="" | TABLE(motivo text, id_externo text, linha_id_externo text) | f f t'),
      ('telefone_carimbo(text)', 'd687a5bed16b8dd930b1c56a381335a1', 'f v f u f 100 0 search_path="" | text | f f f'),
      ('telefone_atender(uuid, text)', '1e192a967be744624b3570595f09f1fc', 't v f u f 100 0 search_path="" | text | f f t'),
      ('telefone_prender_destino(uuid, uuid, text)', '4e90f87f20a54d5605d9e407ba51da94', 't v f u f 100 0 search_path="" | text | f f t'),
      ('telefone_destino_autorizado(uuid)', '27466ae9e15191b3d9ac966e04b818ae', 't s f u f 100 1000 search_path="" | TABLE(presa boolean, conexao_id uuid, numero text, pode_receber boolean, motivo text, destino text) | f f t'),
      ('telefone_saida_conferir(uuid, uuid, text, boolean)', 'e0ca454e3d06b779de47d8631831d167', 't v f u f 100 1000 search_path="" | TABLE(motivo text, reavaliar_em timestamp with time zone) | f f f'),
      ('telefone_saida_previa(uuid, text)', 'db8ccf6489bb731bd98b52d075baf7c3', 't s f u f 100 1000 search_path="" | TABLE(motivo text, reavaliar_em timestamp with time zone) | f f t'),
      ('telefone_horario_proximo_inicio(smallint, smallint, timestamptz)', '2240f1396823a68058ad53bf79046c6a', 'f s f u f 100 0 search_path="" | timestamp with time zone | f f f')
    ) e(nome, h_envio, catalogo)
    left join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)
    cross join lateral (
      select concat_ws(' | ',
               concat_ws(' ', p.prosecdef, p.provolatile, p.proisstrict, p.proparallel, p.proleakproof,
                         p.procost, p.prorows, array_to_string(p.proconfig, ',')),
               pg_catalog.pg_get_function_result(p.oid),
               concat_ws(' ', pg_catalog.has_function_privilege('anon', p.oid, 'execute'),
                         pg_catalog.has_function_privilege('authenticated', p.oid, 'execute'),
                         pg_catalog.has_function_privilege('service_role', p.oid, 'execute'))) as achado,
             regexp_replace(e.catalogo, ' pos$', ' ' || v_pos) as esperado,
             -- P1-22: os argumentos com os padroes; so o p_atualizada_em da desativacao tem padrao,
             -- e ele e NULL::text (outro padrao muda o que a chamada de um argumento compara)
             pg_catalog.pg_get_function_arguments(p.oid) as args,
             case when e.nome = 'telefone_linha_desativar(uuid, text)'
                  then 'p_linha uuid, p_atualizada_em text DEFAULT NULL::text'
                  else pg_catalog.pg_get_function_identity_arguments(p.oid) end as args_esperados) c;
  if v_mudou is not null then
    raise exception using message = 'falta_nina_telefone_funcoes',
      hint = 'Aplique antes o nina_telefone_funcoes (envio 3 da telefonia), com o texto deste envio. Ausentes ou com outro texto: '
             || v_mudou || '.';
  end if;
  select string_agg(e.nome, ', ' order by e.nome)
           filter (where (e.h_partida is not null and p.oid is null)
                      or (p.oid is not null
                          and ((md5(p.prosrc) is distinct from e.h_envio
                                and md5(p.prosrc) is distinct from e.h_partida)
                               or concat_ws(' ', p.prosecdef, p.provolatile, p.proisstrict, p.proparallel,
                                            p.proleakproof, p.procost, p.prorows,
                                            array_to_string(p.proconfig, ','))
                                  is distinct from e.atributos))),
         string_agg(e.nome || ': ' || pg_catalog.pg_get_userbyid(p.proowner)
                    || case when p.proowner = v_ref then ' sem execute' else '' end, '; '
                    order by e.nome)
           filter (where p.oid is not null
                     and (p.proowner is distinct from v_ref
                          or not pg_catalog.has_function_privilege(v_ref, p.oid, 'execute')))
    into v_mudou, v_dono4
    from (values
      ('tg_mensagens_apos_inserir()', '42ef63170d9f0d548943449468282119', 'b3959b2948b525bf1b8ad318b188a217', 't v f u f 100 0 search_path=""'),
      ('ligacao_encerrar(text, public.ligacao_status, timestamptz, integer, text, text, jsonb, integer)', 'c8e3fea872db9071360544d8f49771d1', 'dc84a2ee2f1f96578b54ba5fc6d6e1b0', 't v f u f 100 1000 search_path=""'),
      ('ligacao_avisar_falha(uuid, text)', 'f6d5cf30b57d9bfd5f175af81de6bcda', '0ec955c277f79e1bb166639d396f044a', 't v f u f 100 0 search_path=""'),
      ('devolver_para_nina(uuid)', 'fb851bdb62cd3e1277cec87832fa0986', '24d650293d33f00223da5e8eb609127a', 't v f u f 100 0 search_path=""'),
      ('ligacao_teto(timestamptz, uuid)', 'a2d020858d1312f393f60a2fe7855f54', '0c2c20129e0cc850882bfc52700681e5', 't s f u f 100 0 search_path=""'),
      ('rodada_tem_fala_do_lead(uuid)', '091f79195dd9fc2dc5604f1efcedcfd8', 'cee6d874129ad77698bde0565f88b2d6', 't s f u f 100 0 search_path=""'),
      ('pegar_rodadas_com_retornos(integer, integer)', '81d524c15d0ce27d1eb4cc0594c18d3f', '409cb4513b958d02e8aa13249ff0ffb0', 't v f u f 100 1000 search_path=""'),
      ('manutencao_nina()', '5c1e2df51150fd6bf554413579fcc416', '5be3d1f34d0625e15ebef035da036025', 't v f u f 100 0 search_path=""'),
      ('ligacao_encerrar_pelo_uuid(uuid, text, public.ligacao_status, timestamptz, integer, text, text, jsonb, integer)', null, '9c8df63006206034c321a85f2e8bce79', 't v f u f 100 1000 search_path=""'),
      ('telefone_pos_concluir(uuid, uuid, text, public.ligacao_status, timestamptz, integer, text, text, jsonb, integer, boolean, boolean, uuid)', null, 'cf1ca9dce7fcf0db045a77d2fb0b11d3', 't v f u f 100 1000 search_path=""')
    ) e(nome, h_partida, h_envio, atributos)
    left join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome);
  if v_mudou is not null then
    raise exception using message = 'funcao_mudou_antes_da_telefonia',
      hint = 'Estas funcoes nao estao com o texto de partida nem com o deste envio: ' || v_mudou
             || '. Refaca este arquivo a partir do texto mais recente de cada uma na base (CLAUDE.md, item 12).';
  end if;
  -- P1-16 e P1-18: o dono, de todas, security definer ou nao, e o execute do dono em cada uma (as
  -- do envio 3 com o texto certo; as recriadas e as duas novas, quando ja existem, com o texto
  -- conferido acima). Antes da deriva (P1-21): com as duas, a dica de reaplicar o envio 3 nao
  -- conserta, porque ele tambem para pelo dono
  if v_dono is not null or v_dono4 is not null then
    raise exception using message = 'dono_mudou_na_telefonia',
      hint = 'Estas funcoes tem outro dono que o da instalacao (o da acordar_motor: '
             || coalesce(pg_catalog.pg_get_userbyid(v_ref), 'sem a acordar_motor')
             || '), ou o dono sem o execute dela (sem execute): ' || concat_ws('; ', v_dono, v_dono4)
             || '. O create or replace nao troca o dono nem devolve o execute ao dono, e as duas coisas sao mudanca direta no banco: pare e avise.';
  end if;
  -- a deriva do catalogo do envio 3 por ultimo: o pos ja criado so conta depois de conferido acima
  if v_deriva is not null then
    raise exception using message = 'deriva_nina_telefone_funcoes',
      hint = 'O nina_telefone_funcoes esta com o texto deste envio, mas com outro catalogo (atributos | resultado | execute de anon, authenticated e service_role) ou com outros argumentos (o padrao): '
             || v_deriva || '. Aplique de novo o nina_telefone_funcoes (ele recria cada uma com os atributos, os padroes e os grants dele) e depois este. Com outro resultado, ou com um padrao a mais, o envio 3 nao conserta (o Postgres nao troca o tipo de volta nem tira um padrao): pare e avise.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 1. tg_mensagens_apos_inserir (base 0076): a bolha sem conexao nao abre a janela nem arma a Nina.
-- ---------------------------------------------------------------------
create or replace function public.tg_mensagens_apos_inserir()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_conv public.conversas%rowtype;
  v_espera integer;
  v_teto integer;
  v_primeira timestamptz;
  v_de text;
  v_canceladas integer;
  v_autor_ativo boolean; -- novo (travas do membro)
  v_telefone boolean; -- novo (telefonia)
begin
  -- novo (telefonia): a bolha da ligacao por telefone (entrada do tipo 'ligacao' sem conexao; o
  -- check mensagens_sem_conexao_so_ligacao so deixa o nulo nela)
  v_telefone := new.tipo = 'ligacao' and new.conexao_id is null;

  -- novo (travas do membro): o autor da mensagem da equipe pela tela, antes da conversa. O
  -- desativar_membro trava o membro e depois devolve as conversas dele; conferir o autor depois de
  -- travar a conversa era a ordem inversa (docs/spec-conversa-travas.md, "As travas do membro").
  -- O for share espera o desativar_membro que estiver rodando e segura o membro ativo ate o fim
  -- desta transacao. A decisao fica mais abaixo, sob a trava da conversa, e so vale quando a
  -- conversa esta sem responsavel (a conversa vai para quem mandou).
  if new.origem = 'humano_tela' and new.autor_membro_id is not null then
    perform 1 from public.membros mb
     where mb.id = new.autor_membro_id and mb.ativo
       for share;
    v_autor_ativo := found;
  end if;

  -- novo (travas da conversa): no key update, e nao for update. Quem insere a mensagem (a entrada
  -- do lead, a equipe, a Nina) ja segura a conversa pela chave estrangeira (key share) quando este
  -- gatilho roda; o for update esperava a chave estrangeira da outra, e as duas se esperavam
  -- (deadlock). O no key update nao espera a chave estrangeira e continua exclusivo entre quem
  -- escreve na conversa.
  select * into v_conv from public.conversas c where c.id = new.conversa_id for no key update;
  if not found then
    return null;
  end if;

  -- Previa: so a mensagem mais recente (pelo momento) e nao cancelada.
  if new.status <> 'cancelada'
     and (v_conv.ultima_mensagem_em is null or new.momento >= v_conv.ultima_mensagem_em) then
    v_conv.ultima_mensagem_em := new.momento;
    v_conv.ultima_mensagem_id := new.id; -- novo
    v_conv.ultima_mensagem_preview := left(
      coalesce(nullif(btrim(new.texto), ''), '[' || new.tipo::text || ']'), 140);
  end if;

  if new.direcao = 'entrada' then
    v_conv.nao_lidas := v_conv.nao_lidas + 1;
    -- novo (permissao no chat, v4): a resposta ao pedido de permissao para ligar conta a parte tambem
    -- (o Dashboard tira estas das nao lidas da conversa; a marcar_lida zera as duas). As duas mudam
    -- juntas, sob a trava da conversa
    if new.tipo = 'permissao_ligacao' then
      v_conv.nao_lidas_permissao := v_conv.nao_lidas_permissao + 1;
    end if;
    -- novo (telefonia): a ligacao por telefone nao abre a janela de 24 h da Meta
    if not v_telefone then
      v_conv.ultima_do_lead_em := greatest(v_conv.ultima_do_lead_em, new.momento);
    end if;
    if v_conv.modo = 'nina' and v_telefone then
      -- novo (telefonia): a bolha da ligacao por telefone nao arma a Nina de texto (o texto depois
      -- da ligacao, quando cabe, e armado pela telefone_depois)
      null;
    elsif v_conv.modo = 'nina' then
      select cf.espera_lote_s, cf.espera_lote_max_s into v_espera, v_teto
      from public.configuracao cf where cf.id = 1;
      -- 1a pendente do lote. Sem nada armado, o lote comeca nesta mensagem. Senao,
      -- conta so as entradas soltas que chegaram depois da ultima rodada: as que
      -- ficaram soltas no modo humano ou numa rodada que falhou ou foi cancelada
      -- nao podem puxar o teto para o passado. Um armado vencido ha mais que o teto
      -- (a conversa esperou armada sem conexao ativa ou com a janela oficial
      -- fechada) conta como nada armado: o lote recomeca nesta mensagem.
      if v_conv.responder_apos is not null
         and v_conv.responder_apos < now() - make_interval(secs => coalesce(v_teto, 60)) then
        v_conv.responder_apos := null;
      end if;
      if v_conv.responder_apos is null then
        v_primeira := now();
      else
        select min(m.criado_em) into v_primeira
        from public.mensagens m
        where m.conversa_id = new.conversa_id and m.direcao = 'entrada' and m.rodada_id is null
          -- novo (permissao no chat, v4): a resposta ao pedido de permissao para ligar nao e a 1a
          -- do lote (ela nao arma a Nina): solta e antiga, ela puxava o teto para o passado, e a
          -- fala seguinte do lead nao renovava os 8 s
          and m.tipo <> 'permissao_ligacao'
          -- novo (permissao no chat, v5): a rodada mais recente que nao e administrativa (a que o
          -- banco cria ja concluida so para dar rodada a mensagem de origem 'nina': sem passos, sem
          -- retorno, sem entrada e com a saida que carrega; o pedido de permissao, base 0041, e o
          -- aviso de ligacao nao completada, base 0028). Ela nao leu nada: o pedido no meio do lote
          -- reiniciava o teto de 60 s. A vazia da D7 cujo registro foi solto continua (sem saida)
          and m.criado_em > coalesce((select r.iniciada_em from public.rodadas r
                                      where r.conversa_id = new.conversa_id
                                        and not (r.status = 'concluida' and r.passos = 0
                                                 and r.retorno_id is null
                                                 and not exists (select 1 from public.mensagens e0
                                                                  where e0.rodada_id = r.id
                                                                    and e0.direcao = 'entrada')
                                                 and exists (select 1 from public.mensagens s0
                                                              where s0.rodada_id = r.id
                                                                and s0.direcao = 'saida'))
                                        -- novo (telefonia): nem a rodada 'suprimida' que consome a
                                        -- bolha da ligacao por telefone (envio 3). Ela nao leu
                                        -- nada: a ligacao no meio do lote do WhatsApp reiniciava o
                                        -- teto de 60 s. Depois que a telefone_depois solta a bolha,
                                        -- ela volta a contar, e a bolha antiga (criada junto com
                                        -- ela) nao puxa o teto para o passado
                                        and not (r.status = 'suprimida'
                                                 and exists (select 1 from public.mensagens b0
                                                              where b0.rodada_id = r.id
                                                                and b0.tipo = 'ligacao'
                                                                and b0.conexao_id is null))
                                      order by r.iniciada_em desc
                                      limit 1), '-infinity'::timestamptz);
      end if;
      -- 8 s que recomecam a cada mensagem, com teto de 60 s desde a 1a pendente.
      -- Um re-armado que ja esta mais adiante (falha passageira: +30 s) e mantido.
      v_conv.responder_apos := greatest(
        coalesce(v_conv.responder_apos, '-infinity'::timestamptz),
        least(
          now() + make_interval(secs => coalesce(v_espera, 8)),
          coalesce(v_primeira, now()) + make_interval(secs => coalesce(v_teto, 60))
        )
      );
    elsif v_conv.responsavel_id is null and v_conv.aguardando_humano_desde is null then
      -- novo (decisao 4): conversa humana sem ninguem (atendida pelo celular): o lead
      -- que escreve entra em "Precisam de voce".
      v_conv.aguardando_humano_desde := now();
    end if;
  elsif new.origem in ('humano_tela', 'humano_celular') then
    -- novo: de onde a conversa vem, antes de mudar.
    v_de := case when v_conv.modo = 'nina' then 'nina'
                 when v_conv.responsavel_id is not null then 'outro'
                 when v_conv.aguardando_humano_desde is null then 'celular'
                 else 'espera' end;
    if new.origem = 'humano_tela' and v_de <> 'outro' then
      -- Mandar pela tela tira a conversa da Nina, da espera ou do celular (com outra
      -- pessoa, o responsavel continua quem estava: nao e assumir).
      insert into public.conversa_eventos (conversa_id, tipo, membro_id, de, por_envio)
      values (new.conversa_id, 'assumiu', new.autor_membro_id, v_de, true);
    elsif new.origem = 'humano_celular' and v_de in ('nina', 'espera') then
      -- O celular tirou a conversa da Nina ou da espera (ja no celular ou com uma
      -- pessoa, nao muda de maos: sem evento).
      insert into public.conversa_eventos (conversa_id, tipo, de)
      values (new.conversa_id, 'celular', v_de);
    end if;

    if new.origem = 'humano_tela' and v_conv.responsavel_id is null
       and new.autor_membro_id is not null then
      -- novo: a conversa vai para quem mandou, que tem de continuar ativa; senao ela
      -- ficaria com uma conversa depois de desativada.
      -- novo (travas do membro): a trava (for share) e a conferencia de que a pessoa continua
      -- ativa vieram para o comeco, antes da conversa (v_autor_ativo); aqui fica a decisao.
      if not coalesce(v_autor_ativo, false) then
        raise exception using message = 'sem_acesso', errcode = 'P0001';
      end if;
    end if;
    if v_conv.modo = 'nina' then
      v_conv.motivo_humano := new.origem::text::public.motivo_humano;
    end if;
    v_conv.modo := 'humano';
    v_conv.responsavel_id := coalesce(v_conv.responsavel_id, new.autor_membro_id);
    v_conv.aguardando_humano_desde := null;
    v_conv.responder_apos := null;
    update public.mensagens m
    set status = 'cancelada', status_em = now()
    where m.conversa_id = new.conversa_id and m.origem = 'nina' and m.status = 'na_fila';
    get diagnostics v_canceladas = row_count;
    if v_canceladas > 0 then
      -- novo: o gatilho mensagens_apos_atualizar pode ter refeito a previa sem as
      -- canceladas (so quando a cancelada era a ultima); vale a da tabela. Quando
      -- a ultima era outra, a tabela ainda tem a previa de antes desta mensagem:
      -- a regra da mensagem nova vale de novo por cima.
      select c.ultima_mensagem_em, c.ultima_mensagem_id, c.ultima_mensagem_preview
        into v_conv.ultima_mensagem_em, v_conv.ultima_mensagem_id, v_conv.ultima_mensagem_preview
        from public.conversas c where c.id = new.conversa_id;
      if new.status <> 'cancelada'
         and (v_conv.ultima_mensagem_em is null or new.momento >= v_conv.ultima_mensagem_em) then
        v_conv.ultima_mensagem_em := new.momento;
        v_conv.ultima_mensagem_id := new.id;
        v_conv.ultima_mensagem_preview := left(
          coalesce(nullif(btrim(new.texto), ''), '[' || new.tipo::text || ']'), 140);
      end if;
    end if;
    -- A rodada que ainda esta rodando foi atropelada pelo humano: fica 'cancelada'
    -- (o concluir_rodada grava as respostas dela como canceladas) e solta as entradas.
    with canceladas as (
      update public.rodadas r
         set status = 'cancelada', terminada_em = now()
       where r.conversa_id = new.conversa_id and r.status = 'rodando'
      returning r.id
    )
    update public.mensagens m
       set rodada_id = null
      from canceladas k
     where m.rodada_id = k.id and m.direcao = 'entrada';
  end if;

  update public.conversas c
  set ultima_mensagem_em = v_conv.ultima_mensagem_em,
      ultima_mensagem_id = v_conv.ultima_mensagem_id,
      ultima_mensagem_preview = v_conv.ultima_mensagem_preview,
      nao_lidas = v_conv.nao_lidas,
      nao_lidas_permissao = v_conv.nao_lidas_permissao, -- novo (permissao no chat, v4)
      ultima_do_lead_em = v_conv.ultima_do_lead_em,
      responder_apos = v_conv.responder_apos,
      modo = v_conv.modo,
      motivo_humano = v_conv.motivo_humano,
      responsavel_id = v_conv.responsavel_id,
      aguardando_humano_desde = v_conv.aguardando_humano_desde
  where c.id = new.conversa_id;
  return null;
end;
$$;
revoke execute on function public.tg_mensagens_apos_inserir() from public, anon, authenticated, service_role;
grant execute on function public.tg_mensagens_apos_inserir() to postgres;

-- ---------------------------------------------------------------------
-- 2. ligacao_encerrar (base 0068): a janela so pelo WhatsApp; o rotulo do canal; o marco do fim do
-- telefone; a conversa antes da mensagem no telefone. O corpo (o texto da base, com os acrescimos
-- marcados) passa para a ligacao_encerrar_pelo_uuid (nova, interna, P1-14); a ligacao_encerrar acha a
-- ligacao pelo id, travada, como antes, e a chama sem o id real, com o mesmo efeito nos dois canais.
-- A ligacao_encerrar_pelo_uuid acha a ligacao pelo uuid. Com p_id_real, grava o id da ElevenLabs na
-- reserva provisoria na mesma atualizacao do encerramento (e o 'ligacao:<id>' da bolha na mesma do
-- rotulo). Uma segunda atualizacao da mesma ligacao na transacao refaz as chaves estrangeiras dela
-- (for key share na linha, no agente e na conexao do texto), e a exclusao de uma delas, que trava a
-- linha apontada e espera a ligacao para o set null, fechava o ciclo (40P01). So a
-- telefone_pos_concluir passa p_id_real, depois de conferir, com a ligacao travada, que ela e de
-- telefone, ainda provisoria, e que o id nao e outro provisorio nem de outra ligacao (P1-10).
-- Ninguem a executa: so as duas, que sao security definer.
-- ---------------------------------------------------------------------
create or replace function public.ligacao_encerrar_pelo_uuid(
  p_ligacao uuid,
  p_id_real text,
  p_status public.ligacao_status,
  p_encerrada_em timestamptz,
  p_duracao_s integer,
  p_motivo_fim text,
  p_resumo text,
  p_transcricao jsonb,
  p_custo_creditos integer)
returns table (ligacao_id uuid, conversa_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_lig    public.ligacoes%rowtype;
  v_rotulo text;
  -- novo (P1-14): o id real da reserva provisoria (so o da telefone_pos_concluir)
  v_id     text := nullif(btrim(coalesce(p_id_real, '')), '');
begin
  -- novo (modo teste): a trava compartilhada do modo teste, antes de qualquer linha (a troca de
  -- estado, com a exclusiva, espera esta transacao terminar, e esta espera a troca)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  if p_status is null or p_status = 'em_andamento' then
    raise exception using message = 'status_invalido', errcode = 'P0001';
  end if;

  -- novo (P1-14): pelo uuid (a ligacao_encerrar acha pelo id e ja a travou)
  select l.* into v_lig from public.ligacoes l where l.id = p_ligacao for update;
  if not found then
    return;
  end if;

  -- novo (telefonia): na ligacao por telefone, a conversa antes da mensagem (a ligacao, a conversa, a
  -- mensagem). O pegar_rodadas trava a conversa e depois a bolha solta; o reenvio do pos que muda o
  -- rotulo travava a bolha e depois a conversa, e os dois se esperavam (P1-2)
  if v_lig.canal = 'telefone' and v_lig.conversa_id is not null then
    perform 1 from public.conversas c where c.id = v_lig.conversa_id for update;
  end if;

  if not (v_lig.status = 'concluida' and p_status <> 'concluida') then
    update public.ligacoes l
       set -- novo (P1-14): o id real na mesma atualizacao do encerramento (sem ele, o mesmo id)
           id_externo = coalesce(v_id, l.id_externo),
           status = p_status,
           encerrada_em = coalesce(p_encerrada_em, l.encerrada_em, now()),
           duracao_s = coalesce(p_duracao_s, l.duracao_s),
           motivo_fim = coalesce(left(nullif(btrim(coalesce(p_motivo_fim, '')), ''), 300), l.motivo_fim),
           resumo = coalesce(left(nullif(btrim(coalesce(p_resumo, '')), ''), 4000), l.resumo),
           transcricao = case
             when jsonb_typeof(p_transcricao) = 'array' and jsonb_array_length(p_transcricao) > 0 then p_transcricao
             else l.transcricao end,
           custo_creditos = coalesce(p_custo_creditos, l.custo_creditos),
           -- novo (telefonia): o marco do fim da ligacao por telefone (Y5), so na primeira vez que
           -- ela encerra: o fim informado (sem ele, o inicio mais a duracao; sem os dois, agora),
           -- nunca antes do inicio, nem depois de agora, nem depois do teto fixo de 32 min desde o
           -- inicio (a ligacao das presas sem dados nao ganha um fim novo). O prazo de 30 min do
           -- texto depois conta dele; o reenvio do pos nao o move
           marco_fim_em = case when l.canal = 'telefone' then coalesce(
             l.marco_fim_em,
             greatest(l.iniciada_em,
                      least(coalesce(p_encerrada_em, l.iniciada_em + p_duracao_s * interval '1 second', now()),
                            now(),
                            l.iniciada_em + interval '32 minutes'))) end
     where l.id = v_lig.id
     returning * into v_lig;

    -- a ligacao feita pela empresa e atendida abre a janela de 24 h da Meta, como uma fala do
    -- lead; a nao atendida nao abre (o ligacao_iniciar_saida desfez a marca da entrada)
    -- novo (telefonia): so a ligacao pelo WhatsApp; a ligacao por telefone nao passa pela Meta
    if v_lig.direcao = 'saida' and v_lig.status = 'concluida' and v_lig.canal = 'whatsapp' then
      update public.conversas c
         set ultima_do_lead_em = greatest(c.ultima_do_lead_em, v_lig.iniciada_em)
       where c.id = v_lig.conversa_id;
    end if;

    -- novo (telefonia): o rotulo do canal
    v_rotulo := case when v_lig.canal = 'telefone'
                     then public.rotulo_da_ligacao_telefone(v_lig.status, v_lig.duracao_s)
                     else public.rotulo_da_ligacao(v_lig.status, v_lig.duracao_s) end;
    if v_lig.mensagem_id is not null then
      -- novo (P1-14): o id da bolha na mesma atualizacao do rotulo
      update public.mensagens m
         set texto = v_rotulo,
             id_externo = coalesce('ligacao:' || v_id, m.id_externo)
       where m.id = v_lig.mensagem_id
         and (m.texto is distinct from v_rotulo or v_id is not null);
      update public.conversas c set ultima_mensagem_preview = v_rotulo
       where c.id = v_lig.conversa_id and c.ultima_mensagem_id = v_lig.mensagem_id
         and c.ultima_mensagem_preview is distinct from v_rotulo;
    end if;
  elsif v_id is not null then
    -- novo (P1-14): a ligacao concluida que este evento nao muda (ele nao diz 'concluida'): so o id,
    -- numa atualizacao, e o da bolha
    update public.ligacoes l set id_externo = v_id where l.id = v_lig.id;
    if v_lig.mensagem_id is not null then
      update public.mensagens m set id_externo = 'ligacao:' || v_id where m.id = v_lig.mensagem_id;
    end if;
  end if;

  return query select v_lig.id, v_lig.conversa_id;
end;
$$;
revoke execute on function public.ligacao_encerrar_pelo_uuid(uuid, text, public.ligacao_status, timestamptz, integer, text, text, jsonb, integer) from public, anon, authenticated, service_role;

create or replace function public.ligacao_encerrar(
  p_id_externo text,
  p_status public.ligacao_status,
  p_encerrada_em timestamptz,
  p_duracao_s integer,
  p_motivo_fim text,
  p_resumo text,
  p_transcricao jsonb,
  p_custo_creditos integer)
returns table (ligacao_id uuid, conversa_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_id uuid;
begin
  -- novo (modo teste): a trava compartilhada do modo teste, antes de qualquer linha (a troca de
  -- estado, com a exclusiva, espera esta transacao terminar, e esta espera a troca)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  if p_status is null or p_status = 'em_andamento' then
    raise exception using message = 'status_invalido', errcode = 'P0001';
  end if;

  select l.id into v_id from public.ligacoes l
   where l.id_externo = nullif(btrim(coalesce(p_id_externo, '')), '')
   for update;
  if not found then
    return;
  end if;

  -- novo (P1-14): o resto pela ligacao_encerrar_pelo_uuid, sem o id real (o mesmo de antes)
  return query select * from public.ligacao_encerrar_pelo_uuid(
    v_id, null, p_status, p_encerrada_em, p_duracao_s, p_motivo_fim, p_resumo, p_transcricao,
    p_custo_creditos);
end;
$$;
revoke execute on function public.ligacao_encerrar(text, public.ligacao_status, timestamptz, integer, text, text, jsonb, integer) from public, anon, authenticated;
grant execute on function public.ligacao_encerrar(text, public.ligacao_status, timestamptz, integer, text, text, jsonb, integer) to service_role;

-- ---------------------------------------------------------------------
-- 3. ligacao_avisar_falha (base 0068): a ligacao por telefone nao avisa por texto.
-- ---------------------------------------------------------------------
create or replace function public.ligacao_avisar_falha(p_ligacao uuid, p_texto text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_l       public.ligacoes;
  v_c       public.conversas;
  v_texto   text := btrim(coalesce(p_texto, ''));
  v_conexao uuid;
  v_rod     uuid;
  v_id      uuid;
begin
  -- novo (modo teste): a trava compartilhada do modo teste, antes de qualquer linha (a troca de
  -- estado, com a exclusiva, espera esta transacao terminar, e esta espera a troca)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  if v_texto = '' or char_length(v_texto) > 500 then
    raise exception using message = 'texto_invalido', errcode = 'P0001';
  end if;

  select * into v_l from public.ligacoes l where l.id = p_ligacao;
  if not found or v_l.direcao <> 'entrada' or v_l.status <> 'nao_completada'
     or v_l.aviso_falha_em is not null
     or v_l.conversa_id is null
     -- novo (telefonia): a ligacao por telefone nao avisa nada por texto
     or v_l.canal <> 'whatsapp' then
    return null;
  end if;

  -- trava a conversa: duas falhas ao mesmo tempo nao avisam duas vezes
  select * into v_c from public.conversas c where c.id = v_l.conversa_id for update;
  if not found or v_c.modo <> 'nina' then
    return null;
  end if;

  if v_l.iniciada_em < now() - interval '2 hours' then
    return null;
  end if;
  if exists (select 1 from public.ligacoes l2
              where l2.conversa_id = v_c.id and l2.id <> v_l.id
                and l2.iniciada_em > v_l.iniciada_em) then
    return null;
  end if;
  if exists (select 1 from public.ligacoes l2
              where l2.conversa_id = v_c.id
                and l2.aviso_falha_em > now() - interval '10 minutes') then
    return null;
  end if;
  -- novo (permissao no chat, v5): a resposta ao pedido de permissao para ligar nao e o lead
  -- escrevendo (a Nina nao responde a ela: com ela, o lead ficava sem o aviso e sem resposta)
  if exists (select 1 from public.mensagens m
              where m.conversa_id = v_c.id and m.direcao = 'entrada' and m.tipo <> 'ligacao'
                and m.tipo <> 'permissao_ligacao'
                and m.momento > v_l.iniciada_em) then
    return null;
  end if;

  select cx.id into v_conexao from public.conexoes cx where cx.ativa limit 1;
  v_conexao := coalesce(v_conexao, v_c.conexao_id);

  begin
    -- a rodada so da a rodada que a mensagem da Nina exige; nada a rodar
    insert into public.rodadas (conversa_id, status, contexto_versao_id, provedor, modelo,
                                passos, tentativa, passou_humano, iniciada_em, terminada_em)
    values (v_c.id, 'concluida', (select max(cv.id) from public.contexto_versoes cv), null, null,
            0, 1, false, now(), now())
    returning id into v_rod;

    insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto,
                                  status, ordem, enviar_apos, rodada_id, momento)
    values (v_c.id, v_conexao, 'saida', 'nina', 'texto', v_texto,
            'na_fila', 1, now(), v_rod, now())
    returning id into v_id;
  exception when sqlstate 'P0001' then
    -- sem conexao ativa ou janela fechada: a rodada e a mensagem saem juntas, nada fica
    return null;
  end;

  update public.ligacoes set aviso_falha_em = now() where id = v_l.id;
  return v_id;
end;
$$;
revoke execute on function public.ligacao_avisar_falha(uuid, text) from public, anon, authenticated;
grant execute on function public.ligacao_avisar_falha(uuid, text) to service_role;

-- ---------------------------------------------------------------------
-- 4. devolver_para_nina (base 0067): a bolha da ligacao por telefone (toda, tambem a autorizada)
-- nao conta como a ultima entrada. Sem isso, a ligacao depois de uma fala do lead pelo WhatsApp
-- ainda sem resposta fazia o devolver nao armar a Nina (a ultima entrada ficava a bolha, na rodada
-- 'suprimida'); com isso, o devolver decide so pelo WhatsApp, como sem a ligacao. O texto
-- autorizado so sai na rodada logo depois do pos-chamada (a telefone_depois arma), e uma devolucao
-- nao o retoma.
-- ---------------------------------------------------------------------
create or replace function public.devolver_para_nina(p_conversa uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_membro uuid := public.membro_atual();
  v_ult_entrada timestamptz;
  v_ult_saida   timestamptz;
  v_janela      boolean;
  v_modo        public.conversa_modo;
  -- novo (modo teste)
  v_suprimida   boolean;
begin
  -- novo (modo teste): a trava compartilhada do modo teste, antes de qualquer linha (a troca de
  -- estado, com a exclusiva, espera esta transacao terminar, e esta espera a troca)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  select (not exists (select 1 from public.conexoes cx where cx.ativa and cx.oficial))
         or (c.ultima_do_lead_em is not null and c.ultima_do_lead_em + interval '24 hours' > now()),
         c.modo
    into v_janela, v_modo
  from public.conversas c where c.id = p_conversa for update;
  if not found then
    raise exception using message = 'conversa_nao_encontrada', errcode = 'P0001';
  end if;

  select max(m.criado_em) filter (where m.direcao = 'entrada'),
         max(m.criado_em) filter (where m.direcao = 'saida' and m.status not in ('cancelada', 'falhou'))
    into v_ult_entrada, v_ult_saida
  from public.mensagens m
  where m.conversa_id = p_conversa
    -- novo (permissao no chat): o pedido de permissao para ligar e a resposta do lead nao contam
    and m.tipo <> 'permissao_ligacao'
    -- novo (telefonia): nem a bolha da ligacao por telefone (a entrada do tipo 'ligacao' sem
    -- conexao)
    and not (m.tipo = 'ligacao' and m.conexao_id is null);

  -- novo (modo teste): a ultima entrada chegou sem direito a resposta (a rodada 'suprimida')
  v_suprimida := exists (select 1 from public.mensagens m
                           join public.rodadas r on r.id = m.rodada_id
                          where m.conversa_id = p_conversa and m.direcao = 'entrada'
                            and m.tipo <> 'permissao_ligacao'
                            and m.criado_em = v_ult_entrada
                            and r.status = 'suprimida');

  update public.conversas c
     set modo = 'nina',
         motivo_humano = null,
         aguardando_humano_desde = null,
         responsavel_id = null,
         devolvida_em = now(),
         responder_apos = case when v_ult_entrada is not null
                                    and (v_ult_saida is null or v_ult_entrada > v_ult_saida)
                                    and v_janela
                                    -- novo (modo teste)
                                    and not v_suprimida
                               then now() else null end
   where c.id = p_conversa;

  -- novo
  if v_modo = 'humano' then
    insert into public.conversa_eventos (conversa_id, tipo, membro_id)
    values (p_conversa, 'devolveu', v_membro);
  end if;
end;
$$;
revoke execute on function public.devolver_para_nina(uuid) from public, anon;
grant execute on function public.devolver_para_nina(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 5. ligacao_teto (base 0031): a ligacao por telefone conta pelo teto fixo de 32 min.
-- ---------------------------------------------------------------------
create or replace function public.ligacao_teto(p_iniciada_em timestamptz, p_agente uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  -- novo (telefonia): a ligacao por telefone do agente que comecou nesse instante conta pelo teto
  -- fixo de 32 min (1800 s + 120 s), e nao pela duracao atual do agente: editar a duracao com a
  -- ligacao aberta nao solta a Nina de texto nem outra saida. A ligacao pelo WhatsApp continua pela
  -- duracao do agente. O teto fixo e o maior que a duracao permite (ligacao_agentes_duracao, ate
  -- 1800 s): uma ligacao pelo WhatsApp do mesmo agente que comece no mesmo instante tambem conta
  -- pelo maior. O indice ligacoes_telefone_agente (envio 1) responde a pergunta.
  select p_iniciada_em
         + make_interval(secs => case
             when exists (select 1 from public.ligacoes l
                           where l.canal = 'telefone' and l.agente_id = p_agente
                             and l.iniciada_em = p_iniciada_em)
             then 1800
             else coalesce((select a.duracao_max_s
                              from public.ligacao_agentes a
                             where a.id = p_agente), 1800)
           end + 120)
$$;

revoke execute on function public.ligacao_teto(timestamptz, uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- 6. rodada_tem_fala_do_lead (base 0043): a bolha da ligacao por telefone so e fala do lead com o
-- texto depois autorizado (S9 e P1-6). Sem ele (false, ou ainda sem decisao), a bolha e so historico:
-- a rodada 'suprimida' que a consome nao tem fala do lead, e a rodada autorizada (a pos-telefone, que
-- leu a bolha solta) tem. A ligacao pelo WhatsApp continua como hoje.
-- ---------------------------------------------------------------------
create or replace function public.rodada_tem_fala_do_lead(p_rodada uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.mensagens m
     where m.rodada_id = p_rodada
       and m.direcao = 'entrada'
       and (m.tipo <> 'ligacao'
            or exists (select 1 from public.ligacoes l
                        where l.mensagem_id = m.id and l.status = 'concluida'
                          -- novo (telefonia): a ligacao por telefone so com o texto depois autorizado
                          and (l.canal <> 'telefone' or l.texto_depois is true))));
$$;
revoke execute on function public.rodada_tem_fala_do_lead(uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- 7. pegar_rodadas_com_retornos (base 0051): o levar junto conta a bolha da ligacao por telefone como
-- fala do lead so com o texto depois autorizado (S9 e P1-6). O resto como na base.
-- ---------------------------------------------------------------------
create or replace function public.pegar_rodadas_com_retornos(p_limite integer, p_limite_puras integer)
returns setof public.rodadas
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids    uuid[];
  v_novas  uuid[] := '{}'::uuid[];
  v_resto  integer;
  v_ctx    bigint;
  v_prov   public.ia_provedor;
  v_modelo text;
begin
  -- 1. faixa 0
  select coalesce(array_agg(r.id), '{}'::uuid[]) into v_ids from public.pegar_rodadas(p_limite) r;

  -- os retornos desligados: sem o relogio da versao 1 (nina_retornos_relogio) ou sem o gatilho das
  -- bolhas (nina_retornos_rodada), so a faixa 0
  if not public.retornos_ligados() then
    return query
      select r.* from public.rodadas r where r.id = any (v_ids) order by r.criado_em, r.id;
    return;
  end if;

  -- 2. varredura curta (antes do levar junto)
  begin
    perform public.retornos_varrer(50);
  exception when others then
    raise warning 'retornos_varrer_falhou: %', sqlerrm;
  end;

  -- 3. levar junto
  if cardinality(v_ids) > 0 then
    begin
      with par as (
        select rd.id as rodada_id, rt.id as retorno_id
          from public.rodadas rd
          join public.retornos rt on rt.conversa_id = rd.conversa_id
         where rd.id = any (v_ids)
           and rt.tipo = 'retorno' and rt.status = 'pendente'
           and (rt.vence_em <= now()
                or (rt.vence_em <= now() + interval '10 minutes'
                    and rt.marcado_em <= rt.vence_em - interval '30 minutes'))
           and rt.expira_em > now()
           -- novo (permissao no chat, v4): a fala do lead sem a resposta ao pedido de permissao
           -- para ligar (a regra da rodada_tem_fala_do_lead, base 0043, sem ela). A rodada que so
           -- le a resposta (a retomada da fala que ficou sem resposta, quando a equipe devolve a
           -- conversa) nao leva o retorno vencido, que sai depois pela faixa 1: com ele, o servidor
           -- concluia a rodada sem IA, a fala ficava sem resposta e a conversa desarmada. A
           -- rodada_tem_fala_do_lead nao muda (nas outras regras, a resposta acaba o silencio)
           and exists (select 1 from public.mensagens m
                        where m.rodada_id = rd.id
                          and m.direcao = 'entrada'
                          and m.tipo <> 'permissao_ligacao'
                          and (m.tipo <> 'ligacao'
                               or exists (select 1 from public.ligacoes l
                                           where l.mensagem_id = m.id and l.status = 'concluida'
                                             -- novo (telefonia): a bolha da ligacao por telefone so
                                             -- com o texto depois autorizado (S9; a mesma regra da
                                             -- rodada_tem_fala_do_lead recriada neste envio)
                                             and (l.canal <> 'telefone' or l.texto_depois is true))))
           and public.whatsapp_conectado_desde() is not null
           and not exists (select 1 from public.retornos o
                            where o.conversa_id = rd.conversa_id and o.status = 'em_rodada')
           for update of rt skip locked
      ), marca as (
        update public.retornos rt
           set status = 'em_rodada', rodada_id = p.rodada_id,
               tentativas = least(rt.tentativas + 1, 50), tentar_apos = null
          from par p
         where rt.id = p.retorno_id
        returning rt.id, p.rodada_id
      )
      update public.rodadas rd
         set retorno_id = m.id
        from marca m
       where rd.id = m.rodada_id;
    exception when others then
      raise warning 'retornos_levar_junto_falhou: %', sqlerrm;
    end;
  end if;

  -- 4. faixas 1 e 2
  begin
    v_resto := least(greatest(coalesce(p_limite, 0), 0) - cardinality(v_ids),
                     greatest(coalesce(p_limite_puras, 0), 0));
    if v_resto > 0 then
      select max(cv.id) into v_ctx from public.contexto_versoes cv;
      select k.provedor, k.modelo into v_prov, v_modelo
        from public.ia_chaves k where k.finalidade = 'resposta';

      with alvo as (
        select rt.id as retorno_id, c.id as conversa_id
          from public.retornos rt
          join public.conversas c on c.id = rt.conversa_id
         where rt.id in (select p.retorno_id from public.retornos_prontos() p
                          where p.pronto_em <= now())
           and rt.status = 'pendente' and c.modo = 'nina' and c.responder_apos is null
         order by case rt.tipo when 'retorno' then 1 else 2 end, rt.vence_em, c.id
         limit v_resto
           for update of c, rt skip locked
      ), nova as (
        insert into public.rodadas (conversa_id, status, contexto_versao_id, provedor, modelo,
                                    passos, tentativa, passou_humano, iniciada_em, retorno_id)
        select a.conversa_id, 'rodando', v_ctx, v_prov, v_modelo, 0,
               1 + (select count(*) from public.rodadas f
                    where f.conversa_id = a.conversa_id and f.status = 'falhou'
                      and f.criado_em > greatest(
                            coalesce((select max(k.criado_em) from public.rodadas k
                                      where k.conversa_id = a.conversa_id and k.status = 'concluida'
                                        -- novo (permissao no chat, v3): sem a rodada
                                        -- administrativa (sem passos, sem retorno e sem
                                        -- entrada do lead: o pedido de permissao, base
                                        -- 0041, e o aviso de ligacao, base 0028)
                                        and (k.passos > 0 or k.retorno_id is not null
                                             or exists (select 1 from public.mensagens e0
                                                         where e0.rodada_id = k.id
                                                           and e0.direcao = 'entrada'))),
                                     '-infinity'::timestamptz),
                            coalesce((select cv.devolvida_em from public.conversas cv
                                      where cv.id = a.conversa_id),
                                     '-infinity'::timestamptz))),
               false, now(), a.retorno_id
          from alvo a
        on conflict (conversa_id) where status = 'rodando' do nothing
        returning id, retorno_id
      ), marca as (
        update public.retornos rt
           set status = 'em_rodada', rodada_id = n.id,
               tentativas = least(rt.tentativas + 1, 50), tentar_apos = null
          from nova n
         where rt.id = n.retorno_id
        returning rt.id
      )
      select coalesce(array_agg(n.id), '{}'::uuid[]) into v_novas from nova n;
    end if;
  exception when others then
    raise warning 'retornos_faixas_falhou: %', sqlerrm;
    v_novas := '{}'::uuid[];
  end;

  return query
    select r.* from public.rodadas r where r.id = any (v_ids || v_novas) order by r.criado_em, r.id;
end;
$$;
revoke execute on function public.pegar_rodadas_com_retornos(integer, integer) from public, anon, authenticated;
grant execute on function public.pegar_rodadas_com_retornos(integer, integer) to service_role;

-- ---------------------------------------------------------------------
-- 8. manutencao_nina (base 0030, AA4): o relogio de hora em hora (nina-relogio) tambem acorda o
-- worker quando uma linha de telefone tem o Atender pendente (parametros.atendePendente true: o
-- agente que atende ainda nao foi confirmado na ElevenLabs). O worker acordado roda a reconciliacao
-- se a vez estiver livre, como no ciclo das presas: a pendencia nao depende de outra atividade. O
-- resto como na base 0030 (os eventos do webhook com mais de 30 dias; a ligacao em andamento ha mais
-- de 2 min, que agora tambem cobre a de telefone presa). O job nao muda.
-- ---------------------------------------------------------------------
create or replace function public.manutencao_nina()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.eventos_webhook e
   where e.recebido_em < now() - interval '30 days';

  -- ligacao presa: o worker confere na ElevenLabs e fecha o que ela confirmar
  if exists (select 1 from public.ligacoes l
              where l.status = 'em_andamento'
                and l.iniciada_em < now() - interval '2 minutes'
                and l.iniciada_em > now() - interval '2 days')
     -- novo (telefonia, AA4): a linha com o Atender pendente; o worker reconcilia
     or exists (select 1 from public.linhas_telefone lt
                 where lt.parametros @> '{"atendePendente": true}'::jsonb) then
    begin
      perform public.acordar_motor(false);
    exception when others then
      raise warning 'manutencao_toque_falhou: %', sqlerrm;
    end;
  end if;
end;
$$;
revoke execute on function public.manutencao_nina() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- telefone_pos_concluir (Y5, P1-4 e P1-8): o pos-chamada da ligacao por telefone numa transacao so,
-- depois do passo da equipe. O servidor chama no pos-chamada (e no reenvio dele) e nas presas, que
-- fecham pela mesma funcao a ligacao que ficou em andamento sem pos. Na ordem: a oposicao da analise
-- (p_nao_ligar: a telefone_oposicao_marcar de origem 'voz'); o encerrar (a ligacao_encerrar, que
-- grava o marco do fim na primeira vez); a decisao do texto depois (a telefone_depois, com o prazo
-- de 30 min desde o marco e, na Meta, a prova da janela); com a decisao armada, o toque no worker (a
-- acordar_motor: o pedido do pg_net so sai depois do commit, e a falha do toque nao desfaz nada). Nao
-- existe a ligacao encerrada sem decisao: o sim com a conexao invalida grava false na mesma transacao.
-- Fica neste envio, depois das recriadas (P1-8): antes delas, o encerrar nao grava o marco e a bolha
-- ainda arma pelo gatilho.
-- A ligacao: p_linha, a linha do caminho do callback; nula so no legado (AA2: a ligacao cuja linha ja
-- foi apagada, com linha_id nulo, fechada pelas presas do worker, nunca pelo callback), e entao a
-- decisao do texto e sempre false; p_ligacao, o uuid da reserva (a variavel nina_ligacao da saida),
-- a identidade preferida; p_id_externo, o id da conversa da ElevenLabs (ou o provisorio
-- 'saida-<id>' da reserva nunca confirmada). Um dos dois e obrigatorio. O fechamento sem prova do
-- provedor (as presas da reserva que nunca foi confirmada) manda os dois juntos, o uuid e o id
-- provisorio esperado (P1-15): se a confirmacao gravou o id real antes da trava da ligacao, sai
-- id_divergente, nada e encerrado, e o worker rele a ligacao e consulta pelo id real.
-- Com o id, a trava da entrada por ele vem antes da busca (a mesma da telefone_saida_confirmar e da
-- telefone_iniciar_entrada): a confirmacao que esta gravando esse id termina antes, e o pos a ve;
-- com o uuid, o pos que chega antes de a confirmacao comecar acha a reserva e, com o id, o grava
-- nela e na bolha (P1-10: o evento seguinte so pelo id acha a ligacao mesmo sem a confirmacao; a
-- confirmacao que chega depois com o mesmo id devolve true e so completa o id da chamada; com
-- outro, false). p_status ate p_custo_creditos: os da ligacao_encerrar.
-- p_nao_ligar: a analise pediu "nao ligar" (nulo = nao). p_texto_depois: o texto depois autorizado
-- pelo servidor (nulo = nao). p_conexao: a conexao do texto, so com p_texto_depois.
-- Devolve uma linha: a ligacao e a conversa (nulas quando nada foi gravado), a oposicao (nula sem
-- p_nao_ligar; senao, a resposta da telefone_oposicao_marcar: marcada, ja_marcada, sem_numero ou
-- ignorada_liberada_depois) e a decisao:
--   nao_encontrada: nenhuma ligacao com este uuid ou este id (nada gravado);
--   ligacao_de_outro_canal: a ligacao achada nao e de telefone ou nao e desta linha (com p_linha
--     nulo, a ligacao que ainda tem linha; nada gravado; a do WhatsApp segue pela ligacao_encerrar);
--   id_divergente: achada pelo uuid, com p_id_externo que nao pode ser dela: ja confirmada com
--     outro id (tambem a confirmada com o id real quando p_id_externo e o provisorio esperado,
--     P1-15); ou, ainda provisoria, p_id_externo e outro provisorio ou ja e de outra ligacao. Ou
--     achada so pelo id, com outro id depois da trava (a confirmacao gravou o id real na reserva
--     achada pelo provisorio, P1-15). Nada gravado;
--   nao_elegivel: a ligacao nao foi concluida (nao completada) ou passou para a equipe: nada a
--     decidir;
--   ja_decidida: a decisao ja estava gravada (o reenvio, ou as presas depois do pos: nada e armado
--     de novo);
--   prazo_vencido: true depois de 30 min do marco do fim: grava false;
--   conexao_invalida: true com a conexao nula ou inativa: grava false;
--   fora_do_teste (AA1): true com o modo teste ligado e o numero que ligou fora da lista (outro
--     numero da mesma ficha na lista nao vale): grava false;
--   sem_janela: true na conexao da Meta sem a prova da janela para o numero que ligou: grava false;
--   gravada: gravada sem armar (false; true com o numero que nao e celular canonico do Brasil;
--     true com a conversa fora da Nina ou a bolha ja respondida);
--   armada: true gravado, a bolha solta, a conversa armada e o worker tocado.
-- Sem o uuid e sem o id: erro ligacao_invalida; status nulo ou em andamento: erro status_invalido
-- (nada gravado).
-- Travas, na ordem da secao 7.0: a compartilhada do modo teste; a linha do caminho (for key share,
-- so com p_linha: P1-13); a da entrada pelo id; a do numero (so com a marca da voz); o agente da
-- ligacao (for key share: P1-13); a ligacao (for update, relida: as conferencias de canal, linha e
-- id sao feitas com ela travada); a conexao (for share, so com true e ainda sem decisao: P1-11); a
-- conversa (for update, antes de tocar a mensagem: o encerrar e o id da bolha, P1-2); por ultimo, a
-- linha do motor (pela acordar_motor).
-- A exclusao da linha, do agente ou de uma conexao trava a linha apagada e depois, pelo set null das
-- chaves estrangeiras, as ligacoes que apontam para ela; e a segunda atualizacao da mesma ligacao
-- numa transacao (o encerrar e depois a decisao) refaz as chaves estrangeiras dela, com for key share
-- em cada linha apontada. Por isso o pos trava a linha e o agente antes da ligacao (a exclusao
-- espera o pos, ou o pos a espera e ve a ligacao sem a linha, ou sem o agente); grava o id real e o
-- encerramento numa atualizacao so (P1-14: o reenvio ja decidido, que aponta para a conexao do
-- texto, atualiza a ligacao uma vez so); e so trava a conexao antes de a ligacao apontar para ela
-- (a conversa que aponta para uma conexao tem mensagem por ela: mensagens.conexao_id e restrict, e
-- a conexao com mensagem nao se apaga). A desativacao e o Atender travam a linha por for no key
-- update, que nao espera o for key share. O Atender trava o agente por for update e espera o pos
-- que ja o tem (for key share); o pos nao espera nada que o Atender segure.
-- ---------------------------------------------------------------------
create or replace function public.telefone_pos_concluir(
  p_linha uuid,
  p_ligacao uuid,
  p_id_externo text,
  p_status public.ligacao_status,
  p_encerrada_em timestamptz,
  p_duracao_s integer,
  p_motivo_fim text,
  p_resumo text,
  p_transcricao jsonb,
  p_custo_creditos integer,
  p_nao_ligar boolean,
  p_texto_depois boolean,
  p_conexao uuid)
returns table (ligacao_id uuid, conversa_id uuid, oposicao text, decisao text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_ext   text := nullif(btrim(coalesce(p_id_externo, '')), '');
  -- AA2: sem a linha (o legado), a decisao do texto e sempre false
  v_texto boolean := coalesce(p_texto_depois, false) and p_linha is not null;
  v_marca boolean := coalesce(p_nao_ligar, false);
  v_id    uuid;
  v_num   text;
  v_ag    uuid;
  v_l     public.ligacoes%rowtype;
  v_opo   text;
  v_dec   text;
  v_gravar_id boolean := false;
begin
  -- a trava compartilhada do modo teste, antes de qualquer linha (como na base 0068)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  if p_ligacao is null and v_ext is null then
    raise exception using message = 'ligacao_invalida', errcode = 'P0001';
  end if;
  if p_status is null or p_status = 'em_andamento' then
    raise exception using message = 'status_invalido', errcode = 'P0001';
  end if;

  -- P1-13: a linha do caminho, por for key share, antes da ligacao (a ordem da secao 7.0). A exclusao
  -- final da linha trava a linha e depois, pelo set null, as ligacoes dela: com a linha travada aqui,
  -- ela espera este pos; se veio antes, este pos espera, e a ligacao relida ja esta sem a linha
  -- (ligacao_de_outro_canal, conferido com ela travada). Sem a linha (o legado), nada
  if p_linha is not null then
    perform 1 from public.linhas_telefone lt where lt.id = p_linha for key share;
  end if;

  -- P1-4: a trava da entrada pelo id antes da busca (a confirmacao que grava este id trava a mesma)
  if v_ext is not null then
    perform pg_advisory_xact_lock(hashtextextended('nina_telefone_entrada:' || v_ext, 0));
  end if;
  -- a ligacao: pelo uuid da reserva, quando vem; senao, pelo id
  if p_ligacao is not null then
    select l.id, public.telefone_canonico(l.numero_externo), l.agente_id into v_id, v_num, v_ag
      from public.ligacoes l where l.id = p_ligacao;
  else
    select l.id, public.telefone_canonico(l.numero_externo), l.agente_id into v_id, v_num, v_ag
      from public.ligacoes l where l.id_externo = v_ext;
  end if;
  if v_id is null then
    return query select null::uuid, null::uuid, null::text, 'nao_encontrada'::text;
    return;
  end if;

  -- a do numero (a mesma da telefone_oposicao_marcar), antes da ligacao, so com a marca da voz
  if v_marca and v_num is not null then
    perform pg_advisory_xact_lock(hashtextextended('nina_telefone_numero:' || v_num, 0));
  end if;

  -- P1-13: o agente da ligacao, por for key share, antes da ligacao, pelo mesmo motivo da linha (a
  -- exclusao do agente trava o agente e depois, pelo set null, as ligacoes dele). O agente_id da
  -- ligacao nasce com ela e so muda para nulo
  if v_ag is not null then
    perform 1 from public.ligacao_agentes a where a.id = v_ag for key share;
  end if;

  -- a ligacao travada e relida: canal, linha e id conferidos com ela parada (AA2: p_linha nulo so
  -- acha a ligacao com linha_id nulo, a do legado)
  select l.* into v_l from public.ligacoes l where l.id = v_id for update;
  if not found then
    return query select null::uuid, null::uuid, null::text, 'nao_encontrada'::text;
    return;
  end if;
  if v_l.canal <> 'telefone' or v_l.linha_id is distinct from p_linha then
    return query select null::uuid, null::uuid, null::text, 'ligacao_de_outro_canal'::text;
    return;
  end if;
  -- P1-15: so pelo id, o id relido com a ligacao travada e o da busca (a confirmacao que grava o id
  -- real na reserva achada pelo provisorio termina antes desta trava): outro id e id_divergente
  if p_ligacao is null and v_l.id_externo is distinct from v_ext then
    return query select null::uuid, null::uuid, null::text, 'id_divergente'::text;
    return;
  end if;
  -- P1-10: com o uuid e o id, a identidade da ligacao. Ja com este id: segue. Ainda provisoria (a
  -- confirmacao nao chegou): o id e gravado nesta transacao, se for um id da ElevenLabs (nao outro
  -- provisorio) e nao for de outra ligacao (a trava do id ja e desta transacao: quem grava este id
  -- espera). Confirmada com outro id: nada e gravado (P1-15: tambem com o provisorio esperado, do
  -- fechamento sem prova, quando a confirmacao gravou o id real antes desta trava)
  if p_ligacao is not null and v_ext is not null and v_l.id_externo <> v_ext then
    if v_l.id_externo <> 'saida-' || v_l.id::text
       or v_ext like 'saida-%'
       or exists (select 1 from public.ligacoes o where o.id_externo = v_ext and o.id <> v_l.id) then
      return query select null::uuid, null::uuid, null::text, 'id_divergente'::text;
      return;
    end if;
    v_gravar_id := true;
  end if;

  -- a oposicao da analise (a trava do numero ja e desta transacao)
  if v_marca then
    v_opo := public.telefone_oposicao_marcar(null, 'voz', v_l.id, null);
  end if;

  -- com o sim e ainda sem decisao, a conexao travada para leitura (P1-11: o reenvio, ja decidido,
  -- nao a trava, como a telefone_depois, que devolve ja_decidida antes de le-la; a exclusao da
  -- conexao trava a conexao e depois a ligacao que aponta para ela); depois a conversa, antes de
  -- tocar a mensagem (P1-2: a ordem da ligacao, da conexao, da conversa e da mensagem)
  if v_texto and p_conexao is not null and v_l.texto_depois is null then
    perform 1 from public.conexoes cx where cx.id = p_conexao for share;
  end if;
  perform 1 from public.conversas c where c.id = v_l.conversa_id for update;

  -- o encerrar, com a conversa ja travada. P1-10 e P1-14: com o id da ElevenLabs para a reserva
  -- provisoria, ele vai na mesma atualizacao do encerramento (e o da bolha, na mesma do rotulo; como
  -- a telefone_saida_confirmar, que depois so completa o id da chamada)
  perform 1 from public.ligacao_encerrar_pelo_uuid(v_l.id, case when v_gravar_id then v_ext end,
                                                   p_status, p_encerrada_em, p_duracao_s, p_motivo_fim,
                                                   p_resumo, p_transcricao, p_custo_creditos);

  v_dec := public.telefone_depois(v_l.id, v_texto, case when v_texto then p_conexao end);
  if v_dec = 'conexao_invalida' then
    -- nada fica pendente: o sim sem conexao valida vira nao, na mesma transacao
    perform public.telefone_depois(v_l.id, false, null);
  elsif v_dec = 'armada' then
    begin
      perform public.acordar_motor();
    exception when others then
      raise warning 'telefone_pos_toque_falhou: %', sqlerrm;
    end;
  end if;

  return query select v_l.id, v_l.conversa_id, v_opo, v_dec;
end;
$$;
revoke execute on function public.telefone_pos_concluir(uuid, uuid, text, public.ligacao_status, timestamptz, integer, text, text, jsonb, integer, boolean, boolean, uuid) from public, anon, authenticated;
grant execute on function public.telefone_pos_concluir(uuid, uuid, text, public.ligacao_status, timestamptz, integer, text, text, jsonb, integer, boolean, boolean, uuid) to service_role;

-- ---------------------------------------------------------------------
-- As que escrevem a bolha (P1-8): as quatro do envio 3 passam a ser do servidor so agora, depois das
-- regras que conhecem a bolha (o gatilho, o encerrar com o marco) e do pos numa transacao so.
-- ---------------------------------------------------------------------
grant execute on function public.telefone_iniciar_entrada(uuid, text, text, text, uuid, text, boolean) to service_role;
grant execute on function public.telefone_iniciar_saida(uuid, uuid, text, text) to service_role;
grant execute on function public.telefone_saida_confirmar(uuid, uuid, text, text) to service_role;
grant execute on function public.telefone_depois(uuid, boolean, uuid) to service_role;
