-- nina_telefone_pode_discar_2 (envio 6 da telefonia, 08/12/2026; docs/spec-telefonia-desvios-pr2.md,
-- desvio 124, e o P2-1 da rodada 4 do Sol na integracao). Uma funcao do servidor (so o service_role
-- executa), telefone_pode_discar_2(uuid): a reconferencia da reserva logo antes do pedido ao
-- provedor, a mesma da telefone_pode_discar (envio 3), com a autorizacao positiva. Devolve 'pode'
-- onde a original devolve nulo, e o mesmo motivo onde ela devolve motivo. Nunca devolve nulo.
-- O motivo: a resposta do PostgREST sem representacao (2xx sem corpo) chega ao servidor como data
-- nulo, igual ao nulo escalar da original, que quer dizer "pode". Com um valor nao nulo para "pode",
-- o servidor trata como falha tudo o que nao for texto, e nunca disca sem a autorizacao.
-- E um involucro: chama a original, que fica como esta (o texto, as travas e os grants dela nao
-- mudam; os envios 4 e 5 e esta trava conferem o md5 dela). Nao grava nada.
-- Depende de: nina_telefone_funcoes (o envio 3, que cria a telefone_pode_discar; a trava confere a
-- funcao como ele a deixou). Ordem: 6o envio da telefonia, depois do 5 (nina_telefone_adaptador).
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
--   ('telefone_pode_discar(uuid)', '60a5ed14d56013987d9495c5db4b3e51', 't v f u f 100 0 search_path="" | text | p_ligacao uuid | f f t'),
--   ('telefone_pode_discar_2(uuid)', 'd389df69c193424e78dd66b3fabd4aa2', 't v f u f 100 0 search_path="" | text | p_ligacao uuid | f f t')
--   ) e(nome, h, c) left join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)
--   left join (select r.proowner as dono from pg_catalog.pg_proc r
--   where r.oid = to_regprocedure('public.acordar_motor(boolean)')) d on true
--   order by 1
-- Antes: a telefone_pode_discar 'envio' (a do envio 3, a que a trava confere) e a
-- telefone_pode_discar_2 'ausente'. Depois: as duas 'envio'. Se o agente do Lovable reformatar o
-- corpo, sai 'outro': comparar o arquivo de drizzle/ com este e so seguir se a diferenca for de
-- forma. 'deriva', ou a telefone_pode_discar diferente de 'envio' antes: parar e avisar.

-- ---------------------------------------------------------------------
-- Trava do papel (P1-17, como nos envios 4 e 5), antes de tudo: quem aplica tem de ser o dono da
-- instalacao, o dono da acordar_motor (base 0058). A funcao nasce com o dono de quem aplica, e a
-- security definer de outro dono le com outros direitos. Outro papel: para
-- (papel_aplicador_diferente). Nada muda antes dela.
-- ---------------------------------------------------------------------
do $$
declare
  v_esperado text := (select pg_catalog.pg_get_userbyid(r.proowner) from pg_catalog.pg_proc r
                       where r.oid = to_regprocedure('public.acordar_motor(boolean)'));
begin
  if v_esperado is distinct from current_user::text then
    raise exception using message = 'papel_aplicador_diferente',
      hint = 'Aplique o nina_telefone_pode_discar_2 (envio 6 da telefonia) como o dono da instalacao (o dono da acordar_motor). Papel atual: '
             || current_user || '; esperado: ' || coalesce(v_esperado, 'sem a acordar_motor')
             || '. Nada foi aplicado.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Trava: a telefone_pode_discar, a unica funcao que esta chama, como o envio 3 a deixou (o modelo e
-- a trava do envio 5). Sem ela (pela assinatura), para (falta_nina_telefone_funcoes). Com ela, ou
-- com a telefone_pode_discar_2 ja criada, de outro dono que o da instalacao (o da acordar_motor), ou
-- com o dono sem o execute dela (o create or replace nao troca o dono nem devolve o execute), para
-- (dono_mudou_na_telefonia). Com ela em outra versao que a do envio 3 (o md5 do texto | os
-- atributos de execucao | o resultado | os nomes dos argumentos e quantos tem padrao | o execute de
-- anon, authenticated e service_role; o md5 e o que os envios 4 e 5 conferem), para
-- (deriva_nina_telefone_funcoes). O dono vem antes da deriva, como nos envios 4 e 5. Nada muda
-- antes dela.
-- ---------------------------------------------------------------------
do $$
declare
  v_ref    oid := (select r.proowner from pg_catalog.pg_proc r
                    where r.oid = to_regprocedure('public.acordar_motor(boolean)'));
  v_dono   text;
  v_deriva text;
begin
  if to_regprocedure('public.telefone_pode_discar(uuid)') is null then
    raise exception using message = 'falta_nina_telefone_funcoes',
      hint = 'Aplique antes os envios 1 a 5 da telefonia (a telefone_pode_discar e do envio 3, o nina_telefone_funcoes). Falta: public.telefone_pode_discar(uuid). Nada foi aplicado.';
  end if;
  select string_agg(e.nome || ': ' || pg_catalog.pg_get_userbyid(p.proowner)
                    || case when p.proowner = v_ref then ' sem execute' else '' end, '; '
                    order by e.nome)
    into v_dono
    from (values ('telefone_pode_discar(uuid)'), ('telefone_pode_discar_2(uuid)')) e(nome)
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
      ('telefone_pode_discar(uuid)', '60a5ed14d56013987d9495c5db4b3e51 | t v f u f 100 0 search_path="" | text | p_ligacao (padroes: 0) | f f t')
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
    raise exception using message = 'deriva_nina_telefone_funcoes',
      hint = 'O envio 3 esta aplicado, mas a telefone_pode_discar esta em outra versao (md5 do texto | atributos | resultado | nomes dos argumentos e quantos tem padrao | execute de anon, authenticated e service_role): '
             || v_deriva || '. Mudanca direta no banco: pare e avise. Nada foi aplicado.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- telefone_pode_discar_2: a reconferencia da telefone_pode_discar (os motivos, as travas e a ordem
-- delas sao os dela: a compartilhada do modo teste, a linha, a do numero e a reserva), com 'pode'
-- no lugar do nulo. Os motivos: ligacao_invalida, reserva_fechada, sem_linha, saida_desligada,
-- nao_ligar, fora_do_teste e fora_do_horario; p_ligacao nulo e ligacao_invalida (a original nao acha
-- a ligacao). Nao grava nada.
-- ---------------------------------------------------------------------
create or replace function public.telefone_pode_discar_2(p_ligacao uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  return coalesce(public.telefone_pode_discar(p_ligacao), 'pode');
end;
$$;
revoke execute on function public.telefone_pode_discar_2(uuid) from public, anon, authenticated;
grant execute on function public.telefone_pode_discar_2(uuid) to service_role;
