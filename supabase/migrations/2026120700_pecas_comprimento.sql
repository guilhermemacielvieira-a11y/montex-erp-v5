-- ============================================================================
-- COMPRIMENTO DAS PEÇAS (pecas_producao.comprimento, em mm)
-- ============================================================================
-- O campo existia mas estava vazio em quase todas as peças. Fonte exata:
-- peça única (terça, tirante, calha, viga de perfil único…) = a POSIÇÃO de
-- mesmo código na lista de corte (materiais_corte.comprimento_mm) ou a POS
-- cujo peca_id aponta para a peça. Marca composta sem lista de composição
-- fica sem comprimento (cadastrar no detalhe da peça no Kanban).
--   • preenche o que está vazio (nunca sobrescreve valor informado);
--   • peça nova/dividida sem comprimento → busca na lista de corte;
--   • POS nova/alterada → preenche as peças ligadas ainda vazias.
-- ============================================================================

create or replace function public.montex_comprimento_da_peca(p_obra text, p_marca text, p_id text)
returns numeric language sql stable set search_path to 'public' as $$
  select coalesce(
    (select max(comprimento_mm) from public.materiais_corte
      where obra_id = p_obra and upper(trim(marca)) = upper(trim(p_marca)) and coalesce(comprimento_mm, 0) > 0),
    (select max(comprimento_mm) from public.materiais_corte
      where obra_id = p_obra and peca_id is not null and coalesce(comprimento_mm, 0) > 0
        and split_part(peca_id, '__split_', 1) = split_part(p_id, '__split_', 1)))
$$;

create or replace function public.trg_pecas_comprimento_padrao()
returns trigger language plpgsql set search_path to 'public' as $$
begin
  if coalesce(new.comprimento, 0) <= 0 and new.obra_id is not null and coalesce(trim(new.marca), '') <> '' then
    new.comprimento := coalesce(public.montex_comprimento_da_peca(new.obra_id, new.marca, new.id), new.comprimento);
  end if;
  return new;
end;
$$;
drop trigger if exists tg_pecas_comprimento_padrao on public.pecas_producao;
create trigger tg_pecas_comprimento_padrao
  before insert on public.pecas_producao
  for each row execute function public.trg_pecas_comprimento_padrao();

create or replace function public.trg_corte_comprimento_pecas()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if coalesce(new.comprimento_mm, 0) > 0 then
    update public.pecas_producao p
       set comprimento = new.comprimento_mm
     where p.obra_id = new.obra_id and coalesce(p.comprimento, 0) <= 0
       and (upper(trim(p.marca)) = upper(trim(new.marca))
            or (new.peca_id is not null and split_part(p.id, '__split_', 1) = split_part(new.peca_id, '__split_', 1)));
  end if;
  return null;
end;
$$;
drop trigger if exists tg_corte_comprimento_pecas on public.materiais_corte;
create trigger tg_corte_comprimento_pecas
  after insert or update of comprimento_mm, marca, peca_id on public.materiais_corte
  for each row execute function public.trg_corte_comprimento_pecas();

-- Backfill (só o que está vazio)
update public.pecas_producao p
   set comprimento = x.comp
  from (select id, public.montex_comprimento_da_peca(obra_id, marca, id) comp
          from public.pecas_producao
         where coalesce(comprimento, 0) <= 0 and obra_id is not null and coalesce(trim(marca), '') <> '') x
 where p.id = x.id and x.comp is not null;
