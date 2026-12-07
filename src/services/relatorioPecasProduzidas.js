// ============================================================
// Relatório de PEÇAS PRODUZIDAS por obra — motor puro (testado)
// ============================================================
// Lista, por obra, as marcas produzidas (soma das peças divididas da mesma
// marca), com quantidade, COMPRIMENTO (mm por unidade e metros no total) e
// peso. Critério de "produzida" escolhido na geração:
//   • 'fabricadas'  = entrou em pintura (pintura, expedido, enviado, entregue)
//                     — critério da diretoria para "fabricado" (CLAUDE.md 1e-bis);
//   • 'prontas'     = pintura concluída (expedido, enviado, entregue);
//   • 'em_producao' = da fabricação em diante.
// Comprimento = pecas_producao.comprimento (mm por unidade; preenchido pela
// lista de corte nas peças únicas). Sem comprimento → null ("—").
// ============================================================
import { etapaPeca, qtdPeca, pesoPeca } from './relatorioProducao';

export const CRITERIOS_PRODUZIDAS = {
  fabricadas: { label: 'Fabricadas (entraram em pintura)', etapas: ['pintura', 'expedido', 'enviado', 'entregue'] },
  prontas: { label: 'Prontas (pintura concluída)', etapas: ['expedido', 'enviado', 'entregue'] },
  em_producao: { label: 'Em produção (fabricação em diante)', etapas: ['fabricacao', 'solda', 'pintura', 'expedido', 'enviado', 'entregue'] },
};

const ROTULO_ETAPA = {
  fabricacao: 'fabricação', solda: 'solda', pintura: 'pintura', expedido: 'expedido', enviado: 'em obra', entregue: 'entregue',
};

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const pick = (o, ...ks) => { for (const k of ks) if (o && o[k] !== undefined && o[k] !== null && o[k] !== '') return o[k]; return undefined; };
const natural = (a, b) => String(a).localeCompare(String(b), 'pt-BR', { numeric: true });
const r1 = (n) => Math.round(n * 10) / 10;
const r2 = (n) => Math.round(n * 100) / 100;

/** Comprimento por unidade em mm (null quando não cadastrado). */
export function comprimentoMm(p) {
  const c = num(pick(p, 'comprimento', 'comprimento_mm', 'comprimentoMm'));
  return c > 0 ? c : null;
}

/** Metros lineares de `qtd` unidades (null sem comprimento). */
export function metrosLineares(comprimento, qtd) {
  return comprimento > 0 ? r2((comprimento * (Number(qtd) || 0)) / 1000) : null;
}

/** "1.234 mm" / "—" */
export const fmtComprimento = (mm) => (mm > 0 ? `${Math.round(mm).toLocaleString('pt-BR')} mm` : '—');
/** "12,35 m" / "—" */
export const fmtMetros = (m) => (m > 0 ? `${m.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m` : '—');

const obraDaPeca = (p) => pick(p, 'obraId', 'obra_id') || '';
const dataDia = (v) => (v ? String(v).slice(0, 10) : null);

/**
 * @param {Array} pecas pecas_producao (camelCase ou snake_case)
 * @param {object} opts { criterio, obras: [{id,codigo,nome}] }
 * @returns {{ obras: Array<{obraId,codigo,nome,linhas,total}>, total, criterio }}
 */
export function pecasProduzidasPorObra(pecas = [], { criterio = 'fabricadas', obras = [] } = {}) {
  const crit = CRITERIOS_PRODUZIDAS[criterio] || CRITERIOS_PRODUZIDAS.fabricadas;
  const incluir = new Set(crit.etapas);
  const infoObra = new Map((obras || []).map((o) => [o.id, o]));
  const porObra = new Map();

  for (const p of pecas || []) {
    const etapa = etapaPeca(p);
    if (!incluir.has(etapa)) continue;
    const q = qtdPeca(p);
    if (q <= 0) continue;
    const obraId = obraDaPeca(p);
    const marca = String(pick(p, 'marca', 'codigo') || '—').trim();
    const chave = marca.toUpperCase();
    if (!porObra.has(obraId)) porObra.set(obraId, new Map());
    const m = porObra.get(obraId);
    const g = m.get(chave) || {
      marca, tipo: pick(p, 'tipo') || '', perfil: pick(p, 'perfil') || '', material: pick(p, 'material') || '',
      quantidade: 0, peso: 0, comprimentos: new Set(), porEtapa: {},
      dataFabricacao: null, dataPintura: null,
    };
    g.quantidade += q;
    g.peso += pesoPeca(p);
    const c = comprimentoMm(p);
    if (c) g.comprimentos.add(c);
    g.porEtapa[etapa] = (g.porEtapa[etapa] || 0) + q;
    const df = dataDia(pick(p, 'dataInicioFabricacao', 'data_inicio_fabricacao'));
    const dp = dataDia(pick(p, 'dataInicioPintura', 'data_inicio_pintura'));
    if (df && (!g.dataFabricacao || df < g.dataFabricacao)) g.dataFabricacao = df;
    if (dp && (!g.dataPintura || dp > g.dataPintura)) g.dataPintura = dp;
    m.set(chave, g);
  }

  const resultado = [];
  for (const [obraId, m] of porObra) {
    const o = infoObra.get(obraId) || {};
    const linhas = [...m.values()].map((g) => {
      // comprimentos diferentes na mesma marca (raro): usa o maior e sinaliza
      const comps = [...g.comprimentos];
      const comprimento = comps.length ? Math.max(...comps) : null;
      return {
        marca: g.marca, tipo: g.tipo, perfil: g.perfil, material: g.material,
        quantidade: g.quantidade,
        comprimentoMm: comprimento,
        comprimentoVaria: comps.length > 1,
        metros: metrosLineares(comprimento, g.quantidade),
        pesoUnitario: g.quantidade > 0 ? r2(g.peso / g.quantidade) : 0,
        pesoTotal: r2(g.peso),
        etapas: Object.entries(g.porEtapa)
          .sort((a, b) => crit.etapas.indexOf(a[0]) - crit.etapas.indexOf(b[0]))
          .map(([e, q]) => `${q} ${ROTULO_ETAPA[e] || e}`).join(' · '),
        dataFabricacao: g.dataFabricacao, dataPintura: g.dataPintura,
      };
    }).sort((a, b) => natural(a.marca, b.marca));
    resultado.push({
      obraId, codigo: o.codigo || '', nome: o.nome || obraId || 'Sem obra',
      linhas, total: totalizar(linhas),
    });
  }
  resultado.sort((a, b) => natural(a.codigo || a.nome, b.codigo || b.nome));
  return {
    criterio, criterioLabel: crit.label, obras: resultado,
    total: totalizar(resultado.flatMap((o) => o.linhas)),
  };
}

function totalizar(linhas) {
  const t = { marcas: linhas.length, unidades: 0, pesoKg: 0, metros: 0, unidadesSemComprimento: 0, marcasSemComprimento: 0 };
  for (const l of linhas) {
    t.unidades += l.quantidade;
    t.pesoKg += l.pesoTotal;
    if (l.metros != null) t.metros += l.metros;
    else { t.unidadesSemComprimento += l.quantidade; t.marcasSemComprimento += 1; }
  }
  t.pesoKg = r1(t.pesoKg);
  t.metros = r2(t.metros);
  return t;
}

/** Planilhas (array de arrays) para XLSX: "Peças produzidas" e "Resumo por obra". */
export function planilhasPecasProduzidas(rel, { geradoEm = '' } = {}) {
  const cab = ['Obra', 'Código', 'Marca', 'Tipo', 'Perfil', 'Material', 'Qtd (un)', 'Comprimento un. (mm)',
    'Comprimento total (m)', 'Peso un. (kg)', 'Peso total (kg)', 'Etapas', 'Início fabricação', 'Pintura'];
  const pecas = [[`Peças produzidas — ${rel.criterioLabel}${geradoEm ? ` — gerado em ${geradoEm}` : ''}`], [], cab];
  for (const o of rel.obras) {
    for (const l of o.linhas) {
      pecas.push([o.nome, o.codigo, l.marca, l.tipo, l.perfil, l.material, l.quantidade,
        l.comprimentoMm ?? '', l.metros ?? '', l.pesoUnitario, l.pesoTotal, l.etapas,
        l.dataFabricacao || '', l.dataPintura || '']);
    }
    pecas.push([`Subtotal ${o.codigo || o.nome}`, '', `${o.total.marcas} marcas`, '', '', '', o.total.unidades, '',
      o.total.metros, '', o.total.pesoKg, o.total.unidadesSemComprimento ? `${o.total.unidadesSemComprimento} un sem comprimento` : '', '', '']);
  }
  const resumo = [['Resumo por obra — ' + rel.criterioLabel], [],
    ['Obra', 'Código', 'Marcas', 'Unidades', 'Metros lineares (m)', 'Peso (kg)', 'Un. sem comprimento']];
  for (const o of rel.obras) {
    resumo.push([o.nome, o.codigo, o.total.marcas, o.total.unidades, o.total.metros, o.total.pesoKg, o.total.unidadesSemComprimento]);
  }
  resumo.push(['TOTAL', '', rel.total.marcas, rel.total.unidades, rel.total.metros, rel.total.pesoKg, rel.total.unidadesSemComprimento]);
  return { 'Peças produzidas': pecas, 'Resumo por obra': resumo };
}

/** Nome de arquivo seguro. */
export function nomeArquivoPecasProduzidas(rotulo, ext, data = new Date()) {
  const d = `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, '0')}-${String(data.getDate()).padStart(2, '0')}`;
  const r = String(rotulo || 'geral').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
  return `pecas_produzidas_${r || 'geral'}_${d}.${ext}`;
}
