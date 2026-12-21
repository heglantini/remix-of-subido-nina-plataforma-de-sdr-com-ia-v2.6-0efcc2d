-- subido_nina_telefone_funcoes_conserto (so do Subido, 09/12/2026; janela da Nina v2.2). Conserta o
-- texto de 4 funcoes do nina_telefone_funcoes (envio 3 da telefonia, base 0082). Neste banco o
-- envio 3 entrou redigitado (drizzle 0030_nina_telefone_funcoes.sql): 1 espaco a mais no recuo de
-- 1 linha de cada uma delas. O comportamento e o mesmo, mas o envio 4 (nina_telefone_regras) e o
-- nina_ficha_whatsapp_sem_9 conferem o md5 do texto dessas funcoes e parariam.
--   telefone_numero_discavel(text)
--   telefone_janela_vale(uuid, uuid, text)
--   telefone_iniciar_entrada(uuid, text, text, text, uuid, text, boolean)
--   telefone_iniciar_saida(uuid, uuid, text, text)
-- Como: para cada uma, le a definicao no proprio catalogo (pg_get_functiondef), tira o espaco a
-- mais daquela linha e recria com create or replace (o mesmo dono, os mesmos atributos e os mesmos
-- grants). O texto da funcao nao e redigitado aqui. Antes de mexer, confere o md5 do texto (tem de
-- ser o redigitado) e que a linha aparece 1 vez; depois, confere o md5 (tem de ser o da base 0082).
-- Qualquer outro valor: para com erro (subido_conserto_*) e nada muda, porque e uma instrucao so.
-- Pode rodar duas vezes: a funcao que ja esta com o texto certo fica como esta. Tudo ou nada: num
-- banco sem a telefonia (nenhuma funcao com um desses 4 nomes) nao faz nada; havendo alguma, as 4
-- assinaturas tem de existir (senao para: subido_conserto_funcao_ausente) e terminar com o md5 certo.
-- Depende de: nina_telefone_funcoes. Ordem: depois dele e antes do nina_telefone_regras.
-- Nada e semeado, sem tempo real, sem gatilho em auth.users e sem cron: a preparar_copia() nao
-- muda. Nenhuma tabela muda e nenhuma assinatura muda (o types.ts fica igual). Sem BEGIN/COMMIT.
-- Todo o texto e ASCII.
-- Conferir antes e depois, por SELECT puro (uma instrucao):
--   select p.proname, md5(p.prosrc) from pg_catalog.pg_proc p where p.pronamespace =
--   'public'::regnamespace and p.proname in ('telefone_numero_discavel', 'telefone_janela_vale',
--   'telefone_iniciar_entrada', 'telefone_iniciar_saida') order by 1
-- Antes:  telefone_iniciar_entrada efc0ffc0cf3a4ed1fe4675bc0ba00a3e, telefone_iniciar_saida
--   873e217c017f68aeba82580cf182c4e6, telefone_janela_vale 21c0a8cc82cf01392c3f8ce2667466c8,
--   telefone_numero_discavel bf63b29e634ed9d17b4ef67dd3d4b076.
-- Depois: telefone_iniciar_entrada 0e9761ae38c29e40b8151e0266c0dd0c, telefone_iniciar_saida
--   bdb058bf64d18ce4bcc1829d7f730336, telefone_janela_vale 88c7131843afdd31019b2e93f4c72fdd,
--   telefone_numero_discavel 651242d7e03dd655c8ca90dc624b10b0.
do $$
declare
  r record;
  v_oid oid;
  v_md5 text;
  v_def text;
  v_vezes integer;
  v_nomes integer;
begin
  select count(*) into v_nomes
    from pg_catalog.pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname in ('telefone_numero_discavel', 'telefone_janela_vale',
                       'telefone_iniciar_entrada', 'telefone_iniciar_saida');
  if v_nomes = 0 then
    return;
  end if;
  for r in
    select e.assinatura, e.h_redigitado, e.h_certo,
           chr(10) || repeat(chr(32), e.recuo + 1) || e.trecho as de,
           chr(10) || repeat(chr(32), e.recuo) || e.trecho as para
      from (values
        ('public.telefone_numero_discavel(text)',
         'bf63b29e634ed9d17b4ef67dd3d4b076', '651242d7e03dd655c8ca90dc624b10b0',
         12, 'from (select regexp_replace('),
        ('public.telefone_janela_vale(uuid, uuid, text)',
         '21c0a8cc82cf01392c3f8ce2667466c8', '88c7131843afdd31019b2e93f4c72fdd',
         20, 'where ci.contato_id = cv.contato_id'),
        ('public.telefone_iniciar_entrada(uuid, text, text, text, uuid, text, boolean)',
         'efc0ffc0cf3a4ed1fe4675bc0ba00a3e', '0e9761ae38c29e40b8151e0266c0dd0c',
         3, 'where c.id = v_contato'),
        ('public.telefone_iniciar_saida(uuid, uuid, text, text)',
         '873e217c017f68aeba82580cf182c4e6', 'bdb058bf64d18ce4bcc1829d7f730336',
         3, 'where c.id = p_conversa;')
      ) as e(assinatura, h_redigitado, h_certo, recuo, trecho)
  loop
    v_oid := to_regprocedure(r.assinatura);
    if v_oid is null then
      raise exception using message = 'subido_conserto_funcao_ausente',
        hint = r.assinatura || ' nao existe neste banco, que tem ' || v_nomes
               || ' funcao(oes) com os nomes das 4. Nada foi aplicado.';
    end if;
    select md5(p.prosrc) into v_md5 from pg_catalog.pg_proc p where p.oid = v_oid;
    if v_md5 = r.h_certo then
      continue;
    end if;
    if v_md5 is distinct from r.h_redigitado then
      raise exception using message = 'subido_conserto_texto_inesperado',
        hint = r.assinatura || ' nao esta com o texto redigitado nem com o da base 0082 (md5 atual: '
               || coalesce(v_md5, 'nulo') || '). Nada foi aplicado.';
    end if;
    v_def := pg_catalog.pg_get_functiondef(v_oid);
    v_vezes := (length(v_def) - length(replace(v_def, r.de, ''))) / length(r.de);
    if v_vezes <> 1 then
      raise exception using message = 'subido_conserto_linha_nao_achada',
        hint = r.assinatura || ': a linha com o espaco a mais aparece ' || v_vezes
               || ' vezes na definicao (esperado: 1). Nada foi aplicado.';
    end if;
    execute replace(v_def, r.de, r.para);
    select md5(p.prosrc) into v_md5 from pg_catalog.pg_proc p where p.oid = to_regprocedure(r.assinatura);
    if v_md5 is distinct from r.h_certo then
      raise exception using message = 'subido_conserto_nao_fechou',
        hint = r.assinatura || ' ficou com o md5 ' || coalesce(v_md5, 'nulo') || ' (esperado: '
               || r.h_certo || '). Nada foi aplicado.';
    end if;
  end loop;
end;
$$;
