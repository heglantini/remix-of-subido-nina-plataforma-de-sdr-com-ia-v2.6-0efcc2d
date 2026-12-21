-- nina_modo_distribuicao. Envio unico depois da base 0087, antes do site e das Edges.
-- A migration nao ativa o modo, nao grava dados e nao instala gatilho no Auth.
-- O remix recebe a estrutura vazia. A ativacao, exclusiva do dono na copia
-- fechada, so aceita banco virgem e nunca retira dados nem agendamentos.
-- As sete funcoes da base preservam a assinatura e o acesso anteriores.
-- Duas rotinas passam a ser internas. Apenas o dono pode executa-las.
-- Os novos pontos de entrada preservam os nomes, argumentos e retornos antigos.
do $$
declare
  v_mudou text;
begin
  if to_regprocedure('public.telefone_assumir_ramal(uuid,uuid,uuid,text)') is null then
    raise exception 'falta_nina_telefone_assumir_ramal';
  end if;
  select string_agg(e.nome, ', ' order by e.nome) into v_mudou
    from (values
      ('preparar_copia()', 'e34f0f69590f108ce8ad739ff59bad0b', '4ad97b917b4aca043254109bca90947b'),
      ('motor_endereco_edge(text)', '8cc1d95f3c015f279dc9ed0a7add98ee', 'cc5d50349df17f18b29604c31691bd41'),
      ('motor_endereco(text)', '5034058e765c57b02b1b63ff2319bcc3', '4615e5f5b1c27625a668efcc0b0ad130'),
      ('acordar_motor(boolean)', 'b0850046d633e1785369475975a8de47', '2ee29cf2314f9e90cb501538de22e0f6'),
      ('motor_confere(text)', 'c5edced3ea87acf59da21897c95f0a6c', 'ea7c6436e9331d23dc16b1e11d99551f'),
      ('manutencao_nina()', '5be3d1f34d0625e15ebef035da036025', '2055eeac4716c52bb2302e380d027c7f'),
      ('relogio_retornos()', 'f83b6c2e61e84584f47a3d8d769c74a6', '57c6684ecf2f0854a09eebbf1eac54ce')
    ) e(nome, antes, depois)
    left join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)
   where p.oid is null or p.proowner <> current_user::regrole
      or md5(p.prosrc) not in (e.antes, e.depois);
  if v_mudou is not null then
    raise exception 'base_divergente_distribuicao: %', v_mudou;
  end if;

  -- Conserva os corpos instalados sem redefinir o preparo ou o toque.
  -- Nao mover objetos com dependencias vinculadas ao OID anterior.
  if to_regprocedure('public.nina_preparar_instalacao()') is null then
    if (select md5(prosrc) from pg_catalog.pg_proc
         where oid = 'public.preparar_copia()'::regprocedure) is distinct from 'e34f0f69590f108ce8ad739ff59bad0b'
       or exists (select from pg_catalog.pg_depend
                   where refclassid = 'pg_catalog.pg_proc'::regclass
                     and refobjid = 'public.preparar_copia()'::regprocedure) then
      raise exception 'base_divergente_distribuicao: preparar_copia()';
    end if;
    alter function public.preparar_copia() rename to nina_preparar_instalacao;
  elsif not exists (
    select from pg_catalog.pg_proc p, pg_catalog.pg_proc q
     where p.oid = 'public.nina_preparar_instalacao()'::regprocedure
       and p.proowner = current_user::regrole and p.prosecdef
       and p.proconfig[1] = 'search_path=""' and md5(p.prosrc) = 'e34f0f69590f108ce8ad739ff59bad0b'
       and q.oid = 'public.preparar_copia()'::regprocedure and md5(q.prosrc) = '4ad97b917b4aca043254109bca90947b'
  ) then
    raise exception 'base_divergente_distribuicao: nina_preparar_instalacao()';
  end if;
  revoke all on function public.nina_preparar_instalacao() from public, anon, authenticated, service_role;

  if to_regprocedure('public.nina_acordar_instalacao(boolean)') is null then
    if (select md5(prosrc) from pg_catalog.pg_proc
         where oid = 'public.acordar_motor(boolean)'::regprocedure) is distinct from 'b0850046d633e1785369475975a8de47'
       or exists (select from pg_catalog.pg_depend
                   where refclassid = 'pg_catalog.pg_proc'::regclass
                     and refobjid = 'public.acordar_motor(boolean)'::regprocedure) then
      raise exception 'base_divergente_distribuicao: acordar_motor(boolean)';
    end if;
    alter function public.acordar_motor(boolean) rename to nina_acordar_instalacao;
  elsif not exists (
    select from pg_catalog.pg_proc p, pg_catalog.pg_proc q
     where p.oid = 'public.nina_acordar_instalacao(boolean)'::regprocedure
       and p.proowner = current_user::regrole and p.prosecdef
       and p.proconfig[1] = 'search_path=""' and md5(p.prosrc) = 'b0850046d633e1785369475975a8de47'
       and q.oid = 'public.acordar_motor(boolean)'::regprocedure and md5(q.prosrc) = '2ee29cf2314f9e90cb501538de22e0f6'
  ) then
    raise exception 'base_divergente_distribuicao: nina_acordar_instalacao(boolean)';
  end if;
  revoke all on function public.nina_acordar_instalacao(boolean) from public, anon, authenticated, service_role;
end;
$$;

create table if not exists public.distribuicao_nina (
  id boolean primary key default true check (id),
  contrato integer not null check (contrato = 1),
  projeto uuid not null check (projeto <> '00000000-0000-0000-0000-000000000000'),
  ref text not null check (ref ~ '^[a-z0-9]{20}$'),
  canal text not null check (canal in ('via', 'subido')),
  versao integer not null check (versao > 0),
  pedido uuid not null check (pedido <> '00000000-0000-0000-0000-000000000000' and pedido <> projeto),
  vez integer not null check (vez > 0)
);
alter table public.distribuicao_nina enable row level security;
revoke all on table public.distribuicao_nina from public, anon, authenticated, service_role;

-- A Edge manda canal nulo. Mesmo nela a marca exige o ref certo.
-- Sem SELECT efetivo, falhar em vez de interpretar RLS como ausencia.
create or replace function public.modo_distribuicao_nina(p_ref text, p_canal text)
returns jsonb language plpgsql stable security definer
set search_path = ''
set row_security = off
as $$
declare
  v public.distribuicao_nina%rowtype;
begin
  if p_ref is null or p_ref !~ '^[a-z0-9]{20}$'
     or (p_canal is not null and p_canal not in ('via', 'subido')) then
    raise exception 'distribuicao_parametros_invalidos';
  end if;
  begin
    select * into strict v from public.distribuicao_nina;
  exception when no_data_found then
    -- A previa da copia fechada so exibe a pagina. Uma instalacao
    -- independente inicia o preparo pelo fluxo de criar a primeira conta.
    if not exists (select from public.motor) then
      return jsonb_build_object('modo', 'nova');
    end if;
    return jsonb_build_object('modo', 'normal');
  end;
  if v.id is not true or v.contrato is distinct from 1 or v.ref is distinct from p_ref
     or v.canal is null or v.canal not in ('via', 'subido')
     or (p_canal is not null and v.canal is distinct from p_canal)
     or v.projeto is null or v.projeto = '00000000-0000-0000-0000-000000000000' then
    raise exception 'distribuicao_divergente';
  end if;
  if p_canal is null then
    return jsonb_build_object('modo', 'modelo');
  end if;
  return jsonb_build_object('modo', 'modelo', 'projeto', v.projeto);
end;
$$;
revoke all on function public.modo_distribuicao_nina(text,text) from public, anon, authenticated, service_role;
grant execute on function public.modo_distribuicao_nina(text,text) to anon, authenticated, service_role;

-- So a ativacao pede a trava exclusiva. Chamadas normais continuam concorrentes.
-- A leitura VOLATILE em READ COMMITTED ve a marca mesmo depois de esperar.
create or replace function public.nina_modelo_sob_trava()
returns boolean language plpgsql volatile security invoker
set search_path = ''
set row_security = off
as $$
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'distribuicao_exige_read_committed';
  end if;
  perform pg_advisory_xact_lock_shared(191206, 1);
  return exists (select from public.distribuicao_nina);
end;
$$;
revoke all on function public.nina_modelo_sob_trava() from public, anon, authenticated, service_role;

-- CREATE TRIGGER espera quem ja inseria e barra novos INSERT ate o commit.
-- Uma transacao com foto fixa anterior ao DDL tampouco pode ignorar a marca.
-- Se a estrutura do gatilho vier no remix sem dados, o cadastro funciona.
create or replace function public.tg_nina_recusar_conta_modelo()
returns trigger language plpgsql volatile security definer
set search_path = ''
set row_security = off
as $$
begin
  if exists (select from public.distribuicao_nina)
     or not exists (select from pg_catalog.pg_trigger t
                     where t.tgrelid = tg_relid and t.tgname = tg_name) then
    raise exception 'distribuicao_cadastro_bloqueado';
  end if;
  return new;
end;
$$;
revoke all on function public.tg_nina_recusar_conta_modelo() from public, anon, authenticated, service_role;


-- Base 0075, com a guarda de distribuicao.
create or replace function public.preparar_copia()
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.nina_modelo_sob_trava() then
    return 'modelo';
  end if;
  return public.nina_preparar_instalacao();
end;
$$;
revoke all on function public.preparar_copia() from public, anon, authenticated, service_role;
grant execute on function public.preparar_copia() to service_role;

-- Base 0058, com a guarda de distribuicao.
create or replace function public.motor_endereco_edge(p_ref text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url  text;
  v_edge text;
begin
  if public.nina_modelo_sob_trava() then
    return false;
  end if;
  if p_ref is null or p_ref !~ '^[a-z0-9]{20}$' then
    return false;
  end if;
  v_url := 'https://' || p_ref || '.supabase.co/functions/v1/nina-worker';
  insert into public.motor (id) values (true)
  on conflict (id) do nothing;
  select mo.url_edge into v_edge
    from public.motor mo where mo.id
     for update;
  if v_edge is null then
    update public.motor mo
       set url_edge = v_url, url_em = now()
     where mo.id;
    return true;
  end if;
  return v_edge = v_url;
end;
$$;
revoke all on function public.motor_endereco_edge(text) from public, anon, authenticated, service_role;
grant execute on function public.motor_endereco_edge(text) to service_role;

-- Base 0058, com a guarda de distribuicao.
create or replace function public.motor_endereco(p_url text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.nina_modelo_sob_trava() then
    return false;
  end if;
  insert into public.motor (id) values (true)
  on conflict (id) do nothing;
  if p_url is null
     or char_length(p_url) > 261
     or p_url !~ '^https://([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]([a-z0-9-]*[a-z0-9])?$' then
    return false;
  end if;
  -- novo (edge): depois do registro da edge, o endereço do site não muda mais
  update public.motor mo
     set url = p_url, url_em = now()
   where mo.id and mo.url is distinct from p_url
     and mo.url_edge is null;
  return found;
end;
$$;
revoke all on function public.motor_endereco(text) from public, anon, authenticated, service_role;
grant execute on function public.motor_endereco(text) to service_role;

-- Base 0058, com a guarda de distribuicao.
create or replace function public.acordar_motor(p_renovar boolean default false)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.nina_modelo_sob_trava() then
    return 'modelo';
  end if;
  return public.nina_acordar_instalacao(p_renovar);
end;
$$;
revoke all on function public.acordar_motor(boolean) from public, anon, authenticated, service_role;
grant execute on function public.acordar_motor(boolean) to service_role;

-- Base 0020, com a guarda de distribuicao.
create or replace function public.motor_confere(p_chave text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return p_chave is not null
     and not exists (select from public.distribuicao_nina)
     and exists (select 1 from public.motor mo where mo.id and mo.chave = p_chave);
end;
$$;
revoke all on function public.motor_confere(text) from public, anon, authenticated, service_role;
grant execute on function public.motor_confere(text) to service_role;

-- Base 0083, com a guarda de distribuicao.
create or replace function public.manutencao_nina()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.nina_modelo_sob_trava() then
    return;
  end if;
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
revoke all on function public.manutencao_nina() from public, anon, authenticated, service_role;

-- Base 0051, com a guarda de distribuicao.
create or replace function public.relogio_retornos()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_algum   boolean;
  v_recente boolean;
  v_preso   boolean;
  v_visto   timestamptz;
  v_andando boolean;
begin
  if public.nina_modelo_sob_trava() then
    return;
  end if;
  begin
    perform public.retornos_varrer(500);
  exception when others then
    raise warning 'retornos_varrer_falhou: %', sqlerrm;
  end;

  begin
    select count(*) > 0, coalesce(bool_or(p.pronto_em > now() - interval '10 minutes'), false)
      into v_algum, v_recente
      from public.retornos_prontos() p
     where p.pronto_em <= now();
    -- desligados, a irmã não pega o item pronto: o toque seria à toa (o preso, abaixo, continua)
    v_algum := v_algum and public.retornos_ligados();
    v_preso := exists (
                 select 1 from public.rodadas r
                  where r.status = 'rodando' and r.retorno_id is not null
                    and r.iniciada_em < now() - interval '5 minutes')
            or (public.whatsapp_conectado_desde() is not null
                and exists (
                  select 1 from public.retornos rt
                    join public.mensagens m on m.rodada_id = rt.rodada_id
                   where rt.status = 'saindo' and rt.expira_em > now()
                     and m.direcao = 'saida' and m.origem = 'nina'
                     and ((m.status = 'na_fila'
                           and coalesce(m.enviar_apos, m.criado_em) < now() - interval '1 minute')
                          or (m.status = 'enviando'
                              and coalesce(m.status_em, m.criado_em) < now() - interval '2 minutes'))));
    select cf.worker_visto_em into v_visto from public.configuracao cf where cf.id = 1;
    -- a pilha está andando: uma rodada qualquer (de retorno, de lembrete ou de resposta ao lead)
    -- terminou há menos de 3 min, concluída ou com falha (usa o índice rodadas_terminada)
    v_andando := v_algum and not v_recente and exists (
                   select 1 from public.rodadas r
                    where r.status in ('concluida', 'falhou')
                      and r.terminada_em > now() - interval '3 minutes'
                      -- novo (permissão no chat, v3): sem a rodada
                      -- administrativa (sem passos, sem retorno e sem
                      -- entrada do lead: o pedido de permissão, base
                      -- 0041, e o aviso de ligação, base 0028)
                      and (r.status = 'falhou' or r.passos > 0 or r.retorno_id is not null
                           or exists (select 1 from public.mensagens e0
                                       where e0.rodada_id = r.id
                                         and e0.direcao = 'entrada')));
    if v_preso
       or (v_algum and (((v_recente or v_andando) and public.retornos_no_ar())
                        or coalesce(v_visto, '-infinity'::timestamptz) < now() - interval '10 minutes')) then
      perform public.acordar_motor(false);
    end if;
  exception when others then
    raise warning 'relogio_retornos_toque_falhou: %', sqlerrm;
  end;

  -- novo (permissão no chat, v13; 11ª reconferência do Sol 6.2): o evento do webhook pronto para o
  -- worker, pela regra da pegar_eventos_pendentes (base 0020): não processado, com menos de 5
  -- tentativas, recebido há mais de 30 s e sem a trava de 2 min. A ligacao_permissao_confirmar
  -- devolve à fila a resposta e o status do pedido que chegaram antes dela, e o toque dela podia não
  -- chegar ao worker (falhou, ou um toque recente cuja chamada não os viu): sem outro
  -- acontecimento, o evento ficava parado até a limpeza de 30 dias. Num bloco à parte: um defeito
  -- nos retornos não segura este toque, e o toque de cima, se saiu, faz este dar 'recente' (o
  -- tocado_em desta transação). Pela acordar_motor(false): com o worker visto ou tocado há menos de
  -- 40 s, não toca (a chamada em curso termina com a leitura das pendências, que vê o evento
  -- vencido e pede a próxima). O esgotado (5 tentativas) e o preso na trava não contam, e o worker
  -- pega todo evento pronto na 1ª passada de cada chamada, gastando uma tentativa: o mesmo evento
  -- acorda o worker no máximo 5 vezes. A busca é pelo índice eventos_webhook_pendentes (recebido_em,
  -- só os não processados), que guarda os esgotados até a limpeza de 30 dias
  begin
    if exists (select 1 from public.eventos_webhook e
                where e.processado_em is null
                  and e.recebido_em < now() - interval '30 seconds'
                  and e.tentativas < 5
                  and (e.pego_em is null or e.pego_em < now() - interval '2 minutes')) then
      perform public.acordar_motor(false);
    end if;
  exception when others then
    raise warning 'relogio_eventos_toque_falhou: %', sqlerrm;
  end;
end;
$$;
revoke all on function public.relogio_retornos() from public, anon, authenticated, service_role;


-- Somente estrutura vazia, antes e depois de gravar a marca. O preparo
-- transacional da Nina sempre cria motor ANTES de agendar qualquer tarefa.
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
     or exists (select from (values ('anon'),('authenticated'),('service_role')) r(papel)
                 where has_table_privilege(r.papel, 'public.distribuicao_nina',
                                           'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
                    or has_any_column_privilege(r.papel, 'public.distribuicao_nina',
                                                'SELECT,INSERT,UPDATE,REFERENCES'))
     or exists (select from pg_catalog.pg_policy where polrelid = 'public.distribuicao_nina'::regclass)
     or exists (select from pg_catalog.pg_class c, aclexplode(c.relacl) a
                 where c.oid in ('public.distribuicao_nina'::regclass,'public.motor'::regclass)
                   and a.grantee <> c.relowner)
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
revoke all on function public.nina_estado_distribuicao() from public, anon, authenticated, service_role;

-- Conferencia independente: somente leitura e sem conserto implicito.
create or replace function public.conferir_distribuicao_nina(
  p_projeto uuid, p_ref text, p_canal text, p_versao integer, p_pedido uuid, p_vez integer
) returns boolean language plpgsql stable security invoker
set search_path = ''
set row_security = off
as $$
begin
  if (select count(*) from public.distribuicao_nina) <> 1 then
    return false;
  end if;
  perform 1 from public.distribuicao_nina d
    where d.id and d.contrato = 1 and d.projeto = p_projeto and d.ref = p_ref
      and d.canal = p_canal and d.versao = p_versao and d.pedido = p_pedido and d.vez = p_vez;
  if not found then
    return false;
  end if;
  return public.nina_estado_distribuicao() is true;
end;
$$;
revoke all on function public.conferir_distribuicao_nina(uuid,text,text,integer,uuid,integer)
  from public, anon, authenticated, service_role;

-- O dono das migrations e das rotinas e o unico executor. Erro desfaz
-- gatilho e marca juntos. Uma repeticao so confirma.
create or replace function public.ativar_distribuicao_nina(
  p_projeto uuid, p_ref text, p_canal text, p_versao integer, p_pedido uuid, p_vez integer
) returns boolean language plpgsql volatile security invoker
set search_path = ''
set row_security = off
set lock_timeout = '2s'
as $$
declare
  v_limite timestamptz := clock_timestamp() + interval '5 seconds';
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'distribuicao_exige_read_committed';
  end if;
  if p_projeto is null or p_projeto = '00000000-0000-0000-0000-000000000000'
     or p_ref is null or p_ref !~ '^[a-z0-9]{20}$'
     or p_canal is null or p_canal not in ('via','subido')
     or p_versao is null or p_versao < 1
     or p_pedido is null or p_pedido = '00000000-0000-0000-0000-000000000000'
     or p_pedido = p_projeto or p_vez is null or p_vez < 1 then
    raise exception 'distribuicao_alvo_invalido';
  end if;

  perform pg_advisory_xact_lock(191206, 1);
  if not exists (select from public.distribuicao_nina) then
    -- SHARE ROW EXCLUSIVE em auth.users ate o commit, antes de contar.
    -- CREATE simples recusa um gatilho homonimo inesperado.
    create trigger nina_recusar_conta_modelo
      before insert on auth.users for each row execute function public.tg_nina_recusar_conta_modelo();

    -- Depois do Auth para nao inverter a ordem do primeiro cadastro.
    -- Nao ha escrita em nenhuma das tabelas operacionais.
    lock table
      public.auditoria, public.conexao_eventos, public.conexoes,
      public.configuracao, public.consultora_perguntas, public.contato_etapa_historico,
      public.contato_identificadores, public.contatos, public.contexto_documentos,
      public.contexto_versoes, public.conversa_eventos, public.conversas,
      public.convites, public.distribuicao_nina, public.etapas,
      public.eventos_webhook, public.ia_chamadas, public.ia_chaves,
      public.ia_precos, public.ligacao_agentes, public.ligacao_permissoes,
      public.ligacoes, public.linhas_telefone, public.membros,
      public.mensagens, public.motor, public.nina_ia_reservas,
      public.numeros_teste, public.qr_pendentes, public.retornos,
      public.rodadas, public.telefone_oposicoes
      in share mode nowait;
    if public.nina_estado_distribuicao() is not true then
      raise exception 'distribuicao_estado_invalido';
    end if;
    insert into public.distribuicao_nina (contrato, projeto, ref, canal, versao, pedido, vez)
      values (1, p_projeto, p_ref, p_canal, p_versao, p_pedido, p_vez);
  end if;

  if public.conferir_distribuicao_nina(p_projeto,p_ref,p_canal,p_versao,p_pedido,p_vez) is not true then
    raise exception 'distribuicao_nao_confirmada';
  end if;
  if clock_timestamp() > v_limite then
    raise exception 'distribuicao_prazo_excedido';
  end if;
  return true;
end;
$$;
revoke all on function public.ativar_distribuicao_nina(uuid,text,text,integer,uuid,integer)
  from public, anon, authenticated, service_role;
