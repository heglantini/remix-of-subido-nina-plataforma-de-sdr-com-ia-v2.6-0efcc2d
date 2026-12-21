-- nina_telefone_funcoes (envio 3 de 4 da telefonia, 03/12/2026; docs/spec-telefonia.md, secoes 7.1
-- e 8, com a W7, a W9, as Y2, Y3, Y5, Y7 e Y10, as revisoes 1 a 5 do PR 1, as AA1 e AA2, a AB2, a
-- P2-15 e a AD2). As funcoes novas da linha de telefone. Nenhuma funcao que ja existe muda (as
-- recriadas ficam no envio 4). A telefone_pos_concluir e a liberacao para o servidor das que
-- escrevem a bolha tambem ficam no envio 4 (P1-8).
-- O numero canonico da telefonia e so do Brasil (Y2): 55 + DDD + 9 + 8 digitos no celular, 55 + DDD
-- + 8 digitos de 2 a 5 no fixo. As funcoes que recebem um numero canonico conferem o formato
-- (telefone_canonico(p) = p) e recusam o resto (argumento_invalido), sem converter: a conversao do
-- numero cru (o ANI, o digitado) e so da borda, o servidor. Os numeros ja guardados (identificador,
-- numeros_teste) entram nas comparacoes pela telefone_canonico, que nunca poe o 55: um numero de fora
-- do Brasil guardado sem o '+' nunca vira um do Brasil. O contatos.telefone digitado pela equipe e a
-- excecao (Y10): na saida, ele passa pela telefone_numero_discavel, a regra do digitado, salvo quando
-- e igual a um identificador 'telefone' da propria ficha (a copia do gateway, que a contato_por_ids
-- grava; ai vale a regra estrita do identificador).
-- Puras (sem tabela e sem relogio):
--   telefone_numero_discavel(numero): a conversao da borda (a mesma tabela de casos do
--     numeroParaDiscar do servidor, secao 8.2); no banco, so a saida a chama, no contatos.telefone
--     digitado (Y10). Tira espacos, '-', '.', '(' e ')'; '+55' tira o '+'; '+' de outro pais e
--     nulo; 10 ou 11 digitos ganham o 55;
--     '0' e 10 ou 11 digitos perdem o zero e ganham o 55; depois, 55 + DDD + 9 + 8 digitos fica; 55 +
--     DDD + 8 digitos comecando de 6 a 9 (celular antigo) ganha o 9; 55 + DDD + 8 digitos comecando
--     de 2 a 5 (fixo) fica; o resto e nulo.
--   telefone_canonico(numero): a forma canonica de um numero ja guardado com o pais, so digitos (Y2):
--     so a parte do Brasil da regra acima (o celular antigo ganha o 9), sem por o 55 em nada; o
--     resto (de fora do Brasil, sem o pais, com '+' ou outro caractere) e nulo.
--   telefone_no_horario(semana_inicio, semana_fim, sabado_inicio, sabado_fim, instante): se o
--     instante, no relogio de Sao Paulo, esta no horario de ligar (segunda a sexta e sabado, da hora
--     de inicio ate antes da hora de fim; domingo nunca). As funcoes chamam com now().
--   telefone_horario_proximo_inicio(semana_inicio, sabado_inicio, instante): o proximo inicio do
--     horario de ligar depois do instante (o reavaliar_em da previa fora do horario).
--   rotulo_da_ligacao_telefone(status, duracao): o texto da bolha da ligacao por telefone.
-- Internas (ninguem executa direto):
--   contato_do_telefone_achar(numero): o contato que ja existe para o numero canonico, sem criar: o
--     do identificador exato, ou o unico com a mesma forma canonica (a numero_chave so acha os
--     candidatos: o celular antigo de 12 digitos e o de 13 se acham, o fixo e o celular da mesma
--     chave nao, o de fora do Brasil guardado sem o '+' nunca); nenhum, ou dois ou mais = nulo (na
--     duvida, nao junta).
--   ligacao_teto_canal(canal, iniciada_em, agente): ate quando uma ligacao em andamento conta: a
--     do telefone, 32 min fixos desde o inicio; a do WhatsApp, a ligacao_teto (base 0031).
--   telefone_numero_no_teste(conversa, numero): o numero na lista do modo teste (AA1), a regra
--     unica da saida, do texto depois e do destino preso, com o contatos.telefone digitado (Y10).
--   telefone_janela_vale(conversa, conexao, numero): a janela de 24 h da Meta para o numero que
--     ligou, nesta conversa e por esta conexao (Y3, P1-9), a regra unica do texto depois e do envio
--     da rodada presa (AB2); fora da Meta, true.
--   telefone_saida_conferir(conversa, agente, numero, travar): as conferencias da saida, na ordem,
--     as mesmas para a reserva (com as travas) e para a previa (sem trava): o primeiro motivo e,
--     no horario e no teto, quando o bloqueio passa (P2-11).
--   telefone_carimbo(anterior): a revisao nova do parametros.atualizadaEm da linha, sempre depois
--     da anterior valida (P1-20: o maior entre o relogio e a anterior mais 1 ms, a regra do
--     servidor).
-- Do servidor (service_role):
--   telefone_iniciar_entrada: a ligacao que chega na linha (so o inicio: o pos-chamada nunca cria
--     a entrada), vinculavel (a ficha do numero canonico) ou generica (um contato novo e isolado; a
--     de fora do Brasil guarda o numero em E.164 com o '+', so para mostrar). Idempotente pelo
--     id_externo so para ligacao de telefone desta linha.
--   telefone_iniciar_saida: a reserva da ligacao de saida, antes do pedido ao provedor (so com o
--     relogio do banco).
--   telefone_saida_previa: a previa da janela do Ligar (P2-11): o motivo que a reserva daria agora
--     e quando o bloqueio passa, sem trava e sem gravar.
--   telefone_pode_discar: a reconferencia logo antes do provedor (nulo = pode).
--   telefone_saida_confirmar: o id da conversa da ElevenLabs (e o id da chamada) na reserva.
--   telefone_depois: a decisao sobre o texto depois da ligacao, com o destino autorizado (a conexao
--     e o numero), o prazo de 30 min desde o marco do fim (Y5) e, na conexao da Meta, a prova da
--     janela pelo identificador do numero que ligou (Y3) e, com o modo teste ligado, o numero que
--     ligou na lista (AA1); a primeira fica, e so a decisao true solta a bolha e arma. O servidor
--     chama pela telefone_pos_concluir (envio 4).
--   telefone_oposicao_marcar e telefone_oposicao_liberar: o "nao ligar" por numero (a voz, pela
--     ligacao; a equipe, pelo numero).
--   telefone_linha_desativar: a linha passa a 'desativando', so sem nenhuma ligacao de telefone em
--     andamento nela, de qualquer idade (AA2: a de 32 min ou mais devolve ligacao_presa), e, com o
--     carimbo esperado, so se a linha ainda tem esse carimbo (P2-15: linha_mudou).
--   telefone_prender_destino: o destino preso da rodada (W9), gravado uma vez so, antes de gerar.
--   ligacao_agente_soltar_canais: o apagar do agente solta os dois ids (WhatsApp e telefone).
--   telefone_atender: o Atender com a linha: o agente atende e o sinal parametros.atendePendente
--     liga, com a trava pela revisao da linha (o espelho eleven.agenteId e da reconciliacao).
--   telefone_destino_autorizado: o destino preso da rodada (a conexao e o numero), para o envio, e
--     se o numero preso pode receber agora, com o motivo quando nao pode (AA1: o modo teste
--     desligado, ou o numero na lista; AB2: na Meta, a janela de 24 h aberta para ele), e o valor
--     guardado do identificador para onde o pedido vai, na mesma leitura (AD2).
-- A ordem das travas, sempre a mesma (secao 7.0); cada funcao usa so as que precisa: 1. a
-- compartilhada do modo teste; 2. a linha (for share na entrada, na reserva e na reconferencia; for
-- key share no pos, antes da ligacao, P1-13: a exclusao final da linha espera o pos; for no key
-- update na desativacao e no Atender, que nao mudam chave: a segunda gravacao da mesma ligacao numa
-- transacao, como no pos, refaz as chaves estrangeiras dela e trava a linha e o agente por for key
-- share de novo, depois da ligacao; o for update na linha fecharia o ciclo); 3. a da entrada pelo
-- id_externo, depois a do numero; 4. o agente (for share na reserva; for key share no pos, antes da
-- ligacao, P1-13; for update no Atender e no apagar); 5. a do contato; 6. a da conta (as mesmas das ligacoes pelo WhatsApp: os limites da
-- conta somam os dois canais); 7. a ligacao (for update; for share na reconferencia e na
-- desativacao); 8. a conexao (for share; for key share no prender do destino, antes da rodada); 9. a
-- conversa (for update, ou for no key update pelo gatilho das mensagens), sempre antes da mensagem
-- (P1-2). Depois de tudo, a linha do motor (a acordar_motor, so na telefone_pos_concluir, no envio
-- 4).
-- A bolha da ligacao por telefone (entrada e saida) nasce consumida, presa a uma rodada 'suprimida'
-- so dela (registrada sem direito a resposta, o mecanismo do modo teste): nenhum caminho que le as
-- entradas soltas a ve. So a telefone_depois com o texto depois autorizado a solta e arma a Nina.
-- Depende de: nina_telefone_tabelas e nina_telefone_bolha (a trava confere). Ordem: 3o dos 4
-- envios da telefonia. Com o codigo de hoje no ar, nada muda: ninguem chama as funcoes novas. Sem
-- o envio 4, a bolha arma a Nina e abre a janela pelo gatilho mensagens_apos_inserir, e a
-- ligacao_encerrar nao grava o marco do fim: por isso as quatro que escrevem a bolha
-- (telefone_iniciar_entrada, telefone_iniciar_saida, telefone_saida_confirmar e telefone_depois)
-- nascem aqui sem o servidor, e so o envio 4 as libera (P1-8). Aplicado de novo depois do envio 4,
-- este envio nao as fecha (e as devolve ao servidor, se o grant se perdeu).
-- Nada e semeado, sem tempo real, sem gatilho em auth.users e sem cron: a preparar_copia() nao
-- muda. So acrescenta. Pode rodar duas vezes. Sem BEGIN/COMMIT. Todo o texto e ASCII.
-- Antes e depois de aplicar, e de novo depois do envio 4, conferir em producao, por SELECT puro (uma
-- instrucao). O catalogo de cada funcao: os atributos de execucao | o resultado | quem executa (anon,
-- authenticated e service_role; nas quatro que escrevem a bolha, 'pos': o servidor so depois do
-- envio 4, com a telefone_pos_concluir criada):
--   select e.nome, case when p.oid is null then 'ausente' when md5(p.prosrc) <> e.h then 'outro'
--   when p.proowner is distinct from d.dono
--   or not has_function_privilege(d.dono, p.oid, 'execute') then 'dono'
--   when concat_ws(' | ', concat_ws(' ', p.prosecdef, p.provolatile, p.proisstrict, p.proparallel,
--   p.proleakproof, p.procost, p.prorows, array_to_string(p.proconfig, ',')),
--   pg_get_function_result(p.oid), concat_ws(' ', has_function_privilege('anon', p.oid, 'execute'),
--   has_function_privilege('authenticated', p.oid, 'execute'),
--   has_function_privilege('service_role', p.oid, 'execute'))) is distinct from
--   regexp_replace(e.c, ' pos$', case when to_regprocedure('public.telefone_pos_concluir(uuid, uuid, text, public.ligacao_status, timestamptz, integer, text, text, jsonb, integer, boolean, boolean, uuid)') is null then ' f' else ' t' end)
--   or pg_get_function_arguments(p.oid) is distinct from case when e.nome =
--   'telefone_linha_desativar(uuid, text)' then 'p_linha uuid, p_atualizada_em text DEFAULT NULL::text'
--   else pg_get_function_identity_arguments(p.oid) end
--   then 'deriva' else 'envio' end as estado from (values
--   ('telefone_numero_discavel(text)', '651242d7e03dd655c8ca90dc624b10b0', 'f i f u f 100 0 search_path="" | text | f f t'),
--   ('telefone_canonico(text)', 'ad9d9f3f1849837c5c47d4435e671122', 'f i f u f 100 0 search_path="" | text | f f f'),
--   ('telefone_no_horario(smallint, smallint, smallint, smallint, timestamptz)', '25e28f38173555a4dd5754e292f98886', 'f s f u f 100 0 search_path="" | boolean | f f f'),
--   ('rotulo_da_ligacao_telefone(public.ligacao_status, integer)', '4da9e70d251d74e66f9095cca2b90cd4', 'f i f u f 100 0 search_path="" | text | f f t'),
--   ('contato_do_telefone_achar(text)', '01661cba20e7dd59985a5cdf5e9f5d22', 't s f u f 100 0 search_path="" | uuid | f f f'),
--   ('ligacao_teto_canal(public.ligacao_canal, timestamptz, uuid)', '8041d3428c66790cd7d2d99da5da3a02', 't s f u f 100 0 search_path="" | timestamp with time zone | f f f'),
--   ('telefone_numero_no_teste(uuid, text)', 'b8cdddc13f80d6685306c9867b89f38d', 't s f u f 100 0 search_path="" | boolean | f f f'),
--   ('telefone_janela_vale(uuid, uuid, text)', '88c7131843afdd31019b2e93f4c72fdd', 't s f u f 100 0 search_path="" | boolean | f f f'),
--   ('telefone_iniciar_entrada(uuid, text, text, text, uuid, text, boolean)', '0e9761ae38c29e40b8151e0266c0dd0c', 't v f u f 100 1000 search_path="" | TABLE(ligacao_id uuid, conversa_id uuid, permitida boolean, motivo text) | f f pos'),
--   ('telefone_iniciar_saida(uuid, uuid, text, text)', 'bdb058bf64d18ce4bcc1829d7f730336', 't v f u f 100 1000 search_path="" | TABLE(ligacao_id uuid, id_externo text, permitida boolean, motivo text) | f f pos'),
--   ('telefone_pode_discar(uuid)', '60a5ed14d56013987d9495c5db4b3e51', 't v f u f 100 0 search_path="" | text | f f t'),
--   ('telefone_saida_confirmar(uuid, uuid, text, text)', '4be61323aa910e6927bd5bd90c2f0ce4', 't v f u f 100 0 search_path="" | boolean | f f pos'),
--   ('telefone_depois(uuid, boolean, uuid)', 'f215e9d93dc0586fecdee81ff7e6ece6', 't v f u f 100 0 search_path="" | text | f f pos'),
--   ('telefone_oposicao_marcar(text, text, uuid, uuid)', '90eb45f3f84a6b5faa86114ab5cbc13d', 't v f u f 100 0 search_path="" | text | f f t'),
--   ('telefone_oposicao_liberar(text, uuid)', 'cac4c0e6cc19d866a2a5df91dc40a176', 't v f u f 100 0 search_path="" | text | f f t'),
--   ('telefone_linha_desativar(uuid, text)', 'cfd5abcec86a7d4c70a6f2ea148a26e6', 't v f u f 100 0 search_path="" | text | f f t'),
--   ('ligacao_agente_soltar_canais(uuid)', 'd71226e2e87af47f010a447512dd212d', 't v f u f 100 1000 search_path="" | TABLE(motivo text, id_externo text, linha_id_externo text) | f f t'),
--   ('telefone_carimbo(text)', 'd687a5bed16b8dd930b1c56a381335a1', 'f v f u f 100 0 search_path="" | text | f f f'),
--   ('telefone_atender(uuid, text)', '1e192a967be744624b3570595f09f1fc', 't v f u f 100 0 search_path="" | text | f f t'),
--   ('telefone_prender_destino(uuid, uuid, text)', '4e90f87f20a54d5605d9e407ba51da94', 't v f u f 100 0 search_path="" | text | f f t'),
--   ('telefone_destino_autorizado(uuid)', '27466ae9e15191b3d9ac966e04b818ae', 't s f u f 100 1000 search_path="" | TABLE(presa boolean, conexao_id uuid, numero text, pode_receber boolean, motivo text, destino text) | f f t'),
--   ('telefone_saida_conferir(uuid, uuid, text, boolean)', 'e0ca454e3d06b779de47d8631831d167', 't v f u f 100 1000 search_path="" | TABLE(motivo text, reavaliar_em timestamp with time zone) | f f f'),
--   ('telefone_saida_previa(uuid, text)', 'db8ccf6489bb731bd98b52d075baf7c3', 't s f u f 100 1000 search_path="" | TABLE(motivo text, reavaliar_em timestamp with time zone) | f f t'),
--   ('telefone_horario_proximo_inicio(smallint, smallint, timestamptz)', '2240f1396823a68058ad53bf79046c6a', 'f s f u f 100 0 search_path="" | timestamp with time zone | f f f')
--   ) e(nome, h, c) left join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)
--   left join (select r.proowner as dono from pg_catalog.pg_proc r
--   where r.oid = to_regprocedure('public.acordar_motor(boolean)')) d on true
--   order by 1
-- Antes: todas 'ausente'. Depois (e depois do envio 4): todas 'envio'. Se o agente do Lovable
-- reformatar um corpo, sai 'outro': comparar o arquivo de drizzle/ com este e so seguir se a
-- diferenca for de forma. 'dono' (a funcao, security definer ou nao, com outro dono que o da
-- acordar_motor, P1-16 e P1-18, ou com ele sem o execute dela; vem antes da 'deriva', P1-21): o
-- create or replace nao troca o dono nem devolve o execute ao dono, e este envio de novo para
-- (dono_mudou_na_telefonia); pare e avise. 'deriva' (o texto certo, com outro atributo, resultado,
-- execute ou valor padrao: so o p_atualizada_em da telefone_linha_desativar tem padrao, e ele e
-- NULL::text, P1-22): aplicar este envio de novo, que recria cada uma com os atributos, os padroes e
-- os grants dele (com outro resultado, ou com um padrao a mais, o Postgres recusa: pare e avise).
-- Aplicar so como o dono da acordar_motor (P1-17: a trava do papel recusa outro).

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
      hint = 'Aplique o nina_telefone_funcoes (envio 3 da telefonia) como o dono da instalacao (o dono da acordar_motor). Papel atual: '
             || current_user || '; esperado: ' || coalesce(v_esperado, 'sem a acordar_motor')
             || '. Nada foi aplicado.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Trava: sem o nina_telefone_tabelas, para (falta_nina_telefone_tabelas). Sem o
-- nina_telefone_bolha, para (falta_nina_telefone_bolha). Com uma das funcoes novas ja criada com
-- outro texto (outra entrega mexeu nela, e este envio desfaria a mudanca), para
-- (funcao_mudou_antes_da_telefonia). Com uma delas ja criada com o texto deste envio, mas com outro
-- dono que o da instalacao (o da acordar_motor, lido do catalogo), ou com o dono sem o execute dela,
-- para (dono_mudou_na_telefonia, P1-21): o create or replace nao troca o dono nem devolve o execute
-- ao dono, e a reaplicacao terminaria com sucesso deixando a funcao com o dono errado (a do
-- servidor, exposta ao service_role, falharia por dentro). A mesma regra da trava do envio 4.
-- Nada muda antes dela.
-- ---------------------------------------------------------------------
do $$
declare
  v_mudou text;
  v_dono  text;
  -- P1-21: o dono da instalacao (o da acordar_motor; a trava do papel ja conferiu que ela existe)
  v_ref   oid := (select r.proowner from pg_catalog.pg_proc r
                   where r.oid = to_regprocedure('public.acordar_motor(boolean)'));
begin
  if to_regclass('public.linhas_telefone') is null
     or to_regclass('public.telefone_oposicoes') is null
     or not exists (select 1 from pg_catalog.pg_attribute a
                     where a.attrelid = to_regclass('public.ligacoes')
                       and a.attname = 'texto_depois' and a.attnum > 0 and not a.attisdropped)
     or not exists (select 1 from pg_catalog.pg_attribute a
                     where a.attrelid = to_regclass('public.rodadas')
                       and a.attname = 'telefone_numero' and a.attnum > 0 and not a.attisdropped)
     or not exists (select 1 from pg_catalog.pg_attribute a
                     where a.attrelid = to_regclass('public.ligacoes')
                       and a.attname = 'marco_fim_em' and a.attnum > 0 and not a.attisdropped) then
    raise exception using message = 'falta_nina_telefone_tabelas',
      hint = 'Aplique antes o nina_telefone_tabelas (envio 1 da telefonia).';
  end if;
  if not exists (select 1 from pg_catalog.pg_constraint k
                  where k.conrelid = to_regclass('public.mensagens')
                    and k.conname = 'mensagens_sem_conexao_so_ligacao')
     or exists (select 1 from pg_catalog.pg_attribute a
                 where a.attrelid = to_regclass('public.mensagens')
                   and a.attname = 'conexao_id' and a.attnotnull) then
    raise exception using message = 'falta_nina_telefone_bolha',
      hint = 'Aplique antes o nina_telefone_bolha (envio 2 da telefonia).';
  end if;
  select string_agg(e.nome, ', ' order by e.nome) filter (where md5(p.prosrc) is distinct from e.h_envio),
         string_agg(e.nome || ': ' || pg_catalog.pg_get_userbyid(p.proowner)
                    || case when p.proowner = v_ref then ' sem execute' else '' end, '; '
                    order by e.nome)
           filter (where md5(p.prosrc) = e.h_envio
                     and (p.proowner is distinct from v_ref
                          or not pg_catalog.has_function_privilege(v_ref, p.oid, 'execute')))
    into v_mudou, v_dono
    from (values
      ('telefone_numero_discavel(text)', '651242d7e03dd655c8ca90dc624b10b0'),
      ('telefone_canonico(text)', 'ad9d9f3f1849837c5c47d4435e671122'),
      ('telefone_no_horario(smallint, smallint, smallint, smallint, timestamptz)', '25e28f38173555a4dd5754e292f98886'),
      ('rotulo_da_ligacao_telefone(public.ligacao_status, integer)', '4da9e70d251d74e66f9095cca2b90cd4'),
      ('contato_do_telefone_achar(text)', '01661cba20e7dd59985a5cdf5e9f5d22'),
      ('ligacao_teto_canal(public.ligacao_canal, timestamptz, uuid)', '8041d3428c66790cd7d2d99da5da3a02'),
      ('telefone_numero_no_teste(uuid, text)', 'b8cdddc13f80d6685306c9867b89f38d'),
      ('telefone_janela_vale(uuid, uuid, text)', '88c7131843afdd31019b2e93f4c72fdd'),
      ('telefone_iniciar_entrada(uuid, text, text, text, uuid, text, boolean)', '0e9761ae38c29e40b8151e0266c0dd0c'),
      ('telefone_iniciar_saida(uuid, uuid, text, text)', 'bdb058bf64d18ce4bcc1829d7f730336'),
      ('telefone_pode_discar(uuid)', '60a5ed14d56013987d9495c5db4b3e51'),
      ('telefone_saida_confirmar(uuid, uuid, text, text)', '4be61323aa910e6927bd5bd90c2f0ce4'),
      ('telefone_depois(uuid, boolean, uuid)', 'f215e9d93dc0586fecdee81ff7e6ece6'),
      ('telefone_oposicao_marcar(text, text, uuid, uuid)', '90eb45f3f84a6b5faa86114ab5cbc13d'),
      ('telefone_oposicao_liberar(text, uuid)', 'cac4c0e6cc19d866a2a5df91dc40a176'),
      ('telefone_linha_desativar(uuid, text)', 'cfd5abcec86a7d4c70a6f2ea148a26e6'),
      ('ligacao_agente_soltar_canais(uuid)', 'd71226e2e87af47f010a447512dd212d'),
      ('telefone_carimbo(text)', 'd687a5bed16b8dd930b1c56a381335a1'),
      ('telefone_atender(uuid, text)', '1e192a967be744624b3570595f09f1fc'),
      ('telefone_prender_destino(uuid, uuid, text)', '4e90f87f20a54d5605d9e407ba51da94'),
      ('telefone_destino_autorizado(uuid)', '27466ae9e15191b3d9ac966e04b818ae'),
      ('telefone_saida_conferir(uuid, uuid, text, boolean)', 'e0ca454e3d06b779de47d8631831d167'),
      ('telefone_saida_previa(uuid, text)', 'db8ccf6489bb731bd98b52d075baf7c3'),
      ('telefone_horario_proximo_inicio(smallint, smallint, timestamptz)', '2240f1396823a68058ad53bf79046c6a')
    ) e(nome, h_envio)
    join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome);
  if v_mudou is not null then
    raise exception using message = 'funcao_mudou_antes_da_telefonia',
      hint = 'Ja existe com outro texto: ' || v_mudou
             || '. Refaca este envio a partir do texto em vigor (CLAUDE.md, item 12) e troque os hashes da lista.';
  end if;
  if v_dono is not null then
    raise exception using message = 'dono_mudou_na_telefonia',
      hint = 'Estas funcoes ja existem com o texto deste envio, mas com outro dono que o da instalacao (o da acordar_motor: '
             || coalesce(pg_catalog.pg_get_userbyid(v_ref), 'sem a acordar_motor')
             || '), ou com o dono sem o execute dela (sem execute): ' || v_dono
             || '. O create or replace nao troca o dono nem devolve o execute ao dono, e as duas coisas sao mudanca direta no banco: pare e avise. Nada foi aplicado.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- telefone_numero_discavel: a conversao da borda, do numero cru para a forma canonica (so digitos,
-- sem o '+'), ou nulo. A mesma tabela de casos do servidor. Ela poe o 55 no numero sem o pais, por
-- isso o banco so a chama no contatos.telefone digitado pela equipe (Y10: a saida e o modo teste
-- dela), nunca num identificador nem num numero da lista do modo teste (Y2).
-- ---------------------------------------------------------------------
create or replace function public.telefone_numero_discavel(p_numero text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
           when d.n ~ '^55[1-9]{2}9[0-9]{8}$' then d.n
           when d.n ~ '^55[1-9]{2}[6-9][0-9]{7}$' then '55' || substr(d.n, 3, 2) || '9' || substr(d.n, 5)
           when d.n ~ '^55[1-9]{2}[2-5][0-9]{7}$' then d.n
         end
    from (select case
                   when l.s ~ '^[+]55[0-9]+$' then substr(l.s, 2)
                   when l.s ~ '^0[0-9]{10,11}$' then '55' || substr(l.s, 2)
                   when l.s ~ '^[0-9]{10,11}$' then '55' || l.s
                   when l.s ~ '^[0-9]+$' then l.s
                 end as n
             from (select regexp_replace(coalesce(p_numero, ''), '[ .()-]', '', 'g') as s) l) d;
$$;
revoke execute on function public.telefone_numero_discavel(text) from public, anon, authenticated;
grant execute on function public.telefone_numero_discavel(text) to service_role;

-- ---------------------------------------------------------------------
-- telefone_canonico (Y2): a forma canonica de um numero ja guardado com o pais, so digitos (o
-- identificador 'telefone', o contatos.telefone copiado do gateway, o numeros_teste.numero), ou
-- nulo. So o Brasil: 55 +
-- DDD + 9 + 8 digitos fica; 55 + DDD + 8 digitos de 6 a 9 (o celular antigo) ganha o 9; 55 + DDD + 8
-- digitos de 2 a 5 (o fixo) fica; o resto e nulo. Nunca poe o 55: o numero de fora do Brasil
-- guardado sem o '+' (o alemao 49911123456) nao vira o do Brasil 5549911123456, que e o que a
-- telefone_numero_discavel, a da borda, faria. Canonico = telefone_canonico(p) = p.
-- ---------------------------------------------------------------------
create or replace function public.telefone_canonico(p_numero text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
           when p_numero ~ '^55[1-9]{2}9[0-9]{8}$' then p_numero
           when p_numero ~ '^55[1-9]{2}[6-9][0-9]{7}$'
             then '55' || substr(p_numero, 3, 2) || '9' || substr(p_numero, 5)
           when p_numero ~ '^55[1-9]{2}[2-5][0-9]{7}$' then p_numero
         end;
$$;
revoke execute on function public.telefone_canonico(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- telefone_numero_no_teste (AA1): se o numero canonico p_numero esta na lista do modo teste para a
-- conversa p_conversa. Esta quando e a forma canonica de um numeros_teste.numero, ou quando e o
-- contatos.telefone digitado da ficha da conversa, convertido (Y10), com os mesmos digitos de um
-- numero da lista (o "Incluir no teste" da conversa guarda os digitos como vieram, base 0064) e sem
-- ser a copia de um identificador 'telefone' da ficha. Outro numero da mesma ficha na lista nao vale.
-- A regra unica da saida (a reserva, a previa e a reconferencia), do texto depois da ligacao e do
-- destino preso. Nulo: false. So le; quem chama ja tem a trava compartilhada do modo teste, ou so
-- confere (o destino preso, no envio).
-- ---------------------------------------------------------------------
create or replace function public.telefone_numero_no_teste(p_conversa uuid, p_numero text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_numero is not null
     and (exists (select 1 from public.numeros_teste nt
                   where public.telefone_canonico(nt.numero) = p_numero)
          or exists (select 1 from public.conversas cv
                       join public.contatos ct on ct.id = cv.contato_id
                       join public.numeros_teste nt
                         on nt.numero = regexp_replace(ct.telefone, '[^0-9]', '', 'g')
                      where cv.id = p_conversa
                        and public.telefone_numero_discavel(ct.telefone) = p_numero
                        and not exists (select 1 from public.contato_identificadores ci
                                         where ci.contato_id = ct.id and ci.tipo = 'telefone'
                                           and ci.valor = ct.telefone)));
$$;
revoke execute on function public.telefone_numero_no_teste(uuid, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- telefone_janela_vale (AB2): se a janela de 24 h da Meta vale para o numero canonico p_numero (o
-- que ligou), nesta conversa e por esta conexao (Y3, P1-1 e P1-9). A regra unica da decisao do texto
-- depois (telefone_depois) e do envio da rodada presa (telefone_destino_autorizado), para as duas
-- nunca divergirem. Fora da Meta (pelo gateway: a coluna oficial tambem conta a Zernio e a Lovable),
-- ou sem a conexao, true: a janela e regra da Meta. Na Meta, a prova tem duas partes. O numero: na
-- ficha da conversa, exatamente um identificador de telefone nesta conexao, com a forma canonica
-- igual a p_numero (com dois, a janela aberta por B nao prova a de A; com o numero fora da conexao,
-- nada prova). A janela: nas ultimas 24 h, nesta conversa e por esta conexao, uma fala do lead (a
-- lista fechada do sem_contato_anterior: sem a bolha de ligacao e sem a resposta ao pedido de
-- permissao) ou uma ligacao pelo WhatsApp que a base conta como abertura da janela (a do lead, mesmo
-- sem ser atendida, base 0028; a da empresa atendida, base 0035 e ligacao_encerrar), pelo inicio
-- dela. A ultima_do_lead_em e da conversa, de todas as conexoes: a janela aberta por outra conexao (a
-- troca e a volta da Meta) nao prova a desta. Na Meta, sem a conversa ou com p_numero nulo: false.
-- As 24 h contam do now() de quem chama: cada leitura confere de novo. So le.
-- ---------------------------------------------------------------------
create or replace function public.telefone_janela_vale(p_conversa uuid, p_conexao uuid, p_numero text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not exists (select 1 from public.conexoes cx where cx.id = p_conexao and cx.gateway = 'meta')
      or exists (
           select 1 from public.conversas cv
            where cv.id = p_conversa
              and p_numero is not null
              and (select count(*) from public.contato_identificadores ci
                     where ci.contato_id = cv.contato_id and ci.tipo = 'telefone'
                      and ci.conexao_id = p_conexao) = 1
              and exists (select 1 from public.contato_identificadores ci
                           where ci.contato_id = cv.contato_id and ci.tipo = 'telefone'
                             and ci.conexao_id = p_conexao
                             and public.telefone_canonico(ci.valor) = p_numero)
              and (exists (select 1 from public.mensagens m
                            where m.conversa_id = cv.id and m.conexao_id = p_conexao
                              and m.direcao = 'entrada' and m.origem = 'lead'
                              and m.tipo::text in ('texto', 'imagem', 'audio', 'video', 'documento',
                                                   'figurinha', 'outro')
                              and m.momento > now() - interval '24 hours')
                   or exists (select 1 from public.ligacoes w
                               where w.conversa_id = cv.id and w.canal = 'whatsapp'
                                 and w.conexao_id = p_conexao
                                 and (w.direcao = 'entrada' or w.status = 'concluida')
                                 and w.iniciada_em > now() - interval '24 hours')));
$$;
revoke execute on function public.telefone_janela_vale(uuid, uuid, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- telefone_no_horario: o horario de ligar no instante dado, no relogio de Sao Paulo. De segunda a
-- sexta, de semana_inicio ate antes de semana_fim (9 e 20: das 9h00 as 19h59); no sabado, o mesmo
-- com as horas do sabado (as duas nulas = nao liga); no domingo, nunca. Instante nulo = nao.
-- ---------------------------------------------------------------------
create or replace function public.telefone_no_horario(
  p_semana_inicio smallint,
  p_semana_fim smallint,
  p_sabado_inicio smallint,
  p_sabado_fim smallint,
  p_instante timestamptz)
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce((
    select case extract(isodow from l.t)::integer
             when 7 then false
             when 6 then p_sabado_inicio is not null and p_sabado_fim is not null
                         and extract(hour from l.t) >= p_sabado_inicio
                         and extract(hour from l.t) < p_sabado_fim
             else p_semana_inicio is not null and p_semana_fim is not null
                  and extract(hour from l.t) >= p_semana_inicio
                  and extract(hour from l.t) < p_semana_fim
           end
      from (select p_instante at time zone 'America/Sao_Paulo' as t) l
     where p_instante is not null), false);
$$;
revoke execute on function public.telefone_no_horario(smallint, smallint, smallint, smallint, timestamptz) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- telefone_horario_proximo_inicio: o proximo inicio do horario de ligar depois do instante, no
-- relogio de Sao Paulo (o reavaliar_em da previa fora do horario): de segunda a sexta, a hora de
-- inicio da semana; no sabado, a do sabado (nula = nao liga); domingo nunca. So o inicio importa: o
-- horario abre na hora cheia de inicio (telefone_no_horario). Fora do horario, e quando ele abre;
-- dentro, e o inicio da janela seguinte. Instante nulo = nulo.
-- ---------------------------------------------------------------------
create or replace function public.telefone_horario_proximo_inicio(
  p_semana_inicio smallint,
  p_sabado_inicio smallint,
  p_instante timestamptz)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select min(x.ini)
    from (select (d.dia + make_interval(hours => case when extract(isodow from d.dia) = 6
                                                      then p_sabado_inicio
                                                      else p_semana_inicio end))
                   at time zone 'America/Sao_Paulo' as ini
            from (select (p_instante at time zone 'America/Sao_Paulo')::date + g.n as dia
                    from generate_series(0, 7) as g(n)) d
           where extract(isodow from d.dia) <> 7
             and (extract(isodow from d.dia) <> 6 or p_sabado_inicio is not null)
             and p_semana_inicio is not null) x
   where x.ini > p_instante;
$$;
revoke execute on function public.telefone_horario_proximo_inicio(smallint, smallint, timestamptz) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- rotulo_da_ligacao_telefone: o texto da bolha e da previa da ligacao por telefone (o padrao do
-- rotulo_da_ligacao da base 0024). Os acentos saem de chr().
-- ---------------------------------------------------------------------
create or replace function public.rotulo_da_ligacao_telefone(p_status public.ligacao_status, p_duracao_s integer)
returns text
language sql
immutable
set search_path = ''
as $$
  select 'Liga' || chr(231) || chr(227) || 'o por telefone' || case
    when p_status = 'em_andamento' then ' em andamento'
    when p_status = 'nao_completada' then ' n' || chr(227) || 'o completada'
    when p_duracao_s is null then ''
    when p_duracao_s < 60 then ' ' || chr(183) || ' ' || p_duracao_s || ' s'
    when p_duracao_s % 60 = 0 then ' ' || chr(183) || ' ' || (p_duracao_s / 60) || ' min'
    else ' ' || chr(183) || ' ' || (p_duracao_s / 60) || ' min ' || (p_duracao_s % 60) || ' s'
  end
$$;
revoke execute on function public.rotulo_da_ligacao_telefone(public.ligacao_status, integer) from public, anon, authenticated;
grant execute on function public.rotulo_da_ligacao_telefone(public.ligacao_status, integer) to service_role;

-- ---------------------------------------------------------------------
-- contato_do_telefone_achar: o contato que ja existe para o numero canonico p_numero, sem criar nem
-- mudar nada. O do identificador de telefone exato; sem ele, o unico contato com um identificador
-- de telefone da mesma forma canonica (telefone_canonico: o celular com e sem o 9 a mais; nunca um
-- numero de fora do Brasil guardado sem o '+'). A numero_chave so acha os candidatos (ela iguala
-- tambem o fixo e o celular de mesmos 8 digitos, que sao pessoas diferentes). Nenhum, ou dois ou
-- mais: nulo. Numero que nao e canonico (Y2): nulo.
-- ---------------------------------------------------------------------
create or replace function public.contato_do_telefone_achar(p_numero text)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_num     text := nullif(btrim(coalesce(p_numero, '')), '');
  v_contato uuid;
  v_ids     uuid[];
begin
  if v_num is null or public.telefone_canonico(v_num) is distinct from v_num then
    return null;
  end if;
  select ci.contato_id into v_contato
    from public.contato_identificadores ci
   where ci.tipo = 'telefone' and ci.valor = v_num;
  if v_contato is not null then
    return v_contato;
  end if;
  select array_agg(distinct ci.contato_id) into v_ids
    from public.contato_identificadores ci
   where ci.tipo = 'telefone' and public.numero_chave(ci.valor) = public.numero_chave(v_num)
     and public.telefone_canonico(ci.valor) = v_num;
  if coalesce(array_length(v_ids, 1), 0) = 1 then
    return v_ids[1];
  end if;
  return null;
end;
$$;
revoke execute on function public.contato_do_telefone_achar(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- ligacao_teto_canal: ate quando uma ligacao em andamento conta (o "uma Nina por vez", a reserva e a
-- desativacao da linha). A do telefone: p_iniciada_em + 32 min, fixos (a duracao maxima do produto,
-- 1.800 s, mais a folga de 2 min das presas, o mesmo teto das reservas incertas do worker); a
-- duracao atual do agente nao entra, porque ela pode ser editada durante a ligacao. A do WhatsApp: a
-- ligacao_teto (base 0031), sem mudanca. Interna, como a ligacao_teto: ninguem executa direto.
-- ---------------------------------------------------------------------
create or replace function public.ligacao_teto_canal(
  p_canal public.ligacao_canal,
  p_iniciada_em timestamptz,
  p_agente uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select case when p_canal = 'telefone' then p_iniciada_em + interval '32 minutes'
              else public.ligacao_teto(p_iniciada_em, p_agente) end;
$$;
revoke execute on function public.ligacao_teto_canal(public.ligacao_canal, timestamptz, uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- telefone_iniciar_entrada: a ligacao que chega na linha p_linha (o callback do inicio, que roda em
-- toda entrada), de p_numero, que chega pronto do servidor (Y2; a funcao nao converte): o canonico
-- do Brasil; o de fora do Brasil em E.164 com o '+' (outro pais que nao o 55); ou nulo (oculto ou
-- nao identificado). So com o relogio do banco (now()): o momento da bolha, o iniciada_em e as
-- janelas dos limites.
-- p_vinculavel (secao 4, as tres classes de entrada): true na entrada vinculavel (o gemeo ligado ao
-- numero, o numero chamado igual ao da linha na forma canonica e quem ligou identificado no
-- Brasil), que exige o numero canonico e acha a ficha (o identificador exato, ou uma so com a mesma
-- forma canonica) ou cria uma com o numero; false na entrada generica, que grava a ligacao sempre
-- num contato novo e isolado, sem identificador, com o nome "Numero nao confirmado" (ou "Numero
-- oculto", sem numero), nunca numa ficha existente. Na generica, a ligacao so guarda o numero de
-- fora do Brasil, com o '+', para mostrar (nenhuma comparacao canonica o aceita: nao vincula, nao
-- tem texto depois, o "nao ligar" responde sem_numero e a saida recusa); o do Brasil fica nulo, como
-- o oculto. O pos-chamada nunca cria a entrada: sem a ligacao gravada pelo inicio, o servidor ignora
-- o pos.
-- A bolha nasce consumida: presa a uma rodada 'suprimida' so dela (registrada sem direito a
-- resposta, o mesmo mecanismo do modo teste). Nenhum caminho que le as entradas soltas a ve (a
-- agregacao do pegar_rodadas, o silencio dos retornos, a concluir_rodada, a devolver_para_nina, a
-- retomada do servidor). So a telefone_depois com o texto depois autorizado a solta e arma a Nina.
-- Devolve a ligacao e a conversa, ou permitida falsa com o motivo, sem gravar nada:
--   argumento_invalido: a vinculavel sem o numero canonico; a generica com um numero que nao e o
--     canonico nem o de fora do Brasil com o '+';
--   sem_linha: a linha nao existe ou nao esta ativa;
--   ligacao_de_outro_canal: o id_externo ja e de outra ligacao (do WhatsApp ou de outra linha);
--   fora_do_teste: o modo teste esta ligado e o numero que ligou nao esta na lista, pela forma
--     canonica; o oculto e o de fora do Brasil nao passam; o contato na lista, ou outro numero do
--     mesmo contato, nao libera;
--   limite_por_contato, limite_simultaneas e limite_por_dia: os limites das ligacoes (base 0068),
--     que somam os dois canais.
-- A mesma ligacao (o mesmo id_externo, desta linha) de novo devolve a que existe. A bolha nao tem
-- conexao; a conversa nao troca de conexao (nao passa pela registrar_entrada).
-- Travas (Y7: na vinculavel, o numero antes de procurar a ficha, depois o contato, depois a conta):
-- a compartilhada do modo teste; a linha (for share); a da entrada (pelo id_externo); a do numero
-- canonico (so a vinculavel: a segunda chamada do mesmo numero espera a primeira e ve a ficha que
-- ela criou); a do contato (so a vinculavel de quem ja e contato); a da conta; o contato (for no
-- key update).
-- ---------------------------------------------------------------------
create or replace function public.telefone_iniciar_entrada(
  p_linha uuid,
  p_numero text,
  p_nome text,
  p_id_externo text,
  p_agente uuid,
  p_id_chamada text,
  p_vinculavel boolean)
returns table (ligacao_id uuid, conversa_id uuid, permitida boolean, motivo text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_ext     text := nullif(btrim(coalesce(p_id_externo, '')), '');
  v_num     text := p_numero;
  v_cham    text := nullif(btrim(coalesce(p_id_chamada, '')), '');
  v_agora   timestamptz := now();
  v_fora    boolean := coalesce(p_numero ~ '^[+][1-9][0-9]{7,14}$' and p_numero !~ '^[+]55', false);
  v_lig     public.ligacoes%rowtype;
  v_linha   public.linhas_telefone%rowtype;
  v_teste   boolean;
  v_contato uuid;
  v_limite  integer;
  v_qtd     integer;
  v_simult  integer;
  v_dia     integer;
  v_conv    uuid;
  v_rod     uuid;
  v_msg     uuid;
begin
  -- a trava compartilhada do modo teste, antes de qualquer linha (como na base 0068)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  if v_ext is null or p_linha is null or p_vinculavel is null
     or (v_cham is not null and char_length(v_cham) > 200) then
    raise exception using message = 'ligacao_invalida', errcode = 'P0001';
  end if;
  -- o numero chega pronto (Y2): a vinculavel so com o canonico do Brasil; a generica com o
  -- canonico, o de fora do Brasil com o '+' ou nulo. Nada e convertido aqui
  if (p_vinculavel and (v_num is null or public.telefone_canonico(v_num) is distinct from v_num))
     or (not p_vinculavel and v_num is not null and not v_fora
         and public.telefone_canonico(v_num) is distinct from v_num) then
    return query select null::uuid, null::uuid, false, 'argumento_invalido'::text;
    return;
  end if;

  -- a linha ativa, travada para leitura ate o fim desta transacao: a desativacao (for update)
  -- espera esta ligacao, ou ja gravou e e vista
  select lt.* into v_linha from public.linhas_telefone lt where lt.id = p_linha for share;
  if not found or v_linha.situacao <> 'ativa' then
    return query select null::uuid, null::uuid, false, 'sem_linha'::text;
    return;
  end if;

  -- a mesma ligacao, uma chamada por vez (o inicio repetido), antes de procurar ou criar o contato:
  -- a segunda ve a ligacao que a primeira gravou
  perform pg_advisory_xact_lock(hashtextextended('nina_telefone_entrada:' || v_ext, 0));
  select l.* into v_lig from public.ligacoes l where l.id_externo = v_ext;
  if found then
    if v_lig.canal = 'telefone' and v_lig.linha_id = p_linha then
      return query select v_lig.id, v_lig.conversa_id, true, null::text;
    else
      return query select null::uuid, null::uuid, false, 'ligacao_de_outro_canal'::text;
    end if;
    return;
  end if;

  -- Y7: o numero canonico da vinculavel, uma entrada, reserva ou marca de oposicao por vez, antes de
  -- procurar a ficha: duas chamadas do mesmo numero ainda sem ficha nao criam cada uma a sua conta
  -- do limite por contato (a segunda espera, acha a ficha que a primeira criou e conta a ligacao
  -- dela)
  if p_vinculavel then
    perform pg_advisory_xact_lock(hashtextextended('nina_telefone_numero:' || v_num, 0));
  end if;

  -- o modo teste: o numero que ligou precisa estar na lista, pela forma canonica (lido depois da
  -- trava compartilhada); o oculto e o de fora do Brasil nunca passam
  select coalesce(cf.modo_teste, false) into v_teste from public.configuracao cf where cf.id = 1;
  if coalesce(v_teste, false)
     and (v_num is null or v_fora
          or not exists (select 1 from public.numeros_teste nt
                          where public.telefone_canonico(nt.numero) = v_num)) then
    return query select null::uuid, null::uuid, false, 'fora_do_teste'::text;
    return;
  end if;

  -- o limite por contato, so para a entrada vinculavel de quem ja e contato (sem criar ninguem),
  -- com a trava do contato das ligacoes pelo WhatsApp: as duas direcoes e os dois canais contam. A
  -- generica nunca usa uma ficha existente
  v_contato := case when p_vinculavel then public.contato_do_telefone_achar(v_num) end;
  if v_contato is not null then
    perform pg_advisory_xact_lock(hashtextextended('nina_ligacao_contato:' || v_contato::text, 0));
    select cf.ligacoes_por_contato into v_limite from public.configuracao cf where cf.id = 1;
    select count(*) into v_qtd
      from public.ligacoes l
      join public.conversas c on c.id = l.conversa_id
     where c.contato_id = v_contato
       and l.status <> 'nao_completada'
       and l.iniciada_em > v_agora - interval '24 hours';
    if v_qtd >= coalesce(v_limite, 10) then
      return query select null::uuid, null::uuid, false, 'limite_por_contato'::text;
      return;
    end if;
  end if;

  -- os limites da conta, com a mesma trava e as mesmas contas da base 0068: todas as ligacoes, dos
  -- dois canais
  perform pg_advisory_xact_lock(hashtextextended('nina_ligacao_conta', 0));
  select cf.ligacoes_simultaneas, cf.ligacoes_por_dia into v_simult, v_dia
    from public.configuracao cf where cf.id = 1;
  select count(*) into v_qtd
    from public.ligacoes l
   where l.status = 'em_andamento'
     and l.iniciada_em > v_agora - interval '32 minutes';
  if v_simult is not null and v_qtd >= v_simult then
    return query select null::uuid, null::uuid, false, 'limite_simultaneas'::text;
    return;
  end if;
  select count(*) into v_qtd
    from public.ligacoes l
   where l.status <> 'nao_completada'
     and l.iniciada_em >= ((v_agora at time zone 'America/Sao_Paulo')::date)::timestamp
                          at time zone 'America/Sao_Paulo';
  if v_dia is not null and v_qtd >= v_dia then
    return query select null::uuid, null::uuid, false, 'limite_por_dia'::text;
    return;
  end if;

  -- so agora grava. O contato: a ficha achada; sem ela, na vinculavel, um contato novo com o numero
  -- canonico pela contato_por_ids (base 0002, que trata a corrida de dois contatos novos com o
  -- mesmo identificador; o nome do provedor vira o nome_whatsapp). A generica: um contato novo e
  -- isolado, sem identificador. Depois a conversa, sem trocar a conexao dela; o contato travado
  -- antes da conversa (o gatilho do insert trava a conversa), como na registrar_entrada
  if v_contato is null and p_vinculavel then
    v_contato := public.contato_por_ids(
      null, jsonb_build_array(jsonb_build_object('tipo', 'telefone', 'valor', v_num)), p_nome);
  elsif v_contato is null then
    insert into public.contatos (nome)
    values (case when v_num is null then 'N' || chr(250) || 'mero oculto'
                 else 'N' || chr(250) || 'mero n' || chr(227) || 'o confirmado' end)
    returning id into v_contato;
  end if;
  perform 1 from public.contatos c where c.id = v_contato for no key update;
  v_conv := public.conversa_do_contato(v_contato, null);
  if v_conv is null then
    raise exception using message = 'conversa_nao_criada', errcode = 'P0001';
  end if;

  -- a bolha, sem conexao e ja consumida pela rodada 'suprimida' dela (a do modo teste: sem
  -- contexto, sem IA, sem passos, terminada): o gatilho soma as nao lidas e nao arma a Nina de texto
  -- nem abre a janela
  insert into public.rodadas (conversa_id, status, contexto_versao_id, provedor, modelo,
                              passos, tentativa, passou_humano, iniciada_em, terminada_em)
  values (v_conv, 'suprimida', null, null, null, 0, 1, false, v_agora, v_agora)
  returning id into v_rod;
  insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status,
                                id_externo, momento, rodada_id)
  values (v_conv, null, 'entrada', 'lead', 'ligacao',
          public.rotulo_da_ligacao_telefone('em_andamento', null), 'recebida',
          'ligacao:' || v_ext, v_agora, v_rod)
  returning id into v_msg;

  -- a ligacao que chega e uma fala do lead, como a entrada pela registrar_entrada
  update public.contatos c
     set primeira_mensagem_em = v_agora
    where c.id = v_contato
     and (c.primeira_mensagem_em is null or c.primeira_mensagem_em > v_agora);

  -- o numero de quem ligou fica na entrada vinculavel (o canonico) e, so para mostrar, na generica de
  -- fora do Brasil (com o '+', que nenhuma comparacao canonica aceita); na generica do Brasil ele
  -- nao foi confirmado e nao serve para nada (nem para o texto depois, nem para o "nao ligar")
  insert into public.ligacoes (conversa_id, mensagem_id, conexao_id, agente_id, direcao, id_externo,
                               iniciada_em, canal, linha_id, numero_externo, id_chamada)
  values (v_conv, v_msg, null, p_agente, 'entrada', v_ext, v_agora, 'telefone', v_linha.id,
          case when p_vinculavel or v_fora then v_num end, v_cham)
  returning * into v_lig;

  return query select v_lig.id, v_lig.conversa_id, true, null::text;
end;
$$;
revoke execute on function public.telefone_iniciar_entrada(uuid, text, text, text, uuid, text, boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- telefone_saida_conferir: as conferencias da saida por telefone, na ordem, as mesmas para a reserva
-- (telefone_iniciar_saida) e para a previa da janela do Ligar (telefone_saida_previa): uma regra so,
-- e as duas nunca divergem (P2-11). Devolve sempre uma linha: o primeiro motivo de recusa (nulo =
-- pode) e, quando o bloqueio passa sozinho, reavaliar_em: o proximo inicio do horario de ligar da
-- linha (fora_do_horario) ou o fim do teto da ligacao em andamento na conversa (o maior, pela
-- ligacao_teto_canal: ligacao_em_andamento). Nos outros motivos, nulo. So com o relogio do banco
-- (now()). Nao grava nada.
-- p_travar: true na reserva, que pega as travas na ordem da secao 7.0 enquanto confere (a
-- compartilhada do modo teste; a linha, for share; a do numero; o agente, for share; a do contato;
-- a da conta) e grava depois, na mesma transacao; false na previa, que so le, sem trava nenhuma (a
-- reserva continua sendo a fonte da verdade). O agente so e conferido com p_travar ou com
-- p_agente: a previa nao tem agente e pula o agente_indisponivel. Interna: ninguem executa direto.
-- ---------------------------------------------------------------------
create or replace function public.telefone_saida_conferir(
  p_conversa uuid,
  p_agente uuid,
  p_numero text,
  p_travar boolean)
returns table (motivo text, reavaliar_em timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_agora   timestamptz := now();
  v_conv    public.conversas%rowtype;
  v_linha   public.linhas_telefone%rowtype;
  v_teste   boolean;
  v_limite  integer;
  v_qtd     integer;
  v_simult  integer;
  v_dia     integer;
  v_ate     timestamptz;
begin
  if p_travar then
    -- a trava compartilhada do modo teste, antes de qualquer linha (como na base 0068)
    perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  end if;
  if p_numero is null or public.telefone_canonico(p_numero) is distinct from p_numero then
    return query select 'argumento_invalido'::text, null::timestamptz;
    return;
  end if;

  -- a linha, travada para leitura ate o fim da transacao da reserva: a desativacao (for update)
  -- espera a reserva, ou ja gravou e e vista
  if p_travar then
    select lt.* into v_linha from public.linhas_telefone lt limit 1 for share;
  else
    select lt.* into v_linha from public.linhas_telefone lt limit 1;
  end if;
  if not found or v_linha.situacao <> 'ativa' or v_linha.id_externo is null then
    return query select 'sem_linha'::text, null::timestamptz;
    return;
  end if;
  if not v_linha.saida_ligada then
    return query select 'saida_desligada'::text, null::timestamptz;
    return;
  end if;

  select c.* into v_conv from public.conversas c where c.id = p_conversa;
  if not found then
    return query select 'conversa_nao_encontrada'::text, null::timestamptz;
    return;
  end if;

  -- a finalidade da v1: retorno de atendimento. O lead falou antes (uma mensagem dele de um tipo de
  -- fala, pela lista fechada: um tipo novo so conta quando entrar nela; a bolha de ligacao, que
  -- tambem e entrada do lead na ligacao de saida, e a resposta ao pedido de permissao, que e um
  -- evento, ficam de fora) ou ligou antes e foi atendido
  if not exists (select 1 from public.mensagens m
                  where m.conversa_id = p_conversa and m.direcao = 'entrada' and m.origem = 'lead'
                    and m.tipo::text in ('texto', 'imagem', 'audio', 'video', 'documento',
                                         'figurinha', 'outro'))
     and not exists (select 1 from public.ligacoes l
                      where l.conversa_id = p_conversa and l.direcao = 'entrada'
                        and l.status = 'concluida') then
    return query select 'sem_contato_anterior'::text, null::timestamptz;
    return;
  end if;

  -- o numero discado e um numero especifico deste contato (igualdade exata com a transformacao,
  -- nao pela chave tolerante): a forma canonica de um identificador (o numero de fora do Brasil
  -- guardado sem o '+' nao tem forma canonica), ou o contatos.telefone digitado pela regra do
  -- digitado (Y10). O contatos.telefone igual a um identificador da propria ficha e a copia do
  -- gateway: so o identificador conta. A regra do digitado cobre a canonica (o numero canonico
  -- convertido e ele mesmo)
  if not exists (select 1 from public.contato_identificadores ci
                  where ci.contato_id = v_conv.contato_id and ci.tipo = 'telefone'
                    and public.telefone_canonico(ci.valor) = p_numero)
     and not exists (select 1 from public.contatos ct
                      where ct.id = v_conv.contato_id
                        and public.telefone_numero_discavel(ct.telefone) = p_numero
                        and not exists (select 1 from public.contato_identificadores ci
                                         where ci.contato_id = ct.id and ci.tipo = 'telefone'
                                           and ci.valor = ct.telefone)) then
    return query select 'numero_nao_e_do_contato'::text, null::timestamptz;
    return;
  end if;

  -- o numero, uma reserva ou marca de oposicao por vez: a marca que chega agora espera esta reserva
  -- (e a reconferencia antes do provedor a ve), e a que ja gravou e vista aqui
  if p_travar then
    perform pg_advisory_xact_lock(hashtextextended('nina_telefone_numero:' || p_numero, 0));
  end if;
  if exists (select 1 from public.telefone_oposicoes o
              where o.numero = p_numero and o.situacao = 'ativa') then
    return query select 'nao_ligar'::text, null::timestamptz;
    return;
  end if;

  -- o modo teste: a conversa e o numero discado na lista (lido depois da trava compartilhada). O
  -- numero na lista: a forma canonica de um numero dela, ou o contatos.telefone digitado da ficha,
  -- convertido (Y10), com os mesmos digitos de um numero dela (o "Incluir no teste" da conversa
  -- guarda os digitos dele como vieram, base 0064)
  select coalesce(cf.modo_teste, false) into v_teste from public.configuracao cf where cf.id = 1;
  if coalesce(v_teste, false)
     and (not public.nina_atende(p_conversa)
          or not public.telefone_numero_no_teste(p_conversa, p_numero)) then
    return query select 'fora_do_teste'::text, null::timestamptz;
    return;
  end if;

  -- o horario de ligar da linha, agora (relogio do banco, em Sao Paulo). Fora dele, reavaliar no
  -- proximo inicio do horario
  if not public.telefone_no_horario(v_linha.semana_inicio, v_linha.semana_fim,
                                    v_linha.sabado_inicio, v_linha.sabado_fim, v_agora) then
    return query select 'fora_do_horario'::text,
                        public.telefone_horario_proximo_inicio(v_linha.semana_inicio,
                                                               v_linha.sabado_inicio, v_agora);
    return;
  end if;

  -- o agente escolhido, travado para leitura na reserva, com o gemeo do telefone na ElevenLabs: o
  -- apagar (ligacao_agente_soltar_canais) espera a reserva, ou ja soltou o agente e ela recusa. A
  -- previa, sem agente, pula
  if p_travar or p_agente is not null then
    if p_travar then
      perform 1 from public.ligacao_agentes a
       where a.id = p_agente and a.linha_id_externo is not null
         for share;
    else
      perform 1 from public.ligacao_agentes a
       where a.id = p_agente and a.linha_id_externo is not null;
    end if;
    if not found then
      return query select 'agente_indisponivel'::text, null::timestamptz;
      return;
    end if;
  end if;

  -- uma ligacao por vez por contato (a mesma trava das ligacoes pelo WhatsApp). O bloqueio passa
  -- no fim do maior teto das ligacoes em andamento na conversa (antes, se elas encerrarem)
  if p_travar then
    perform pg_advisory_xact_lock(hashtextextended('nina_ligacao_contato:' || v_conv.contato_id::text, 0));
  end if;
  select max(public.ligacao_teto_canal(l.canal, l.iniciada_em, l.agente_id)) into v_ate
    from public.ligacoes l
   where l.conversa_id = p_conversa and l.status = 'em_andamento';
  if v_ate > v_agora then
    return query select 'ligacao_em_andamento'::text, v_ate;
    return;
  end if;

  -- os limites da conta (a mesma trava e as mesmas contas da base 0068; os dois canais somam)
  if p_travar then
    perform pg_advisory_xact_lock(hashtextextended('nina_ligacao_conta', 0));
  end if;
  select cf.ligacoes_simultaneas, cf.ligacoes_por_dia, cf.ligacoes_por_contato
    into v_simult, v_dia, v_limite
    from public.configuracao cf where cf.id = 1;
  select count(*) into v_qtd
    from public.ligacoes l
   where l.status = 'em_andamento'
     and l.iniciada_em > v_agora - interval '32 minutes';
  if v_simult is not null and v_qtd >= v_simult then
    return query select 'limite_simultaneas'::text, null::timestamptz;
    return;
  end if;
  select count(*) into v_qtd
    from public.ligacoes l
   where l.status <> 'nao_completada'
     and l.iniciada_em >= ((v_agora at time zone 'America/Sao_Paulo')::date)::timestamp
                          at time zone 'America/Sao_Paulo';
  if v_dia is not null and v_qtd >= v_dia then
    return query select 'limite_por_dia'::text, null::timestamptz;
    return;
  end if;
  select count(*) into v_qtd
    from public.ligacoes l
    join public.conversas c on c.id = l.conversa_id
   where c.contato_id = v_conv.contato_id
     and l.status <> 'nao_completada'
     and l.iniciada_em > v_agora - interval '24 hours';
  if v_qtd >= coalesce(v_limite, 10) then
    return query select 'limite_por_contato'::text, null::timestamptz;
    return;
  end if;

  -- o teto diario do canal: toda tentativa de saida por telefone conta (tambem a nao completada),
  -- desde a meia-noite de Sao Paulo
  select count(*) into v_qtd
    from public.ligacoes l
   where l.canal = 'telefone' and l.direcao = 'saida'
     and l.iniciada_em >= ((v_agora at time zone 'America/Sao_Paulo')::date)::timestamp
                          at time zone 'America/Sao_Paulo';
  if v_qtd >= v_linha.teto_diario then
    return query select 'limite_da_linha'::text, null::timestamptz;
    return;
  end if;

  -- as tentativas em 24 h: toda saida por telefone para o mesmo contato ou para o mesmo numero
  select count(*) into v_qtd
    from public.ligacoes l
   where l.canal = 'telefone' and l.direcao = 'saida'
     and l.iniciada_em > v_agora - interval '24 hours'
     and (l.numero_externo = p_numero
          or exists (select 1 from public.conversas c
                      where c.id = l.conversa_id and c.contato_id = v_conv.contato_id));
  if v_qtd >= v_linha.tentativas_por_contato then
    return query select 'limite_tentativas_contato'::text, null::timestamptz;
    return;
  end if;

  return query select null::text, null::timestamptz;
end;
$$;
revoke execute on function public.telefone_saida_conferir(uuid, uuid, text, boolean) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- telefone_iniciar_saida: a reserva da ligacao de saida por telefone, antes do pedido ao provedor
-- (a ligacao nasce com o id 'saida-<id>', que a telefone_saida_confirmar troca pelo da conversa
-- da ElevenLabs). So com o relogio do banco: a bolha, o iniciada_em, os limites, o teto e as
-- tentativas. p_numero e o numero discado, ja canonico (Y2: so do Brasil; a funcao nao converte).
-- As conferencias sao as da telefone_saida_conferir (com as travas), as mesmas da previa. Os
-- motivos, na ordem:
--   argumento_invalido: p_numero nulo ou fora da forma canonica (o de fora do Brasil, o celular
--     antigo sem o 9, com '+' ou outro caractere);
--   sem_linha: sem linha ativa com o numero importado; saida_desligada: as saidas por telefone
--     estao desligadas na linha;
--   conversa_nao_encontrada;
--   sem_contato_anterior: a conversa nao tem fala anterior do lead (uma mensagem dele de um tipo de
--     fala: texto, imagem, audio, video, documento, figurinha ou outro, lista fechada; a bolha de
--     ligacao e a resposta ao pedido de permissao para ligar ficam de fora), nem uma ligacao de
--     entrada concluida, de qualquer canal: a saida da v1 e retorno de atendimento;
--   numero_nao_e_do_contato: o numero nao e um numero deste contato, por igualdade exata, sem
--     numero_chave: a forma canonica de um identificador de telefone (telefone_canonico, que nunca
--     poe o 55), ou o contatos.telefone digitado convertido pela regra do digitado
--     (telefone_numero_discavel: Brasil por padrao, '+' para outro pais; Y10). O contatos.telefone
--     igual a um identificador 'telefone' da propria ficha e a copia do gateway (contato_por_ids) e
--     so conta pelo identificador: o alemao do WhatsApp 49911123456 nunca vira o 5549911123456;
--   nao_ligar: o numero tem oposicao ativa;
--   fora_do_teste: o modo teste esta ligado e a conversa ou o numero discado esta fora da lista. O
--     numero esta na lista quando e a forma canonica de um numeros_teste.numero, ou quando e o
--     contatos.telefone digitado, convertido (Y10), e a lista tem esse telefone com os mesmos
--     digitos (o "Incluir no teste" da conversa, base 0064, guarda os digitos dele como vieram);
--   fora_do_horario: fora do horario de ligar da linha, agora no relogio de Sao Paulo;
--   agente_indisponivel: o agente nao existe ou nao tem o gemeo do telefone;
--   ligacao_em_andamento: ha ligacao em andamento na conversa (qualquer canal), dentro do teto (o
--     da ligacao pelo WhatsApp, pela duracao do agente; o da ligacao por telefone, fixo em 32 min);
--   limite_simultaneas, limite_por_dia e limite_por_contato: os limites da conta (base 0068), que
--     somam os dois canais;
--   limite_da_linha: o teto diario de saidas por telefone (todas as tentativas desde a meia-noite
--     de Sao Paulo);
--   limite_tentativas_contato: as tentativas de saida por telefone nas ultimas 24 h para o mesmo
--     contato ou para o mesmo numero discado (todas).
-- A bolha nasce consumida, como na entrada (telefone_iniciar_entrada).
-- Travas: a compartilhada do modo teste; a linha (for share); a do numero; o agente (for share); a
-- do contato; a da conta; a conversa (for update).
-- ---------------------------------------------------------------------
create or replace function public.telefone_iniciar_saida(
  p_conversa uuid,
  p_agente uuid,
  p_objetivo text,
  p_numero text)
returns table (ligacao_id uuid, id_externo text, permitida boolean, motivo text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_obj     text := nullif(btrim(coalesce(p_objetivo, '')), '');
  v_agora   timestamptz := now();
  v_conv    public.conversas%rowtype;
  v_linha   public.linhas_telefone%rowtype;
  v_motivo  text;
  v_lig     uuid := gen_random_uuid();
  v_ext     text;
  v_rod     uuid;
  v_msg     uuid;
begin
  if p_conversa is null then
    raise exception using message = 'ligacao_invalida', errcode = 'P0001';
  end if;
  if v_obj is not null and char_length(v_obj) > 500 then
    raise exception using message = 'objetivo_invalido', errcode = 'P0001';
  end if;

  -- as conferencias, com as travas na ordem (a compartilhada do modo teste, a linha, o numero, o
  -- agente, o contato e a conta), que ficam ate o fim desta transacao
  select r.motivo into v_motivo
    from public.telefone_saida_conferir(p_conversa, p_agente, p_numero, true) r;
  if v_motivo is not null then
    return query select null::uuid, null::text, false, v_motivo;
    return;
  end if;

  -- a linha, ja travada pela conferencia
  select lt.* into v_linha from public.linhas_telefone lt limit 1;

  -- a conversa como estava, travada (o gatilho da mensagem trava a mesma linha)
  select c.* into v_conv from public.conversas c where c.id = p_conversa for update;

  -- a bolha, sem conexao e ja consumida pela rodada 'suprimida' dela, como na entrada
  v_ext := 'saida-' || v_lig::text;
  insert into public.rodadas (conversa_id, status, contexto_versao_id, provedor, modelo,
                              passos, tentativa, passou_humano, iniciada_em, terminada_em)
  values (p_conversa, 'suprimida', null, null, null, 0, 1, false, v_agora, v_agora)
  returning id into v_rod;
  insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status,
                                id_externo, momento, rodada_id)
  values (p_conversa, null, 'entrada', 'lead', 'ligacao',
          public.rotulo_da_ligacao_telefone('em_andamento', null), 'recebida',
          'ligacao:' || v_ext, v_agora, v_rod)
  returning id into v_msg;

  -- a ligacao feita pela empresa nao e fala do lead: so a mensagem fica (como na base 0068)
  update public.conversas c
     set nao_lidas = v_conv.nao_lidas,
         ultima_do_lead_em = v_conv.ultima_do_lead_em,
         aguardando_humano_desde = v_conv.aguardando_humano_desde
    where c.id = p_conversa;

  insert into public.ligacoes (id, conversa_id, mensagem_id, conexao_id, agente_id, direcao,
                               id_externo, iniciada_em, objetivo, canal, linha_id, numero_externo)
  values (v_lig, p_conversa, v_msg, null, p_agente, 'saida', v_ext, v_agora, v_obj, 'telefone',
          v_linha.id, p_numero);

  return query select v_lig, v_ext, true, null::text;
end;
$$;
revoke execute on function public.telefone_iniciar_saida(uuid, uuid, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- telefone_saida_previa: a previa da janela do Ligar (P2-11), para explicar o bloqueio antes de
-- discar. So le, sem trava e sem gravar nada: as conferencias da reserva (telefone_saida_conferir),
-- sem o agente (a previa nao o tem). Devolve uma linha: o motivo que a reserva daria agora (nulo =
-- pode) e reavaliar_em, o instante em que o bloqueio passa sozinho (fora_do_horario: o proximo
-- inicio do horario; ligacao_em_andamento: o fim do teto), ou nulo. A reserva continua sendo a
-- fonte da verdade: entre a previa e a reserva, o estado pode mudar. O servidor chama com o membro
-- ja autorizado.
-- ---------------------------------------------------------------------
create or replace function public.telefone_saida_previa(p_conversa uuid, p_numero text)
returns table (motivo text, reavaliar_em timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_conversa is null then
    raise exception using message = 'ligacao_invalida', errcode = 'P0001';
  end if;
  return query select r.motivo, r.reavaliar_em
                 from public.telefone_saida_conferir(p_conversa, null, p_numero, false) r;
end;
$$;
revoke execute on function public.telefone_saida_previa(uuid, text) from public, anon, authenticated;
grant execute on function public.telefone_saida_previa(uuid, text) to service_role;

-- ---------------------------------------------------------------------
-- telefone_pode_discar: a reconferencia da reserva logo antes do pedido ao provedor (o que pode ter
-- mudado entre a reserva e a discagem). Nulo = pode. Os motivos: ligacao_invalida (nao e uma saida
-- por telefone desta linha e deste numero com o id ainda provisorio: a confirmacao que gravou o id
-- da ElevenLabs no meio tambem cai aqui), reserva_fechada (a reserva nao esta mais em andamento,
-- mesmo com o id provisorio: as presas ou outro caminho a fecharam), sem_linha, saida_desligada,
-- nao_ligar, fora_do_teste (a conversa ou o numero discado, pela mesma regra da reserva, com o
-- contatos.telefone digitado da Y10) e fora_do_horario. Nao grava nada.
-- Travas: a compartilhada do modo teste; a linha (for share); a do numero; a reserva (for share,
-- relida depois das outras duas: o fechamento ou a confirmacao que gravou enquanto esta esperava e
-- vista, e a que chega depois espera esta reconferencia terminar; P1-3).
-- ---------------------------------------------------------------------
create or replace function public.telefone_pode_discar(p_ligacao uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_l     public.ligacoes%rowtype;
  v_linha public.linhas_telefone%rowtype;
  v_num   text;
  v_teste boolean;
begin
  -- a trava compartilhada do modo teste, antes de qualquer linha (como na base 0068)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  -- a primeira leitura, sem trava: a linha e o numero das travas (e a recusa sem esperar)
  select l.* into v_l from public.ligacoes l where l.id = p_ligacao;
  if not found or v_l.canal <> 'telefone' or v_l.direcao <> 'saida' or v_l.numero_externo is null
     or v_l.id_externo <> 'saida-' || p_ligacao::text then
    return 'ligacao_invalida';
  end if;
  if v_l.status <> 'em_andamento' then
    return 'reserva_fechada';
  end if;
  v_num := v_l.numero_externo;

  select lt.* into v_linha from public.linhas_telefone lt where lt.id = v_l.linha_id for share;
  if not found or v_linha.situacao <> 'ativa' or v_linha.id_externo is null then
    return 'sem_linha';
  end if;
  if not v_linha.saida_ligada then
    return 'saida_desligada';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('nina_telefone_numero:' || v_num, 0));

  -- P1-3: a reserva relida e travada depois das travas da linha e do numero. A primeira leitura so
  -- achou as chaves; o que mudou enquanto esta esperava (as presas fecharam, a confirmacao gravou o
  -- id) e visto aqui, e quem chega agora espera
  select l.* into v_l from public.ligacoes l where l.id = p_ligacao for share;
  if not found or v_l.canal <> 'telefone' or v_l.direcao <> 'saida'
     or v_l.linha_id is distinct from v_linha.id
     or v_l.numero_externo is distinct from v_num
     or v_l.id_externo <> 'saida-' || p_ligacao::text then
    return 'ligacao_invalida';
  end if;
  if v_l.status <> 'em_andamento' then
    return 'reserva_fechada';
  end if;

  if exists (select 1 from public.telefone_oposicoes o
              where o.numero = v_num and o.situacao = 'ativa') then
    return 'nao_ligar';
  end if;
  select coalesce(cf.modo_teste, false) into v_teste from public.configuracao cf where cf.id = 1;
  if coalesce(v_teste, false)
     and (not public.nina_atende(v_l.conversa_id)
          or not public.telefone_numero_no_teste(v_l.conversa_id, v_num)) then
    return 'fora_do_teste';
  end if;
  if not public.telefone_no_horario(v_linha.semana_inicio, v_linha.semana_fim,
                                    v_linha.sabado_inicio, v_linha.sabado_fim, now()) then
    return 'fora_do_horario';
  end if;
  return null;
end;
$$;
revoke execute on function public.telefone_pode_discar(uuid) from public, anon, authenticated;
grant execute on function public.telefone_pode_discar(uuid) to service_role;

-- ---------------------------------------------------------------------
-- telefone_saida_confirmar: a reserva de saida por telefone ganha o id da conversa da ElevenLabs (e
-- o id da chamada, quando vem). A ligacao_saida_confirmar (base 0035) mais o id_chamada, so para
-- ligacao de telefone da linha p_linha. Com a trava da entrada pelo id novo: o pos-chamada que chega
-- ao mesmo tempo com esse id espera, e depois ve esta ligacao. true = a reserva tem o id (agora ou
-- antes); false = nao e uma saida por telefone desta linha, ou ja foi confirmada com outro id.
-- ---------------------------------------------------------------------
create or replace function public.telefone_saida_confirmar(
  p_ligacao uuid,
  p_linha uuid,
  p_id_externo text,
  p_id_chamada text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ext  text := nullif(btrim(coalesce(p_id_externo, '')), '');
  v_cham text := nullif(btrim(coalesce(p_id_chamada, '')), '');
  v_l    public.ligacoes%rowtype;
begin
  -- a trava compartilhada do modo teste, antes de qualquer linha (como na base 0068)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  if p_ligacao is null or p_linha is null or v_ext is null or v_ext like 'saida-%'
     or (v_cham is not null and char_length(v_cham) > 200) then
    raise exception using message = 'ligacao_invalida', errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('nina_telefone_entrada:' || v_ext, 0));
  select l.* into v_l from public.ligacoes l where l.id = p_ligacao for update;
  if not found or v_l.direcao <> 'saida' or v_l.canal <> 'telefone'
     or v_l.linha_id is distinct from p_linha then
    return false;
  end if;
  if v_l.id_externo = v_ext then
    if v_cham is not null and v_l.id_chamada is null then
      update public.ligacoes l set id_chamada = v_cham where l.id = p_ligacao;
    end if;
    return true;
  end if;
  if v_l.id_externo <> 'saida-' || p_ligacao::text then
    return false;
  end if;
  update public.ligacoes l
     set id_externo = v_ext,
         id_chamada = coalesce(v_cham, l.id_chamada)
   where l.id = p_ligacao;
  if v_l.mensagem_id is not null then
    update public.mensagens m set id_externo = 'ligacao:' || v_ext where m.id = v_l.mensagem_id;
  end if;
  return true;
end;
$$;
revoke execute on function public.telefone_saida_confirmar(uuid, uuid, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- telefone_depois: a decisao do pos-chamada da ligacao por telefone sobre o texto depois dela, com o
-- destino autorizado (a conexao p_conexao e o numero da ligacao). O servidor decide (conexao de
-- texto ativa, janela, o destino que o gateway usaria com o mesmo numero da ligacao, o numero nao
-- fixo); o banco grava, uma vez so, dentro do prazo, e na conexao da Meta confere de novo a prova da
-- janela (Y3). O servidor chama pela telefone_pos_concluir (envio 4: o pos-chamada, o reenvio dele e
-- as presas), que a usa por dentro. Devolve:
--   nao_elegivel: a ligacao nao existe, nao e de telefone, nao esta concluida ou passou para a
--     equipe (nada gravado);
--   ja_decidida: a decisao ja estava gravada (a primeira fica: o reenvio do pos com outra resposta
--     nao muda nada, e nada e armado de novo);
--   prazo_vencido: true depois de 30 min do marco do fim (ligacoes.marco_fim_em, gravado uma vez
--     so, na primeira vez que a ligacao encerrou; sem ele, o encerrada_em): grava false, e a bolha
--     fica consumida, so no historico (Y5);
--   conexao_invalida: true com p_conexao nula, ou com a conexao inativa agora (nada gravado; a
--     telefone_pos_concluir grava false na mesma transacao);
--   fora_do_teste (AA1): true com o modo teste ligado e o numero que ligou fora da lista (pela
--     telefone_numero_no_teste; outro numero da mesma ficha na lista nao vale): grava false;
--   sem_janela: true na conexao da Meta sem a prova de que a janela de 24 h desta conexao vale para
--     o numero que ligou (Y3, P1-1 e P1-9), pela telefone_janela_vale (AB2: a mesma regra do envio
--     da rodada presa): na ficha, exatamente um identificador de telefone nesta conexao, com a forma
--     canonica igual a do numero da ligacao; e, nas ultimas 24 h, nesta conversa e por esta
--     conexao, uma fala do lead ou uma ligacao pelo WhatsApp que abre a janela pela regra da base.
--     A ultima_do_lead_em da conversa (de todas as conexoes) nao conta. Grava false, e a bolha fica
--     so no historico;
--   gravada: a decisao gravada sem armar. Com false (a bolha fica consumida para sempre: so
--     historico); com true e o numero da ligacao fora da forma canonica de celular do Brasil (o
--     fixo, fora do Brasil, a entrada generica sem numero), que grava false; com true e a conversa
--     fora da Nina, ou a bolha ja lida por uma rodada que respondeu (a bolha fica consumida);
--   armada: true gravado (com texto_conexao_id = p_conexao e texto_numero = a forma canonica, que
--     a rodada pos-telefone pura prende), a bolha solta da rodada que a consumia (a 'suprimida'
--     dela, ou uma concluida sem passos e sem saida) e a conversa armada agora, como a
--     ligacao_rearmar_depois (base 0068).
-- Argumento nulo: erro ligacao_invalida.
-- Travas: a compartilhada do modo teste; a ligacao (for update, a ordem da ligacao_encerrar); a
-- conexao (for share, so com true); a conversa (for update, so com true e celular: antes da prova da
-- janela e antes da mensagem).
-- ---------------------------------------------------------------------
create or replace function public.telefone_depois(p_ligacao uuid, p_texto_depois boolean, p_conexao uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_l      public.ligacoes%rowtype;
  v_c      public.conversas%rowtype;
  v_tem_c  boolean := false;
  v_rod    uuid;
  v_num    text;
  v_vale   boolean;
  v_teste  boolean;
begin
  -- a trava compartilhada do modo teste, antes de qualquer linha (como na base 0068)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  if p_ligacao is null or p_texto_depois is null then
    raise exception using message = 'ligacao_invalida', errcode = 'P0001';
  end if;
  -- a ligacao travada (a ordem da ligacao_encerrar: a ligacao, depois a conversa)
  select l.* into v_l from public.ligacoes l where l.id = p_ligacao for update;
  if not found or v_l.canal <> 'telefone' or v_l.status <> 'concluida' or v_l.passou_equipe then
    return 'nao_elegivel';
  end if;
  if v_l.texto_depois is not null then
    return 'ja_decidida';
  end if;
  -- Y5: o prazo de 30 min desde o marco do fim, para qualquer chamador (o pos tardio, o reenvio, as
  -- presas): depois dele a decisao e false
  if p_texto_depois
     and now() > coalesce(v_l.marco_fim_em, v_l.encerrada_em) + interval '30 minutes' then
    update public.ligacoes l set texto_depois = false where l.id = p_ligacao;
    return 'prazo_vencido';
  end if;
  if p_texto_depois then
    -- a conexao ativa agora, travada para leitura ate o fim (o desconectar espera, ou ja e visto)
    perform 1 from public.conexoes cx where cx.id = p_conexao and cx.ativa for share;
    if p_conexao is null or not found then
      return 'conexao_invalida';
    end if;
  end if;
  v_num := public.telefone_canonico(v_l.numero_externo);
  -- AA1: com o modo teste ligado, o texto depois so sai para o numero que ligou na lista (lido
  -- depois da trava compartilhada); outro numero da mesma ficha na lista nao vale. Grava false
  if p_texto_depois then
    select coalesce(cf.modo_teste, false) into v_teste from public.configuracao cf where cf.id = 1;
    if coalesce(v_teste, false)
       and not public.telefone_numero_no_teste(v_l.conversa_id, v_num) then
      update public.ligacoes l set texto_depois = false where l.id = p_ligacao;
      return 'fora_do_teste';
    end if;
  end if;
  v_vale := p_texto_depois and coalesce(v_num ~ '^55[1-9]{2}9[0-9]{8}$', false);

  if v_vale then
    -- a conversa travada antes de decidir e antes de tocar a mensagem (P1-2: o pegar_rodadas trava a
    -- conversa e depois a bolha solta)
    select * into v_c from public.conversas c where c.id = v_l.conversa_id for update;
    v_tem_c := found;
    -- Y3 (P1-1 e P1-9): na Meta, o texto so sai com a janela de 24 h desta conexao para o numero
    -- que ligou, pela telefone_janela_vale (AB2: a mesma regra do envio da rodada presa, que a le
    -- de novo em cada tentativa). Sem prova, grava false
    if not public.telefone_janela_vale(v_l.conversa_id, p_conexao, v_num) then
      update public.ligacoes l set texto_depois = false where l.id = p_ligacao;
      return 'sem_janela';
    end if;
  end if;

  update public.ligacoes l
     set texto_depois = v_vale,
         texto_conexao_id = case when v_vale then p_conexao end,
         texto_numero = case when v_vale then v_num end
   where l.id = p_ligacao;
  if not v_vale or not v_tem_c or v_l.mensagem_id is null or v_c.modo <> 'nina' then
    return 'gravada';
  end if;

  select m.rodada_id into v_rod from public.mensagens m where m.id = v_l.mensagem_id;
  if v_rod is not null then
    -- solta a bolha da rodada 'suprimida' dela, ou de uma rodada concluida vazia e sem saida (a que
    -- a leu e nao respondeu); a rodada que respondeu fica com ela
    if not exists (select 1 from public.rodadas r
                    where r.id = v_rod
                      and (r.status = 'suprimida' or (r.status = 'concluida' and r.passos = 0)))
       or exists (select 1 from public.mensagens s
                   where s.rodada_id = v_rod and s.direcao = 'saida') then
      return 'gravada';
    end if;
    update public.mensagens m set rodada_id = null where m.id = v_l.mensagem_id;
  end if;
  update public.conversas c
     set responder_apos = least(coalesce(c.responder_apos, now()), now())
   where c.id = v_c.id;
  return 'armada';
end;
$$;
revoke execute on function public.telefone_depois(uuid, boolean, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- telefone_oposicao_marcar: o "nao ligar" do numero. Devolve 'marcada' (ficou ativa agora),
-- 'ja_marcada' (ja estava ativa: nao muda origem, desde, ligacao nem membro, e a marca fica
-- idempotente por ligacao) ou o motivo de nao marcar (a voz so confirma os dois primeiros):
--   ligacao_invalida: na origem 'voz', a ligacao nao existe ou nao e de telefone;
--   argumento_invalido: na origem 'equipe', p_numero fora da forma canonica (Y2: o numero chega
--     pronto do servidor; a funcao nao converte);
--   membro_invalido: na origem 'equipe', o membro nao existe ou esta desativado;
--   sem_numero: na origem 'voz', a ligacao sem numero canonico (o oculto, a entrada generica do
--     Brasil, que nao guarda o numero, ou a de fora do Brasil; o servidor responde nao_registrado);
--   ignorada_liberada_depois: na origem 'voz', o admin liberou o numero no comeco desta ligacao ou
--     depois (a liberacao vence o evento velho).
-- Origem 'voz' (a ferramenta nina_nao_ligar ou a analise do pos-chamada): p_ligacao, sem p_numero e
-- sem p_membro; o numero vem da propria ligacao (a forma canonica do numero_externo), nunca do
-- pedido. Origem 'equipe': p_numero (canonico) e p_membro, sem p_ligacao; vale sempre, tambem depois
-- de uma liberacao. Outra combinacao: erro ligacao_invalida.
-- Travas: a do membro (for share, na equipe) ou a da ligacao (sem trava, so leitura, na voz); a do
-- numero; a linha da oposicao.
-- ---------------------------------------------------------------------
create or replace function public.telefone_oposicao_marcar(
  p_numero text,
  p_origem text,
  p_ligacao uuid,
  p_membro uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_l   public.ligacoes%rowtype;
  v_num text;
  v_o   public.telefone_oposicoes%rowtype;
begin
  if p_origem is null
     or (p_origem = 'voz' and (p_ligacao is null or p_numero is not null or p_membro is not null))
     or (p_origem = 'equipe' and (p_membro is null or p_ligacao is not null))
     or p_origem not in ('voz', 'equipe') then
    raise exception using message = 'ligacao_invalida', errcode = 'P0001';
  end if;
  if p_origem = 'voz' then
    select l.* into v_l from public.ligacoes l where l.id = p_ligacao;
    if not found or v_l.canal <> 'telefone' then
      return 'ligacao_invalida';
    end if;
    v_num := public.telefone_canonico(v_l.numero_externo);
  else
    if p_numero is null or public.telefone_canonico(p_numero) is distinct from p_numero then
      return 'argumento_invalido';
    end if;
    -- o membro ativo, travado para leitura (o desativar_membro espera, ou ja desativou e e visto)
    perform 1 from public.membros mb where mb.id = p_membro and mb.ativo for share;
    if not found then
      return 'membro_invalido';
    end if;
    v_num := p_numero;
  end if;
  if v_num is null then
    return 'sem_numero';
  end if;

  -- o numero, uma marca, liberacao ou reserva por vez
  perform pg_advisory_xact_lock(hashtextextended('nina_telefone_numero:' || v_num, 0));
  select o.* into v_o from public.telefone_oposicoes o where o.numero = v_num for update;
  if found and v_o.situacao = 'ativa' then
    return 'ja_marcada';
  end if;
  if found and p_origem = 'voz' and v_o.liberado_em >= v_l.iniciada_em then
    return 'ignorada_liberada_depois';
  end if;
  if found then
    update public.telefone_oposicoes o
       set situacao = 'ativa', desde = now(), origem = p_origem,
           ligacao_id = case when p_origem = 'voz' then v_l.id end,
           marcado_por = case when p_origem = 'equipe' then p_membro end
     where o.numero = v_num;
  else
    insert into public.telefone_oposicoes (numero, situacao, desde, origem, ligacao_id, marcado_por)
    values (v_num, 'ativa', now(), p_origem,
            case when p_origem = 'voz' then v_l.id end,
            case when p_origem = 'equipe' then p_membro end);
  end if;
  return 'marcada';
end;
$$;
revoke execute on function public.telefone_oposicao_marcar(text, text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.telefone_oposicao_marcar(text, text, uuid, uuid) to service_role;

-- ---------------------------------------------------------------------
-- telefone_oposicao_liberar: o admin ativo libera o numero (a saida por telefone volta a poder
-- ligar). p_numero chega canonico (Y2; a funcao nao converte). Devolve liberada, sem_oposicao (nao
-- havia oposicao ativa), argumento_invalido (p_numero fora da forma canonica) ou membro_invalido
-- (quem nao e admin ativo).
-- ---------------------------------------------------------------------
create or replace function public.telefone_oposicao_liberar(p_numero text, p_membro uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_numero is null or public.telefone_canonico(p_numero) is distinct from p_numero then
    return 'argumento_invalido';
  end if;
  -- o admin ativo, travado para leitura (o desativar_membro e o trocar_papel_membro esperam, ou ja
  -- gravaram e sao vistos)
  perform 1 from public.membros mb
   where mb.id = p_membro and mb.ativo and mb.papel = 'admin'
     for share;
  if not found then
    return 'membro_invalido';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('nina_telefone_numero:' || p_numero, 0));
  update public.telefone_oposicoes o
     set situacao = 'liberada', liberado_em = now(), liberado_por = p_membro
   where o.numero = p_numero and o.situacao = 'ativa';
  if not found then
    return 'sem_oposicao';
  end if;
  return 'liberada';
end;
$$;
revoke execute on function public.telefone_oposicao_liberar(text, uuid) from public, anon, authenticated;
grant execute on function public.telefone_oposicao_liberar(text, uuid) to service_role;

-- ---------------------------------------------------------------------
-- telefone_carimbo (interna): a revisao nova do parametros.atualizadaEm da linha, no formato do
-- servidor (ISO em UTC, com milissegundos), sempre depois da anterior (P1-20): o maior entre o
-- relogio (uma leitura so do clock_timestamp(), cortada no milissegundo) e a anterior valida mais
-- 1 ms. A regra do carimbo do servidor (carimbo(anterior, agora) em gravada.ts): a revisao nunca
-- volta a um valor ja usado, nem com o relogio do banco atras do do servidor, e a trava por
-- igualdade sempre ve a troca (a desativacao com o carimbo A nao passa depois de A, B e uma escrita
-- do banco). Valida: data, hora e fuso explicitos (Z ou +-hh:mm), como os dois lados gravam, e uma
-- data que existe; ausente ou invalida (outra forma, sem fuso, data impossivel), so o relogio.
-- ---------------------------------------------------------------------
create or replace function public.telefone_carimbo(p_anterior text)
returns text
language sql
volatile
set search_path = ''
as $$
  select to_char(greatest(a.agora, a.antes + interval '1 millisecond') at time zone 'UTC',
                 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    from (select date_trunc('milliseconds', clock_timestamp(), 'UTC') as agora,
                 case when p_anterior ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$'
                           and pg_catalog.pg_input_is_valid(p_anterior, 'timestamptz')
                      then date_trunc('milliseconds', p_anterior::timestamptz, 'UTC') end as antes) a;
$$;
revoke execute on function public.telefone_carimbo(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- telefone_linha_desativar: a linha passa a 'desativando' na mesma transacao que confere que nao ha
-- ligacao de telefone desta linha em andamento dentro do teto fixo de 32 min (a duracao maxima do
-- produto mais a folga, o mesmo das reservas incertas do worker; nao a duracao atual do agente, que
-- pode ter diminuido no meio da ligacao). A linha travada com
-- for no key update: a entrada e a reserva (for share) esperam, ou ja gravaram e sao vistas. O
-- parametros.atualizadaEm ganha um valor novo: a gravacao do servidor com a trava pelo valor antigo
-- (uma ativacao no meio) nao passa por cima. p_atualizada_em (P2-15): o carimbo que o servidor leu
-- quando decidiu desativar (o parametros.atualizadaEm). Nao nulo e diferente do carimbo lido sob a
-- trava da linha: linha_mudou, sem mudar nada (a ativacao renovou o carimbo no meio, pela gravacao
-- do servidor com a trava pelo mesmo carimbo, e voltou a valer; as duas ficam exclusivas). Nulo:
-- sem essa conferencia. Devolve desativando, ou, sem mudar nada, sem_linha, linha_mudou,
-- importacao_pendente (parametros.importando presente: a importacao do numero na ElevenLabs sem
-- resolucao; so a reconciliacao ou o "Desistir da ativacao" a resolvem), em_andamento (uma ligacao
-- de telefone desta linha em andamento dentro do teto) ou ligacao_presa (AA2: em andamento ha 32 min
-- ou mais; o servidor fecha as presas desta linha pela telefone_pos_concluir, com a linha ainda
-- existindo, e tenta de novo). A linha so desativa sem nenhuma ligacao em andamento, de qualquer
-- idade: a que ficasse aberta perderia a linha (linha_id nulo) e o fechamento dela.
-- Travas: a compartilhada do modo teste; a linha (for no key update: o pos, que trava a linha por for
-- key share antes da ligacao e de novo pela chave estrangeira, nao espera esta funcao, e nao ha
-- ciclo);
-- as ligacoes em andamento da linha (for share: o fechamento que esta gravando termina antes e e
-- visto; a ordem da linha antes da ligacao, a da secao 7.0).
-- ---------------------------------------------------------------------
create or replace function public.telefone_linha_desativar(p_linha uuid, p_atualizada_em text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_par jsonb;
begin
  -- a trava compartilhada do modo teste, antes de qualquer linha (como na base 0068)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  select lt.parametros into v_par from public.linhas_telefone lt where lt.id = p_linha
     for no key update;
  if not found then
    return 'sem_linha';
  end if;
  -- P2-15: o carimbo esperado, conferido sob a trava da linha (a renovacao da ativacao no meio
  -- trocou o carimbo e voltou a valer); nulo, sem a conferencia
  if p_atualizada_em is not null and (v_par ->> 'atualizadaEm') is distinct from p_atualizada_em then
    return 'linha_mudou';
  end if;
  -- a importacao do numero sem resolucao: a limpeza nao sabe se o numero existe na ElevenLabs
  if v_par ? 'importando' and jsonb_typeof(v_par -> 'importando') <> 'null' then
    return 'importacao_pendente';
  end if;
  -- AA2: as ligacoes em andamento da linha travadas para leitura (o pos que as esta fechando
  -- termina antes), e relidas depois
  perform 1 from public.ligacoes l
    where l.linha_id = p_linha and l.canal = 'telefone' and l.status = 'em_andamento'
    for share;
  if exists (select 1 from public.ligacoes l
              where l.linha_id = p_linha and l.canal = 'telefone' and l.status = 'em_andamento'
                and public.ligacao_teto_canal(l.canal, l.iniciada_em, l.agente_id) > now()) then
    return 'em_andamento';
  end if;
  if exists (select 1 from public.ligacoes l
              where l.linha_id = p_linha and l.canal = 'telefone' and l.status = 'em_andamento') then
    return 'ligacao_presa';
  end if;
  update public.linhas_telefone lt
     set situacao = 'desativando',
         parametros = jsonb_set(lt.parametros, '{atualizadaEm}',
                                to_jsonb(public.telefone_carimbo(lt.parametros ->> 'atualizadaEm')))
   where lt.id = p_linha;
  return 'desativando';
end;
$$;
revoke execute on function public.telefone_linha_desativar(uuid, text) from public, anon, authenticated;
grant execute on function public.telefone_linha_desativar(uuid, text) to service_role;

-- ---------------------------------------------------------------------
-- ligacao_agente_soltar_canais: o apagar do agente solta os ids dele nos dois canais (o do
-- WhatsApp e o do gemeo do telefone) na mesma transacao que confere que ele nao atende e nao tem
-- ligacao em andamento (a ligacao_agente_soltar da base 0039, que fica como esta, com os dois ids).
-- Devolve o motivo ('nao_encontrado', 'atende', 'em_ligacao') ou os ids que sairam.
-- ---------------------------------------------------------------------
create or replace function public.ligacao_agente_soltar_canais(p_agente uuid)
returns table (motivo text, id_externo text, linha_id_externo text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_a public.ligacao_agentes%rowtype;
begin
  -- a trava compartilhada do modo teste, antes de qualquer linha (como na base 0068)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  -- a linha travada: uma reserva com este agente (que trava a linha para leitura) termina antes, e
  -- a ligacao dela e vista; uma que vier depois ve o agente sem id e recusa
  select a.* into v_a from public.ligacao_agentes a where a.id = p_agente for update;
  if not found then
    return query select 'nao_encontrado'::text, null::text, null::text;
    return;
  end if;
  if v_a.atende then
    return query select 'atende'::text, null::text, null::text;
    return;
  end if;
  if exists (select 1 from public.ligacoes l
              where l.agente_id = p_agente and l.status = 'em_andamento'
                and l.iniciada_em > now() - interval '32 minutes') then
    return query select 'em_ligacao'::text, null::text, null::text;
    return;
  end if;
  update public.ligacao_agentes a
     set id_externo = null, sincronizado_em = null,
         linha_id_externo = null, linha_sincronizado_em = null
   where a.id = p_agente;
  return query select null::text, v_a.id_externo, v_a.linha_id_externo;
end;
$$;
revoke execute on function public.ligacao_agente_soltar_canais(uuid) from public, anon, authenticated;
grant execute on function public.ligacao_agente_soltar_canais(uuid) to service_role;

-- ---------------------------------------------------------------------
-- telefone_atender: o Atender com a linha de telefone (uma por instalacao), em qualquer situacao da
-- linha, numa transacao so e com a trava pela revisao (parametros.atualizadaEm que o servidor leu).
-- O agente passa a atender (os dois canais, como a ligacao_agente_atender da base 0024),
-- parametros.atendePendente fica true e a revisao e nova. O espelho parametros.eleven.agenteId nao
-- muda aqui: so a reconciliacao do servidor o grava, depois de ler o numero na ElevenLabs (GET) e
-- confirmar o agente certo, com a mesma trava, e so ela volta o atendePendente a false. Sem linha, o
-- servidor segue com a ligacao_agente_atender, que nao muda. Devolve:
--   ok: gravado;
--   revisao_mudou: a revisao da linha nao e p_revisao (nada muda; o servidor rele);
--   sem_linha, agente_nao_encontrado, ativo_nao_atende (o agente e de uso 'ligar').
-- Travas: a compartilhada do modo teste; a linha (for no key update: o pos, que trava a linha e o
-- agente da ligacao por for key share, antes da ligacao e de novo pelas chaves estrangeiras, nao
-- espera esta funcao); o agente (for update: o pos que ja o travou termina antes); quem atendia (o
-- update).
-- ---------------------------------------------------------------------
create or replace function public.telefone_atender(p_agente uuid, p_revisao text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lt  public.linhas_telefone%rowtype;
  v_a   public.ligacao_agentes%rowtype;
begin
  if p_agente is null then
    raise exception using message = 'ligacao_invalida', errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  select lt.* into v_lt from public.linhas_telefone lt limit 1 for no key update;
  if not found then
    return 'sem_linha';
  end if;
  if (v_lt.parametros ->> 'atualizadaEm') is distinct from p_revisao then
    return 'revisao_mudou';
  end if;
  select a.* into v_a from public.ligacao_agentes a where a.id = p_agente for update;
  if not found then
    return 'agente_nao_encontrado';
  end if;
  if v_a.uso <> 'receber' then
    return 'ativo_nao_atende';
  end if;
  -- como a ligacao_agente_atender: quem atendia deixa, e este passa a atender
  if not v_a.atende then
    update public.ligacao_agentes a set atende = false where a.atende and a.id <> p_agente;
    update public.ligacao_agentes a set atende = true where a.id = p_agente;
  end if;
  update public.linhas_telefone lt
     set parametros = lt.parametros
                      || jsonb_build_object(
                           'atendePendente', true,
                           'atualizadaEm', public.telefone_carimbo(v_lt.parametros ->> 'atualizadaEm'))
   where lt.id = v_lt.id;
  return 'ok';
end;
$$;
revoke execute on function public.telefone_atender(uuid, text) from public, anon, authenticated;
grant execute on function public.telefone_atender(uuid, text) to service_role;

-- ---------------------------------------------------------------------
-- telefone_prender_destino: o destino preso da rodada p_rodada (W9): para onde a resposta dela
-- pode sair. O responder chama antes de gerar, so na rodada pos-telefone pura (Y1), com o par que a
-- telefone_depois autorizou (texto_conexao_id e texto_numero). O numero chega pronto, canonico do
-- Brasil (Y2): a funcao nao o converte (a telefone_numero_discavel leria um numero de fora do
-- Brasil, sem o '+', como um do Brasil sem o 55). Grava uma vez so por rodada, e so com a rodada
-- 'rodando'. Devolve (Y8: o responder so gera com presa ou ja_presa):
--   argumento_invalido: p_conexao nula ou de uma conexao que nao existe, ou p_numero fora da forma
--     canonica (nada gravado);
--   rodada_invalida: a rodada nao existe ou nao esta 'rodando' (nada gravado);
--   ja_presa: a rodada ja estava presa com este par (a repeticao; nada muda);
--   outro_destino: a rodada ja estava presa com outro par (nada muda: a primeira fica);
--   presa: gravou agora.
-- Travas: a conexao (for key share, antes da rodada: a exclusao da conexao espera este prender, ou ja
-- apagou e e vista, e da argumento_invalido em vez da falha da chave estrangeira; P1-5); a rodada
-- (for no key update, o mesmo lock do update: a mensagem da rodada, que so trava a chave dela, nao
-- espera); o segundo prender da mesma rodada espera o primeiro e ve o que ele gravou.
-- ---------------------------------------------------------------------
create or replace function public.telefone_prender_destino(p_rodada uuid, p_conexao uuid, p_numero text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rod public.rodadas%rowtype;
begin
  if p_conexao is null or p_numero is null or public.telefone_canonico(p_numero) is distinct from p_numero then
    return 'argumento_invalido';
  end if;
  -- P1-5: a conexao travada pela chave antes da rodada; a apagada (agora ou no meio) nao existe mais
  perform 1 from public.conexoes cx where cx.id = p_conexao for key share;
  if not found then
    return 'argumento_invalido';
  end if;

  select r.* into v_rod from public.rodadas r where r.id = p_rodada for no key update;
  if not found or v_rod.status <> 'rodando' then
    return 'rodada_invalida';
  end if;
  -- uma vez so: a primeira fica
  if v_rod.telefone_numero is not null then
    if v_rod.telefone_numero = p_numero and v_rod.telefone_conexao_id is not distinct from p_conexao then
      return 'ja_presa';
    end if;
    return 'outro_destino';
  end if;

  update public.rodadas r
     set telefone_conexao_id = p_conexao,
         telefone_numero = p_numero
   where r.id = p_rodada;
  return 'presa';
end;
$$;
revoke execute on function public.telefone_prender_destino(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.telefone_prender_destino(uuid, uuid, text) to service_role;

-- ---------------------------------------------------------------------
-- telefone_destino_autorizado: o destino preso da rodada (W9), para o envio de cada mensagem dela,
-- em toda tentativa. So le: a decisao foi tomada uma vez, na geracao (telefone_prender_destino), e o
-- envio so confere; nao olha a ligacao nem as entradas da rodada. Devolve sempre uma linha: presa
-- (o numero preso nao e nulo), a conexao (nula se foi apagada depois: o servidor nao envia e falha
-- com destino_da_ligacao_mudou) e o numero. A rodada sem destino preso, ou que nao existe: presa
-- falsa e os outros nulos (o envio segue como hoje). pode_receber, so com o numero preso: se o
-- numero preso pode receber agora, pela soma de duas conferencias, e motivo, a primeira que falhou
-- (nulo quando pode):
--   fora_do_teste (AA1): o modo teste ligado agora e o numero preso fora da lista (pela
--     telefone_numero_no_teste, para a conversa da rodada);
--   janela_fechada (AB2): na conexao presa da Meta, sem a janela de 24 h aberta para o numero preso
--     (pela telefone_janela_vale, a mesma prova da telefone_depois: a fala do lead nesta conexao,
--     nas ultimas 24 h). A conexao apagada (nula) nao tem janela a conferir: o servidor ja falha
--     com destino_da_ligacao_mudou.
-- false: o servidor nao gera, ou nao envia, com o motivo (AB2). Conferido a cada chamada (antes de
-- gerar e em toda tentativa de envio): a lista que muda depois e a janela que vence entre duas
-- leituras valem na leitura seguinte.
-- destino (AD2, a regra do P2-20): o valor guardado do identificador para onde o pedido vai, lido
-- na mesma instrucao (o mesmo snapshot) da autorizacao. O identificador 'telefone' da ficha da
-- conversa da rodada cuja forma canonica e o numero preso (a regra "mesmo numero", Y2: o de 12
-- digitos sai com 12, como o gateway o conhece); entre eles, o da conexao presa e, depois, o mais
-- recente (criado_em, e o id no empate exato). Na Meta, com a janela provada, e o mesmo
-- identificador da telefone_janela_vale: a prova pede um so 'telefone' da ficha na conexao presa,
-- com o numero preso, e a preferencia pela conexao presa o poe na frente. Nulo sem destino preso ou
-- sem identificador com aquela forma (fora da Meta, o servidor falha com destino_da_ligacao_mudou;
-- na Meta, a prova tambem falta, e o motivo e janela_fechada). O servidor manda o pedido para ele,
-- sem outra leitura no meio, e so com pode_receber true.
-- ---------------------------------------------------------------------
create or replace function public.telefone_destino_autorizado(p_rodada uuid)
returns table (presa boolean, conexao_id uuid, numero text, pode_receber boolean, motivo text,
               destino text)
language sql
stable
security definer
set search_path = ''
as $$
  select r.telefone_numero is not null, r.telefone_conexao_id, r.telefone_numero,
         case when r.telefone_numero is not null then x.motivo is null end,
         x.motivo,
         d.valor
    from (select p_rodada as id) a
    left join public.rodadas r on r.id = a.id
    left join lateral (
      select case
               when coalesce((select cf.modo_teste from public.configuracao cf where cf.id = 1), false)
                    and not public.telefone_numero_no_teste(r.conversa_id, r.telefone_numero)
                 then 'fora_do_teste'
               when not public.telefone_janela_vale(r.conversa_id, r.telefone_conexao_id,
                                                    r.telefone_numero)
                 then 'janela_fechada'
             end as motivo
       where r.telefone_numero is not null) x on true
    left join lateral (
      select ci.valor
        from public.conversas cv
        join public.contato_identificadores ci on ci.contato_id = cv.contato_id and ci.tipo = 'telefone'
       where cv.id = r.conversa_id
         and r.telefone_numero is not null
         and public.telefone_canonico(ci.valor) = r.telefone_numero
       order by (ci.conexao_id = r.telefone_conexao_id) is true desc, ci.criado_em desc, ci.id desc
       limit 1) d on true;
$$;
revoke execute on function public.telefone_destino_autorizado(uuid) from public, anon, authenticated;
grant execute on function public.telefone_destino_autorizado(uuid) to service_role;

-- ---------------------------------------------------------------------
-- As que escrevem a bolha (P1-8): a telefone_iniciar_entrada, a telefone_iniciar_saida, a
-- telefone_saida_confirmar e a telefone_depois nascem sem o servidor (o padrao do Supabase daria o
-- execute a ele). So o envio 4, depois de recriar as regras que conhecem a bolha, as libera. Este
-- envio aplicado de novo depois do envio 4 (a telefone_pos_concluir dele ja existe) nao as fecha, e
-- as devolve ao servidor se um grant se perdeu (P1-12: aplicar este envio de novo e o conserto de
-- uma deriva do catalogo, antes e depois do envio 4).
-- ---------------------------------------------------------------------
do $$
begin
  if to_regprocedure('public.telefone_pos_concluir(uuid, uuid, text, public.ligacao_status, timestamptz, integer, text, text, jsonb, integer, boolean, boolean, uuid)') is null then
    revoke execute on function public.telefone_iniciar_entrada(uuid, text, text, text, uuid, text, boolean) from service_role;
    revoke execute on function public.telefone_iniciar_saida(uuid, uuid, text, text) from service_role;
    revoke execute on function public.telefone_saida_confirmar(uuid, uuid, text, text) from service_role;
    revoke execute on function public.telefone_depois(uuid, boolean, uuid) from service_role;
  else
    grant execute on function public.telefone_iniciar_entrada(uuid, text, text, text, uuid, text, boolean) to service_role;
    grant execute on function public.telefone_iniciar_saida(uuid, uuid, text, text) to service_role;
    grant execute on function public.telefone_saida_confirmar(uuid, uuid, text, text) to service_role;
    grant execute on function public.telefone_depois(uuid, boolean, uuid) to service_role;
  end if;
end;
$$;
