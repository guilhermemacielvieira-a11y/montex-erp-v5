-- ============================================================================
-- BLOCO da obra em peças (marcas) e posições de corte — 09/12/2026
-- ============================================================================
-- Obras grandes são detalhadas e fabricadas por BLOCO (ex.: Vila Galé 2026-41
-- = Q1..Q5; Vila Galé 2026-51 = blocos 1..5). O bloco vinha só no texto de
-- observacoes ("Bloco Q1 - Projeto ..."). Agora fica em coluna própria, usada
-- pela aba "Blocos" do Kanban de Produção (sub-abas por bloco).
-- • backfill a partir de observacoes;
-- • trigger preenche o bloco quando vazio e a observação traz "Bloco X";
-- • splits (split_peca / fluxo_cortar_qtd) copiam a linha → herdam o bloco.
-- ============================================================================

alter table public.pecas_producao add column if not exists bloco text;
alter table public.materiais_corte add column if not exists bloco text;

create or replace function public.montex_bloco_da_obs(p_obs text)
returns text language sql immutable set search_path to 'public' as $$
  select nullif(upper(substring(coalesce(p_obs, '') from '(?i)bloco\s+([A-Za-z]?\d+[A-Za-z]?)')), '')
$$;

create or replace function public.trg_bloco_da_obs()
returns trigger language plpgsql set search_path to 'public' as $$
begin
  if coalesce(trim(new.bloco), '') = '' then
    new.bloco := public.montex_bloco_da_obs(new.observacoes);
  end if;
  return new;
end;
$$;

drop trigger if exists tg_pecas_bloco on public.pecas_producao;
create trigger tg_pecas_bloco before insert or update of observacoes, bloco on public.pecas_producao
  for each row execute function public.trg_bloco_da_obs();
drop trigger if exists tg_corte_bloco on public.materiais_corte;
create trigger tg_corte_bloco before insert or update of observacoes, bloco on public.materiais_corte
  for each row execute function public.trg_bloco_da_obs();

update public.pecas_producao set bloco = public.montex_bloco_da_obs(observacoes)
 where bloco is null and public.montex_bloco_da_obs(observacoes) is not null;
update public.materiais_corte set bloco = public.montex_bloco_da_obs(observacoes)
 where bloco is null and public.montex_bloco_da_obs(observacoes) is not null;

create index if not exists idx_pecas_obra_bloco on public.pecas_producao (obra_id, bloco) where bloco is not null;
create index if not exists idx_corte_obra_bloco on public.materiais_corte (obra_id, bloco) where bloco is not null;
