-- ============================================================================
-- G5 NOVAAGRO 040 — Etapa 1 (obra-009) recebe terças da Etapa 2 (obra-009b)
-- (pedido de 21/12/2026, 2º): TC73C 1 · TC73F 3 · TC73G 1 (5 un, UE250X85X25X2,
-- 81,53 kg/un = 407,65 kg). Mesmo método de 10/12, 11/12 e do TP78G/H de hoje.
-- TC73C e TC73G já têm linha -E1 (10/12, já expedida): as novas usam o
-- sufixo -E1-20261221 (entram no Corte):
--   • peça: a linha da Etapa 2 (no Corte) cede as unidades → nova linha na
--     Etapa 1 (PEC-NOVAAGRO-E2-<marca>-E1-20261221, aguardando);
--   • corte: terças da Etapa 2 não têm linha na lista de corte → nada a mover;
--   • estoque: demanda (pedido/falta) do UE250X85X25X2 passa da E2 para a E1;
--   • contrato: ±407,65 kg (Etapa 1 mantém R$ 2,80/kg).
-- Idempotente (backup em g5_reaj_20261221b_bkp_*).
-- ============================================================================
do $$
declare
  r record;
  v_kg numeric := 0;
begin
  if exists (select 1 from pecas_producao where id = 'PEC-NOVAAGRO-E2-TC73F-E1-20261221') then
    raise notice 'Já aplicado — nada a fazer';
    return;
  end if;

  create table if not exists g5_reaj_20261221b_bkp_pecas as
    select * from pecas_producao where obra_id in ('obra-009', 'obra-009b');
  create table if not exists g5_reaj_20261221b_bkp_estoque as
    select * from estoque where obra_id in ('obra-009', 'obra-009b');
  create table if not exists g5_reaj_20261221b_bkp_obras as
    select * from obras where id in ('obra-009', 'obra-009b');

  for r in select * from (values ('TC73C', 1), ('TC73F', 3), ('TC73G', 1)) v(marca, n) loop
    if not exists (select 1 from pecas_producao
                    where id = 'PEC-NOVAAGRO-E2-' || r.marca and obra_id = 'obra-009b'
                      and etapa = 'aguardando' and quantidade > r.n) then
      raise exception '% da Etapa 2 não encontrada no Corte com mais de % un', r.marca, r.n;
    end if;

    insert into pecas_producao
    select (jsonb_populate_record(null::pecas_producao, to_jsonb(p) || jsonb_build_object(
             'id', 'PEC-NOVAAGRO-E2-' || r.marca || '-E1-20261221', 'obra_id', 'obra-009',
             'obra_nome', 'SPASSO - GALPÃO G5 - NOVAAGRO 040', 'codigo', '2025-28',
             'quantidade', r.n, 'quantidade_produzida', 0,
             'peso_total', round(p.peso_unitario * r.n, 2),
             'observacoes', 'Etapa 1 (eixo A->F) - ' || r.n || ' un vinda(s) da Etapa 2 em 21/12/2026',
             'created_at', now(), 'updated_at', now()))).*
      from pecas_producao p where p.id = 'PEC-NOVAAGRO-E2-' || r.marca;

    update pecas_producao
       set quantidade = quantidade - r.n,
           quantidade_produzida = least(coalesce(quantidade_produzida, 0), quantidade - r.n),
           peso_total = round(peso_unitario * (quantidade - r.n), 2),
           observacoes = coalesce(observacoes || ' | ', '') || '-' || r.n || ' un para a Etapa 1 em 21/12/2026',
           updated_at = now()
     where id = 'PEC-NOVAAGRO-E2-' || r.marca;

    v_kg := v_kg + (select peso_unitario * r.n from pecas_producao where id = 'PEC-NOVAAGRO-E2-' || r.marca);
  end loop;
  v_kg := round(v_kg, 2);

  -- Estoque (demanda do perfil)
  update estoque e
     set pedido = round(coalesce(e.pedido, 0) + v_kg, 1),
         falta = greatest(round(coalesce(e.pedido, 0) + v_kg - coalesce(e.comprado, 0), 1), 0),
         updated_at = now()
   where e.id = 'EST-974600bfc9b4440b8b5d119356066835';
  update estoque e
     set pedido = greatest(round(coalesce(e.pedido, 0) - v_kg, 1), 0),
         falta = greatest(round(coalesce(e.pedido, 0) - v_kg - coalesce(e.comprado, 0), 1), 0),
         updated_at = now()
   where e.id = 'EST-E2-974600bfc9b4440b8b5d119356066835';

  -- Contrato por etapa
  update obras
     set contrato_peso_total = round(contrato_peso_total + v_kg, 2),
         contrato_valor_total = round((contrato_peso_total + v_kg) * coalesce(valor_kg_fabricacao, contrato_valor_total / nullif(contrato_peso_total, 0)), 2),
         updated_at = now()
   where id = 'obra-009';
  update obras
     set contrato_peso_total = round(contrato_peso_total - v_kg, 2),
         updated_at = now()
   where id = 'obra-009b';

  raise notice 'Movidos % kg da Etapa 2 para a Etapa 1', v_kg;
end $$;
