-- ============================================================================
-- G5 NOVAAGRO 040 — Etapa 1 (obra-009) recebe 1 TC74D da Etapa 2 (obra-009b)
-- (pedido de 11/12/2026). A Etapa 2 só tinha 1 un (no Corte): a linha inteira
-- passa para a Etapa 1 (PEC-NOVAAGRO-E2-TC74D-E1) e sai da Etapa 2.
-- Mesmo método de 10/12: sem linha de corte na E2 (nada a mover); demanda do
-- UE250X85X25X2 no estoque e contrato (±81,55 kg; E1 mantém R$ 2,80/kg).
-- Idempotente (backup em g5_reaj_20261211_bkp_*).
-- ============================================================================
do $$
declare v_kg numeric;
begin
  if exists (select 1 from pecas_producao where id = 'PEC-NOVAAGRO-E2-TC74D-E1') then
    raise notice 'Já aplicado — nada a fazer';
    return;
  end if;
  select round(peso_unitario * quantidade, 2) into v_kg from pecas_producao
   where id = 'PEC-NOVAAGRO-E2-TC74D' and obra_id = 'obra-009b' and etapa = 'aguardando' and quantidade = 1;
  if v_kg is null then raise exception 'TC74D da Etapa 2 (1 un no Corte) não encontrada'; end if;

  create table if not exists g5_reaj_20261211_bkp_pecas as
    select * from pecas_producao where obra_id in ('obra-009', 'obra-009b');
  create table if not exists g5_reaj_20261211_bkp_estoque as
    select * from estoque where obra_id in ('obra-009', 'obra-009b');
  create table if not exists g5_reaj_20261211_bkp_obras as
    select * from obras where id in ('obra-009', 'obra-009b');

  insert into pecas_producao
  select (jsonb_populate_record(null::pecas_producao, to_jsonb(p) || jsonb_build_object(
           'id', 'PEC-NOVAAGRO-E2-TC74D-E1', 'obra_id', 'obra-009',
           'obra_nome', 'SPASSO - GALPÃO G5 - NOVAAGRO 040', 'codigo', '2025-28',
           'observacoes', 'Etapa 1 (eixo A->F) - 1 un vinda da Etapa 2 em 11/12/2026',
           'created_at', now(), 'updated_at', now()))).*
    from pecas_producao p where p.id = 'PEC-NOVAAGRO-E2-TC74D';
  delete from pecas_producao where id = 'PEC-NOVAAGRO-E2-TC74D';

  update estoque set pedido = round(coalesce(pedido, 0) + v_kg, 1),
         falta = greatest(round(coalesce(pedido, 0) + v_kg - coalesce(comprado, 0), 1), 0), updated_at = now()
   where id = 'EST-974600bfc9b4440b8b5d119356066835';
  update estoque set pedido = greatest(round(coalesce(pedido, 0) - v_kg, 1), 0),
         falta = greatest(round(coalesce(pedido, 0) - v_kg - coalesce(comprado, 0), 1), 0), updated_at = now()
   where id = 'EST-E2-974600bfc9b4440b8b5d119356066835';

  update obras set contrato_peso_total = round(contrato_peso_total + v_kg, 2),
         contrato_valor_total = round((contrato_peso_total + v_kg) * coalesce(valor_kg_fabricacao, contrato_valor_total / nullif(contrato_peso_total, 0)), 2),
         updated_at = now()
   where id = 'obra-009';
  update obras set contrato_peso_total = round(contrato_peso_total - v_kg, 2), updated_at = now()
   where id = 'obra-009b';
end $$;
