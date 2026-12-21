-- nina_ficha_whatsapp_sem_9 (v2.1 da Nina, 08/12/2026, horario de Brasilia). A mensagem do WhatsApp
-- com o telefone sem o 9 entra na ficha de quem ligou antes pelo telefone comum.
-- O defeito (teste real de 08/12/2026): a pessoa ligou pela linha de telefone (a ficha nasceu com o
-- identificador 'telefone' de 13 digitos, a forma canonica: 55 + DDD + 9 + 8 digitos) e depois
-- escreveu pelo WhatsApp. O gateway mandou o telefone sem o 9 (12 digitos, o que acontece com muitos
-- celulares de DDD 31 ou mais), a registrar_entrada nao achou o identificador exato e a
-- contato_por_ids (base 0002) criou uma segunda ficha. A Nina respondeu sem o registro da ligacao.
-- O sentido contrario (WhatsApp primeiro, ligacao depois) ja achava a ficha pela forma canonica
-- (contato_do_telefone_achar, base 0082) e continua como esta.
-- A regra (o desenho (d) da 9a revisao do Sol no PR #75; docs/spec-telefonia.md, secoes 7.0, 7.1,
-- 8.2 e 8.3):
-- - O exato vence, como na main: com algum id da mensagem ja gravado, a ficha e a do id exato (pela
--   prioridade e, no empate, a de menor id: P2 da 4a revisao). Nada e juntado: as fichas ja
--   duplicadas e as fichas antigas com as duas formas do numero continuam como estao.
-- - Sem nenhum id exato, a mensagem adota a ficha da linha de telefone so quando: todos os telefones
--   do evento tem a mesma forma canonica (telefone_canonico, base 0082: o celular de 12 digitos ganha
--   o 9, o fixo fica como esta, o numero de fora do Brasil guardado sem o '+' nao tem forma); ha uma
--   ficha so com um telefone dessa forma (a numero_chave so acha os candidatos, pelo indice; ela
--   iguala o fixo e o celular de mesmos 8 digitos, que sao pessoas diferentes); e essa ficha nao tem
--   identidade do WhatsApp (so telefones dessa forma, nenhum com conexao, nenhum BSUID, LID ou
--   conversa da Zernio). Senao, a ficha nova, como na main. O evento com dois numeros (a Zernio manda
--   o telefone e o participante) nao adota.
-- - So acrescenta: a ficha adotada (e a do exato) ganha os ids da mensagem que ainda nao existem,
--   com a conexao da mensagem, como a contato_por_ids faz com a ficha que acha. Nenhum identificador
--   que ja existe muda, nem a conexao dele; o telefone de outra ficha fica onde esta. O identificador
--   de 13 digitos da ligacao fica sem conexao, e o de 12 do gateway fica com a conexao que o recebeu.
-- - O destino da resposta (no servidor, destinoDoContato): na ficha de um numero so, primeiro a forma
--   comprovada nesta conexao (o telefone com a conexao do envio: o JID exato do gateway); sem ela, a
--   ordem da main. Na ficha mista, a ordem da main.
-- - Uma decisao so por transacao (9a revisao): com as travas, a ficha (ou a ficha nova) e decidida uma
--   vez (contato_do_whatsapp_ficha), travada pela chave ate o fim, e a mesma decisao serve ao modo
--   teste, ao limite por contato e a gravacao da ligacao pelo WhatsApp (registrar_entrada_na_ficha
--   com a decisao, tambem quando ela e a ficha nova). Antes, a gravacao decidia de novo, e a exclusao
--   de uma conexao no meio (a chave estrangeira tira a conexao dos identificadores) tornava adotavel a
--   ficha que o limite tinha recusado.
-- - O autor da fala (9a revisao): a fala do lead grava o numero de quem falou (coluna nova
--   mensagens.numero_remetente, a forma canonica do numero unico do evento, ou '' sem um numero so).
--   A janela de 24 h da Meta (telefone_janela_vale e telefone_janela_prova; no servidor, a
--   provaDaJanelaMeta) conta so a fala e a ligacao do lead do proprio numero, com a regra da base para
--   o resto (exatamente um telefone da ficha na conexao, com a forma do numero). B que escreve pelo
--   BSUID da ficha de A, com o telefone dele em outra ficha, nao abre a janela de A. A fala gravada
--   antes deste envio (autor nulo) conta como na base; a de autor '' nao prova nenhum. A ligacao da
--   empresa atendida conta pelo numero discado (10a revisao): o servidor o grava na bolha dela
--   (ligacao_saida_numero) antes de ligar, e a resposta de B, para quem o Ligar discou, nao abre a
--   janela de A. A saida gravada antes deste envio, ou pelo servidor de antes, conta como na base.
-- - O eco do nosso envio pelo celular (registrar_saida_celular) so casa uma bolha desta conexao.
-- - As travas (a ordem global da secao 7.0 da spec): a entrada do WhatsApp trava a conexao da
--   mensagem por for key share (a exclusao dela espera a entrada: P1 da 2a revisao), a trava do numero
--   canonico de cada telefone ('nina_telefone_numero:' + numero, a mesma da entrada por telefone, da
--   reserva da saida e da oposicao, base 0082) e a de cada id ('nina_contato_id:' + tipo + ':' +
--   valor), e so entao confere o exato e decide. A ficha decidida e travada pela chave (for key share)
--   antes de qualquer gravacao: a exclusao do contato pela tela espera a entrada inteira, ou a entrada
--   espera a exclusao e decide de novo (P1 da 3a revisao). A reentrega que chega com a original no
--   meio confere a mensagem de novo depois das travas e segue como reentrega (P2 da 2a revisao). As
--   duas ferramentas da Nina que mudam a ficha (nina_mover_etapa e nina_atualizar_contato) travam o
--   contato por for no key update antes da rodada (P1 da 4a e P1 e P2 da 5a revisao), e as duas
--   ligacao_iniciar pegam as travas dos ids antes da do contato e da conta.
-- - O que saiu das revisoes anteriores: a troca da conexao entre as formas do mesmo numero (da 2a a
--   8a: a conexao ficava na ultima forma recebida), a trava das candidatas e a consultiva da ficha
--   (6a e 8a) e a regra da janela pela ficha inteira (7a). Com a gravacao que so acrescenta, a
--   decisao unica e o autor da fala, nenhuma delas e mais precisa.
-- Coluna nova: mensagens.numero_remetente text (nula, sem padrao, sem indice).
-- Funcoes novas (internas, menos a ligacao_saida_numero, que o servidor chama):
--   contato_travar_ids(uuid, jsonb): a conexao, por for key share, a trava do numero de cada
--     telefone dos ids com forma canonica, em ordem, e depois a de cada id, em ordem;
--   numero_unico_dos_ids(jsonb): so le; a forma canonica unica dos telefones dos ids, ou '';
--   contato_do_whatsapp_achar(jsonb): so le; a ficha da linha de telefone que o evento adota, ou nulo;
--   contato_do_whatsapp_ficha(jsonb): a decisao (o exato pela prioridade e o menor id no empate; sem
--     ele, a da contato_do_whatsapp_achar), travada pela chave, ou nulo;
--   contato_do_whatsapp(uuid, jsonb, text, uuid): grava os ids na ficha decidida (so acrescenta), ou
--     a ficha nova pela contato_por_ids (sem mudanca);
--   registrar_entrada_na_ficha(uuid, jsonb, text, jsonb, uuid, boolean): o corpo da
--     registrar_entrada, com a decisao feita aqui ou vinda da ligacao_iniciar, e o autor da fala;
--   ligacao_saida_numero(uuid, text): grava o numero discado na bolha da ligacao de saida pelo
--     WhatsApp (a unica que o servidor chama: so o service_role executa).
-- Recriadas a partir do texto mais recente de cada uma na base, com a mesma assinatura, os mesmos
-- atributos e os mesmos grants (o que muda esta marcado "novo (ficha sem o 9)"; os comentarios de
-- dentro do corpo passam a ASCII):
--   registrar_entrada (base 0071): o corpo passa para a registrar_entrada_na_ficha;
--   registrar_saida_celular (base 0069): as travas, a decisao e a gravacao da entrada, e o eco so
--     desta conexao;
--   ligacao_iniciar, a de 8 argumentos (base 0068): as travas dos ids antes da do contato e da conta,
--     a decisao uma vez, o modo teste na ficha decidida, o limite nela e a gravacao com ela;
--   ligacao_iniciar, a de 7 argumentos (base 0035): o mesmo, sem o modo teste, com a trava
--     compartilhada do modo teste antes de todas;
--   telefone_janela_vale (base 0082) e telefone_janela_prova (base 0084): so a fala do proprio numero,
--     e a ligacao da empresa atendida pelo numero discado;
--   nina_mover_etapa (base 0074) e nina_atualizar_contato (base 0006): o contato por for no key
--     update antes da rodada.
-- Nao mudam: a entrada por telefone (telefone_iniciar_entrada, base 0082), que continua sem
-- acrescentar a variante como identificador, a contato_por_ids e a nina_atende_ids.
-- Fora desta versao: juntar as fichas que ja estao duplicadas ou que ja tem identidade do WhatsApp,
-- a janela da ficha da linha que recebe o WhatsApp com os 13 digitos exatos (o identificador da
-- ligacao fica sem conexao, como na main) e o destino gravado por mensagem (a proposta esta no PR).
-- Depende de: os envios da telefonia (nina_telefone_tabelas a nina_telefone_pode_discar_2, base 0080
-- a 0085: a telefone_canonico, o indice da numero_chave nos identificadores, a trava do numero e a
-- telefone_janela_prova), o modo teste (base 0064: a numero_teste_do_contato) e o
-- nina_etapas_criar_arquivar (base 0074: a nina_mover_etapa de partida); a nina_atualizar_contato de
-- partida e a da base 0006 (nina_ligacao_conversa).
-- Ordem: depois deles, num envio so. Uma coluna nova, nula; nada e semeado, sem tempo real, sem
-- gatilho em auth.users e sem cron: a preparar_copia() nao muda. So acrescenta (as recriadas mantem
-- a assinatura). Pode rodar duas vezes. Sem BEGIN/COMMIT. Antes do servidor: o servidor deste PR le
-- as chaves novas da telefone_janela_prova (o de antes le as da base, que continuam).
-- Antes e depois de aplicar, conferir em producao, por SELECT puro (uma instrucao):
--   select e.nome, case when p.oid is null then 'ausente' when md5(p.prosrc) = e.hp then 'partida'
--   when md5(p.prosrc) = e.he then 'envio' else 'outro' end as estado from (values
--   ('contato_do_whatsapp(uuid, jsonb, text, uuid)', null, 'bba67b5d3679c9817f48df5b5b74233a'),
--   ('contato_do_whatsapp_achar(jsonb)', null, '9ce4bd320c98005fdbb86c788892974a'),
--   ('contato_do_whatsapp_ficha(jsonb)', null, '0863a7e2ab868aad7bd3266feb6f74ee'),
--   ('contato_travar_ids(uuid, jsonb)', null, '5ada94d09c346c8ee145ca58c4e937c3'),
--   ('ligacao_saida_numero(uuid, text)', null, '59f6c6da4465e8c8f11c7b998bcc2a32'),
--   ('ligacao_iniciar(uuid, jsonb, text, text, uuid, public.ligacao_direcao, timestamptz)', '2d74594ca19094dccf10cd9457a01a51', '6919a1ed8f5042eedcf9ccbc9d7796fc'),
--   ('ligacao_iniciar(uuid, jsonb, text, text, uuid, public.ligacao_direcao, timestamptz, boolean)', 'aab5436e1ddb2f47988d432a33e77b53', '01d233d0cb6d457492f2ee0894224328'),
--   ('nina_atualizar_contato(uuid, jsonb)', 'de6bdb4b628879b0b27d8801e3b8062c', 'd35cf5c28c6d6011b44a1e730689ffa3'),
--   ('nina_mover_etapa(uuid, uuid)', 'c0846217fef4844adc57bff6286c2b65', '30a5fe3d328310c9ffcb1abec196f134'),
--   ('numero_unico_dos_ids(jsonb)', null, '2df414b8559c8a19088b887f861be6ff'),
--   ('registrar_entrada(uuid, jsonb, text, jsonb)', 'd41a2b239c4369f707903ef9d04cf0d9', '5b91ff775ce8cd31d9ac25b546deeeea'),
--   ('registrar_entrada_na_ficha(uuid, jsonb, text, jsonb, uuid, boolean)', null, '128aeee71e9df034510ba29d528079c1'),
--   ('registrar_saida_celular(uuid, jsonb, jsonb)', 'f5b5122ab23b2d8ead1c75a183b871ab', 'b38280dbbeba234c45ba945c4ccc5be5'),
--   ('telefone_janela_prova(uuid, uuid)', '7a5ef63395e1ecd80df9a2044c145980', '17557873324f0245ffe0e0391a2cdf5a'),
--   ('telefone_janela_vale(uuid, uuid, text)', '88c7131843afdd31019b2e93f4c72fdd', 'bceb1ce6a672447f5f146d5e40b8b4ab'))
--   e(nome, hp, he) left join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)
--   order by 1
-- Antes: as 8 recriadas 'partida' e as 7 novas 'ausente'. Depois: as 15 'envio'. Se o agente do
-- Lovable reformatar um corpo, sai 'outro': comparar o arquivo de drizzle/ com este e so seguir se a
-- diferenca for de forma. E a coluna, antes nenhuma linha e depois uma (text, YES):
--   select data_type, is_nullable, column_default from information_schema.columns where
--   table_schema = 'public' and table_name = 'mensagens' and column_name = 'numero_remetente'
-- E as dependencias, antes de aplicar (P3 da 6a revisao do Sol no PR #75), por SELECT puro:
--   select e.nome, case when e.nome like '%(%' then to_regprocedure('public.' || e.nome) is not null
--   else to_regclass('public.' || e.nome) is not null end as existe from (values
--   ('acordar_motor(boolean)'), ('contato_identificadores_chave_telefone'),
--   ('contato_por_ids(uuid, jsonb, text)'), ('conversa_do_contato(uuid, uuid)'),
--   ('ids_normalizados(jsonb)'), ('numero_chave(text)'), ('numero_teste_do_contato(uuid)'),
--   ('rodada_rodando(uuid)'), ('rotulo_da_ligacao(public.ligacao_status, integer)'),
--   ('telefone_canonico(text)'), ('telefone_iniciar_entrada(uuid, text, text, text, uuid, text, boolean)'),
--   ('texto_normalizado(text)'), ('tipo_de_mensagem(text)')) e(nome)
--   order by 1
-- Todas 'true'. A trava do inicio confere o mesmo, com o dono e o execute delas, e para sem mudar
-- nada.

-- ---------------------------------------------------------------------
-- Trava do papel (P1-17, como nos envios da telefonia), antes de tudo: quem aplica tem de ser o dono
-- da instalacao, o dono da acordar_motor (base 0058). A funcao nova nasce com o dono de quem aplica,
-- e a security definer de outro dono le com outros direitos. Outro papel: para
-- (papel_aplicador_diferente). Nada muda antes dela.
-- ---------------------------------------------------------------------
do $$
declare
  v_esperado text := (select pg_catalog.pg_get_userbyid(r.proowner) from pg_catalog.pg_proc r
                       where r.oid = to_regprocedure('public.acordar_motor(boolean)'));
begin
  if v_esperado is distinct from current_user::text then
    raise exception using message = 'papel_aplicador_diferente',
      hint = 'Aplique o nina_ficha_whatsapp_sem_9 como o dono da instalacao (o dono da acordar_motor). Papel atual: '
             || current_user || '; esperado: ' || coalesce(v_esperado, 'sem a acordar_motor')
             || '. Nada foi aplicado.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Trava das dependencias e das versoes. Sem a telefonia no banco (a telefone_canonico, o indice da
-- numero_chave nos identificadores, a entrada por telefone) ou sem uma das funcoes que este envio
-- usa ou recria, para (falta_nina_telefone). As usadas sao todas as que os corpos deste envio chamam,
-- tambem as da base 0002, 0024 e 0064 (conversa_do_contato, rodada_rodando, rotulo_da_ligacao,
-- texto_normalizado, tipo_de_mensagem e numero_teste_do_contato; P3 da 6a revisao do Sol no PR #75:
-- o plpgsql so as procura na hora de rodar). Com uma delas, ou uma das novas ja criada, de outro dono
-- que o da instalacao, ou com o dono sem o execute dela, para (dono_mudou_antes_da_ficha_whatsapp).
-- Com uma delas em outra versao (o md5 do texto | os atributos de execucao | o resultado | os nomes
-- dos argumentos e quantos tem padrao | o execute de anon, authenticated e service_role): as
-- recriadas so com o texto de partida ou o deste envio; as usadas sem mudanca (ids_normalizados,
-- contato_por_ids, telefone_canonico, numero_chave e numero_teste_do_contato) so com o texto de hoje;
-- as novas ausentes ou com o texto deste envio. Senao, para (funcao_mudou_antes_da_ficha_whatsapp).
-- A coluna nova (mensagens.numero_remetente) ausente ou como este envio a cria (text, nula, sem
-- padrao); senao, para (coluna_mudou_antes_da_ficha_whatsapp). Nada muda antes dela.
-- ---------------------------------------------------------------------
do $$
declare
  v_ref    oid := (select r.proowner from pg_catalog.pg_proc r
                    where r.oid = to_regprocedure('public.acordar_motor(boolean)'));
  v_falta  text;
  v_dono   text;
  v_deriva text;
begin
  select string_agg(e.nome, ', ' order by e.nome) into v_falta
    from (values
      ('ids_normalizados(jsonb)'),
      ('contato_por_ids(uuid, jsonb, text)'),
      ('telefone_canonico(text)'),
      ('numero_chave(text)'),
      ('numero_teste_do_contato(uuid)'),
      ('conversa_do_contato(uuid, uuid)'),
      ('rodada_rodando(uuid)'),
      ('rotulo_da_ligacao(public.ligacao_status, integer)'),
      ('texto_normalizado(text)'),
      ('tipo_de_mensagem(text)'),
      ('telefone_iniciar_entrada(uuid, text, text, text, uuid, text, boolean)'),
      ('registrar_entrada(uuid, jsonb, text, jsonb)'),
      ('registrar_saida_celular(uuid, jsonb, jsonb)'),
      ('ligacao_iniciar(uuid, jsonb, text, text, uuid, public.ligacao_direcao, timestamptz, boolean)'),
      ('ligacao_iniciar(uuid, jsonb, text, text, uuid, public.ligacao_direcao, timestamptz)'),
      ('telefone_janela_vale(uuid, uuid, text)'),
      ('telefone_janela_prova(uuid, uuid)'),
      ('nina_mover_etapa(uuid, uuid)'),
      ('nina_atualizar_contato(uuid, jsonb)')
    ) e(nome)
   where to_regprocedure('public.' || e.nome) is null;
  if v_falta is not null or to_regclass('public.contato_identificadores_chave_telefone') is null then
    raise exception using message = 'falta_nina_telefone',
      hint = 'Aplique antes os envios da telefonia (nina_telefone_tabelas a nina_telefone_pode_discar_2). Falta: '
             || coalesce(v_falta, 'o indice contato_identificadores_chave_telefone') || '. Nada foi aplicado.';
  end if;

  select string_agg(e.nome || ': ' || pg_catalog.pg_get_userbyid(p.proowner)
                    || case when p.proowner = v_ref then ' sem execute' else '' end, '; '
                    order by e.nome)
    into v_dono
    from (values
      ('ids_normalizados(jsonb)'),
      ('contato_por_ids(uuid, jsonb, text)'),
      ('telefone_canonico(text)'),
      ('numero_chave(text)'),
      ('numero_teste_do_contato(uuid)'),
      ('conversa_do_contato(uuid, uuid)'),
      ('rodada_rodando(uuid)'),
      ('rotulo_da_ligacao(public.ligacao_status, integer)'),
      ('texto_normalizado(text)'),
      ('tipo_de_mensagem(text)'),
      ('registrar_entrada(uuid, jsonb, text, jsonb)'),
      ('registrar_saida_celular(uuid, jsonb, jsonb)'),
      ('ligacao_iniciar(uuid, jsonb, text, text, uuid, public.ligacao_direcao, timestamptz, boolean)'),
      ('ligacao_iniciar(uuid, jsonb, text, text, uuid, public.ligacao_direcao, timestamptz)'),
      ('telefone_janela_vale(uuid, uuid, text)'),
      ('telefone_janela_prova(uuid, uuid)'),
      ('nina_mover_etapa(uuid, uuid)'),
      ('nina_atualizar_contato(uuid, jsonb)'),
      ('contato_travar_ids(uuid, jsonb)'),
      ('numero_unico_dos_ids(jsonb)'),
      ('contato_do_whatsapp_achar(jsonb)'),
      ('contato_do_whatsapp_ficha(jsonb)'),
      ('contato_do_whatsapp(uuid, jsonb, text, uuid)'),
      ('registrar_entrada_na_ficha(uuid, jsonb, text, jsonb, uuid, boolean)'),
      ('ligacao_saida_numero(uuid, text)')
    ) e(nome)
    join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)
   where p.proowner is distinct from v_ref
      or not pg_catalog.has_function_privilege(v_ref, p.oid, 'execute');
  if v_dono is not null then
    raise exception using message = 'dono_mudou_antes_da_ficha_whatsapp',
      hint = 'Com outro dono que o da instalacao (' || coalesce(pg_catalog.pg_get_userbyid(v_ref), 'sem a acordar_motor')
             || '), ou o dono sem o execute dela (sem execute): ' || v_dono || '. Nada foi aplicado.';
  end if;

  -- os nomes dos argumentos (so os de entrada) e quantos tem padrao: nenhum tipo com schema, para a
  -- conferencia nao depender do search_path de quem aplica
  select string_agg(e.nome || ': ' || c.achado, '; ' order by e.nome) into v_deriva
    from (values
      ('registrar_entrada(uuid, jsonb, text, jsonb)',
       'd41a2b239c4369f707903ef9d04cf0d9 | t v f u f 100 1000 search_path="" | TABLE(mensagem_id uuid, conversa_id uuid, nova boolean) | p_conexao p_ids p_nome_whatsapp p_msg (padroes: 0) | f f t',
       '5b91ff775ce8cd31d9ac25b546deeeea | t v f u f 100 1000 search_path="" | TABLE(mensagem_id uuid, conversa_id uuid, nova boolean) | p_conexao p_ids p_nome_whatsapp p_msg (padroes: 0) | f f t'),
      ('registrar_saida_celular(uuid, jsonb, jsonb)',
       'f5b5122ab23b2d8ead1c75a183b871ab | t v f u f 100 0 search_path="" | uuid | p_conexao p_ids p_msg (padroes: 0) | f f t',
       'b38280dbbeba234c45ba945c4ccc5be5 | t v f u f 100 0 search_path="" | uuid | p_conexao p_ids p_msg (padroes: 0) | f f t'),
      ('ligacao_iniciar(uuid, jsonb, text, text, uuid, public.ligacao_direcao, timestamptz, boolean)',
       'aab5436e1ddb2f47988d432a33e77b53 | t v f u f 100 1000 search_path="" | TABLE(ligacao_id uuid, conversa_id uuid, permitida boolean, motivo text) | p_conexao p_ids p_nome_whatsapp p_id_externo p_agente p_direcao p_momento p_conferir_conta (padroes: 0) | f f t',
       '01d233d0cb6d457492f2ee0894224328 | t v f u f 100 1000 search_path="" | TABLE(ligacao_id uuid, conversa_id uuid, permitida boolean, motivo text) | p_conexao p_ids p_nome_whatsapp p_id_externo p_agente p_direcao p_momento p_conferir_conta (padroes: 0) | f f t'),
      ('ligacao_iniciar(uuid, jsonb, text, text, uuid, public.ligacao_direcao, timestamptz)',
       '2d74594ca19094dccf10cd9457a01a51 | t v f u f 100 1000 search_path="" | TABLE(ligacao_id uuid, conversa_id uuid, permitida boolean, motivo text) | p_conexao p_ids p_nome_whatsapp p_id_externo p_agente p_direcao p_momento (padroes: 0) | f f t',
       '6919a1ed8f5042eedcf9ccbc9d7796fc | t v f u f 100 1000 search_path="" | TABLE(ligacao_id uuid, conversa_id uuid, permitida boolean, motivo text) | p_conexao p_ids p_nome_whatsapp p_id_externo p_agente p_direcao p_momento (padroes: 0) | f f t'),
      ('telefone_janela_vale(uuid, uuid, text)',
       '88c7131843afdd31019b2e93f4c72fdd | t s f u f 100 0 search_path="" | boolean | p_conversa p_conexao p_numero (padroes: 0) | f f f',
       'bceb1ce6a672447f5f146d5e40b8b4ab | t s f u f 100 0 search_path="" | boolean | p_conversa p_conexao p_numero (padroes: 0) | f f f'),
      ('telefone_janela_prova(uuid, uuid)',
       '7a5ef63395e1ecd80df9a2044c145980 | t s f u f 100 0 search_path="" | jsonb | p_conversa p_conexao (padroes: 0) | f f t',
       '17557873324f0245ffe0e0391a2cdf5a | t s f u f 100 0 search_path="" | jsonb | p_conversa p_conexao (padroes: 0) | f f t'),
      ('nina_mover_etapa(uuid, uuid)',
       'c0846217fef4844adc57bff6286c2b65 | t v f u f 100 0 search_path="" | void | p_rodada p_etapa (padroes: 0) | f f t',
       '30a5fe3d328310c9ffcb1abec196f134 | t v f u f 100 0 search_path="" | void | p_rodada p_etapa (padroes: 0) | f f t'),
      ('nina_atualizar_contato(uuid, jsonb)',
       'de6bdb4b628879b0b27d8801e3b8062c | t v f u f 100 0 search_path="" | void | p_rodada p_campos (padroes: 0) | f f t',
       'd35cf5c28c6d6011b44a1e730689ffa3 | t v f u f 100 0 search_path="" | void | p_rodada p_campos (padroes: 0) | f f t'),
      ('ids_normalizados(jsonb)',
       'f99f82fb4d368156f063f6a62e223673 | t i f u f 100 0 search_path="" | jsonb | p_ids (padroes: 0) | f f f',
       null),
      ('contato_por_ids(uuid, jsonb, text)',
       '8229d7b1bbe1ecdd8efb5dfe6148cdd4 | t v f u f 100 0 search_path="" | uuid | p_conexao p_ids p_nome_whatsapp (padroes: 0) | f f f',
       null),
      ('telefone_canonico(text)',
       'ad9d9f3f1849837c5c47d4435e671122 | f i f u f 100 0 search_path="" | text | p_numero (padroes: 0) | f f f',
       null),
      ('numero_chave(text)',
       '311fc6117eca074ae79143a82e02ce67 | f i f u f 100 0 search_path="" | text | p_numero (padroes: 0) | f t t',
       null),
      ('numero_teste_do_contato(uuid)',
       '7921610b59b86eb71afbae25b91b3621 | t s f u f 100 0 search_path="" | uuid | p_contato (padroes: 0) | f f f',
       null),
      ('contato_travar_ids(uuid, jsonb)',
       null,
       '5ada94d09c346c8ee145ca58c4e937c3 | t v f u f 100 0 search_path="" | void | p_conexao p_ids (padroes: 0) | f f f'),
      ('numero_unico_dos_ids(jsonb)',
       null,
       '2df414b8559c8a19088b887f861be6ff | t i f u f 100 0 search_path="" | text | p_ids (padroes: 0) | f f f'),
      ('contato_do_whatsapp_achar(jsonb)',
       null,
       '9ce4bd320c98005fdbb86c788892974a | t s f u f 100 0 search_path="" | uuid | p_ids (padroes: 0) | f f f'),
      ('contato_do_whatsapp_ficha(jsonb)',
       null,
       '0863a7e2ab868aad7bd3266feb6f74ee | t v f u f 100 0 search_path="" | uuid | p_ids (padroes: 0) | f f f'),
      ('contato_do_whatsapp(uuid, jsonb, text, uuid)',
       null,
       'bba67b5d3679c9817f48df5b5b74233a | t v f u f 100 0 search_path="" | uuid | p_conexao p_ids p_nome_whatsapp p_ficha (padroes: 0) | f f f'),
      ('registrar_entrada_na_ficha(uuid, jsonb, text, jsonb, uuid, boolean)',
       null,
       '128aeee71e9df034510ba29d528079c1 | t v f u f 100 1000 search_path="" | TABLE(mensagem_id uuid, conversa_id uuid, nova boolean) | p_conexao p_ids p_nome_whatsapp p_msg p_ficha p_decidida (padroes: 0) | f f f'),
      ('ligacao_saida_numero(uuid, text)',
       null,
       '59f6c6da4465e8c8f11c7b998bcc2a32 | t v f u f 100 0 search_path="" | boolean | p_ligacao p_telefone (padroes: 0) | f f t')
    ) e(nome, partida, envio)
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
   where c.achado is distinct from e.partida
     and c.achado is distinct from e.envio;
  if exists (select 1 from information_schema.columns c
              where c.table_schema = 'public' and c.table_name = 'mensagens'
                and c.column_name = 'numero_remetente'
                and (c.data_type <> 'text' or c.is_nullable <> 'YES' or c.column_default is not null)) then
    raise exception using message = 'coluna_mudou_antes_da_ficha_whatsapp',
      hint = 'A coluna mensagens.numero_remetente ja existe e nao e text, nula e sem padrao. Nada foi aplicado.';
  end if;

  if v_deriva is not null then
    raise exception using message = 'funcao_mudou_antes_da_ficha_whatsapp',
      hint = 'Estas funcoes nao estao com o texto de partida nem com o deste envio (md5 do texto | atributos | resultado | nomes dos argumentos e quantos tem padrao | execute de anon, authenticated e service_role): '
             || v_deriva || '. Refaca este arquivo a partir do texto mais recente de cada uma na base (CLAUDE.md, item 12). Nada foi aplicado.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- A coluna do autor da fala (9a revisao do Sol no PR #75): mensagens.numero_remetente, o numero de
-- quem mandou a fala do lead pelo WhatsApp, gravado pela registrar_entrada (a mensagem e a bolha da
-- ligacao pelo WhatsApp): a forma canonica (telefone_canonico) quando todos os telefones do evento
-- tem a mesma; '' quando o evento nao tem um numero so (sem telefone, so com o BSUID ou o LID, com
-- dois numeros, ou com um sem forma canonica); na bolha da ligacao de saida pelo WhatsApp, o numero
-- discado, gravado pela ligacao_saida_numero (10a revisao); nulo na mensagem gravada antes deste
-- envio, na da equipe e na de outro caminho. A janela da Meta (telefone_janela_vale e
-- telefone_janela_prova) conta so a fala do proprio numero e a ligacao atendida por ele; a de '' nao
-- prova nenhum, e a nula conta como antes deste envio. So acrescenta (nulo, sem padrao, sem indice)
-- e pode rodar duas vezes.
-- ---------------------------------------------------------------------
alter table public.mensagens add column if not exists numero_remetente text;

-- ---------------------------------------------------------------------
-- contato_travar_ids: as travas dos ids de uma mensagem, ate o fim da transacao, antes de decidir a
-- ficha (P1 da revisao do Sol no PR #75). Antes de todas, a linha da conexao da mensagem, por for key
-- share (P1 da 2a revisao): a exclusao da conexao espera esta transacao, que ainda vai mudar os
-- identificadores dela e gravar a mensagem nela, e nunca fica no meio, com a conexao travada,
-- esperando um identificador que esta transacao ja mudou. Ela nao espera ninguem que tenha so
-- mudado o estado da conexao (ativa, status, segredos, parametros: nada disso muda a chave). Com a
-- conexao ja apagada, segue: a gravacao com ela falha depois, como antes. Depois, a do numero
-- ('nina_telefone_numero:' + a forma canonica, a mesma da entrada por telefone, da reserva da saida
-- e da oposicao, base 0082) de cada
-- telefone dos ids que tem forma canonica; depois a de cada id, de todos os tipos ('nina_contato_id:'
-- + tipo + ':' + valor: o LID, o BSUID, a conversa da Zernio e o proprio telefone, inclusive o de
-- fora do Brasil, que nao tem forma canonica). Cada grupo sem repetir e em ordem, e os numeros antes
-- dos ids: quem pega so parte delas (a entrada por telefone pega so a do numero) segue a mesma ordem,
-- e ninguem espera em cruz. Pegar de novo na mesma transacao nao espera. Interna.
-- ---------------------------------------------------------------------
create or replace function public.contato_travar_ids(p_conexao uuid, p_ids jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids   jsonb := public.ids_normalizados(p_ids);
  v_chave text;
begin
  if p_conexao is not null then
    perform 1 from public.conexoes cx where cx.id = p_conexao for key share;
  end if;
  for v_chave in
    select distinct public.telefone_canonico(i.valor)
      from jsonb_to_recordset(v_ids) as i(tipo text, valor text, prio int)
     where i.tipo = 'telefone' and public.telefone_canonico(i.valor) is not null
     order by 1
  loop
    perform pg_advisory_xact_lock(hashtextextended('nina_telefone_numero:' || v_chave, 0));
  end loop;
  for v_chave in
    select distinct i.tipo || ':' || i.valor
      from jsonb_to_recordset(v_ids) as i(tipo text, valor text, prio int)
     order by 1
  loop
    perform pg_advisory_xact_lock(hashtextextended('nina_contato_id:' || v_chave, 0));
  end loop;
end;
$$;
revoke execute on function public.contato_travar_ids(uuid, jsonb) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- numero_unico_dos_ids: so le. O numero de um evento do WhatsApp: a forma canonica (telefone_canonico,
-- base 0082) dos telefones dos ids, quando todos tem a mesma (as duas formas do mesmo numero, com e
-- sem o 9, contam como um); '' quando nao ha um numero so (nenhum telefone, dois numeros, ou um
-- telefone sem forma canonica, como o de fora do Brasil). A mesma regra decide se o evento pode
-- adotar a ficha da linha (contato_do_whatsapp_achar) e o autor da fala (mensagens.numero_remetente).
-- Interna.
-- ---------------------------------------------------------------------
create or replace function public.numero_unico_dos_ids(p_ids jsonb)
returns text
language sql
immutable
security definer
set search_path = ''
as $$
  select case when count(*) > 0
                   and bool_and(public.telefone_canonico(i.valor) is not null)
                   and count(distinct public.telefone_canonico(i.valor)) = 1
              then min(public.telefone_canonico(i.valor))
              else ''
         end
    from jsonb_to_recordset(public.ids_normalizados(p_ids)) as i(tipo text, valor text, prio int)
   where i.tipo = 'telefone';
$$;
revoke execute on function public.numero_unico_dos_ids(jsonb) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- contato_do_whatsapp_achar: so le. A ficha da linha de telefone que a mensagem do WhatsApp sem
-- nenhum id exato adota, ou nulo (a ficha nova, como na main). So quando as tres valem (9a revisao do
-- Sol no PR #75):
-- 1. o evento tem um numero so (numero_unico_dos_ids): todos os telefones dele com a mesma forma
--    canonica. Com dois numeros (a Zernio manda o telefone e o participante), ou com um sem forma,
--    nao adota;
-- 2. ha uma ficha so com um identificador 'telefone' dessa forma canonica. A numero_chave so acha os
--    candidatos, pelo indice contato_identificadores_chave_telefone (base 0080); quem decide e a forma
--    canonica, que separa o fixo do celular de mesmos 8 digitos. Duas ou mais: nao adota (nao junta
--    ninguem);
-- 3. essa ficha nao tem identidade do WhatsApp: so identificadores de telefone, todos dessa forma
--    canonica e nenhum com conexao (a ficha que so a linha de telefone criou). A ficha que ja tem um
--    identificador de uma conexao, um BSUID, um LID, a conversa da Zernio ou um telefone de outro
--    numero continua so do exato, como na main.
-- Nulo tambem quando algum id do evento existe exato (quem decide e o exato). Interna.
-- ---------------------------------------------------------------------
create or replace function public.contato_do_whatsapp_achar(p_ids jsonb)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_ids    jsonb := public.ids_normalizados(p_ids);
  v_num    text := public.numero_unico_dos_ids(p_ids);
  v_fichas uuid[];
begin
  if v_num = '' then
    return null;
  end if;
  if exists (select 1
               from jsonb_to_recordset(v_ids) as i(tipo text, valor text, prio int)
               join public.contato_identificadores ci
                 on ci.tipo = i.tipo::public.identificador_tipo and ci.valor = i.valor) then
    return null;
  end if;
  select array_agg(distinct ci.contato_id) into v_fichas
    from public.contato_identificadores ci
   where ci.tipo = 'telefone'
     and public.numero_chave(ci.valor) = public.numero_chave(v_num)
     and public.telefone_canonico(ci.valor) = v_num;
  if coalesce(array_length(v_fichas, 1), 0) <> 1 then
    return null;
  end if;
  -- so a ficha da linha de telefone: nenhuma identidade do WhatsApp e um numero so
  if exists (select 1
               from public.contato_identificadores o
              where o.contato_id = v_fichas[1]
                and (o.tipo <> 'telefone'
                     or o.conexao_id is not null
                     or public.telefone_canonico(o.valor) is distinct from v_num)) then
    return null;
  end if;
  return v_fichas[1];
end;
$$;
revoke execute on function public.contato_do_whatsapp_achar(jsonb) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- contato_do_whatsapp_ficha: a decisao da ficha da mensagem do WhatsApp, travada pela chave (for key
-- share) ate o fim da transacao, ou nulo (a ficha nova). Quem chama ja tem as travas dos ids
-- (contato_travar_ids) e chama esta uma vez: a mesma decisao serve a tudo o que vem depois na mesma
-- transacao (o modo teste, o limite por contato e a gravacao da ligacao pelo WhatsApp; 9a revisao do
-- Sol no PR #75). A ficha do id exato, pela prioridade e, no empate (dois ids da mensagem em fichas
-- diferentes, com a mesma prioridade), a de menor id (P2 da 4a revisao); sem nenhum id exato, a ficha
-- da linha de telefone que o evento adota (contato_do_whatsapp_achar), ou nulo. A trava pela chave:
-- a exclusao do contato pela tela (que trava o contato e apaga em cascata os identificadores, a
-- conversa e as ligacoes) espera esta transacao inteira. Se a ficha foi apagada enquanto esta
-- esperava a trava, decide de novo, com o que ficou: outra ficha, ou nulo, sem erro. A repeticao
-- termina: com as travas dos ids e do numero, ninguem grava estes ids nem cria outra candidata, e
-- cada volta e uma ficha a menos. A ficha adotada nao muda de situacao enquanto isso: quem acrescenta
-- um identificador a ela passa pela trava do numero (os identificadores dela sao todos telefones
-- desse numero). Interna.
-- ---------------------------------------------------------------------
create or replace function public.contato_do_whatsapp_ficha(p_ids jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids     jsonb := public.ids_normalizados(p_ids);
  v_contato uuid;
begin
  loop
    select ci.contato_id into v_contato
      from public.contato_identificadores ci
      join jsonb_to_recordset(v_ids) as i(tipo text, valor text, prio int)
        on ci.tipo = i.tipo::public.identificador_tipo and ci.valor = i.valor
     order by i.prio, ci.contato_id
     limit 1;
    if v_contato is null then
      v_contato := public.contato_do_whatsapp_achar(v_ids);
      if v_contato is null then
        return null;
      end if;
    end if;
    perform 1 from public.contatos c where c.id = v_contato for key share;
    if found then
      return v_contato;
    end if;
  end loop;
end;
$$;
revoke execute on function public.contato_do_whatsapp_ficha(jsonb) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- contato_do_whatsapp: grava os ids da mensagem do WhatsApp na ficha decidida (p_ficha, da
-- contato_do_whatsapp_ficha, travada pela chave na mesma transacao) e devolve o contato. Sem ficha
-- (nulo), a ficha nova, pela contato_por_ids (base 0002, sem mudanca): com as travas dos ids, ninguem
-- grava estes ids enquanto isso, e ela cria a ficha. Com a ficha, so acrescenta, como a
-- contato_por_ids faz com a ficha que acha: os ids da mensagem que ainda nao existem, com a conexao
-- da mensagem (id de outra ficha fica onde esta), o nome do WhatsApp e o telefone da ficha vazio.
-- Nenhum identificador que ja existe muda, nem a conexao dele (9a revisao do Sol no PR #75). Quem
-- chama ja tem as travas dos ids (contato_travar_ids). Interna.
-- ---------------------------------------------------------------------
create or replace function public.contato_do_whatsapp(p_conexao uuid, p_ids jsonb, p_nome_whatsapp text, p_ficha uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids  jsonb := public.ids_normalizados(p_ids);
  v_nome text := nullif(btrim(coalesce(p_nome_whatsapp, '')), '');
  v_tel  text;
begin
  if p_ficha is null then
    return public.contato_por_ids(p_conexao, p_ids, p_nome_whatsapp);
  end if;

  insert into public.contato_identificadores (contato_id, tipo, valor, conexao_id)
  select p_ficha, i.tipo::public.identificador_tipo, i.valor, p_conexao
    from jsonb_to_recordset(v_ids) as i(tipo text, valor text, prio int)
   order by i.prio, i.valor
  on conflict (tipo, valor) do nothing;

  -- telefone na ficha so se o identificador de telefone e deste contato
  select i.valor into v_tel
    from jsonb_to_recordset(v_ids) as i(tipo text, valor text, prio int)
   where i.tipo = 'telefone'
   order by i.valor
   limit 1;
  if v_tel is not null and not exists (
       select 1 from public.contato_identificadores ci
        where ci.tipo = 'telefone' and ci.valor = v_tel and ci.contato_id = p_ficha) then
    v_tel := null;
  end if;

  update public.contatos c
     set nome_whatsapp = coalesce(v_nome, c.nome_whatsapp),
         telefone      = coalesce(c.telefone, v_tel),
         atualizado_em = now()
   where c.id = p_ficha
     and ((v_nome is not null and c.nome_whatsapp is distinct from v_nome)
          or (c.telefone is null and v_tel is not null));
  return p_ficha;
end;
$$;
revoke execute on function public.contato_do_whatsapp(uuid, jsonb, text, uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- registrar_entrada_na_ficha: o corpo da registrar_entrada (base 0071), com a decisao da ficha vinda
-- de quem chama ou feita aqui. p_decidida false (a registrar_entrada): com as travas dos ids, a
-- decisao aqui (contato_do_whatsapp_ficha). p_decidida true (as duas ligacao_iniciar): a ficha que a
-- ligacao ja decidiu e travou pela chave na mesma transacao, a mesma do modo teste e do limite por
-- contato, tambem quando a decisao foi a ficha nova (p_ficha nulo; 9a revisao do Sol no PR #75).
-- Sem isso, a gravacao decidia de novo, e a exclusao de uma conexao no meio (que tira a conexao dos
-- identificadores pela chave estrangeira) podia tornar adotavel a ficha que a primeira decisao
-- recusou, ja no limite. O resto e o texto da base 0071, com o que muda marcado "novo (ficha sem o
-- 9)": as travas dos ids e a mensagem conferida de novo antes da decisao (a reentrega que chegou com
-- a original ainda no meio esperou as travas, ve a original gravada e segue como reentrega, sem
-- mexer nos identificadores: P2 da 2a revisao), a ficha pela contato_do_whatsapp e o autor da fala
-- (numero_remetente). A edicao e o apagamento de uma mensagem ja gravada ficam como na base (6a
-- revisao). Interna.
-- ---------------------------------------------------------------------
create or replace function public.registrar_entrada_na_ficha(
  p_conexao uuid, p_ids jsonb, p_nome_whatsapp text, p_msg jsonb, p_ficha uuid, p_decidida boolean)
returns table (mensagem_id uuid, conversa_id uuid, nova boolean)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_id_ext  text := nullif(btrim(coalesce(p_msg ->> 'id_externo', '')), '');
  v_momento timestamptz;
  v_ref     text := nullif(btrim(coalesce(p_msg ->> 'midia_ref_externa', '')), '');
  v_cita    text := nullif(btrim(coalesce(p_msg ->> 'responde_a_id_externo', '')), '');
  v_resp    uuid;
  v_contato uuid;
  v_conv    uuid;
  v_msg     uuid;
begin
  -- novo (modo teste): a trava compartilhada do modo teste, antes de qualquer linha (a troca de
  -- estado, com a exclusiva, espera esta transacao terminar, e esta espera a troca)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  if v_id_ext is null or nullif(p_msg ->> 'tipo', '') is null or nullif(p_msg ->> 'momento', '') is null then
    raise exception using message = 'mensagem_invalida', errcode = 'P0001';
  end if;
  v_momento := (p_msg ->> 'momento')::timestamptz;

  -- ja existe (reentrega do webhook, edicao ou apagamento)
  select m.id, m.conversa_id into v_msg, v_conv
  from public.mensagens m
  where m.conexao_id = p_conexao and m.id_externo = v_id_ext;

  if v_msg is null then
    -- Apagamento de mensagem que nunca foi gravada (enviada antes da conexao, ou a
    -- original ainda em nova tentativa): nao cria contato, conversa nem mensagem
    -- (nao arma a Nina nem conta lead novo).
    if coalesce((p_msg ->> 'apagada')::boolean, false) then
      return query select null::uuid, null::uuid, false;
      return;
    end if;

    -- novo (ficha sem o 9): a conexao e as travas dos ids (contato_travar_ids) e, com elas, a
    -- mensagem de novo: a reentrega que chegou com a original ainda no meio esperou as travas e
    -- agora a ve gravada. Ela segue como a reentrega (abaixo), sem mexer nos identificadores
    perform public.contato_travar_ids(p_conexao, p_ids);
    select m.id, m.conversa_id into v_msg, v_conv
    from public.mensagens m
    where m.conexao_id = p_conexao and m.id_externo = v_id_ext;
  end if;

  if v_msg is null then
    -- novo (ficha sem o 9): a decisao da ficha, uma so (a de quem chama, ou aqui, com as travas): o
    -- exato; sem ele, a ficha da linha de telefone que o evento adota; senao, a ficha nova. A
    -- contato_do_whatsapp so acrescenta os ids que faltam
    if not coalesce(p_decidida, false) then
      v_contato := public.contato_do_whatsapp_ficha(p_ids);
    else
      v_contato := p_ficha;
    end if;
    v_contato := public.contato_do_whatsapp(p_conexao, p_ids, p_nome_whatsapp, v_contato);
    -- Trava o contato antes da conversa (o gatilho do insert trava a conversa), na
    -- mesma ordem para todas as chamadas: duas entradas ao mesmo tempo nao se travam.
    -- novo (travas da conversa): no key update. Esta trava so serializa as entradas do mesmo
    -- contato; com for update, a mensagem da equipe na mesma conversa (que segura a conversa e
    -- confere de novo a chave estrangeira do contato ao atualizar a conversa duas vezes) esperava
    -- esta entrada, que esperava a conversa (deadlock).
    perform 1 from public.contatos c where c.id = v_contato for no key update;
    v_conv := public.conversa_do_contato(v_contato, p_conexao);

    update public.conversas c
       set conexao_id = p_conexao
     where c.id = v_conv and c.conexao_id is distinct from p_conexao;

    -- novo: a citacao, pela mesma conexao
    if v_cita is not null then
      select m.id into v_resp
      from public.mensagens m
      where m.conexao_id = p_conexao and m.id_externo = v_cita;
    end if;

    -- novo (ficha sem o 9): o autor da fala (numero_remetente: o numero unico dos telefones do
    -- evento, ou '' sem um numero so)
    insert into public.mensagens (
      conversa_id, conexao_id, direcao, origem, tipo, texto, status,
      midia_ref_externa, midia_mime, midia_nome, midia_tamanho, midia_status,
      id_externo, id_gateway, momento, evento_id, editada, responde_a_id, numero_remetente)
    values (
      v_conv, p_conexao, 'entrada', 'lead', public.tipo_de_mensagem(p_msg ->> 'tipo'),
      p_msg ->> 'texto', 'recebida',
      v_ref, p_msg ->> 'midia_mime', p_msg ->> 'midia_nome',
      (nullif(p_msg ->> 'midia_tamanho', ''))::bigint,
      case when v_ref is not null then 'pendente'::public.midia_status end,
      v_id_ext, nullif(p_msg ->> 'id_gateway', ''), v_momento,
      (nullif(p_msg ->> 'evento_id', ''))::bigint,
      -- edicao que chega antes da original ja entra marcada como editada
      coalesce((p_msg ->> 'editada')::boolean, false),
      v_resp, public.numero_unico_dos_ids(p_ids))
    on conflict (conexao_id, id_externo) where id_externo is not null do nothing
    returning id into v_msg;

    if v_msg is not null then
      update public.contatos c
         set primeira_mensagem_em = v_momento
       where c.id = v_contato
         and (c.primeira_mensagem_em is null or c.primeira_mensagem_em > v_momento);

      return query select v_msg, v_conv, true;
      return;
    end if;

    -- outra chamada gravou o mesmo id agora ha pouco
    select m.id, m.conversa_id into v_msg, v_conv
    from public.mensagens m
    where m.conexao_id = p_conexao and m.id_externo = v_id_ext;
  end if;

  if coalesce((p_msg ->> 'editada')::boolean, false) then
    update public.mensagens m
       set texto = p_msg ->> 'texto', editada = true
     where m.id = v_msg;
  end if;
  if coalesce((p_msg ->> 'apagada')::boolean, false) then
    update public.mensagens m
       set apagada_em = coalesce(m.apagada_em, now())
     where m.id = v_msg;
  end if;

  return query select v_msg, v_conv, false;
end;
$$;
revoke execute on function public.registrar_entrada_na_ficha(uuid, jsonb, text, jsonb, uuid, boolean) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- registrar_entrada (base 0071, a mensagem do lead): o corpo passa para a registrar_entrada_na_ficha,
-- que decide a ficha com as travas dos ids (p_decidida false). A mesma assinatura, os mesmos
-- atributos e os mesmos grants.
-- ---------------------------------------------------------------------
create or replace function public.registrar_entrada(
  p_conexao uuid, p_ids jsonb, p_nome_whatsapp text, p_msg jsonb)
returns table (mensagem_id uuid, conversa_id uuid, nova boolean)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
    select r.mensagem_id, r.conversa_id, r.nova
      from public.registrar_entrada_na_ficha(p_conexao, p_ids, p_nome_whatsapp, p_msg, null, false) r;
end;
$$;
revoke execute on function public.registrar_entrada(uuid, jsonb, text, jsonb) from public, anon, authenticated;
grant execute on function public.registrar_entrada(uuid, jsonb, text, jsonb) to service_role;

-- ---------------------------------------------------------------------
-- registrar_saida_celular (base 0069): a mensagem que a equipe manda pelo celular, que tambem cria a
-- ficha de quem ainda nao escreveu. A mesma decisao da registrar_entrada (o exato; sem ele, a ficha da
-- linha de telefone que o evento adota; senao, a ficha nova) e a mesma gravacao, que so acrescenta:
-- a mensagem para quem so ligou entra na ficha da ligacao, e a resposta do lead, com o mesmo
-- telefone, acha a mesma ficha pelo exato. Antes da decisao, a conexao e as travas dos ids e, com
-- elas, a mensagem conferida de novo, como na registrar_entrada (P2 da 2a revisao do Sol no PR #75).
-- O eco do nosso envio so casa uma bolha desta conexao (9a revisao): a busca pelo texto, na conversa
-- da ficha, podia casar a bolha de outra conexao, que guarda o id de outro gateway.
-- ---------------------------------------------------------------------
create or replace function public.registrar_saida_celular(p_conexao uuid, p_ids jsonb, p_msg jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id_ext  text := nullif(btrim(coalesce(p_msg ->> 'id_externo', '')), '');
  v_gw      text := nullif(btrim(coalesce(p_msg ->> 'id_gateway', '')), '');
  v_ref     text := nullif(btrim(coalesce(p_msg ->> 'midia_ref_externa', '')), '');
  v_texto   text := public.texto_normalizado(p_msg ->> 'texto');
  v_tipo    public.mensagem_tipo := public.tipo_de_mensagem(p_msg ->> 'tipo');
  v_cita    text := nullif(btrim(coalesce(p_msg ->> 'responde_a_id_externo', '')), '');
  v_resp    uuid;
  v_momento timestamptz;
  v_contato uuid;
  v_conv    uuid;
  v_msg     uuid;
begin
  -- novo (modo teste): a trava compartilhada do modo teste, antes de qualquer linha (a troca de
  -- estado, com a exclusiva, espera esta transacao terminar, e esta espera a troca)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  if v_id_ext is null or nullif(p_msg ->> 'tipo', '') is null or nullif(p_msg ->> 'momento', '') is null then
    raise exception using message = 'mensagem_invalida', errcode = 'P0001';
  end if;
  v_momento := (p_msg ->> 'momento')::timestamptz;

  select m.id into v_msg
  from public.mensagens m
  where m.conexao_id = p_conexao and m.id_externo = v_id_ext;
  if v_msg is not null then
    return v_msg;
  end if;

  -- conhecida pelo id do gateway (o envio devolveu so esse id)
  if v_gw is not null then
    select m.id into v_msg
    from public.mensagens m
    where m.conexao_id = p_conexao and m.direcao = 'saida' and m.id_gateway = v_gw
    order by m.criado_em desc, m.id
    limit 1
    for update;
    if v_msg is not null then
      update public.mensagens m
         set id_externo = v_id_ext
       where m.id = v_msg and m.id_externo is null;
      return v_msg;
    end if;
  end if;

  -- novo (ficha sem o 9): a conexao e as travas dos ids (contato_travar_ids) e, com elas, a
  -- mensagem de novo: a reentrega que chegou com a original ainda no meio esperou as travas e agora
  -- a ve gravada, e devolve a mesma, sem mexer nos identificadores
  perform public.contato_travar_ids(p_conexao, p_ids);
  select m.id into v_msg
  from public.mensagens m
  where m.conexao_id = p_conexao and m.id_externo = v_id_ext;
  if v_msg is not null then
    return v_msg;
  end if;

  -- novo (ficha sem o 9): com as travas dos ids, a decisao, uma so: o exato; sem ele, a ficha da
  -- linha de telefone que o evento adota; senao, a ficha nova. A contato_do_whatsapp so acrescenta
  -- os ids que faltam
  v_contato := public.contato_do_whatsapp(p_conexao, p_ids, null, public.contato_do_whatsapp_ficha(p_ids));
  v_conv := public.conversa_do_contato(v_contato, p_conexao);

  -- eco do nosso envio
  select m.id into v_msg
  from public.mensagens m
  where m.conversa_id = v_conv
    -- novo (ficha sem o 9): so a bolha desta conexao
    and m.conexao_id = p_conexao
    and m.direcao = 'saida'
    and m.origem in ('nina', 'humano_tela')
    and m.status in ('enviando', 'enviada')
    and m.id_externo is null
    and public.texto_normalizado(m.texto) is not distinct from v_texto
    and (v_texto is not null
         or (m.tipo = v_tipo
             and (nullif(p_msg ->> 'midia_nome', '') is null or m.midia_nome = p_msg ->> 'midia_nome')
             and (nullif(p_msg ->> 'midia_mime', '') is null or m.midia_mime = p_msg ->> 'midia_mime')))
    and coalesce(m.status_em, m.criado_em) > now() - interval '60 seconds'
  order by m.criado_em, m.ordem nulls last, m.id
  limit 1
  for update;

  if v_msg is not null then
    update public.mensagens m
       set id_externo = v_id_ext,
           id_gateway = coalesce(m.id_gateway, nullif(p_msg ->> 'id_gateway', ''))
     where m.id = v_msg;
    return v_msg;
  end if;

  -- novo: a citacao, pela mesma conexao
  if v_cita is not null then
    select m.id into v_resp
    from public.mensagens m
    where m.conexao_id = p_conexao and m.id_externo = v_cita;
  end if;

  insert into public.mensagens (
    conversa_id, conexao_id, direcao, origem, tipo, texto, status, status_em,
    midia_ref_externa, midia_mime, midia_nome, midia_tamanho, midia_status,
    id_externo, id_gateway, momento, evento_id, responde_a_id)
  values (
    v_conv, p_conexao, 'saida', 'humano_celular', v_tipo,
    p_msg ->> 'texto', 'enviada', v_momento,
    v_ref, p_msg ->> 'midia_mime', p_msg ->> 'midia_nome',
    (nullif(p_msg ->> 'midia_tamanho', ''))::bigint,
    case when v_ref is not null then 'pendente'::public.midia_status end,
    v_id_ext, v_gw, v_momento,
    (nullif(p_msg ->> 'evento_id', ''))::bigint,
    v_resp)
  on conflict (conexao_id, id_externo) where id_externo is not null do nothing
  returning id into v_msg;

  if v_msg is null then
    select m.id into v_msg
    from public.mensagens m
    where m.conexao_id = p_conexao and m.id_externo = v_id_ext;
  end if;
  return v_msg;
end;
$$;
revoke execute on function public.registrar_saida_celular(uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.registrar_saida_celular(uuid, jsonb, jsonb) to service_role;

-- ---------------------------------------------------------------------
-- ligacao_iniciar, a de 8 argumentos (base 0068): o inicio da ligacao pelo WhatsApp. Uma decisao so
-- da ficha (9a revisao do Sol no PR #75): com a conexao e as travas dos ids (antes da do contato e da
-- conta, a ordem da secao 7.0 da docs/spec-telefonia.md), a contato_do_whatsapp_ficha decide uma vez
-- (o exato; sem ele, a ficha da linha de telefone que o evento adota; senao, a ficha nova) e trava a
-- ficha pela chave ate o fim. A mesma decisao serve ao modo teste (a regra da nina_atende_ids, com o
-- dono = a ficha decidida: antes, a nina_atende_ids buscava o dono de novo, sem a adocao e com outro
-- desempate), ao limite por contato e a gravacao (registrar_entrada_na_ficha com a decisao, tambem
-- quando ela e a ficha nova).
-- ---------------------------------------------------------------------
create or replace function public.ligacao_iniciar(
  p_conexao uuid,
  p_ids jsonb,
  p_nome_whatsapp text,
  p_id_externo text,
  p_agente uuid,
  p_direcao public.ligacao_direcao,
  p_momento timestamptz,
  p_conferir_conta boolean)
returns table (ligacao_id uuid, conversa_id uuid, permitida boolean, motivo text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_ext     text := nullif(btrim(coalesce(p_id_externo, '')), '');
  v_lig     public.ligacoes%rowtype;
  v_limite  integer;
  v_contato uuid;
  v_qtd     integer;
  v_msg     uuid;
  v_conv    uuid;
  v_simult  integer;
  v_dia     integer;
begin
  -- novo (modo teste): a trava compartilhada do modo teste, antes de qualquer linha (a troca de
  -- estado, com a exclusiva, espera esta transacao terminar, e esta espera a troca)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  if v_ext is null or p_momento is null or p_conexao is null then
    raise exception using message = 'ligacao_invalida', errcode = 'P0001';
  end if;
  if p_direcao is distinct from 'entrada'::public.ligacao_direcao then
    raise exception using message = 'direcao_nao_suportada', errcode = 'P0001';
  end if;

  select l.* into v_lig from public.ligacoes l where l.id_externo = v_ext;
  if found then
    return query select v_lig.id, v_lig.conversa_id, true, null::text;
    return;
  end if;

  -- novo (ficha sem o 9): a conexao (for key share) e as travas dos ids (o numero de cada telefone
  -- com forma canonica e cada id), antes da do contato e da conta (a ordem da secao 7.0 da
  -- docs/spec-telefonia.md). A gravacao, depois, pega as mesmas, que ja sao desta transacao; a
  -- entrada por telefone e a mensagem do mesmo numero esperam esta ligacao, ou esta espera a delas
  perform public.contato_travar_ids(p_conexao, p_ids);

  -- novo (ficha sem o 9): a decisao da ficha, uma so, travada pela chave ate o fim (a exclusao dela
  -- espera esta transacao): o modo teste, o limite por contato e a gravacao usam esta
  v_contato := public.contato_do_whatsapp_ficha(coalesce(p_ids, '[]'::jsonb));

  -- novo (modo teste): ligado, quem liga fora do teste nao e atendido (nada e gravado). A regra da
  -- nina_atende_ids, com o dono = a ficha decidida (nulo = a ficha nova): o numero da ficha na lista,
  -- ou um telefone da ligacao na lista que nao e de outra ficha
  if coalesce((select cf.modo_teste from public.configuracao cf where cf.id = 1), false)
     and public.numero_teste_do_contato(v_contato) is null
     and not exists (
       select 1
         from jsonb_to_recordset(public.ids_normalizados(p_ids)) as i(tipo text, valor text, prio int)
         join public.numeros_teste nt on nt.chave = public.numero_chave(i.valor)
        where i.tipo = 'telefone'
          and not exists (select 1 from public.contato_identificadores ci
                           where ci.tipo = 'telefone' and ci.valor = i.valor
                             and ci.contato_id is distinct from v_contato)) then
    return query select null::uuid, null::uuid, false, 'fora_do_teste'::text;
    return;
  end if;

  -- o limite por contato, so para quem ja e contato (sem criar ninguem), na ficha decidida
  if v_contato is not null then
    -- uma ligacao por vez por contato ate o fim desta transacao: duas que chegam juntas nao
    -- passam as duas pelo limite
    perform pg_advisory_xact_lock(hashtextextended('nina_ligacao_contato:' || v_contato::text, 0));
    -- outra chamada gravou esta mesma ligacao enquanto esperava a trava
    select l.* into v_lig from public.ligacoes l where l.id_externo = v_ext;
    if found then
      return query select v_lig.id, v_lig.conversa_id, true, null::text;
      return;
    end if;
    select cf.ligacoes_por_contato into v_limite from public.configuracao cf where cf.id = 1;
    -- so as que foram atendidas e as que estao em curso contam: quem so teve falhas pode tentar
    -- de novo. As duas direcoes contam (a ligacao de saida soma no mesmo limite)
    select count(*) into v_qtd
      from public.ligacoes l
      join public.conversas c on c.id = l.conversa_id
     where c.contato_id = v_contato
       and l.status <> 'nao_completada'
       and l.iniciada_em > p_momento - interval '24 hours';
    if v_qtd >= coalesce(v_limite, 10) then
      return query select null::uuid, null::uuid, false, 'limite_por_contato'::text;
      return;
    end if;
  end if;

  -- os limites da conta, nas duas direcoes e de todos os agentes (cada agente na ElevenLabs so conta
  -- as dele): so no inicio da ligacao (o pos-chamada que grava uma ligacao que ja aconteceu nao e
  -- recusado). A mesma trava da saida, depois da do contato (Sol, PR #26)
  if coalesce(p_conferir_conta, false) then
    perform pg_advisory_xact_lock(hashtextextended('nina_ligacao_conta', 0));
    select l.* into v_lig from public.ligacoes l where l.id_externo = v_ext;
    if found then
      return query select v_lig.id, v_lig.conversa_id, true, null::text;
      return;
    end if;
    select cf.ligacoes_simultaneas, cf.ligacoes_por_dia into v_simult, v_dia
      from public.configuracao cf where cf.id = 1;
    select count(*) into v_qtd
      from public.ligacoes l
     where l.status = 'em_andamento'
       and l.iniciada_em > now() - interval '32 minutes';
    if v_simult is not null and v_qtd >= v_simult then
      return query select null::uuid, null::uuid, false, 'limite_simultaneas'::text;
      return;
    end if;
    select count(*) into v_qtd
      from public.ligacoes l
     where l.status <> 'nao_completada'
       and l.iniciada_em >= ((p_momento at time zone 'America/Sao_Paulo')::date)::timestamp
                            at time zone 'America/Sao_Paulo';
    if v_dia is not null and v_qtd >= v_dia then
      return query select null::uuid, null::uuid, false, 'limite_por_dia'::text;
      return;
    end if;
  end if;

  select r.mensagem_id, r.conversa_id into v_msg, v_conv
    -- novo (ficha sem o 9): a gravacao na ficha decidida acima (nulo = a ficha nova), sem decidir de
    -- novo
    from public.registrar_entrada_na_ficha(
      p_conexao, coalesce(p_ids, '[]'::jsonb), coalesce(p_nome_whatsapp, ''),
      jsonb_build_object(
        'id_externo', 'ligacao:' || v_ext,
        'tipo', 'ligacao',
        'texto', public.rotulo_da_ligacao('em_andamento', null),
        'momento', p_momento),
      v_contato, true) r;
  if v_conv is null then
    raise exception using message = 'conversa_nao_criada', errcode = 'P0001';
  end if;

  insert into public.ligacoes (conversa_id, mensagem_id, conexao_id, agente_id, direcao, id_externo, iniciada_em)
  values (v_conv, v_msg, p_conexao, p_agente, p_direcao, v_ext, p_momento)
  on conflict (id_externo) do nothing
  returning * into v_lig;
  if v_lig.id is null then
    -- outra chamada gravou a mesma agora ha pouco
    select l.* into v_lig from public.ligacoes l where l.id_externo = v_ext;
  end if;

  return query select v_lig.id, v_lig.conversa_id, true, null::text;
end;
$$;
revoke execute on function public.ligacao_iniciar(uuid, jsonb, text, text, uuid, public.ligacao_direcao, timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.ligacao_iniciar(uuid, jsonb, text, text, uuid, public.ligacao_direcao, timestamptz, boolean) to service_role;

-- ---------------------------------------------------------------------
-- ligacao_iniciar, a de 7 argumentos (base 0035): a ligacao pelo WhatsApp gravada no pos-chamada,
-- sem o inicio. A trava compartilhada do modo teste antes de todas e as travas dos ids antes da do
-- contato, como a de 8 argumentos (antes, esta travava o contato e so depois, na registrar_entrada, o
-- numero: a ordem contraria a da entrada por telefone). Uma decisao so da ficha: o limite por contato
-- e a gravacao usam a mesma (9a revisao do Sol no PR #75).
-- ---------------------------------------------------------------------
create or replace function public.ligacao_iniciar(
  p_conexao uuid,
  p_ids jsonb,
  p_nome_whatsapp text,
  p_id_externo text,
  p_agente uuid,
  p_direcao public.ligacao_direcao,
  p_momento timestamptz)
returns table (ligacao_id uuid, conversa_id uuid, permitida boolean, motivo text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_ext     text := nullif(btrim(coalesce(p_id_externo, '')), '');
  v_lig     public.ligacoes%rowtype;
  v_limite  integer;
  v_contato uuid;
  v_qtd     integer;
  v_msg     uuid;
  v_conv    uuid;
begin
  -- novo (ficha sem o 9): a trava compartilhada do modo teste, antes de todas (a ordem da secao 7.0
  -- da docs/spec-telefonia.md; a gravacao, chamada depois, pega a mesma)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  if v_ext is null or p_momento is null or p_conexao is null then
    raise exception using message = 'ligacao_invalida', errcode = 'P0001';
  end if;
  if p_direcao is distinct from 'entrada'::public.ligacao_direcao then
    raise exception using message = 'direcao_nao_suportada', errcode = 'P0001';
  end if;

  select l.* into v_lig from public.ligacoes l where l.id_externo = v_ext;
  if found then
    return query select v_lig.id, v_lig.conversa_id, true, null::text;
    return;
  end if;

  -- novo (ficha sem o 9): a conexao e as travas dos ids, antes da do contato (como a de 8
  -- argumentos)
  perform public.contato_travar_ids(p_conexao, p_ids);

  -- novo (ficha sem o 9): a decisao da ficha, uma so, travada pela chave ate o fim (a exclusao dela
  -- espera esta transacao): o limite por contato e a gravacao usam esta
  v_contato := public.contato_do_whatsapp_ficha(coalesce(p_ids, '[]'::jsonb));

  -- o limite por contato, so para quem ja e contato (sem criar ninguem), na ficha decidida
  if v_contato is not null then
    -- uma ligacao por vez por contato ate o fim desta transacao: duas que chegam juntas nao
    -- passam as duas pelo limite
    perform pg_advisory_xact_lock(hashtextextended('nina_ligacao_contato:' || v_contato::text, 0));
    -- outra chamada gravou esta mesma ligacao enquanto esperava a trava
    select l.* into v_lig from public.ligacoes l where l.id_externo = v_ext;
    if found then
      return query select v_lig.id, v_lig.conversa_id, true, null::text;
      return;
    end if;
    select cf.ligacoes_por_contato into v_limite from public.configuracao cf where cf.id = 1;
    -- so as que foram atendidas e as que estao em curso contam: quem so teve falhas pode tentar
    -- de novo. As duas direcoes contam (a ligacao de saida soma no mesmo limite)
    select count(*) into v_qtd
      from public.ligacoes l
      join public.conversas c on c.id = l.conversa_id
     where c.contato_id = v_contato
       and l.status <> 'nao_completada'
       and l.iniciada_em > p_momento - interval '24 hours';
    if v_qtd >= coalesce(v_limite, 10) then
      return query select null::uuid, null::uuid, false, 'limite_por_contato'::text;
      return;
    end if;
  end if;

  select r.mensagem_id, r.conversa_id into v_msg, v_conv
    -- novo (ficha sem o 9): a gravacao na ficha decidida acima (nulo = a ficha nova), sem decidir de
    -- novo
    from public.registrar_entrada_na_ficha(
      p_conexao, coalesce(p_ids, '[]'::jsonb), coalesce(p_nome_whatsapp, ''),
      jsonb_build_object(
        'id_externo', 'ligacao:' || v_ext,
        'tipo', 'ligacao',
        'texto', public.rotulo_da_ligacao('em_andamento', null),
        'momento', p_momento),
      v_contato, true) r;
  if v_conv is null then
    raise exception using message = 'conversa_nao_criada', errcode = 'P0001';
  end if;

  insert into public.ligacoes (conversa_id, mensagem_id, conexao_id, agente_id, direcao, id_externo, iniciada_em)
  values (v_conv, v_msg, p_conexao, p_agente, p_direcao, v_ext, p_momento)
  on conflict (id_externo) do nothing
  returning * into v_lig;
  if v_lig.id is null then
    -- outra chamada gravou a mesma agora ha pouco
    select l.* into v_lig from public.ligacoes l where l.id_externo = v_ext;
  end if;

  return query select v_lig.id, v_lig.conversa_id, true, null::text;
end;
$$;
revoke execute on function public.ligacao_iniciar(uuid, jsonb, text, text, uuid, public.ligacao_direcao, timestamptz) from public, anon, authenticated;
grant execute on function public.ligacao_iniciar(uuid, jsonb, text, text, uuid, public.ligacao_direcao, timestamptz) to service_role;

-- ---------------------------------------------------------------------
-- telefone_janela_vale (AB2, base 0082): se a janela de 24 h da Meta vale para o numero canonico
-- p_numero (o que ligou), nesta conversa e por esta conexao (Y3, P1-1 e P1-9). A regra unica da
-- decisao do texto depois (telefone_depois) e do envio da rodada presa (telefone_destino_autorizado),
-- para as duas nunca divergirem. Fora da Meta (pelo gateway: a coluna oficial tambem conta a Zernio e
-- a Lovable), ou sem a conexao, true: a janela e regra da Meta. Na Meta, como na base: exatamente um
-- identificador de telefone da ficha nesta conexao, com a forma canonica igual a p_numero, e, nas
-- ultimas 24 h, nesta conversa e por esta conexao, uma fala do lead (a lista fechada do
-- sem_contato_anterior: sem a bolha de ligacao e sem a resposta ao pedido de permissao) ou uma
-- ligacao pelo WhatsApp que a base conta como abertura da janela (a do lead, mesmo sem ser atendida,
-- base 0028; a da empresa atendida, base 0035 e ligacao_encerrar), pelo inicio dela.
-- Novo (ficha sem o 9, 9a revisao do Sol no PR #75): so a fala do proprio numero. A fala do lead e a
-- ligacao do lead (pela bolha dela) contam so com o autor igual a p_numero (mensagens.numero_remetente,
-- gravado pela registrar_entrada); a de autor '' (sem um numero so) nao prova nenhum, e a de autor
-- nulo (gravada antes deste envio) conta como na base. Assim, B que escreve pelo BSUID da ficha de A
-- (com o telefone de B em outra ficha) nao abre a janela de A. Novo (10a revisao do Sol no PR #75): a
-- ligacao da empresa atendida conta pelo numero discado, que a ligacao_saida_numero grava na bolha
-- dela (o Ligar disca para o telefone mais novo da ficha, que pode ser B: a resposta de B nao abre a
-- janela de A); a gravada antes deste envio, ou pelo servidor de antes, sem o numero, conta como na
-- base. A ultima_do_lead_em e da
-- conversa, de todas as conexoes: a janela aberta por outra conexao (a troca e a volta da Meta) nao
-- prova a desta. Na Meta, sem a conversa ou com p_numero nulo: false. As 24 h contam do now() de quem
-- chama: cada leitura confere de novo. So le.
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
                              and coalesce(m.numero_remetente, p_numero) = p_numero
                              and m.momento > now() - interval '24 hours')
                   or exists (select 1 from public.ligacoes w
                               where w.conversa_id = cv.id and w.canal = 'whatsapp'
                                 and w.conexao_id = p_conexao
                                 and (w.direcao = 'entrada' or w.status = 'concluida')
                                 and coalesce((select b.numero_remetente from public.mensagens b
                                                where b.id = w.mensagem_id), p_numero) = p_numero
                                 and w.iniciada_em > now() - interval '24 hours')));
$$;
revoke execute on function public.telefone_janela_vale(uuid, uuid, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- telefone_janela_prova (base 0084): a prova da janela da Meta da conversa p_conversa por esta
-- conexao, numa instrucao so (o texto depois, secao 9.5, P2-5 e Y3 com o P1-9), pela mesma regra da
-- telefone_janela_vale (os testes comparam as duas). Devolve
--   {"telefones": [{"valor", "conexaoId"}], "ultimaFalaEm": instante ou null,
--    "falas": {numero: instante}, "ultimaSemAutorEm": instante ou null}:
-- os identificadores de telefone da ficha da conversa (na ordem de criacao), cada um com a conexao
-- dele (nula = de nenhuma); ultimaFalaEm, como na base (todas as falas e ligacoes que abrem a janela,
-- sem olhar o autor: so para o servidor de antes deste envio, enquanto ele roda); e, novo (ficha sem o
-- 9, 9a revisao do Sol no PR #75), falas: o instante mais recente por autor (numero_remetente com um
-- numero: a fala do lead e as ligacoes, pela bolha de cada uma; a da empresa atendida pelo numero
-- discado, 10a revisao), e ultimaSemAutorEm: o mais recente das que contam para qualquer numero (a
-- fala e as ligacoes gravadas antes deste envio, ou a saida pelo servidor de antes, de autor nulo). A
-- de autor '' (sem um numero so, ou o numero discado sem forma canonica) fica fora das duas.
-- O servidor conta, para o numero que ligou, falas[numero] e ultimaSemAutorEm. Sem a conversa:
-- telefones vazio, falas vazio e os instantes null. So le.
-- ---------------------------------------------------------------------
create or replace function public.telefone_janela_prova(p_conversa uuid, p_conexao uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with abre as (
    select m.numero_remetente as autor, m.momento as em
      from public.mensagens m
     where m.conversa_id = p_conversa and m.conexao_id = p_conexao
       and m.direcao = 'entrada' and m.origem = 'lead'
       and m.tipo::text in ('texto', 'imagem', 'audio', 'video', 'documento',
                            'figurinha', 'outro')
    union all
    select (select b.numero_remetente from public.mensagens b where b.id = w.mensagem_id),
           w.iniciada_em
      from public.ligacoes w
     where w.conversa_id = p_conversa and w.canal = 'whatsapp'
       and w.conexao_id = p_conexao
       and (w.direcao = 'entrada' or w.status = 'concluida')
  )
  select jsonb_build_object(
           'telefones', coalesce((
             select jsonb_agg(jsonb_build_object('valor', ci.valor, 'conexaoId', ci.conexao_id)
                              order by ci.criado_em, ci.id)
               from public.contato_identificadores ci
              where ci.contato_id = cv.contato_id and ci.tipo = 'telefone'), '[]'::jsonb),
           'ultimaFalaEm', (select max(a.em) from abre a where cv.id is not null),
           'falas', coalesce((
             select jsonb_object_agg(f.autor, f.em)
               from (select a.autor, max(a.em) as em
                       from abre a
                      where cv.id is not null and a.autor is not null and a.autor <> ''
                      group by a.autor) f), '{}'::jsonb),
           'ultimaSemAutorEm', (select max(a.em) from abre a where cv.id is not null and a.autor is null))
    from (select 1) x
    left join public.conversas cv on cv.id = p_conversa;
$$;
revoke execute on function public.telefone_janela_prova(uuid, uuid) from public, anon, authenticated;
grant execute on function public.telefone_janela_prova(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------
-- ligacao_saida_numero (10a revisao do Sol no PR #75): grava o numero discado na bolha da ligacao de
-- saida pelo WhatsApp (mensagens.numero_remetente), antes de o servidor pedir a ligacao a ElevenLabs.
-- A ligacao da empresa atendida abre a janela da Meta so do numero que atendeu: a telefone_janela_vale
-- e a telefone_janela_prova contam a bolha pelo numero dela. O Ligar disca para o telefone mais novo
-- da ficha, que pode ser de outra pessoa (B na ficha de A); a resposta de B nao abre a janela de A.
-- Grava a forma canonica do numero (telefone_canonico, base 0082), ou '' quando ele nao tem forma (o
-- numero de fora do Brasil: nao prova nenhum). So a ligacao de saida pelo WhatsApp ainda em andamento
-- e com a bolha sem numero: true. O mesmo numero de novo (o pedido repetido) tambem devolve true;
-- outro numero, a ligacao que ja terminou, a de entrada, a de telefone, sem a ligacao ou sem digitos:
-- false, sem mudar nada. Le a ligacao sem trava e trava so a linha da bolha (o update): nenhuma outra
-- trava, e a bolha e a ultima da ordem da secao 7.0. O servidor chama logo depois da
-- ligacao_iniciar_saida (a reserva) e, com false ou erro, fecha a ligacao sem ligar. A ligacao de
-- saida gravada antes deste envio, ou pelo servidor de antes, fica sem numero e conta como na base.
-- So o service_role executa.
-- ---------------------------------------------------------------------
create or replace function public.ligacao_saida_numero(p_ligacao uuid, p_telefone text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_digitos text := regexp_replace(coalesce(p_telefone, ''), '[^0-9]', '', 'g');
  v_num     text;
  v_msg     uuid;
  v_atual   text;
begin
  if v_digitos = '' then
    return false;
  end if;
  v_num := coalesce(public.telefone_canonico(v_digitos), '');
  select l.mensagem_id into v_msg
    from public.ligacoes l
   where l.id = p_ligacao and l.direcao = 'saida' and l.canal = 'whatsapp'
     and l.status = 'em_andamento';
  if v_msg is null then
    return false;
  end if;
  update public.mensagens m
     set numero_remetente = v_num
   where m.id = v_msg and m.numero_remetente is null;
  if found then
    return true;
  end if;
  select m.numero_remetente into v_atual from public.mensagens m where m.id = v_msg;
  return v_atual is not distinct from v_num;
end;
$$;
revoke execute on function public.ligacao_saida_numero(uuid, text) from public, anon, authenticated;
grant execute on function public.ligacao_saida_numero(uuid, text) to service_role;

-- ---------------------------------------------------------------------
-- nina_mover_etapa (base 0074, a ferramenta da Nina que muda a etapa do lead): o contato por for no
-- key update, no lugar do for update (P1 da 4a revisao do Sol no PR #75), e antes da rodada (P1 e P2
-- da 5a revisao): a ordem unica da secao 7.0 da docs/spec-telefonia.md (o contato, a conversa, a
-- rodada). A conversa de uma rodada e o contato de uma conversa nunca mudam: o contato lido antes da
-- trava e o da rodada. A rodada_rodando confere a rodada depois, como antes (rodada_nao_rodando
-- antes de etapa_nao_permitida). A mesma assinatura, os mesmos atributos e os mesmos grants; o resto
-- do texto e o da base.
-- ---------------------------------------------------------------------
create or replace function public.nina_mover_etapa(p_rodada uuid, p_etapa uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_r public.rodadas;
  v_contato uuid;
  v_devolvida timestamptz;
  v_atual uuid;
  v_tipo public.etapa_tipo;
  v_ator public.historico_ator;
  v_movido_em timestamptz;
begin
  -- novo (ficha sem o 9): o contato da rodada por for no key update antes da rodada (P1 e P2 da 5a
  -- revisao do Sol no PR #75). Antes, a rodada e depois o contato: a mensagem da equipe pelo
  -- celular que preenche o telefone da ficha (o contato por no key update) e depois cancela a rodada,
  -- e a exclusao do contato (o contato e depois, em cascata, a rodada), se esperavam com esta
  -- (deadlock). Com o contato apagado no meio, a trava nao acha nada e a rodada_rodando recusa
  perform 1 from public.contatos ct
   where ct.id = (select cv.contato_id from public.rodadas r
                    join public.conversas cv on cv.id = r.conversa_id
                   where r.id = p_rodada)
     for no key update;
  v_r := public.rodada_rodando(p_rodada);
  if not exists (select 1 from public.etapas e
                 where e.id = p_etapa and e.nina_pode_mover and not e.arquivada) then
    raise exception using message = 'etapa_nao_permitida', errcode = 'P0001';
  end if;

  select c.contato_id, c.devolvida_em into v_contato, v_devolvida
  from public.conversas c where c.id = v_r.conversa_id;

  -- the locks of decision 3 (the contact stays locked until the end, against a
  -- move by a person at the same time)
  -- novo (ficha sem o 9): for no key update, e nao for update (o contato ja esta travado desde o
  -- comeco, com a mesma trava). Quem muda o contato ao mesmo tempo (a pessoa que move a etapa, a
  -- entrada do lead) pega a mesma trava e espera, como antes; quem so trava o contato pela chave (a
  -- mensagem do WhatsApp, antes de mexer nos identificadores da ficha) nao espera esta, nem esta a
  -- ela (P1 da 4a revisao do Sol no PR #75)
  select ct.etapa_id, e.tipo into v_atual, v_tipo
  from public.contatos ct
  join public.etapas e on e.id = ct.etapa_id
  where ct.id = v_contato
  for no key update of ct;

  if v_atual is not distinct from p_etapa then
    return;
  end if;
  if v_tipo in ('ganho', 'perdido') then
    raise exception using message = 'etapa_travada', errcode = 'P0001';
  end if;

  -- novo (etapas): the system moves (arrival, archiving) do not change who handles the lead
  select h.ator, h.criado_em into v_ator, v_movido_em
  from public.contato_etapa_historico h
  where h.contato_id = v_contato
    and h.ator <> 'sistema'
  order by h.criado_em desc, h.id desc
  limit 1;
  if v_ator = 'membro' and (v_devolvida is null or v_devolvida <= v_movido_em) then
    raise exception using message = 'etapa_travada', errcode = 'P0001';
  end if;

  -- o gatilho de historico le esta marca e grava ator = nina
  perform set_config('nina.rodada_id', p_rodada::text, true);

  update public.contatos c
     set etapa_id = p_etapa, etapa_desde = now(), atualizado_em = now()
   where c.id = v_contato and c.etapa_id is distinct from p_etapa;
end;
$$;
revoke execute on function public.nina_mover_etapa(uuid, uuid) from public, anon, authenticated;
grant execute on function public.nina_mover_etapa(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------
-- nina_atualizar_contato (base 0006, a ferramenta da Nina que preenche a ficha do lead): o contato
-- por for no key update antes da rodada (P1 e P2 da 5a revisao do Sol no PR #75), como a
-- nina_mover_etapa: a ordem unica da secao 7.0 da docs/spec-telefonia.md (o contato, a conversa, a
-- rodada). Antes, a rodada e depois o contato (o update do fim): a mensagem da equipe pelo celular
-- que preenche o telefone da ficha e depois cancela a rodada, e a exclusao do contato, se esperavam
-- com esta (deadlock). A rodada_rodando confere a rodada depois da trava do contato, antes do resto,
-- como antes (rodada_nao_rodando antes de campo_nao_permitido). A mesma assinatura, os mesmos
-- atributos e os mesmos grants; o resto do texto e o da base.
-- ---------------------------------------------------------------------
create or replace function public.nina_atualizar_contato(p_rodada uuid, p_campos jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_r public.rodadas;
  v_contato uuid;
  v_fatos jsonb;
  v_passo jsonb;
  v_anot jsonb := '{}'::jsonb;
begin
  -- novo (ficha sem o 9): o contato da rodada por for no key update antes da rodada (P1 e P2 da 5a
  -- revisao do Sol no PR #75). A conversa de uma rodada e o contato de uma conversa nunca mudam: o
  -- contato lido antes da trava e o da rodada. Com o contato apagado no meio, a trava nao acha nada
  -- e a rodada_rodando recusa
  perform 1 from public.contatos ct
   where ct.id = (select cv.contato_id from public.rodadas r
                    join public.conversas cv on cv.id = r.conversa_id
                   where r.id = p_rodada)
     for no key update;
  v_r := public.rodada_rodando(p_rodada);
  if jsonb_typeof(p_campos) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(p_campos) k
                where k not in ('nome', 'email', 'empresa', 'resumo_nina', 'fatos', 'proximo_passo')) then
    raise exception using message = 'campo_nao_permitido', errcode = 'P0001';
  end if;
  if p_campos = '{}'::jsonb then
    return;
  end if;

  -- formato das anotacoes
  if p_campos ? 'fatos' then
    v_fatos := p_campos -> 'fatos';
    if jsonb_typeof(v_fatos) <> 'array'
       or exists (select 1 from jsonb_array_elements(v_fatos) f
                  where jsonb_typeof(f) <> 'object'
                     or jsonb_typeof(f -> 'rotulo') is distinct from 'string'
                     or jsonb_typeof(f -> 'valor') is distinct from 'string'
                     or (f ? 'mensagem_id' and jsonb_typeof(f -> 'mensagem_id') not in ('string', 'null'))) then
      raise exception using message = 'campo_nao_permitido', errcode = 'P0001';
    end if;
    v_anot := v_anot || jsonb_build_object('fatos', v_fatos);
  end if;
  if p_campos ? 'proximo_passo' then
    v_passo := p_campos -> 'proximo_passo';
    if jsonb_typeof(v_passo) <> 'null'
       and (jsonb_typeof(v_passo) <> 'object'
            or jsonb_typeof(v_passo -> 'titulo') is distinct from 'string'
            or jsonb_typeof(v_passo -> 'texto') is distinct from 'string') then
      raise exception using message = 'campo_nao_permitido', errcode = 'P0001';
    end if;
    v_anot := v_anot || jsonb_build_object('proximo_passo', v_passo);
  end if;

  select c.contato_id into v_contato from public.conversas c where c.id = v_r.conversa_id;

  update public.contatos c
     set nome        = case when p_campos ? 'nome'
                                 and nullif(btrim(coalesce(c.nome, '')), '') is null
                                 and nullif(btrim(coalesce(p_campos ->> 'nome', '')), '') is not null
                            then p_campos ->> 'nome' else c.nome end,
         email       = case when p_campos ? 'email'
                                 and nullif(btrim(coalesce(c.email, '')), '') is null
                                 and nullif(btrim(coalesce(p_campos ->> 'email', '')), '') is not null
                            then p_campos ->> 'email' else c.email end,
         empresa     = case when p_campos ? 'empresa'
                                 and nullif(btrim(coalesce(c.empresa, '')), '') is null
                                 and nullif(btrim(coalesce(p_campos ->> 'empresa', '')), '') is not null
                            then p_campos ->> 'empresa' else c.empresa end,
         resumo_nina = case when p_campos ? 'resumo_nina' then p_campos ->> 'resumo_nina' else c.resumo_nina end,
         resumo_nina_em = case when p_campos ? 'resumo_nina' then now() else c.resumo_nina_em end,
         anotacoes_nina = case when v_anot <> '{}'::jsonb
                               then coalesce(c.anotacoes_nina, '{}'::jsonb) || v_anot
                               else c.anotacoes_nina end,
         atualizado_em = now()
   where c.id = v_contato;
end;
$$;
revoke execute on function public.nina_atualizar_contato(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.nina_atualizar_contato(uuid, jsonb) to service_role;