-- ============================================================================
-- Vila Galé 2026-41 (obra-010) — revisão R1 (pacotes "REVISÃO BLOCO 1..5 -
-- 24-11-2026"): LISTA DE MATERIAIS PARA CORTE-R1 + desenhos EM-R1, 14/12/2026
-- ============================================================================
-- Complementa 2026-12-14_obra010_lista_conjuntos_r1.sql (pesos/marcas R1).
-- 1) Lista de corte (materiais_corte) R0 → R1, por bloco:
--    • fustes HP200X53 9310 mm renumerados (mesmo total): a-1→a-82 (4),
--      b-1/b-2→b-69 (3+2), c-1/c-2→c-66 (3+2), d-1/d-2→d-68 (4+1),
--      e-1/e-4→e-80 (3+2). Unidades movidas mantêm o status de corte; ao
--      dividir linha já cortada a baixa_estoque_kg acompanha o novo peso
--      (nenhum movimento de estoque é gerado);
--    • consoles W410X38.8: 1438/1439 → 1425/1426 mm (a-3, b-10, c-11, d-10, e-9);
--    • chapa CH12.5X160X549 do console: +8 a-40, +14 b-65, +14 c-59, +12 d-58,
--      +14 e-74 (linha nova, aguardando corte);
--    • Q1: POS 9 → a-84 e 10 → a-83 (degrau DG25C).
-- 2) Composição (composicao_marcas, origem 'detalhamento') das marcas dos
--    desenhos EM-R1: colunas revisadas + consoles avulsos (V19C/D/E, V42E/F/G,
--    V61C/D/E, V78C/D/E, V98C/D/E) + DG25C. Conferido 100% contra a lista de
--    corte R1 nos 5 blocos.
-- 3) Comprimento dos consoles = 1425 mm.
-- Idempotente (backup em obra010_r1c_20261214_bkp_*).
-- ============================================================================
create or replace function pg_temp.r1_mover(p_old text, p_new text, p_n int, p_bloco text) returns void
language plpgsql as $f$
declare r record; v_rest int := p_n; v_k int; v_unit numeric; v_ubx numeric; v_novo text;
begin
  for r in select * from materiais_corte
            where obra_id = 'obra-010' and bloco = p_bloco and lower(split_part(marca, '__', 1)) = p_old
            order by (lower(coalesce(status_corte,'')) in ('cortado','concluido','finalizado')), quantidade, id loop
    exit when v_rest <= 0;
    v_k := least(v_rest, r.quantidade);
    if v_k = r.quantidade then
      update materiais_corte set marca = p_new,
             observacoes = coalesce(observacoes || ' | ', '') || 'R1: ' || p_old || ' → ' || p_new, updated_at = now()
       where id = r.id;
    else
      v_unit := coalesce(r.peso_teorico, 0) / r.quantidade;
      v_ubx := case when r.baixa_estoque_kg is null then null else r.baixa_estoque_kg / r.quantidade end;
      update materiais_corte
         set quantidade = r.quantidade - v_k,
             peso_teorico = round(v_unit * (r.quantidade - v_k), 2),
             baixa_estoque_kg = case when r.baixa_estoque_kg is null then null
                                     when lower(coalesce(r.status_corte,'')) in ('cortado','concluido','finalizado')
                                       then round(v_unit * (r.quantidade - v_k), 2)
                                     else r.baixa_estoque_kg end,
             updated_at = now()
       where id = r.id;
      v_novo := r.id || '__r1';
      insert into materiais_corte
      select (jsonb_populate_record(null::materiais_corte, to_jsonb(r) || jsonb_build_object(
               'id', v_novo, 'marca', p_new, 'quantidade', v_k, 'peso_teorico', round(v_unit * v_k, 2),
               'observacoes', coalesce(r.observacoes || ' | ', '') || 'R1: ' || v_k || ' un de ' || p_old || ' → ' || p_new,
               'created_at', now(), 'updated_at', now()))).*;
      -- o insert de linha cortada zera a baixa (histórico); restaura o valor proporcional
      if v_ubx is not null then
        update materiais_corte set baixa_estoque_kg = round(v_ubx * v_k, 2) where id = v_novo;
      end if;
    end if;
    v_rest := v_rest - v_k;
  end loop;
  if v_rest > 0 then raise exception 'R1: faltaram % un de % para mover para %', v_rest, p_old, p_new; end if;
end $f$;

create or replace function pg_temp.r1_mais(p_pos text, p_n int, p_bloco text) returns void
language plpgsql as $f$
declare r record;
begin
  select * into r from materiais_corte where obra_id = 'obra-010' and bloco = p_bloco and lower(marca) = p_pos limit 1;
  if not found then
    select * into r from materiais_corte where obra_id = 'obra-010' and bloco = p_bloco and lower(split_part(marca, '__', 1)) = p_pos limit 1;
  end if;
  insert into materiais_corte
  select (jsonb_populate_record(null::materiais_corte, to_jsonb(r) || jsonb_build_object(
           'id', split_part(r.id, '__', 1) || '__r1add', 'marca', p_pos, 'quantidade', p_n,
           'peso_teorico', round(r.peso_teorico / r.quantidade * p_n, 2), 'status_corte', 'aguardando',
           'baixa_estoque_kg', 0, 'data_inicio', null, 'data_fim', null, 'funcionario_corte', null,
           'observacoes', 'Bloco ' || p_bloco || ' - LISTA_MATERIAIS PARA CORTE-R1: +' || p_n || ' un (chapa do console)',
           'created_at', now(), 'updated_at', now()))).*;
end $f$;

do $$
begin
  if exists (select 1 from materiais_corte where obra_id = 'obra-010' and lower(marca) = 'b-69') then
    raise notice 'R1 de corte já aplicada'; return;
  end if;
  create table if not exists obra010_r1c_20261214_bkp_corte as select * from materiais_corte where obra_id = 'obra-010';
  create table if not exists obra010_r1c_20261214_bkp_comp as select * from composicao_marcas where obra_id = 'obra-010';
  create table if not exists obra010_r1c_20261214_bkp_pecas as select * from pecas_producao where obra_id = 'obra-010';

  -- 1a) fustes renumerados
  perform pg_temp.r1_mover('a-1', 'a-82', 4, 'Q1');
  perform pg_temp.r1_mover('b-1', 'b-69', 3, 'Q2');  perform pg_temp.r1_mover('b-2', 'b-69', 2, 'Q2');
  perform pg_temp.r1_mover('c-1', 'c-66', 3, 'Q3');  perform pg_temp.r1_mover('c-2', 'c-66', 2, 'Q3');
  perform pg_temp.r1_mover('d-1', 'd-68', 4, 'Q4');  perform pg_temp.r1_mover('d-2', 'd-68', 1, 'Q4');
  perform pg_temp.r1_mover('e-1', 'e-80', 3, 'Q5');  perform pg_temp.r1_mover('e-4', 'e-80', 2, 'Q5');

  -- 1b) consoles W410X38.8: novo comprimento e peso
  update materiais_corte m set comprimento_mm = c.comp, peso_teorico = round(c.kgun * m.quantidade, 2),
         baixa_estoque_kg = case when lower(coalesce(m.status_corte,'')) in ('cortado','concluido','finalizado') and m.baixa_estoque_kg is not null
                                 then round(c.kgun * m.quantidade, 2) else m.baixa_estoque_kg end,
         observacoes = coalesce(m.observacoes || ' | ', '') || 'R1: ' || m.comprimento_mm || ' → ' || c.comp || ' mm', updated_at = now()
    from (values ('Q1','a-3',1425,450.3/8.0),('Q2','b-10',1425,788.0/14),('Q3','c-11',1425,788.0/14),
                 ('Q4','d-10',1426,675.4/12),('Q5','e-9',1425,788.0/14)) c(b, pos, comp, kgun)
   where m.obra_id = 'obra-010' and m.bloco = c.b and lower(split_part(m.marca, '__', 1)) = c.pos;

  -- 1c) chapas do console a mais
  perform pg_temp.r1_mais('a-40', 8, 'Q1');  perform pg_temp.r1_mais('b-65', 14, 'Q2');
  perform pg_temp.r1_mais('c-59', 14, 'Q3'); perform pg_temp.r1_mais('d-58', 12, 'Q4');
  perform pg_temp.r1_mais('e-74', 14, 'Q5');

  -- 1d) Q1: 9 → a-84, 10 → a-83
  update materiais_corte set marca = case lower(split_part(marca, '__', 1)) when '9' then 'a-84' else 'a-83' end,
         observacoes = coalesce(observacoes || ' | ', '') || 'R1: POS ' || marca || ' renomeada', updated_at = now()
   where obra_id = 'obra-010' and bloco = 'Q1' and lower(split_part(marca, '__', 1)) in ('9', '10');

  -- 2) composição R1 (desenhos EM-R1)
  create temporary table r1_comp (marca text, pos text, q numeric) on commit drop;
  insert into r1_comp values
    ('C28A','b-60',1.0),
    ('C28A','b-46',8.0),
    ('C28A','b-43',2.0),
    ('C28A','b-40',2.0),
    ('C28A','b-29',1.0),
    ('C28A','b-1',1.0),
    ('C30A','b-69',1.0),
    ('C30A','b-60',1.0),
    ('C30A','b-49',2.0),
    ('C30A','b-46',8.0),
    ('C30A','b-43',2.0),
    ('C30A','b-40',2.0),
    ('C30A','b-29',1.0),
    ('C32A','b-69',1.0),
    ('C32A','b-60',1.0),
    ('C32A','b-49',4.0),
    ('C32A','b-46',8.0),
    ('C32A','b-43',2.0),
    ('C32A','b-29',1.0),
    ('C33A','b-69',1.0),
    ('C33A','b-60',1.0),
    ('C33A','b-49',2.0),
    ('C33A','b-46',8.0),
    ('C33A','b-43',2.0),
    ('C33A','b-40',2.0),
    ('C33A','b-29',1.0),
    ('C35A','b-60',1.0),
    ('C35A','b-46',8.0),
    ('C35A','b-43',2.0),
    ('C35A','b-40',2.0),
    ('C35A','b-29',1.0),
    ('C35A','b-1',1.0),
    ('C48A','c-58',1.0),
    ('C48A','c-45',8.0),
    ('C48A','c-44',2.0),
    ('C48A','c-40',2.0),
    ('C48A','c-28',1.0),
    ('C48A','c-1',1.0),
    ('C50A','c-66',1.0),
    ('C50A','c-58',1.0),
    ('C50A','c-45',8.0),
    ('C50A','c-44',2.0),
    ('C50A','c-40',2.0),
    ('C50A','c-39',2.0),
    ('C50A','c-28',1.0),
    ('C52A','c-66',1.0),
    ('C52A','c-58',1.0),
    ('C52A','c-45',8.0),
    ('C52A','c-44',2.0),
    ('C52A','c-39',4.0),
    ('C52A','c-28',1.0),
    ('C53A','c-66',1.0),
    ('C53A','c-58',1.0),
    ('C53A','c-45',8.0),
    ('C53A','c-44',2.0),
    ('C53A','c-40',2.0),
    ('C53A','c-39',2.0),
    ('C53A','c-28',1.0),
    ('C54A','c-60',1.0),
    ('C54A','c-45',8.0),
    ('C54A','c-44',2.0),
    ('C54A','c-40',2.0),
    ('C54A','c-28',1.0),
    ('C54A','c-2',1.0),
    ('C54B','c-58',1.0),
    ('C54B','c-45',8.0),
    ('C54B','c-44',2.0),
    ('C54B','c-40',2.0),
    ('C54B','c-28',1.0),
    ('C54B','c-1',1.0),
    ('C66A','d-68',1.0),
    ('C66A','d-63',1.0),
    ('C66A','d-45',2.0),
    ('C66A','d-40',8.0),
    ('C66A','d-38',2.0),
    ('C66A','d-30',1.0),
    ('C68A','d-68',1.0),
    ('C68A','d-63',1.0),
    ('C68A','d-45',4.0),
    ('C68A','d-40',8.0),
    ('C68A','d-38',2.0),
    ('C68A','d-30',1.0),
    ('C70A','d-68',1.0),
    ('C70A','d-63',1.0),
    ('C70A','d-47',2.0),
    ('C70A','d-45',2.0),
    ('C70A','d-40',8.0),
    ('C70A','d-38',2.0),
    ('C70A','d-30',1.0),
    ('C71A','d-63',1.0),
    ('C71A','d-47',2.0),
    ('C71A','d-40',8.0),
    ('C71A','d-38',2.0),
    ('C71A','d-30',1.0),
    ('C71A','d-1',1.0),
    ('C7A','a-82',1.0),
    ('C7A','a-45',1.0),
    ('C7A','a-31',8.0),
    ('C7A','a-27',2.0),
    ('C7A','a-24',2.0),
    ('C7A','a-20',1.0),
    ('C82A','e-76',1.0),
    ('C82A','e-55',2.0),
    ('C82A','e-54',2.0),
    ('C82A','e-46',8.0),
    ('C82A','e-32',1.0),
    ('C82A','e-1',1.0),
    ('C84A','e-80',1.0),
    ('C84A','e-76',1.0),
    ('C84A','e-55',2.0),
    ('C84A','e-54',2.0),
    ('C84A','e-50',2.0),
    ('C84A','e-46',8.0),
    ('C84A','e-32',1.0),
    ('C86A','e-80',1.0),
    ('C86A','e-76',1.0),
    ('C86A','e-54',2.0),
    ('C86A','e-50',4.0),
    ('C86A','e-46',8.0),
    ('C86A','e-32',1.0),
    ('C88A','e-80',1.0),
    ('C88A','e-76',1.0),
    ('C88A','e-55',2.0),
    ('C88A','e-54',2.0),
    ('C88A','e-50',2.0),
    ('C88A','e-46',8.0),
    ('C88A','e-32',1.0),
    ('C89A','e-76',1.0),
    ('C89A','e-55',2.0),
    ('C89A','e-54',2.0),
    ('C89A','e-46',8.0),
    ('C89A','e-32',1.0),
    ('C89A','e-1',1.0),
    ('C8A','a-82',1.0),
    ('C8A','a-45',1.0),
    ('C8A','a-31',8.0),
    ('C8A','a-27',4.0),
    ('C8A','a-24',2.0),
    ('C8A','a-20',1.0),
    ('C9A','a-82',1.0),
    ('C9A','a-45',1.0),
    ('C9A','a-31',8.0),
    ('C9A','a-27',2.0),
    ('C9A','a-24',2.0),
    ('C9A','a-20',1.0),
    ('CT25A','a-47',2.0),
    ('CT25A','a-46',1.0),
    ('CT25A','a-36',4.0),
    ('DG25B','a-76',2.0),
    ('DG25B','a-70',2.0),
    ('DG25C','a-84',2.0),
    ('DG25C','a-83',1.0),
    ('V19A','a-65',16.0),
    ('V19A','a-64',10.0),
    ('V19A','a-63',1.0),
    ('V19A','a-62',2.0),
    ('V19A','a-61',1.0),
    ('V19A','a-59',2.0),
    ('V19A','a-58',1.0),
    ('V19B','a-67',2.0),
    ('V19B','a-61',1.0),
    ('V19C','a-40',1.0),
    ('V19C','a-28',1.0),
    ('V19C','a-3',1.0),
    ('V19D','a-40',1.0),
    ('V19D','a-28',2.0),
    ('V19D','a-3',1.0),
    ('V19E','a-40',1.0),
    ('V19E','a-28',1.0),
    ('V19E','a-3',1.0),
    ('V42A','b-41',1.0),
    ('V42A','b-6',1.0),
    ('V42C','b-48',1.0),
    ('V42C','b-45',4.0),
    ('V42C','b-4',1.0),
    ('V42D','b-41',1.0),
    ('V42D','b-7',1.0),
    ('V42E','b-65',1.0),
    ('V42E','b-48',1.0),
    ('V42E','b-10',1.0),
    ('V42F','b-65',1.0),
    ('V42F','b-48',2.0),
    ('V42F','b-10',1.0),
    ('V42G','b-65',1.0),
    ('V42G','b-48',1.0),
    ('V42G','b-10',1.0),
    ('V61A','c-54',4.0),
    ('V61A','c-47',8.0),
    ('V61A','c-43',1.0),
    ('V61A','c-38',5.0),
    ('V61A','c-33',1.0),
    ('V61A','c-12',4.0),
    ('V61A','c-9',1.0),
    ('V61A','c-8',1.0),
    ('V61A','c-5',1.0),
    ('V61B','c-46',4.0),
    ('V61B','c-38',1.0),
    ('V61B','c-4',1.0),
    ('V61C','c-59',1.0),
    ('V61C','c-38',1.0),
    ('V61C','c-11',1.0),
    ('V61D','c-59',1.0),
    ('V61D','c-38',2.0),
    ('V61D','c-11',1.0),
    ('V61E','c-59',1.0),
    ('V61E','c-38',1.0),
    ('V61E','c-11',1.0),
    ('V78A','d-53',4.0),
    ('V78A','d-44',5.0),
    ('V78A','d-39',8.0),
    ('V78A','d-37',1.0),
    ('V78A','d-35',1.0),
    ('V78A','d-12',4.0),
    ('V78A','d-9',1.0),
    ('V78A','d-8',1.0),
    ('V78A','d-5',1.0),
    ('V78B','d-44',1.0),
    ('V78B','d-41',4.0),
    ('V78B','d-4',1.0),
    ('V78C','d-58',1.0),
    ('V78C','d-44',1.0),
    ('V78C','d-10',1.0),
    ('V78D','d-58',1.0),
    ('V78D','d-44',2.0),
    ('V78D','d-10',1.0),
    ('V78E','d-58',1.0),
    ('V78E','d-44',1.0),
    ('V78E','d-10',1.0),
    ('V98A','e-66',4.0),
    ('V98A','e-53',1.0),
    ('V98A','e-51',5.0),
    ('V98A','e-44',8.0),
    ('V98A','e-41',1.0),
    ('V98A','e-16',1.0),
    ('V98A','e-13',1.0),
    ('V98A','e-12',1.0),
    ('V98A','e-11',4.0),
    ('V98B','e-51',1.0),
    ('V98B','e-45',4.0),
    ('V98B','e-8',1.0),
    ('V98C','e-74',1.0),
    ('V98C','e-51',1.0),
    ('V98C','e-9',1.0),
    ('V98D','e-74',1.0),
    ('V98D','e-51',2.0),
    ('V98D','e-9',1.0),
    ('V98E','e-74',1.0),
    ('V98E','e-51',1.0),
    ('V98E','e-9',1.0);
  delete from composicao_marcas where obra_id = 'obra-010' and upper(marca) in (select distinct marca from r1_comp);
  insert into composicao_marcas (obra_id, marca, pos, qtd_por_unidade, origem)
  select 'obra-010', marca, pos, q, 'detalhamento' from r1_comp;

  -- 3) comprimento dos consoles (conjunto 1425 mm no desenho)
  update pecas_producao set comprimento = 1425, updated_at = now()
   where obra_id = 'obra-010' and upper(marca) in ('V19C','V19D','V19E','V42E','V42F','V42G','V61C','V61D','V61E','V78C','V78D','V78E','V98C','V98D','V98E');
end $$;
