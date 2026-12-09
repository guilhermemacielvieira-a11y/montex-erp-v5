-- ============================================================================
-- Pintura EXTERNA (terceirizada) por obra — CEO, 09/12/2026
-- ============================================================================
-- Obras marcadas com obras.pintura_externa = true pulam a pintura da fábrica:
-- a peça sai da SOLDA direto para EXPEDIDO (fila de embarque → pintura do
-- terceiro). Inicial: todas as Vila Galé (obra-010, 011, 014) e KTM (obra-233).
-- mover_etapa passa a aceitar solda → expedido nessas obras (e o retorno
-- expedido → solda com confirmação). Demais obras: fluxo inalterado.
-- ============================================================================

alter table public.obras add column if not exists pintura_externa boolean not null default false;
comment on column public.obras.pintura_externa is
  'Pintura terceirizada: peça sai da Solda direto para Expedido (sem a etapa Pintura da fábrica).';

update public.obras set pintura_externa = true
 where id in ('obra-010', 'obra-011', 'obra-014', 'obra-233');

create or replace function public.mover_etapa(p_id text, p_etapa text, p_funcionario text DEFAULT NULL::text, p_force boolean DEFAULT false, p_etapa_funcionario text DEFAULT NULL::text, p_data date DEFAULT NULL::date)
 returns json
 language plpgsql
 set search_path to 'public'
as $function$
DECLARE
  v_row public.pecas_producao%ROWTYPE; v_para text := lower(trim(coalesce(p_etapa, '')));
  v_de text; v_ide integer; v_ipara integer; v_patch jsonb; v_ext boolean := false;
BEGIN
  v_ipara := public.montex_etapa_ordem(v_para);
  IF v_ipara IS NULL OR v_para = 'corte' THEN
    RAISE EXCEPTION 'Etapa de destino inválida: %', p_etapa USING errcode = '22023';
  END IF;
  IF v_para IN ('enviado', 'entregue') THEN
    RAISE EXCEPTION 'A etapa % só é atingida pela Expedição (romaneio)', upper(v_para) USING errcode = '22023';
  END IF;
  SELECT * INTO v_row FROM public.pecas_producao WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Peça % não encontrada', p_id USING errcode = 'P0002'; END IF;
  v_de  := lower(coalesce(v_row.etapa, 'aguardando'));
  v_ide := coalesce(public.montex_etapa_ordem(v_de), 0);
  SELECT coalesce(o.pintura_externa, false) INTO v_ext FROM public.obras o WHERE o.id = v_row.obra_id;
  v_ext := coalesce(v_ext, false);
  IF v_ipara = v_ide THEN NULL;
  ELSIF v_ipara = v_ide + 1 THEN NULL;
  ELSIF v_ext AND v_de = 'solda' AND v_para = 'expedido' THEN NULL;           -- pintura externa
  ELSIF v_ext AND p_force AND v_de = 'expedido' AND v_para = 'solda' THEN NULL; -- retorno (pintura externa)
  ELSIF v_ipara = v_ide - 1 AND p_force THEN NULL;
  ELSIF p_force AND v_para = 'expedido' AND v_de IN ('enviado', 'entregue', 'montagem') THEN NULL;
  ELSIF v_ipara < v_ide THEN
    RAISE EXCEPTION 'Retorno de % para % não permitido (só 1 etapa por vez, com confirmação)',
      upper(v_de), upper(v_para) USING errcode = '22023';
  ELSE
    RAISE EXCEPTION 'Transição inválida: % → % (o fluxo avança 1 etapa por vez)',
      upper(v_de), upper(v_para) USING errcode = '22023';
  END IF;
  v_patch := public.montex_patch_funcionario(coalesce(p_etapa_funcionario, v_para), p_funcionario, p_data);
  UPDATE public.pecas_producao p
     SET etapa = v_para,
         status = CASE WHEN v_para = v_de THEN p.status ELSE public.montex_status_da_etapa(v_para, p.status) END,
         data_inicio = CASE WHEN v_ipara >= 1 THEN coalesce(p.data_inicio, current_date) ELSE p.data_inicio END,
         data_fim_real = CASE WHEN v_para = 'expedido' THEN coalesce(p.data_fim_real, current_date)
                              WHEN v_ipara < 4 THEN NULL ELSE p.data_fim_real END,
         responsavel = coalesce(v_patch->>'responsavel', p.responsavel),
         funcionario_fabricacao = coalesce(v_patch->>'funcionario_fabricacao', p.funcionario_fabricacao),
         funcionario_solda = coalesce(v_patch->>'funcionario_solda', p.funcionario_solda),
         funcionario_pintura = coalesce(v_patch->>'funcionario_pintura', p.funcionario_pintura),
         funcionario_expedido = coalesce(v_patch->>'funcionario_expedido', p.funcionario_expedido),
         data_inicio_fabricacao = coalesce((v_patch->>'data_inicio_fabricacao')::timestamptz, p.data_inicio_fabricacao),
         data_inicio_solda = coalesce((v_patch->>'data_inicio_solda')::timestamptz, p.data_inicio_solda),
         data_inicio_pintura = coalesce((v_patch->>'data_inicio_pintura')::timestamptz, p.data_inicio_pintura),
         updated_at = now()
   WHERE p.id = p_id
  RETURNING * INTO v_row;
  RETURN json_build_object('ok', true, 'etapa_anterior', v_de, 'peca', to_jsonb(v_row));
END;
$function$;
