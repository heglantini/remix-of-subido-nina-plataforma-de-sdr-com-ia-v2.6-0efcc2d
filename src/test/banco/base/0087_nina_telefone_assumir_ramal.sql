-- Atribui o Chat quando a equipe aceita o áudio da ligação reservada na aba.
-- Depende da linha de telefone (0080), do pedido (0024) e de assumir_conversa (0069).
do $$
begin
  if to_regclass('public.linhas_telefone') is null
     or to_regprocedure('public.ligacao_passar_para_equipe(uuid)') is null
     or to_regprocedure('public.assumir_conversa(uuid)') is null then
    raise exception 'Falta a base da telefonia';
  end if;
end;
$$;

create or replace function public.telefone_assumir_ramal(
  p_linha uuid, p_aba uuid, p_toque uuid, p_origem text
) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_membro uuid := public.membro_atual();
  v_pr jsonb;
  v_conversa uuid;
  v_espera timestamptz;
  v_agora numeric;
begin
  if p_aba is null or p_toque is null or p_origem is null or length(p_origem) <> 64 then
    return false;
  end if;
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  perform 1 from public.membros where id = v_membro and ativo for share;
  if not found or not exists (select 1 from public.configuracao where id = 1 and modo_teste is false) then
    return false;
  end if;

  -- Somente o servidor escreve a reserva. A tela não indica a conversa nem o responsável.
  select l.parametros -> 'presencaRamal' into v_pr
    from public.linhas_telefone l
   where l.id = p_linha and l.situacao = 'ativa' and l.provedor = 'sip' and l.preset = 'zadarma'
     and l.parametros ->> 'transferencia' = 'navegador'
   for share;
  if not found or v_pr ->> 'estado' is distinct from 'ocupado'
     or v_pr ->> 'aba' is distinct from encode(sha256(convert_to(p_aba::text, 'UTF8')), 'hex')
     or v_pr ->> 'toque' is distinct from p_toque::text
     or v_pr #>> '{pedido,membro}' is distinct from v_membro::text then
    return false;
  end if;

  -- O pós da IA pode chegar antes do aceite. A origem é a desta ligação, nunca só o final.
  select g.conversa_id into v_conversa from public.ligacoes g
   where g.id = (v_pr #>> '{pedido,ligacao}')::uuid and g.linha_id = p_linha
     and g.canal = 'telefone' and g.passou_equipe
     and encode(sha256(convert_to(p_toque::text || ':' || g.numero_externo, 'UTF8')), 'hex') = p_origem
   for share;
  if not found then return false; end if;

  -- O gatilho da ligação e a entrada na espera usam o mesmo now() na passagem.
  -- Guarde os microssegundos. Uma devolução seguida de outro pedido invalida o toque.
  select c.aguardando_humano_desde into v_espera from public.conversas c
   where c.id = v_conversa and c.modo = 'humano' and c.motivo_humano = 'nina_passou'
     and c.responsavel_id is null for update;
  v_agora := extract(epoch from clock_timestamp()) * 1000;
  if v_espera is null or v_espera is distinct from (v_pr #>> '{pedido,desde}')::timestamptz
     or coalesce((v_pr ->> 'reservadoAte')::numeric, 0) <= v_agora
     or coalesce((v_pr ->> 'ate')::numeric, 0) <= v_agora then
    return false;
  end if;
  perform public.assumir_conversa(v_conversa);
  return true;
end;
$$;
revoke execute on function public.telefone_assumir_ramal(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.telefone_assumir_ramal(uuid, uuid, uuid, text) to authenticated;
