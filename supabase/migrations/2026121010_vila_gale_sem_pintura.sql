-- ============================================================================
-- Vila Galé SEM etapa de Pintura na produção (pedido de 10/12/2026)
-- ============================================================================
-- Pintura é terceirizada: depois da Solda a peça vai direto para Expedição.
-- • obras.pintura_externa = true nas 3 Vila Galé (obra-010, 011, 014) — KTM
--   (obra-233) fica no fluxo padrão;
-- • peças dessas obras que estavam em Pintura vão para Expedido (passagem
--   registrada como "não se aplica" no histórico: [NA] — não conta produção
--   de pintura de ninguém, mas conta como "entrou em pintura" no custo/kg).
-- ============================================================================
update public.obras set pintura_externa = true
 where id in ('obra-010', 'obra-011', 'obra-014');

do $$
declare r record;
begin
  for r in select id, quantidade from public.pecas_producao
            where obra_id in ('obra-010', 'obra-011', 'obra-014') and etapa = 'pintura' loop
    perform public.mover_etapa(r.id, 'expedido');
    insert into public.producao_historico (id, peca_id, etapa_de, etapa_para, funcionario_id, funcionario_nome, data_inicio, observacoes)
    values ('HIST-' || r.id || '-pintura-NA', r.id, 'pintura', 'expedido', null, null, now(),
            '[NA] [QTD:' || r.quantidade || '/' || r.quantidade || '] Pintura terceirizada (Vila Galé) — 10/12/2026')
    on conflict (id) do nothing;
  end loop;
end $$;
