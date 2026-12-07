-- ============================================================================
-- Importação de comprimentos (planilha) — grava em lote numa transação
-- ============================================================================
-- p_itens = [{ "marca": "C32A", "mm": 7250 }, …]. Atualiza TODAS as linhas da
-- marca na obra (peça + divididas). Sem p_sobrescrever, só preenche as vazias.
-- ============================================================================
create or replace function public.pecas_definir_comprimentos(p_obra text, p_itens jsonb, p_sobrescrever boolean default false)
returns json language plpgsql security invoker set search_path to 'public' as $$
declare v_linhas int; v_marcas int;
begin
  if p_obra is null or jsonb_typeof(p_itens) <> 'array' then
    raise exception 'Parâmetros inválidos' using errcode = '22023';
  end if;
  with it as (
    select upper(trim(x->>'marca')) marca, (x->>'mm')::numeric mm
      from jsonb_array_elements(p_itens) x
     where coalesce(trim(x->>'marca'), '') <> '' and (x->>'mm')::numeric > 0 and (x->>'mm')::numeric <= 100000
  ), upd as (
    update public.pecas_producao p
       set comprimento = it.mm, updated_at = now()
      from it
     where p.obra_id = p_obra and upper(trim(p.marca)) = it.marca
       and (p_sobrescrever or coalesce(p.comprimento, 0) <= 0)
    returning upper(trim(p.marca)) marca
  )
  select count(*), count(distinct marca) into v_linhas, v_marcas from upd;
  return json_build_object('ok', true, 'linhas', v_linhas, 'marcas', v_marcas);
end;
$$;
grant execute on function public.pecas_definir_comprimentos(text, jsonb, boolean) to authenticated;
