-- ============================================================================
-- Pintura externa DESLIGADA nas Vila Galé e KTM (pedido de 10/12/2026)
-- ============================================================================
-- O pulo direto Solda → Expedido atrapalhou a operação: peças que já estavam
-- em Pintura não tinham a linha de Pintura no lançamento e não chegavam à
-- Expedição (Envios). Volta ao fluxo padrão, igual às outras obras:
-- Solda → Pintura e, na Pintura, "⊘ Não se aplica" leva para Expedido
-- (histórico [NA]; conta como "entrou em pintura" no custo/kg).
-- O recurso (coluna obras.pintura_externa + mover_etapa) continua disponível,
-- apenas sem obras marcadas.
-- ============================================================================
update public.obras set pintura_externa = false
 where id in ('obra-010', 'obra-011', 'obra-014', 'obra-233') and pintura_externa;
