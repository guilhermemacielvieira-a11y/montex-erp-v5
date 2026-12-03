-- ============================================================================
-- RESERVA DE ESTOQUE POR OBRA NO GRUPO (ex.: GRUPO AÇO 2026)
-- ============================================================================
-- O saldo do grupo é comum às obras membro (estoque_grupos). Uma RESERVA separa
-- kg de um item do grupo para UMA obra:
--   • restante = reservado − consumo líquido da obra nesse item desde a reserva
--     (baixas do corte − estornos; o estorno devolve a reserva sozinho);
--   • o Kanban de Corte (fluxo_material_obra) mostra para as OUTRAS obras só o
--     saldo livre (saldo − reservas restantes delas); a própria obra vê o livre
--     + a sua reserva. A baixa no banco não é bloqueada (mesma regra do saldo
--     negativo): o app avisa/pede confirmação quando falta.
--   • criar: estoque_reservar (manual) ou estoque_reservar_necessario (reserva
--     o que falta cortar da obra, por perfil, até o saldo livre);
--     cancelar: estoque_reserva_cancelar.
-- ============================================================================

create table if not exists public.estoque_reservas (
  id bigint generated always as identity primary key,
  grupo_obra_id text not null,
  obra_id text not null,
  item_id text not null,
  kg_reservado numeric not null check (kg_reservado > 0),
  status text not null default 'ativa' check (status in ('ativa', 'cancelada')),
  observacoes text,
  usuario text,
  created_at timestamptz not null default now(),
  cancelada_em timestamptz
);
create index if not exists estoque_reservas_item_idx on public.estoque_reservas (item_id) where status = 'ativa';
create index if not exists estoque_reservas_obra_idx on public.estoque_reservas (obra_id) where status = 'ativa';
alter table public.estoque_reservas enable row level security;
drop policy if exists estoque_reservas_leitura on public.estoque_reservas;
create policy estoque_reservas_leitura on public.estoque_reservas for select to authenticated using (true);

-- Situação de cada reserva (consumido / restante)
create or replace view public.estoque_reservas_saldo with (security_invoker = true) as
select r.id, r.grupo_obra_id, r.obra_id, r.item_id, e.chave, e.perfil, e.material,
       r.kg_reservado, r.status, r.observacoes, r.usuario, r.created_at,
       round(greatest(0, coalesce(c.consumo, 0)), 1) consumido_kg,
       case when r.status = 'ativa' then round(greatest(0, r.kg_reservado - greatest(0, coalesce(c.consumo, 0))), 1) else 0 end restante_kg
  from public.estoque_reservas r
  left join public.estoque e on e.id = r.item_id
  left join lateral (
    select sum(case when m.tipo = 'saida' then m.peso else -m.peso end) consumo
      from public.movimentacoes_estoque m
     where m.item_id = r.item_id and m.obra_id = r.obra_id
       and m.origem = 'producao' and m.created_at >= r.created_at
  ) c on true;
grant select on public.estoque_reservas_saldo to authenticated;

-- Livre de um item do grupo = saldo − reservas restantes (de todas as obras)
create or replace function public.estoque_item_livre(p_item text)
returns numeric language sql stable set search_path to 'public' as $$
  select greatest(0, coalesce((select peso_kg from public.estoque where id = p_item), 0)
         - coalesce((select sum(restante_kg) from public.estoque_reservas_saldo where item_id = p_item and status = 'ativa'), 0))
$$;

create or replace function public.estoque_reservar(p_obra text, p_item text, p_kg numeric, p_obs text default null, p_usuario text default null)
returns json language plpgsql security definer set search_path to 'public' as $$
declare v_grupo text; v_item_obra text; v_livre numeric; v_id bigint;
begin
  select grupo_obra_id into v_grupo from public.estoque_grupos where obra_id = p_obra;
  if v_grupo is null then raise exception 'A obra % não pertence a um grupo de estoque', p_obra using errcode = '22023'; end if;
  select obra_id into v_item_obra from public.estoque where id = p_item;
  if v_item_obra is distinct from v_grupo then raise exception 'O item não é do estoque do grupo da obra' using errcode = '22023'; end if;
  if coalesce(p_kg, 0) <= 0 then raise exception 'Quantidade inválida' using errcode = '22023'; end if;
  perform 1 from public.estoque where id = p_item for update;
  v_livre := public.estoque_item_livre(p_item);
  if p_kg > v_livre + 0.05 then
    raise exception 'Saldo livre insuficiente: % kg livres (o resto já está reservado para outras obras)', round(v_livre, 1) using errcode = '22023';
  end if;
  insert into public.estoque_reservas (grupo_obra_id, obra_id, item_id, kg_reservado, observacoes, usuario)
  values (v_grupo, p_obra, p_item, round(p_kg, 1), p_obs, p_usuario) returning id into v_id;
  return json_build_object('ok', true, 'id', v_id, 'kg', round(p_kg, 1), 'livre_antes', round(v_livre, 1));
end;
$$;

create or replace function public.estoque_reserva_cancelar(p_id bigint)
returns json language plpgsql security definer set search_path to 'public' as $$
begin
  update public.estoque_reservas set status = 'cancelada', cancelada_em = now() where id = p_id and status = 'ativa';
  return json_build_object('ok', found);
end;
$$;

-- Reserva o que falta cortar da obra (por chave de estoque), até o livre de cada item
create or replace function public.estoque_reservar_necessario(p_obra text, p_usuario text default null)
returns json language plpgsql security definer set search_path to 'public' as $$
declare v_grupo text; r record; v_quer numeric; v_livre numeric; v_kg numeric;
  v_total numeric := 0; v_n int := 0; v_falta numeric := 0;
begin
  select grupo_obra_id into v_grupo from public.estoque_grupos where obra_id = p_obra;
  if v_grupo is null then raise exception 'A obra % não pertence a um grupo de estoque', p_obra using errcode = '22023'; end if;
  for r in
    with pend as (
      select public.montex_chave_estoque(public.montex_resolver_perfil(perfil), material) chave, sum(coalesce(peso_teorico, 0)) kg
        from public.materiais_corte
       where obra_id = p_obra and lower(coalesce(status_corte, '')) not in ('cortado','concluido','finalizado')
       group by 1)
    select pend.chave, pend.kg, it.id item_id,
           coalesce((select sum(restante_kg) from public.estoque_reservas_saldo s
                      where s.item_id = it.id and s.obra_id = p_obra and s.status = 'ativa'), 0) ja
      from pend
      join lateral (select id from public.estoque e where e.obra_id = v_grupo and e.chave = pend.chave
                     order by updated_at desc nulls last limit 1) it on true
  loop
    v_quer := r.kg - r.ja;
    continue when v_quer <= 0.5;
    perform 1 from public.estoque where id = r.item_id for update;
    v_livre := public.estoque_item_livre(r.item_id);
    v_kg := round(least(v_quer, v_livre), 1);
    v_falta := v_falta + greatest(0, v_quer - v_kg);
    continue when v_kg <= 0.5;
    insert into public.estoque_reservas (grupo_obra_id, obra_id, item_id, kg_reservado, observacoes, usuario)
    values (v_grupo, p_obra, r.item_id, v_kg, 'Reserva automática do que falta cortar', p_usuario);
    v_total := v_total + v_kg; v_n := v_n + 1;
  end loop;
  return json_build_object('ok', true, 'reservas', v_n, 'kg', round(v_total, 1), 'sem_saldo_kg', round(v_falta, 1));
end;
$$;

grant execute on function public.estoque_reservar(text, text, numeric, text, text) to authenticated;
grant execute on function public.estoque_reserva_cancelar(bigint) to authenticated;
grant execute on function public.estoque_reservar_necessario(text, text) to authenticated;
grant execute on function public.estoque_item_livre(text) to authenticated;

-- Kanban de Corte: disponível do grupo descontando reservas de OUTRAS obras
create or replace function public.fluxo_material_obra(p_obra_id text)
returns json
language plpgsql
stable
set search_path to 'public'
as $$
declare
  v_grupo text := (select g.grupo_obra_id from public.estoque_grupos g where g.obra_id = p_obra_id limit 1);
begin
  return (
  with mc as (
    select id, perfil, material, coalesce(peso_teorico, 0) kg,
           lower(coalesce(status_corte, '')) in ('cortado', 'concluido', 'finalizado') cortado,
           baixa_estoque_kg,
           public.montex_chave_estoque(public.montex_resolver_perfil(perfil), material) chave
      from materiais_corte
     where obra_id = p_obra_id
  ),
  reg as (select public.obra_regime_material(p_obra_id) regime),
  res as (
    select s.chave,
           sum(s.restante_kg) filter (where s.obra_id <> p_obra_id) outras,
           sum(s.restante_kg) filter (where s.obra_id = p_obra_id) propria
      from public.estoque_reservas_saldo s
     where v_grupo is not null and s.grupo_obra_id = v_grupo and s.status = 'ativa'
     group by s.chave
  ),
  est as (
    select e.chave,
           sum(e.peso_kg) filter (where v_grupo is not null and e.obra_id = v_grupo) grupo_kg,
           count(*) filter (where v_grupo is not null and e.obra_id = v_grupo) grupo_n,
           sum(e.peso_kg) filter (where e.obra_id = p_obra_id and e.regime_material = reg.regime) obra_kg,
           count(*) filter (where e.obra_id = p_obra_id and e.regime_material = reg.regime) obra_n,
           sum(e.peso_kg) filter (where e.obra_id is null and e.regime_material = 'proprio') fab_kg
      from estoque e, reg
     where e.chave in (select distinct chave from mc)
     group by e.chave
  ),
  ch as (
    select mc.chave, min(mc.perfil) perfil, min(mc.material) material,
           sum(kg) necessario_kg,
           sum(kg) filter (where cortado) cortado_kg,
           sum(kg) filter (where not cortado) a_cortar_kg,
           sum(coalesce(baixa_estoque_kg, 0)) baixado_kg,
           count(*) filter (where not cortado) itens_a_cortar
      from mc group by mc.chave
  )
  select json_build_object(
    'grupo_estoque', v_grupo,
    'chaves', coalesce((
      select json_agg(json_build_object(
        'chave', ch.chave, 'perfil', ch.perfil, 'material', ch.material,
        'necessario_kg', round(ch.necessario_kg, 1),
        'cortado_kg', round(coalesce(ch.cortado_kg, 0), 1),
        'a_cortar_kg', round(coalesce(ch.a_cortar_kg, 0), 1),
        'baixado_kg', round(ch.baixado_kg, 1),
        'itens_a_cortar', ch.itens_a_cortar,
        'estoque_grupo_kg', round(coalesce(est.grupo_kg, 0), 1),
        'reservado_obra_kg', round(coalesce(res.propria, 0), 1),
        'reservado_outras_kg', round(coalesce(res.outras, 0), 1),
        'estoque_obra_kg', round(coalesce(est.obra_kg, 0), 1),
        'estoque_fabrica_kg', round(coalesce(est.fab_kg, 0), 1),
        'origem_estoque', case when coalesce(est.grupo_n, 0) > 0 then 'grupo'
                               when coalesce(est.obra_n, 0) > 0 then 'obra' else 'fabrica' end,
        'disponivel_kg', round(greatest(0, case when coalesce(est.grupo_n, 0) > 0 then coalesce(est.grupo_kg, 0) - coalesce(res.outras, 0)
                                                 when coalesce(est.obra_n, 0) > 0 then coalesce(est.obra_kg, 0)
                                                 else coalesce(est.fab_kg, 0) end), 1)
      ) order by ch.necessario_kg desc)
      from ch left join est on est.chave = ch.chave left join res on res.chave = ch.chave), '[]'::json),
    'itens', coalesce((select json_agg(json_build_object('id', id, 'chave', chave)) from mc), '[]'::json)
  ));
end;
$$;
grant execute on function public.fluxo_material_obra(text) to authenticated;

-- Resumo do grupo para o painel do Estoque, agora com reservas e itens
create or replace function public.estoque_grupo_resumo(p_grupo text)
returns json language sql stable security invoker set search_path to 'public' as $$
  with mem as (select g.obra_id from public.estoque_grupos g where g.grupo_obra_id = p_grupo),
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
        'obra_id', o.id, 'codigo', o.codigo, 'nome', o.nome,
        'necessario_kg', round(coalesce(mc.nec, 0), 1),
        'cortado_kg', round(coalesce(mc.cort, 0), 1),
        'a_cortar_kg', round(coalesce(mc.nec, 0) - coalesce(mc.cort, 0), 1),
        'consumido_grupo_kg', round(coalesce(mv.consumo, 0), 1),
        'reservado_kg', round(coalesce((select sum(restante_kg) from res where res.obra_id = o.id and status = 'ativa'), 0), 1)
      ) order by o.codigo)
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
