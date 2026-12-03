-- ============================================================================
-- Resumo do estoque UNIFICADO (grupo de estoque) para o painel do Estoque
-- ============================================================================
-- Saldo/entradas do grupo e, por obra membro: necessário (lista de corte),
-- cortado, a cortar e consumido do grupo (baixas do corte nos itens do grupo).
-- ============================================================================
create or replace function public.estoque_grupo_resumo(p_grupo text)
returns json language sql stable security invoker set search_path to 'public' as $$
  with mem as (select g.obra_id from public.estoque_grupos g where g.grupo_obra_id = p_grupo),
  est as (
    select coalesce(sum(peso_kg), 0) saldo, coalesce(sum(comprado), 0) comprado, count(*) itens,
           count(*) filter (where coalesce(peso_kg, 0) <= 0) zerados
      from public.estoque where obra_id = p_grupo),
  itens_grupo as (select id from public.estoque where obra_id = p_grupo),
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
    'membros', coalesce((
      select json_agg(json_build_object(
        'obra_id', o.id, 'codigo', o.codigo, 'nome', o.nome,
        'necessario_kg', round(coalesce(mc.nec, 0), 1),
        'cortado_kg', round(coalesce(mc.cort, 0), 1),
        'a_cortar_kg', round(coalesce(mc.nec, 0) - coalesce(mc.cort, 0), 1),
        'consumido_grupo_kg', round(coalesce(mv.consumo, 0), 1)
      ) order by o.codigo)
      from mem join public.obras o on o.id = mem.obra_id
      left join mc on mc.obra_id = mem.obra_id
      left join mv on mv.obra_id = mem.obra_id), '[]'::json)
  );
$$;
grant execute on function public.estoque_grupo_resumo(text) to authenticated;
