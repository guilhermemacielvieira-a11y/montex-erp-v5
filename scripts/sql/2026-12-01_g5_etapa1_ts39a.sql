-- ============================================================================
-- G5 NOVAAGRO 040 — Etapa 1 (obra-009) recebe +1 TS39A da Etapa 2 (obra-009b)
-- (pedido de 01/12/2026), em todos os processos: peça, lista de corte, estoque
-- e contrato. Mesmo método dos pedidos de 04/11 e 12/11:
--   • peça: a linha da Etapa 2 (3 un, no Corte) cede 1 un → nova linha na
--     Etapa 1 (PEC-NOVAAGRO-E2-TS39A-E1, aguardando); Etapa 2 fica com 2 un;
--   • corte: banzos TESOURA UE200X75X25X4.25 pela fração 1/39 (tesouras com
--     esse perfil na Etapa 2) e DIAGONAL/MONTANTE-TS pela fração do peso
--     (567,45 kg ÷ kg de tesouras da Etapa 2) — maior resto, total exato;
--   • estoque: demanda (pedido/falta) por perfil;
--   • contrato: ±567,45 kg (Etapa 1 mantém o R$/kg).
-- Idempotente (backup em g5_reaj_20261201_bkp_*).
-- ============================================================================
do $$
declare
  v_kg numeric;
  v_kg_tesouras_e2 numeric;
  v_q_425 numeric;
begin
  if exists (select 1 from pecas_producao where id = 'PEC-NOVAAGRO-E2-TS39A-E1') then
    raise notice 'Já aplicado — nada a fazer';
    return;
  end if;

  create table if not exists g5_reaj_20261201_bkp_pecas as
    select * from pecas_producao where obra_id in ('obra-009', 'obra-009b');
  create table if not exists g5_reaj_20261201_bkp_corte as
    select * from materiais_corte where obra_id in ('obra-009', 'obra-009b');
  create table if not exists g5_reaj_20261201_bkp_estoque as
    select * from estoque where obra_id in ('obra-009', 'obra-009b');
  create table if not exists g5_reaj_20261201_bkp_obras as
    select * from obras where id in ('obra-009', 'obra-009b');

  v_kg := (select peso_unitario from pecas_producao where id = 'PEC-NOVAAGRO-E2-TS39A' and obra_id = 'obra-009b' and quantidade >= 2);
  if v_kg is null then raise exception 'TS39A da Etapa 2 não encontrada com 2+ un'; end if;
  v_kg_tesouras_e2 := (select sum(peso_total) from pecas_producao where obra_id = 'obra-009b' and tipo = 'TESOURA');
  v_q_425 := (select sum(quantidade) from pecas_producao where obra_id = 'obra-009b' and tipo = 'TESOURA' and perfil = 'UE200X75X25X4.25');

  create temporary table g5_frac on commit drop as
  select * from (values ('TESOURA', 'UE200X75X25X4.25', 1.0 / v_q_425)) v(peca, perfil, f)
  union all select 'DIAGONAL-TS', 'UE150X60X20X2.25', v_kg / v_kg_tesouras_e2
  union all select 'MONTANTE-TS', 'UE150X60X20X2.25', v_kg / v_kg_tesouras_e2;

  create temporary table g5_mov on commit drop as
  with base as (
    select e2.id id_e2, e2.marca pos, e2.peca, e2.perfil, e2.comprimento_mm, e2.material,
           e2.quantidade q, e2.peso_teorico kg, e2.quantidade * fr.f exato
      from materiais_corte e2
      join g5_frac fr on fr.peca = e2.peca and fr.perfil = e2.perfil
     where e2.obra_id = 'obra-009b'
       and lower(coalesce(e2.status_corte, '')) not in ('cortado', 'concluido', 'finalizado')),
  alvo as (select peca, perfil, round(sum(exato))::int alvo, sum(floor(exato))::int piso from base group by peca, perfil),
  rk as (select b.*, row_number() over (partition by b.peca, b.perfil order by (b.exato - floor(b.exato)) desc, b.q desc, b.pos) r
           from base b)
  select rk.id_e2, rk.pos, rk.peca, rk.perfil, rk.comprimento_mm, rk.material, rk.q, rk.kg,
         least(rk.q, floor(rk.exato)::int + case when rk.r <= a.alvo - a.piso then 1 else 0 end) mover,
         (select e1.id from materiais_corte e1
           where e1.obra_id = 'obra-009' and e1.marca = rk.pos
             and e1.perfil = rk.perfil and e1.comprimento_mm = rk.comprimento_mm
             and lower(coalesce(e1.status_corte, '')) not in ('cortado', 'concluido', 'finalizado')
           limit 1) id_e1
    from rk join alvo a on a.peca = rk.peca and a.perfil = rk.perfil;
  delete from g5_mov where mover <= 0;
  alter table g5_mov add column kg_mover numeric;
  update g5_mov set kg_mover = round(kg * mover / q, 2);

  -- Lista de corte
  update materiais_corte e1
     set quantidade = e1.quantidade + m.mover,
         peso_teorico = round(e1.peso_teorico + m.kg_mover, 2),
         observacoes = coalesce(e1.observacoes || ' | ', '') || '+' || m.mover || ' un vindas da Etapa 2 (TS39A, 01/12/2026)',
         updated_at = now()
    from g5_mov m where e1.id = m.id_e1;

  insert into materiais_corte (id, obra_id, marca, peca, quantidade, perfil, comprimento_mm, material,
                               peso_teorico, status_corte, baixa_estoque_kg, observacoes, created_at, updated_at)
  select 'MC-2025-28-' || lpad(m.pos, 4, '0') ||
           case when exists (select 1 from materiais_corte x where x.id = 'MC-2025-28-' || lpad(m.pos, 4, '0'))
                then case when exists (select 1 from materiais_corte x where x.id = 'MC-2025-28-' || lpad(m.pos, 4, '0') || '-B') then '-C' else '-B' end
                else '' end,
         'obra-009', m.pos, m.peca, m.mover, m.perfil, m.comprimento_mm, m.material,
         m.kg_mover, 'aguardando', 0, 'Vinda da Etapa 2 (TS39A, 01/12/2026)', now(), now()
    from g5_mov m where m.id_e1 is null;

  update materiais_corte e2
     set quantidade = e2.quantidade - m.mover,
         peso_teorico = round(e2.peso_teorico - m.kg_mover, 2),
         observacoes = coalesce(e2.observacoes || ' | ', '') || '-' || m.mover || ' un para a Etapa 1 (TS39A, 01/12/2026)',
         updated_at = now()
    from g5_mov m where e2.id = m.id_e2 and m.mover < m.q;
  delete from materiais_corte e2 using g5_mov m where e2.id = m.id_e2 and m.mover >= m.q;

  -- Estoque (demanda por perfil)
  update estoque e
     set pedido = round(coalesce(e.pedido, 0) + d.kg, 1),
         falta = greatest(round(coalesce(e.pedido, 0) + d.kg - coalesce(e.comprado, 0), 1), 0),
         updated_at = now()
    from (select perfil, sum(kg_mover) kg from g5_mov group by perfil) d
   where e.obra_id = 'obra-009' and e.perfil = d.perfil;
  update estoque e
     set pedido = greatest(round(coalesce(e.pedido, 0) - d.kg, 1), 0),
         falta = greatest(round(coalesce(e.pedido, 0) - d.kg - coalesce(e.comprado, 0), 1), 0),
         updated_at = now()
    from (select perfil, sum(kg_mover) kg from g5_mov group by perfil) d
   where e.obra_id = 'obra-009b' and e.perfil = d.perfil;

  -- Peça: nova linha na Etapa 1 (1 un) e Etapa 2 fica com 2 un
  insert into pecas_producao
  select (jsonb_populate_record(null::pecas_producao, to_jsonb(p) || jsonb_build_object(
           'id', 'PEC-NOVAAGRO-E2-TS39A-E1', 'obra_id', 'obra-009',
           'obra_nome', 'SPASSO - GALPÃO G5 - NOVAAGRO 040', 'codigo', '2025-28',
           'quantidade', 1, 'quantidade_produzida', 0, 'peso_total', p.peso_unitario,
           'observacoes', coalesce(p.observacoes || ' | ', '') || '1 un vinda da Etapa 2 em 01/12/2026',
           'created_at', now(), 'updated_at', now()))).*
    from pecas_producao p where p.id = 'PEC-NOVAAGRO-E2-TS39A';
  update pecas_producao
     set quantidade = quantidade - 1,
         quantidade_produzida = least(coalesce(quantidade_produzida, 0), quantidade - 1),
         peso_total = round(peso_total - v_kg, 2),
         observacoes = coalesce(observacoes || ' | ', '') || '-1 un para a Etapa 1 em 01/12/2026',
         updated_at = now()
   where id = 'PEC-NOVAAGRO-E2-TS39A';

  -- Contrato por etapa
  update obras
     set contrato_peso_total = round(contrato_peso_total + v_kg, 2),
         contrato_valor_total = case when contrato_valor_total is not null
                                     then round((contrato_peso_total + v_kg) * coalesce(valor_kg_fabricacao, contrato_valor_total / nullif(contrato_peso_total, 0)), 2)
                                end,
         updated_at = now()
   where id = 'obra-009';
  update obras
     set contrato_peso_total = round(contrato_peso_total - v_kg, 2),
         updated_at = now()
   where id = 'obra-009b';
end $$;
