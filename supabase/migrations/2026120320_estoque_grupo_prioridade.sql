-- ============================================================================
-- PRIORIDADE ENTRE AS OBRAS DO GRUPO DE ESTOQUE (ex.: GRUPO AÇO 2026)
-- ============================================================================
-- estoque_grupos.prioridade (1 = mais prioritária). Distribuir por prioridade:
-- cancela as reservas AUTOMÁTICAS ativas do grupo e reserva de novo o que
-- falta cortar de cada obra, na ordem da prioridade, até o saldo livre
-- acabar (estoque_reservar_necessario). Reservas MANUAIS são mantidas e
-- continuam valendo antes de tudo.
-- Ordem inicial: código da obra (a mais antiga primeiro).
-- ============================================================================

alter table public.estoque_grupos add column if not exists prioridade int;

update public.estoque_grupos g
   set prioridade = x.ord
  from (select g2.obra_id, row_number() over (partition by g2.grupo_obra_id order by o.codigo, g2.obra_id) ord
          from public.estoque_grupos g2 join public.obras o on o.id = g2.obra_id) x
 where x.obra_id = g.obra_id and g.prioridade is null;

-- Define a ordem: p_ordem = obras do grupo, da mais para a menos prioritária
create or replace function public.estoque_grupo_definir_prioridade(p_grupo text, p_ordem text[])
returns json language plpgsql security definer set search_path to 'public' as $$
declare v_n int;
begin
  if exists (select 1 from unnest(p_ordem) o where o not in (select obra_id from public.estoque_grupos where grupo_obra_id = p_grupo)) then
    raise exception 'Lista contém obra que não é do grupo' using errcode = '22023';
  end if;
  update public.estoque_grupos g
     set prioridade = t.ord
    from unnest(p_ordem) with ordinality t(obra_id, ord)
   where g.grupo_obra_id = p_grupo and g.obra_id = t.obra_id;
  get diagnostics v_n = row_count;
  -- obras fora da lista vão para o fim, na ordem atual
  update public.estoque_grupos g
     set prioridade = array_length(p_ordem, 1) + x.ord
    from (select obra_id, row_number() over (order by prioridade nulls last, obra_id) ord
            from public.estoque_grupos where grupo_obra_id = p_grupo and obra_id <> all (p_ordem)) x
   where g.grupo_obra_id = p_grupo and g.obra_id = x.obra_id;
  return json_build_object('ok', true, 'obras', v_n);
end;
$$;

-- Redistribui as reservas automáticas pela prioridade
create or replace function public.estoque_distribuir_por_prioridade(p_grupo text, p_usuario text default null)
returns json language plpgsql security definer set search_path to 'public' as $$
declare r record; v_res json; v_out jsonb := '[]'::jsonb; v_canc int;
begin
  update public.estoque_reservas
     set status = 'cancelada', cancelada_em = now()
   where grupo_obra_id = p_grupo and status = 'ativa' and observacoes like 'Reserva automática%';
  get diagnostics v_canc = row_count;
  for r in select g.obra_id, o.codigo, g.prioridade
             from public.estoque_grupos g join public.obras o on o.id = g.obra_id
            where g.grupo_obra_id = p_grupo
            order by g.prioridade nulls last, o.codigo
  loop
    v_res := public.estoque_reservar_necessario(r.obra_id, p_usuario);
    v_out := v_out || jsonb_build_object('obra_id', r.obra_id, 'codigo', r.codigo, 'prioridade', r.prioridade,
                                         'kg', (v_res->>'kg')::numeric, 'sem_saldo_kg', (v_res->>'sem_saldo_kg')::numeric);
  end loop;
  return json_build_object('ok', true, 'canceladas', v_canc, 'obras', v_out);
end;
$$;

grant execute on function public.estoque_grupo_definir_prioridade(text, text[]) to authenticated;
grant execute on function public.estoque_distribuir_por_prioridade(text, text) to authenticated;

-- Resumo: membros com prioridade, ordenados por ela
create or replace function public.estoque_grupo_resumo(p_grupo text)
returns json language sql stable security invoker set search_path to 'public' as $$
  with mem as (select g.obra_id, g.prioridade from public.estoque_grupos g where g.grupo_obra_id = p_grupo),
  est as (
    select coalesce(sum(peso_kg), 0) saldo, coalesce(sum(comprado), 0) comprado, count(*) itens,
           count(*) filter (where coalesce(peso_kg, 0) <= 0) zerados
      from public.estoque where obra_id = p_grupo),
  itens_grupo as (select id from public.estoque where obra_id = p_grupo),
  res as (select * from public.estoque_reservas_saldo where grupo_obra_id = p_grupo),
  mc as (
    select obra_id,
           sum(coalesce(peso_teorico, 0)) nec,
           sum(coalesce(peso_teorico, 0)) filter (where lower(coalesce(status_corte, '')) in ('cortado','concluido','finalizado')) cort
      from public.materiais_corte where obra_id in (select obra_id from mem) group by obra_id),
  mv as (
    select m.obra_id,
           sum(case when m.tipo = 'saida' then m.peso else -m.peso end) consumo
      from public.movimentacoes_estoque m
     where m.item_id in (select id from itens_grupo) and m.origem = 'producao'
       and m.obra_id in (select obra_id from mem)
     group by m.obra_id)
  select json_build_object(
    'grupo_id', p_grupo,
    'nome', (select nome from public.obras where id = p_grupo),
    'saldo_kg', round((select saldo from est), 1),
    'entrou_kg', round((select comprado from est), 1),
    'itens', (select itens from est),
    'itens_zerados', (select zerados from est),
    'reservado_kg', round(coalesce((select sum(restante_kg) from res where status = 'ativa'), 0), 1),
    'membros', coalesce((
      select json_agg(json_build_object(
        'obra_id', o.id, 'codigo', o.codigo, 'nome', o.nome, 'prioridade', mem.prioridade,
        'necessario_kg', round(coalesce(mc.nec, 0), 1),
        'cortado_kg', round(coalesce(mc.cort, 0), 1),
        'a_cortar_kg', round(coalesce(mc.nec, 0) - coalesce(mc.cort, 0), 1),
        'consumido_grupo_kg', round(coalesce(mv.consumo, 0), 1),
        'reservado_kg', round(coalesce((select sum(restante_kg) from res where res.obra_id = o.id and status = 'ativa'), 0), 1)
      ) order by mem.prioridade nulls last, o.codigo)
      from mem join public.obras o on o.id = mem.obra_id
      left join mc on mc.obra_id = mem.obra_id
      left join mv on mv.obra_id = mem.obra_id), '[]'::json),
    'itens_lista', coalesce((
      select json_agg(json_build_object(
        'id', e.id, 'perfil', e.perfil, 'material', e.material, 'saldo_kg', round(coalesce(e.peso_kg, 0), 1),
        'reservado_kg', round(coalesce(rs.r, 0), 1),
        'livre_kg', round(greatest(0, coalesce(e.peso_kg, 0) - coalesce(rs.r, 0)), 1)
      ) order by e.perfil)
      from public.estoque e
      left join (select item_id, sum(restante_kg) r from res where status = 'ativa' group by item_id) rs on rs.item_id = e.id
      where e.obra_id = p_grupo), '[]'::json),
    'reservas', coalesce((
      select json_agg(json_build_object(
        'id', r.id, 'obra_id', r.obra_id, 'item_id', r.item_id, 'perfil', r.perfil, 'material', r.material,
        'kg_reservado', r.kg_reservado, 'consumido_kg', r.consumido_kg, 'restante_kg', r.restante_kg,
        'observacoes', r.observacoes, 'created_at', r.created_at
      ) order by r.created_at desc)
      from res r where r.status = 'ativa' and r.restante_kg > 0), '[]'::json)
  );
$$;
grant execute on function public.estoque_grupo_resumo(text) to authenticated;
