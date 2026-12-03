-- ============================================================================
-- DISTRIBUIÇÃO POR PRIORIDADE AUTOMÁTICA A CADA ENTRADA NO ESTOQUE DO GRUPO
-- ============================================================================
-- Quando o saldo de um item de um grupo de estoque (ex.: GRUPO AÇO) SOBE
-- (entrada manual, importação de chegada, movimentar_estoque, edição, estorno
-- de corte), roda estoque_distribuir_por_prioridade(grupo) no COMMIT:
-- refaz as reservas automáticas na ordem de prioridade; manuais ficam.
-- Uma vez por grupo por transação (importação com vários itens = 1 rodada).
-- Erro na distribuição vira WARNING e nunca bloqueia a entrada.
-- ============================================================================

create or replace function public.trg_estoque_grupo_autodistribuir()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_flag text;
begin
  if new.obra_id is null or not exists (select 1 from public.estoque_grupos where grupo_obra_id = new.obra_id) then
    return null;
  end if;
  v_flag := 'montex.autodist_' || md5(new.obra_id);
  if coalesce(current_setting(v_flag, true), '') = '1' then return null; end if;
  perform set_config(v_flag, '1', true);
  begin
    perform public.estoque_distribuir_por_prioridade(new.obra_id, 'automático (entrada de estoque)');
  exception when others then
    raise warning 'distribuição automática do grupo % falhou: %', new.obra_id, sqlerrm;
  end;
  return null;
end;
$$;

drop trigger if exists tg_estoque_grupo_autodistribuir_upd on public.estoque;
create constraint trigger tg_estoque_grupo_autodistribuir_upd
  after update of peso_kg on public.estoque
  deferrable initially deferred
  for each row
  when (coalesce(new.peso_kg, 0) > coalesce(old.peso_kg, 0))
  execute function public.trg_estoque_grupo_autodistribuir();

drop trigger if exists tg_estoque_grupo_autodistribuir_ins on public.estoque;
create constraint trigger tg_estoque_grupo_autodistribuir_ins
  after insert on public.estoque
  deferrable initially deferred
  for each row
  when (coalesce(new.peso_kg, 0) > 0)
  execute function public.trg_estoque_grupo_autodistribuir();
