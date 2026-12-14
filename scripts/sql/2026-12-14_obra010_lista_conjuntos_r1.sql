-- ============================================================================
-- Vila Galé 2026-41 (obra-010) — LISTA_CONJUNTOS-R1 (blocos Q1..Q5), 14/12/2026
-- ============================================================================
-- Decisão do usuário: aplicar a R1 em TUDO (inclusive colunas já expedidas).
-- Diferenças R0 → R1 (o resto das 254 marcas é idêntico):
--   • 22 colunas HP200X53 perderam os consoles (~120–127 kg/un a menos):
--     peso unitário novo em todas as linhas da marca (inclui divididas);
--   • 15 marcas NOVAS de viga W410X38.8 (os consoles avulsos) entram no Corte;
--   • DG25A renomeada para DG25C (mesma qtd/peso).
-- Total da obra: 134.149 → 134.652 kg (+503 kg). contrato_peso_total NÃO muda.
-- Composição (composicao_marcas) e lista de corte NÃO mudam aqui: a R1 da lista
-- de material/corte não foi enviada.
-- Idempotente (backup em obra010_r1_20261214_bkp_*).
-- ============================================================================
do $$
begin
  if exists (select 1 from pecas_producao where id = 'PEC-VGASUL-Q3-V61D') then
    raise notice 'R1 já aplicada'; return;
  end if;
  create table if not exists obra010_r1_20261214_bkp_pecas as select * from pecas_producao where obra_id = 'obra-010';
  create table if not exists obra010_r1_20261214_bkp_comp as select * from composicao_marcas where obra_id = 'obra-010';

  -- 1) Colunas: peso R1
  update pecas_producao p
     set peso_unitario = round(c.kg / c.q, 4),
         peso_total = round(c.kg / c.q * p.quantidade, 2),
         observacoes = regexp_replace(coalesce(p.observacoes, ''), 'LISTA_CONJUNTOS-R0', 'LISTA_CONJUNTOS-R1')
                       || ' | peso R1 (sem consoles) 14/12/2026',
         updated_at = now()
    from (values ('C7A',1,548.5),('C8A',2,1113.1),('C9A',1,548.5),
                 ('C28A',1,549.6),('C30A',1,557.6),('C32A',3,1669.6),('C33A',1,557.6),('C35A',1,549.6),
                 ('C48A',1,549.6),('C50A',1,557.6),('C52A',3,1669.6),('C53A',1,557.6),('C54B',1,549.6),
                 ('C66A',1,548.5),('C68A',3,1669.6),('C70A',1,557.6),('C71A',1,549.6),
                 ('C82A',1,549.6),('C84A',1,557.6),('C86A',3,1669.6),('C88A',1,557.6),('C89A',1,549.6)) c(m, q, kg)
   where p.obra_id = 'obra-010' and upper(p.marca) = c.m;

  -- 2) Consoles avulsos (marcas novas)
  insert into pecas_producao (id, obra_id, obra_nome, codigo, nome, tipo, marca, perfil, material, quantidade,
                              quantidade_produzida, peso_unitario, peso_total, etapa, status, status_corte, bloco,
                              observacoes, created_at, updated_at)
  select 'PEC-VGASUL-' || n.b || '-' || n.m, 'obra-010', 'VILA GALÉ ANGRA - EXPANSÃO ALA SUL - BLOCOS Q1 A Q5', '2026-41',
         'VIGA ' || n.m, 'VIGA', n.m, 'W410X38.8', 'W410X38.8', n.q, 0, round(n.kg / n.q, 4), n.kg,
         'aguardando', 'pendente', 'aguardando', n.b,
         'Bloco ' || n.b || ' - Projeto GADE 2026-41 - LISTA_CONJUNTOS-R1 (console avulso, nova na R1)', now(), now()
    from (values ('Q1','V19C',2,136.3),('Q1','V19D',4,285.6),('Q1','V19E',2,136.3),
                 ('Q2','V42E',2,136.3),('Q2','V42F',10,714.1),('Q2','V42G',2,136.3),
                 ('Q3','V61C',2,136.3),('Q3','V61D',10,714.1),('Q3','V61E',2,136.3),
                 ('Q4','V78C',2,136.3),('Q4','V78D',8,571.2),('Q4','V78E',2,136.3),
                 ('Q5','V98C',2,136.3),('Q5','V98D',10,714.1),('Q5','V98E',2,136.3)) n(b, m, q, kg);

  -- 3) DG25A → DG25C
  update pecas_producao set marca = 'DG25C', nome = 'DEGRAU DG25C',
         observacoes = regexp_replace(coalesce(observacoes, ''), 'LISTA_CONJUNTOS-R0', 'LISTA_CONJUNTOS-R1') || ' | marca DG25A → DG25C (R1)',
         updated_at = now()
   where obra_id = 'obra-010' and upper(marca) = 'DG25A';
  update composicao_marcas set marca = 'DG25C' where obra_id = 'obra-010' and upper(marca) = 'DG25A';
end $$;
