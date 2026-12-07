-- ============================================================================
-- COMPOSIÇÃO DAS MARCAS por planilha + baixa automática usando a composição
-- ============================================================================
-- 1) composicao_importar(obra, itens, substituir): grava composicao_marcas
--    (marca × pos × qtd por unidade) numa transação. substituir = apaga a
--    composição anterior das marcas da planilha antes de gravar.
-- 2) fluxo_autobaixa_marca: marca COM composição importada baixa EXATO por
--    posição (unidades novas × qtd/un, limitado pela demanda em produção de
--    todas as marcas que usam a POS e pelo já cortado). Marca sem composição
--    continua peça única → família. POS da composição saem dos "pools" da
--    estimativa por família.
-- ============================================================================

create or replace function public.composicao_importar(p_obra text, p_itens jsonb, p_substituir boolean default true)
returns json language plpgsql security invoker set search_path to 'public' as $$
declare v_apagadas int := 0; v_gravadas int; v_marcas int;
begin
  if p_obra is null or jsonb_typeof(p_itens) <> 'array' then
    raise exception 'Parâmetros inválidos' using errcode = '22023';
  end if;
  create temporary table _comp on commit drop as
    select upper(trim(x->>'marca')) marca, upper(trim(x->>'pos')) pos, sum((x->>'qtd')::numeric) qtd
      from jsonb_array_elements(p_itens) x
     where coalesce(trim(x->>'marca'), '') <> '' and coalesce(trim(x->>'pos'), '') <> '' and (x->>'qtd')::numeric > 0
     group by 1, 2;
  if p_substituir then
    delete from public.composicao_marcas c using (select distinct marca from _comp) t
     where c.obra_id = p_obra and upper(trim(c.marca)) = t.marca;
    get diagnostics v_apagadas = row_count;
  end if;
  insert into public.composicao_marcas (obra_id, marca, pos, qtd_por_unidade, origem, updated_at)
  select p_obra, marca, pos, round(qtd, 4), 'planilha', now() from _comp
  on conflict (obra_id, marca, pos) do update set qtd_por_unidade = excluded.qtd_por_unidade, origem = excluded.origem, updated_at = now();
  get diagnostics v_gravadas = row_count;
  select count(distinct marca) into v_marcas from _comp;
  drop table _comp;
  return json_build_object('ok', true, 'marcas', v_marcas, 'ligacoes', v_gravadas, 'apagadas', v_apagadas);
end;
$$;
grant execute on function public.composicao_importar(text, jsonb, boolean) to authenticated;

create or replace function public.fluxo_autobaixa_marca(p_obra text, p_marca text)
returns json language plpgsql security definer set search_path to 'public' as $$
declare
  m text := upper(trim(coalesce(p_marca, '')));
  v_tot numeric; v_prod numeric; v_kg numeric; v_tipo text;
  v_wm numeric; v_delta numeric; v_delta_kg numeric; v_rows int;
  v_pos text; v_pq numeric; v_reg numeric; v_qpu numeric; v_after numeric; v_before numeric; v_inc numeric;
  v_cortado_kg numeric := 0; v_linhas int := 0; v_ref text;
  l record; pl record; cp record; n numeric; v_dem numeric;
  v_modo text := 'nenhum'; v_pools jsonb := '[]'::jsonb;
begin
  if p_obra is null or m = '' then return json_build_object('ok', false, 'motivo', 'sem obra/marca'); end if;

  select coalesce(sum(greatest(coalesce(quantidade, 1), 0)), 0),
         coalesce(sum(greatest(coalesce(quantidade, 1), 0)) filter (where lower(coalesce(etapa, 'aguardando')) <> 'aguardando'), 0),
         coalesce(sum(coalesce(peso_total, 0)), 0), min(tipo)
    into v_tot, v_prod, v_kg, v_tipo
    from public.pecas_producao where obra_id = p_obra and upper(trim(marca)) = m;

  -- 1ª vez que a marca aparece: registra a marca d'água, sem baixa (histórico/importação)
  insert into public.fluxo_autobaixa_marcas (obra_id, marca, un_contabilizadas)
  values (p_obra, m, v_prod) on conflict do nothing;
  get diagnostics v_rows = row_count;
  if v_rows = 1 then return json_build_object('ok', true, 'inicializado', true, 'em_producao', v_prod); end if;

  select un_contabilizadas into v_wm from public.fluxo_autobaixa_marcas
   where obra_id = p_obra and marca = m for update;
  v_delta := v_prod - v_wm;
  if v_delta <= 0 then return json_build_object('ok', true, 'delta', 0); end if;
  update public.fluxo_autobaixa_marcas set un_contabilizadas = v_prod, updated_at = now()
   where obra_id = p_obra and marca = m;
  v_delta_kg := case when v_tot > 0 then v_kg * v_delta / v_tot else 0 end;
  v_ref := 'marca ' || m;

  -- (0) COMPOSIÇÃO importada (composicao_marcas): exato por posição
  if exists (select 1 from public.composicao_marcas where obra_id = p_obra and upper(trim(marca)) = m) then
    v_modo := 'composicao';
    for cp in select upper(trim(pos)) pos, sum(qtd_por_unidade) qpu
                from public.composicao_marcas where obra_id = p_obra and upper(trim(marca)) = m group by 1 loop
      select coalesce(sum(greatest(coalesce(quantidade, 1), 0)), 0),
             coalesce(sum(greatest(coalesce(quantidade, 1), 0)) filter (where lower(coalesce(status_corte, '')) in ('cortado','concluido','finalizado')), 0)
        into v_pq, v_reg
        from public.materiais_corte where obra_id = p_obra and upper(trim(marca)) = cp.pos;
      continue when v_pq <= 0;
      -- demanda em produção de TODAS as marcas que usam esta posição
      select coalesce(sum(pr.un * c.qtd_por_unidade), 0) into v_dem
        from public.composicao_marcas c
        join (select upper(trim(marca)) mm,
                     coalesce(sum(greatest(coalesce(quantidade, 1), 0)) filter (where lower(coalesce(etapa, 'aguardando')) <> 'aguardando'), 0) un
                from public.pecas_producao where obra_id = p_obra group by 1) pr on pr.mm = upper(trim(c.marca))
       where c.obra_id = p_obra and upper(trim(c.pos)) = cp.pos;
      v_after := least(v_pq, v_dem);
      v_before := least(v_pq, greatest(0, v_dem - v_delta * cp.qpu));
      v_inc := least(v_after - v_before, v_after - v_reg);
      for l in select id, greatest(coalesce(quantidade, 1), 1) q from public.materiais_corte
                where obra_id = p_obra and upper(trim(marca)) = cp.pos
                  and lower(coalesce(status_corte, '')) not in ('cortado','concluido','finalizado')
                order by length(id), id loop
        exit when v_inc <= 0.0005;
        n := least(l.q, ceil(v_inc - 0.0005));
        v_cortado_kg := v_cortado_kg + public.fluxo_cortar_qtd(l.id, n, v_ref);
        v_linhas := v_linhas + 1;
        v_inc := v_inc - n;
      end loop;
    end loop;
    return json_build_object('ok', true, 'modo', v_modo, 'marca', m, 'unidades', v_delta,
                             'linhas', v_linhas, 'kg', round(v_cortado_kg, 1));
  end if;

  -- (1) POS ligada à marca (peça única)
  select upper(trim(marca)) into v_pos from public.materiais_corte
   where obra_id = p_obra and upper(trim(marca)) = m limit 1;
  if v_pos is null then
    select upper(trim(mc.marca)) into v_pos from public.materiais_corte mc
     where mc.obra_id = p_obra and mc.peca_id is not null
       and split_part(mc.peca_id, '__split_', 1) in (
         select split_part(id, '__split_', 1) from public.pecas_producao
          where obra_id = p_obra and upper(trim(marca)) = m)
     limit 1;
  end if;

  if v_pos is not null then
    v_modo := 'posicao';
    select coalesce(sum(greatest(coalesce(quantidade, 1), 0)), 0),
           coalesce(sum(greatest(coalesce(quantidade, 1), 0)) filter (where lower(coalesce(status_corte, '')) in ('cortado','concluido','finalizado')), 0)
      into v_pq, v_reg
      from public.materiais_corte where obra_id = p_obra and upper(trim(marca)) = v_pos;
    v_qpu := case when v_tot > 0 and v_pq > v_tot then greatest(1, round(v_pq / v_tot)) else 1 end;
    v_after := least(v_pq, v_prod * v_qpu);
    v_before := least(v_pq, (v_prod - v_delta) * v_qpu);
    v_inc := least(v_after - v_before, v_after - v_reg);
    for l in select id, greatest(coalesce(quantidade, 1), 1) q from public.materiais_corte
              where obra_id = p_obra and upper(trim(marca)) = v_pos
                and lower(coalesce(status_corte, '')) not in ('cortado','concluido','finalizado')
              order by length(id), id loop
      exit when v_inc <= 0;
      n := least(l.q, v_inc);
      v_cortado_kg := v_cortado_kg + public.fluxo_cortar_qtd(l.id, n, v_ref);
      v_linhas := v_linhas + 1;
      v_inc := v_inc - n;
    end loop;
  else
    -- (2) marca sem composição: estimado por família (kg) + itens gerais
    v_modo := 'familia';
    for pl in
      with mk as (
        select upper(trim(marca)) code, min(tipo) tipo,
               sum(coalesce(peso_total, 0)) tot,
               coalesce(sum(coalesce(peso_total, 0)) filter (where lower(coalesce(etapa, 'aguardando')) <> 'aguardando'), 0) prod,
               array_agg(distinct split_part(id, '__split_', 1)) bases
          from public.pecas_producao where obra_id = p_obra and coalesce(trim(marca), '') <> '' group by 1),
      posc as (select distinct upper(trim(marca)) pos from public.materiais_corte where obra_id = p_obra),
      pid as (select distinct split_part(peca_id, '__split_', 1) b, upper(trim(marca)) pos
                from public.materiais_corte where obra_id = p_obra and peca_id is not null),
      mk2 as (
        select mk.*, public.montex_familia_corte(mk.tipo) fam,
               (mk.code in (select pos from posc) or exists (select 1 from pid where pid.b = any (mk.bases))
                or mk.code in (select upper(trim(marca)) from public.composicao_marcas where obra_id = p_obra)) linked,
               mk.prod - case when mk.code = m then v_delta_kg else 0 end prod_b
          from mk),
      fam as (
        select fam, sum(tot) kt, sum(prod) kp, sum(prod_b) kpb,
               coalesce(sum(tot) filter (where not linked), 0) kts,
               coalesce(sum(prod) filter (where not linked), 0) kps,
               coalesce(sum(prod_b) filter (where not linked), 0) kpsb
          from mk2 group by fam),
      g as (select sum(kts) t, sum(kps) p, sum(kpsb) pb, sum(kt) tt, sum(kp) pp, sum(kpb) ppb from fam),
      gf as (select case when t > 0 then p / t when tt > 0 then pp / tt else 0 end fa,
                    case when t > 0 then pb / t when tt > 0 then ppb / tt else 0 end fb from g),
      ligadas as (select pos from posc where pos in (select code from mk)
                  union select pid.pos from pid join mk on pid.b = any (mk.bases)
                  union select upper(trim(pos)) from public.composicao_marcas where obra_id = p_obra),
      pool as (
        select public.montex_familia_corte(peca) fam, sum(coalesce(peso_teorico, 0)) tot,
               coalesce(sum(coalesce(peso_teorico, 0)) filter (where lower(coalesce(status_corte, '')) in ('cortado','concluido','finalizado')), 0) reg
          from public.materiais_corte
         where obra_id = p_obra and upper(trim(marca)) not in (select pos from ligadas)
         group by 1)
      select pool.fam, pool.tot, pool.reg,
             case when pool.fam = 'GERAL' or f.fam is null then gf.fa
                  when f.kts > 0 then f.kps / f.kts when f.kt > 0 then f.kp / f.kt else gf.fa end fa,
             case when pool.fam = 'GERAL' or f.fam is null then gf.fb
                  when f.kts > 0 then f.kpsb / f.kts when f.kt > 0 then f.kpb / f.kt else gf.fb end fb
        from pool left join fam f on f.fam = pool.fam cross join gf
    loop
      v_after := least(1, greatest(0, pl.fa)) * pl.tot;
      v_before := least(1, greatest(0, pl.fb)) * pl.tot;
      v_inc := least(v_after - v_before, v_after - pl.reg);
      continue when v_inc <= 0.05;
      v_pools := v_pools || jsonb_build_object('familia', pl.fam, 'kg', round(v_inc, 1));
      for l in select mc.id, greatest(coalesce(mc.quantidade, 1), 1) q, coalesce(mc.peso_teorico, 0) kg
                 from public.materiais_corte mc
                where mc.obra_id = p_obra and public.montex_familia_corte(mc.peca) = pl.fam
                  and lower(coalesce(mc.status_corte, '')) not in ('cortado','concluido','finalizado')
                  and upper(trim(mc.marca)) not in (
                    select upper(trim(marca)) from public.pecas_producao where obra_id = p_obra
                    union select upper(trim(x.marca)) from public.materiais_corte x
                     where x.obra_id = p_obra and x.peca_id is not null
                       and split_part(x.peca_id, '__split_', 1) in (select split_part(id, '__split_', 1) from public.pecas_producao where obra_id = p_obra)
                    union select upper(trim(pos)) from public.composicao_marcas where obra_id = p_obra)
                order by length(mc.marca), mc.marca, mc.id loop
        exit when v_inc <= 0.05;
        if l.kg <= 0 then continue; end if;
        if v_inc >= l.kg - 0.05 then n := l.q;
        else n := floor(l.q * v_inc / l.kg + 0.5);
        end if;
        if n < 1 then exit; end if;
        v_cortado_kg := v_cortado_kg + public.fluxo_cortar_qtd(l.id, n, v_ref);
        v_linhas := v_linhas + 1;
        v_inc := v_inc - l.kg * least(n, l.q) / l.q;
      end loop;
    end loop;
  end if;

  return json_build_object('ok', true, 'modo', v_modo, 'marca', m, 'unidades', v_delta,
                           'posicao', v_pos, 'linhas', v_linhas, 'kg', round(v_cortado_kg, 1), 'pools', v_pools);
end;
$$;

grant execute on function public.fluxo_autobaixa_marca(text, text) to authenticated;
