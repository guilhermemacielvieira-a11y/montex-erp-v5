// ============================================================
// Fabricação por BLOCO da obra (ex.: Vila Galé 2026-41 = Q1..Q5)
// ============================================================
// Motor puro da aba "Blocos" do Kanban de Produção (sub-abas por bloco).
// Bloco = pecas_producao.bloco / materiais_corte.bloco (migração
// 2026120910_bloco_pecas_corte; fallback: "Bloco X" em observacoes).
// Por bloco: marcas com a quantidade necessária e a distribuição por etapa
// (somando as peças divididas), peso, metros, % fabricado e o material
// (lista de corte) necessário × cortado × a cortar × falta de estoque.
// "Fabricado" = entrou em pintura ou além (critério da diretoria, 1e-bis);
// obras com pintura externa passam da solda direto para expedido.
// ============================================================

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const r1 = (v) => Math.round(num(v) * 10) / 10;
const natural = (a, b) => String(a).localeCompare(String(b), 'pt-BR', { numeric: true });
const pick = (o, ...ks) => { for (const k of ks) if (o?.[k] != null && o[k] !== '') return o[k]; return null; };

export const ETAPAS_BLOCO = ['aguardando', 'fabricacao', 'solda', 'pintura', 'expedido', 'enviado'];
const FABRICADO = new Set(['pintura', 'expedido', 'enviado', 'entregue']);
const CORTE_FINAL = new Set(['cortado', 'concluido', 'finalizado']);

/** Bloco de uma peça/posição (coluna `bloco` ou "Bloco X" na observação). */
export function blocoDe(row) {
  const b = pick(row, 'bloco');
  if (b) return String(b).trim().toUpperCase();
  const m = String(pick(row, 'observacoes', 'observacao') || '').match(/bloco\s+([a-z]?\d+[a-z]?)/i);
  return m ? m[1].toUpperCase() : null;
}

/** Rótulo do bloco: "Q1" → "Bloco Q1"; "3" → "Bloco 3". */
export const rotuloBloco = (b) => (b ? `Bloco ${b}` : 'Sem bloco');

const etapaDe = (p) => {
  const e = String(pick(p, 'etapa') || 'aguardando').toLowerCase();
  if (!e || e === 'corte') return 'aguardando';
  return e === 'entregue' ? 'enviado' : e;
};

/** A obra tem peças divididas em blocos? */
export function obraTemBlocos(pecas = []) {
  return (pecas || []).some((p) => blocoDe(p));
}

/**
 * @param {object} p
 * @param {Array} p.pecas         pecas_producao da obra (camel ou snake)
 * @param {Array} [p.cortes]      materiais_corte da obra
 * @param {object} [p.abastecimento] saída de abastecimentoCorte (porId → estado/faltaKg)
 */
export function fabricacaoPorBloco({ pecas = [], cortes = [], abastecimento = null } = {}) {
  const blocos = new Map();
  const garante = (b) => {
    const k = b || '';
    if (!blocos.has(k)) blocos.set(k, { bloco: b, label: rotuloBloco(b), marcas: new Map(), material: new Map() });
    return blocos.get(k);
  };

  for (const p of pecas || []) {
    const g = garante(blocoDe(p));
    const marca = String(pick(p, 'marca', 'codigo') || p.id || '—').trim().toUpperCase();
    const q = Math.max(0, num(pick(p, 'quantidade')) || 1);
    const kg = num(pick(p, 'pesoTotal', 'peso_total')) || num(pick(p, 'pesoUnitario', 'peso_unitario')) * q;
    const comp = num(pick(p, 'comprimento'));
    const m = g.marcas.get(marca) || {
      marca, tipo: pick(p, 'tipo') || '', perfil: pick(p, 'perfil') || '', comprimento: 0,
      quantidade: 0, pesoKg: 0, metros: 0, semComprimento: 0,
      porEtapa: Object.fromEntries(ETAPAS_BLOCO.map((e) => [e, 0])), kgFabricado: 0,
    };
    const et = etapaDe(p);
    m.quantidade += q;
    m.pesoKg += kg;
    if (comp > 0) { m.comprimento = Math.max(m.comprimento, comp); m.metros += (comp * q) / 1000; } else m.semComprimento += q;
    m.porEtapa[et] = (m.porEtapa[et] || 0) + q;
    if (FABRICADO.has(et)) m.kgFabricado += kg;
    g.marcas.set(marca, m);
  }

  for (const c of cortes || []) {
    const g = garante(blocoDe(c));
    const perfil = String(pick(c, 'perfil') || '—').replace(/\s+/g, '').toUpperCase();
    const kg = num(pick(c, 'peso_teorico', 'pesoTeorico', 'peso'));
    const q = num(pick(c, 'quantidade')) || 1;
    const est = abastecimento?.porId?.get?.(c.id);
    const cortado = est ? est.estado === 'cortado' : CORTE_FINAL.has(String(pick(c, 'status_corte', 'statusCorte') || '').toLowerCase());
    const mt = g.material.get(perfil) || { perfil, material: pick(c, 'material') || '', pecas: 0, metros: 0, necessarioKg: 0, cortadoKg: 0, aCortarKg: 0, faltaKg: 0, consultado: !!abastecimento && !abastecimento.estimado };
    mt.pecas += q;
    mt.metros += (num(pick(c, 'comprimento_mm', 'comprimentoMm')) * q) / 1000;
    mt.necessarioKg += kg;
    if (cortado) mt.cortadoKg += kg; else mt.aCortarKg += kg;
    if (est && !cortado) mt.faltaKg += num(est.faltaKg);
    g.material.set(perfil, mt);
  }

  const lista = [...blocos.values()].map((g) => {
    const marcas = [...g.marcas.values()].map((m) => {
      const pendente = m.porEtapa.aguardando + m.porEtapa.fabricacao + m.porEtapa.solda;
      const situacao = pendente === 0 ? 'Fabricada' : m.porEtapa.aguardando === m.quantidade ? 'Não iniciada' : 'Em produção';
      return { ...m, pesoKg: r1(m.pesoKg), metros: r1(m.metros), kgFabricado: r1(m.kgFabricado),
        pesoUnitario: m.quantidade ? r1(m.pesoKg / m.quantidade) : 0, aFabricar: pendente, situacao };
    }).sort((a, b) => natural(a.tipo, b.tipo) || natural(a.marca, b.marca));
    const soma = (f) => marcas.reduce((s, m) => s + f(m), 0);
    const porEtapa = Object.fromEntries(ETAPAS_BLOCO.map((e) => [e, soma((m) => m.porEtapa[e] || 0)]));
    const pesoKg = soma((m) => m.pesoKg);
    const kgFabricado = soma((m) => m.kgFabricado);
    const material = [...g.material.values()].map((x) => ({ ...x, metros: r1(x.metros), necessarioKg: r1(x.necessarioKg), cortadoKg: r1(x.cortadoKg), aCortarKg: r1(x.aCortarKg), faltaKg: r1(x.faltaKg) }))
      .sort((a, b) => b.necessarioKg - a.necessarioKg);
    const somaM = (f) => r1(material.reduce((s, x) => s + f(x), 0));
    const tipos = {};
    marcas.forEach((m) => {
      const t = m.tipo || 'Sem tipo';
      tipos[t] = tipos[t] || { tipo: t, marcas: 0, quantidade: 0, pesoKg: 0 };
      tipos[t].marcas += 1; tipos[t].quantidade += m.quantidade; tipos[t].pesoKg = r1(tipos[t].pesoKg + m.pesoKg);
    });
    return {
      bloco: g.bloco, label: g.label, marcas, material,
      porTipo: Object.values(tipos).sort((a, b) => b.pesoKg - a.pesoKg),
      totais: {
        marcas: marcas.length, quantidade: soma((m) => m.quantidade), pesoKg: r1(pesoKg), metros: r1(soma((m) => m.metros)),
        semComprimento: soma((m) => m.semComprimento), porEtapa, aFabricar: soma((m) => m.aFabricar),
        kgFabricado: r1(kgFabricado), pctFabricado: pesoKg > 0 ? r1((kgFabricado / pesoKg) * 100) : 0,
        materialNecessarioKg: somaM((x) => x.necessarioKg), materialCortadoKg: somaM((x) => x.cortadoKg),
        materialACortarKg: somaM((x) => x.aCortarKg), materialFaltaKg: somaM((x) => x.faltaKg),
      },
    };
  }).sort((a, b) => (a.bloco ? 0 : 1) - (b.bloco ? 0 : 1) || natural(a.bloco || '', b.bloco || ''));

  const comBloco = lista.filter((b) => b.bloco);
  const somaT = (f) => r1(lista.reduce((s, b) => s + f(b.totais), 0));
  const pesoTot = somaT((t) => t.pesoKg);
  const kgFabTot = somaT((t) => t.kgFabricado);
  return {
    blocos: comBloco,
    semBloco: lista.find((b) => !b.bloco) || null,
    total: {
      blocos: comBloco.length,
      marcas: new Set(lista.flatMap((b) => b.marcas.map((m) => m.marca))).size,
      quantidade: somaT((t) => t.quantidade), pesoKg: pesoTot, metros: somaT((t) => t.metros),
      aFabricar: somaT((t) => t.aFabricar), kgFabricado: kgFabTot, pctFabricado: pesoTot > 0 ? r1((kgFabTot / pesoTot) * 100) : 0,
      materialNecessarioKg: somaT((t) => t.materialNecessarioKg), materialCortadoKg: somaT((t) => t.materialCortadoKg),
      materialACortarKg: somaT((t) => t.materialACortarKg), materialFaltaKg: somaT((t) => t.materialFaltaKg),
      estoqueConsultado: !!abastecimento && !abastecimento.estimado,
    },
  };
}

/** Planilhas (aoa) para o Excel: Resumo + uma aba por bloco + material. */
export function planilhasBlocos(res, { obraRotulo = '', geradoEm = '' } = {}) {
  const sheets = {};
  const resumo = [[`Fabricação por bloco — ${obraRotulo}${geradoEm ? ` — gerado em ${geradoEm}` : ''}`], [],
    ['Bloco', 'Marcas', 'Peças (un)', 'Peso (kg)', 'Metros', 'Corte/aguardando', 'Fabricação', 'Solda', 'Pintura', 'Expedido', 'Em obra',
      'Fabricado (kg)', '% fabricado', 'Material necessário (kg)', 'Cortado (kg)', 'A cortar (kg)', 'Falta estoque (kg)']];
  const linhaRes = (label, t) => [label, t.marcas, t.quantidade, t.pesoKg, t.metros, t.porEtapa?.aguardando ?? '', t.porEtapa?.fabricacao ?? '',
    t.porEtapa?.solda ?? '', t.porEtapa?.pintura ?? '', t.porEtapa?.expedido ?? '', t.porEtapa?.enviado ?? '',
    t.kgFabricado, t.pctFabricado, t.materialNecessarioKg, t.materialCortadoKg, t.materialACortarKg, res.total.estoqueConsultado ? t.materialFaltaKg : ''];
  res.blocos.forEach((b) => resumo.push(linhaRes(b.label, b.totais)));
  if (res.semBloco) resumo.push(linhaRes('Sem bloco', res.semBloco.totais));
  resumo.push(['TOTAL', res.total.marcas, res.total.quantidade, res.total.pesoKg, res.total.metros, '', '', '', '', '', '',
    res.total.kgFabricado, res.total.pctFabricado, res.total.materialNecessarioKg, res.total.materialCortadoKg, res.total.materialACortarKg,
    res.total.estoqueConsultado ? res.total.materialFaltaKg : '']);
  sheets.Resumo = resumo;

  const aba = (b) => {
    const rows = [[`${b.label} — ${obraRotulo}`], [],
      ['Marca', 'Tipo', 'Perfil', 'Qtd necessária (un)', 'Compr. un. (mm)', 'Metros', 'Peso un. (kg)', 'Peso total (kg)', 'A fabricar (un)',
        'Corte/aguardando', 'Fabricação', 'Solda', 'Pintura', 'Expedido', 'Em obra', 'Situação']];
    b.marcas.forEach((m) => rows.push([m.marca, m.tipo, m.perfil, m.quantidade, m.comprimento || '', m.metros, m.pesoUnitario, m.pesoKg, m.aFabricar,
      m.porEtapa.aguardando, m.porEtapa.fabricacao, m.porEtapa.solda, m.porEtapa.pintura, m.porEtapa.expedido, m.porEtapa.enviado, m.situacao]));
    const t = b.totais;
    rows.push(['TOTAL', '', '', t.quantidade, '', t.metros, '', t.pesoKg, t.aFabricar, t.porEtapa.aguardando, t.porEtapa.fabricacao,
      t.porEtapa.solda, t.porEtapa.pintura, t.porEtapa.expedido, t.porEtapa.enviado, `${t.pctFabricado}% fabricado`]);
    rows.push([], ['Material (lista de corte)'], ['Perfil', 'Material', 'Peças de corte', 'Metros', 'Necessário (kg)', 'Cortado (kg)', 'A cortar (kg)', 'Falta estoque (kg)']);
    b.material.forEach((x) => rows.push([x.perfil, x.material, x.pecas, x.metros, x.necessarioKg, x.cortadoKg, x.aCortarKg, x.consultado ? x.faltaKg : '']));
    return rows;
  };
  res.blocos.forEach((b) => { sheets[b.label.slice(0, 31)] = aba(b); });
  if (res.semBloco && res.semBloco.marcas.length) sheets['Sem bloco'] = aba(res.semBloco);
  return sheets;
}

export function nomeArquivoBlocos(rotulo, data = new Date()) {
  const d = `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, '0')}-${String(data.getDate()).padStart(2, '0')}`;
  const r = String(rotulo || 'obra').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
  return `fabricacao_por_bloco_${r}_${d}.xlsx`;
}
