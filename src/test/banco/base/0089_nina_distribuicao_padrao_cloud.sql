-- nina_distribuicao_padrao_cloud. Apenas a validacao da base 0088.
-- Mantem todos os papeis, privilegios, politicas, tabelas e dados.
do $verificar$
begin
  if not exists (
    select from pg_catalog.pg_proc
     where oid=to_regprocedure('public.nina_estado_distribuicao()')
       and proowner=current_user::regrole and not prosecdef and provolatile='s'
       and md5(prosrc) in ('be457b6e92fb1f47943269a7e0d12fd4','db8b897af1d7835aa30027c816bb49a8')
  ) or to_regclass('public.distribuicao_nina') is null then
    raise exception 'distribuicao_falta_base_0088';
  end if;
  if exists (select from public.distribuicao_nina) then
    raise exception 'distribuicao_ja_marcada';
  end if;
end;
$verificar$;

create or replace function public.nina_estado_distribuicao()
returns boolean language plpgsql stable security invoker
set search_path = ''
set row_security = off
as $$
declare
  v_tabelas text[];
begin
  -- Contrato 1: 31 tabelas da base e uma marca. Lista fechada abaixo.
  if (select count(*) from pg_catalog.pg_class c
          where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p','m','f')) <> 32
     or exists (select from pg_catalog.pg_class c
                 where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p','m','f')
                   and (c.relkind <> 'r' or not c.relrowsecurity or c.relowner <> current_user::regrole))
     or not has_table_privilege('auth.users','SELECT')
     or not has_table_privilege('auth.users','TRIGGER')
     or exists (select from pg_catalog.pg_policy where polrelid = 'public.distribuicao_nina'::regclass)
     or not (
       -- Acesso direto ou herdado da aplicacao e proibido nas duas tabelas.
       -- Um banco sem permissoes extras e aceito. Se houver o padrao gerenciado,
       -- exigir o mesmo unico destinatario e o par SELECT/INSERT nas duas tabelas,
       -- sem delegacao e concedido pelo dono segundo os defaults do schema.
       not exists (
         select from (values ('anon'),('authenticated'),('service_role')) r(papel),
                     (values ('public.distribuicao_nina'::regclass),('public.motor'::regclass)) t(rel)
          where has_table_privilege(r.papel,t.rel,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
             or has_any_column_privilege(r.papel,t.rel,'SELECT,INSERT,UPDATE,REFERENCES')
       ) and (
         select count(*) = 0 or (
           count(*) = 4 and count(distinct a.grantee) = 1
           and count(distinct (c.oid, a.privilege_type)) = 4
           and bool_and(a.grantee <> 0 and a.grantor = c.relowner and not a.is_grantable
               and a.privilege_type in ('SELECT','INSERT')
               and not exists (select from (values ('anon'),('authenticated'),('service_role')) r(papel)
                                where pg_has_role(r.papel, a.grantee, 'MEMBER'))
               and exists (
                 select from pg_catalog.pg_default_acl d, aclexplode(d.defaclacl) b
                  where d.defaclrole = c.relowner and d.defaclnamespace = c.relnamespace
                    and d.defaclobjtype = 'r' and b.grantor = c.relowner
                    and b.grantee = a.grantee and b.privilege_type = a.privilege_type
                    and not b.is_grantable
               ))
         )
         from pg_catalog.pg_class c, aclexplode(c.relacl) a
         where c.oid in ('public.distribuicao_nina'::regclass,'public.motor'::regclass)
           and a.grantee <> c.relowner
       )
     )
     or exists (select from pg_catalog.pg_attribute c, aclexplode(c.attacl) a
                 where c.attrelid in ('public.distribuicao_nina'::regclass,'public.motor'::regclass)
                   and a.grantee <> current_user::regrole)
     or exists (select from pg_catalog.pg_trigger t
                 where t.tgrelid = 'public.distribuicao_nina'::regclass and not t.tgisinternal)
     or exists (select from pg_catalog.pg_rewrite r
                 where r.ev_class = 'public.distribuicao_nina'::regclass) then
    return false;
  end if;

  -- Dono, definidor, caminho, acesso efetivo, grants adicionais e corpos
  -- sensiveis. A funcao do gatilho precisa recusar, nao basta seu nome.
  if exists (
    select from (values
      ('tg_auth_primeira_conta()', true, false, false, 'a46c22c008aa56afca6d3ffa8b8a0bce'),
      ('tg_nina_recusar_conta_modelo()', true, false, false, '8e02aeb1e2b415819650f01e5ab7ba78'),
      ('nina_modelo_sob_trava()', false, false, false, '6fb450da3f1d163dd7d567b39fc9ae73'),
      ('preparar_copia()', true, false, true, '4ad97b917b4aca043254109bca90947b'),
      ('nina_preparar_instalacao()', true, false, false, 'e34f0f69590f108ce8ad739ff59bad0b'),
      ('motor_endereco_edge(text)', true, false, true, 'cc5d50349df17f18b29604c31691bd41'),
      ('motor_endereco(text)', true, false, true, '4615e5f5b1c27625a668efcc0b0ad130'),
      ('acordar_motor(boolean)', true, false, true, '2ee29cf2314f9e90cb501538de22e0f6'),
      ('nina_acordar_instalacao(boolean)', true, false, false, 'b0850046d633e1785369475975a8de47'),
      ('motor_confere(text)', true, false, true, 'ea7c6436e9331d23dc16b1e11d99551f'),
      ('manutencao_nina()', true, false, false, '2055eeac4716c52bb2302e380d027c7f'),
      ('relogio_retornos()', true, false, false, '57c6684ecf2f0854a09eebbf1eac54ce'),
      ('nina_estado_distribuicao()', false, false, false, null),
      ('modo_distribuicao_nina(text,text)', true, true, true, '982b4fab0e22b7c188826fea232926df'),
      ('ativar_distribuicao_nina(uuid,text,text,integer,uuid,integer)', false, false, false, '0e6455c29f2a8568b166aa1af4172acf'),
      ('conferir_distribuicao_nina(uuid,text,text,integer,uuid,integer)', false, false, false, 'a8063375a8e6d0be0263d1939cadfce1')
    ) e(nome, definidor, leitura, servico, fonte)
    left join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)
    where p.oid is null or p.proowner <> current_user::regrole or p.prosecdef <> e.definidor
       or p.proisstrict or p.provolatile <> (case when p.proname in (
            'modo_distribuicao_nina','conferir_distribuicao_nina','nina_estado_distribuicao',
            'motor_confere') then 's' else 'v' end)::"char"
       or p.proconfig[1] is distinct from 'search_path=""'
       or (e.fonte is not null and md5(p.prosrc) <> e.fonte)
       or has_function_privilege('anon',p.oid,'EXECUTE') <> e.leitura
       or has_function_privilege('authenticated',p.oid,'EXECUTE') <> e.leitura
       or has_function_privilege('service_role',p.oid,'EXECUTE') <> e.servico
       or exists (select from aclexplode(coalesce(p.proacl, acldefault('f',p.proowner))) a
                   where a.grantee <> p.proowner
                     and (a.is_grantable or not (
                       (e.leitura and a.grantee in ('anon'::regrole,'authenticated'::regrole))
                       or (e.servico and a.grantee = 'service_role'::regrole))))
  ) then
    return false;
  end if;

  -- O Cloud tem auth.identities. A imitacao local minima so tem auth.users.
  -- Se a tabela existir mas a leitura falhar, a ativacao tambem falha.
  if to_regclass('auth.identities') is not null then
    if exists (select from auth.identities) then
      return false;
    end if;
  end if;

  -- Gatilho BEFORE INSERT FOR EACH ROW, sem WHEN, argumentos ou filtro.
  if not exists (select from pg_catalog.pg_trigger t
                  where t.tgrelid = 'auth.users'::regclass
                    and t.tgname = 'nina_recusar_conta_modelo'
                    and t.tgfoid = 'public.tg_nina_recusar_conta_modelo()'::regprocedure
                    and t.tgtype = 7 and t.tgenabled = 'O' and not t.tgisinternal
                    and t.tgqual is null and t.tgnargs = 0)
     or exists (select from auth.users)
     or exists (select from storage.objects)
     or exists (select from public.auditoria)
     or exists (select from public.conexao_eventos)
     or exists (select from public.conexoes)
     or exists (select from public.consultora_perguntas)
     or exists (select from public.contato_etapa_historico)
     or exists (select from public.contato_identificadores)
     or exists (select from public.contatos)
     or exists (select from public.contexto_documentos)
     or exists (select from public.contexto_versoes)
     or exists (select from public.conversa_eventos)
     or exists (select from public.conversas)
     or exists (select from public.convites)
     or exists (select from public.eventos_webhook)
     or exists (select from public.ia_chamadas)
     or exists (select from public.ia_chaves)
     or exists (select from public.ligacao_agentes)
     or exists (select from public.ligacao_permissoes)
     or exists (select from public.ligacoes)
     or exists (select from public.linhas_telefone)
     or exists (select from public.membros)
     or exists (select from public.mensagens)
     or exists (select from public.nina_ia_reservas)
     or exists (select from public.numeros_teste)
     or exists (select from public.qr_pendentes)
     or exists (select from public.retornos)
     or exists (select from public.rodadas)
     or exists (select from public.telefone_oposicoes) then
    return false;
  end if;

  select array_agg(pt.schemaname || '.' || pt.tablename order by pt.tablename::text collate "C")
    into v_tabelas
    from pg_catalog.pg_publication_tables pt where pt.pubname = 'supabase_realtime';
  if not exists (select from pg_catalog.pg_publication where pubname = 'supabase_realtime')
     or (select count(*) from pg_catalog.pg_trigger
          where tgrelid = 'auth.users'::regclass and not tgisinternal)
          <> 1 then
    return false;
  end if;
  return v_tabelas is null
       and not exists (select from public.motor)
       and not exists (select from public.configuracao)
       and not exists (select from public.etapas)
       and not exists (select from public.ia_precos);
end;
$$;
