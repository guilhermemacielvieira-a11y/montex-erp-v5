-- ============================================================================
-- Comprimento da MARCA COMPOSTA pelo perfil principal da composição
-- ============================================================================
-- Peça única: comprimento = POS de mesmo código (já existia).
-- Marca composta COM composição (real ou estimada): comprimento = maior
-- comprimento das POS da composição com o MESMO PERFIL da marca (perfil
-- principal — coluna HP200X53 = a barra HP200X53). Nunca sobrescreve valor
-- informado; composição nova/alterada preenche as peças ainda vazias.
-- ============================================================================

create or replace function public.montex_comprimento_da_peca(p_obra text, p_marca text, p_id text)
returns numeric language sql stable set search_path to 'public' as $$
  select coalesce(
    (select max(comprimento_mm) from public.materiais_corte
      where obra_id = p_obra and upper(trim(marca)) = upper(trim(p_marca)) and coalesce(comprimento_mm, 0) > 0),
    (select max(comprimento_mm) from public.materiais_corte
      where obra_id = p_obra and peca_id is not null and coalesce(comprimento_mm, 0) > 0
        and split_part(peca_id, '__split_', 1) = split_part(p_id, '__split_', 1)),
    (select max(mc.comprimento_mm)
       from public.composicao_marcas c
       join public.materiais_corte mc on mc.obra_id = c.obra_id and upper(trim(mc.marca)) = upper(trim(c.pos))
      where c.obra_id = p_obra and upper(trim(c.marca)) = upper(trim(p_marca))
        and coalesce(mc.comprimento_mm, 0) > 0
        and replace(upper(mc.perfil), ' ', '') = (
          select replace(upper(max(p.perfil)), ' ', '') from public.pecas_producao p
           where p.obra_id = p_obra and upper(trim(p.marca)) = upper(trim(p_marca)))))
$$;

create or replace function public.trg_composicao_comprimento_pecas()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v numeric;
begin
  v := public.montex_comprimento_da_peca(new.obra_id, new.marca, '');
  if v > 0 then
    update public.pecas_producao
       set comprimento = v
     where obra_id = new.obra_id and upper(trim(marca)) = upper(trim(new.marca)) and coalesce(comprimento, 0) <= 0;
  end if;
  return null;
end;
$$;
drop trigger if exists tg_composicao_comprimento_pecas on public.composicao_marcas;
create trigger tg_composicao_comprimento_pecas
  after insert or update of pos, marca on public.composicao_marcas
  for each row execute function public.trg_composicao_comprimento_pecas();

-- Backfill: marcas com composição ainda sem comprimento
update public.pecas_producao p
   set comprimento = x.comp
  from (select id, public.montex_comprimento_da_peca(obra_id, marca, id) comp
          from public.pecas_producao
         where coalesce(comprimento, 0) <= 0 and obra_id is not null and coalesce(trim(marca), '') <> '') x
 where p.id = x.id and x.comp > 0;
