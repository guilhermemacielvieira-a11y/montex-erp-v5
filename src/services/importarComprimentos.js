// ============================================================
// Importação de COMPRIMENTOS das peças (marcas) por planilha — motor puro
// ============================================================
// Planilha plana: uma coluna de MARCA (Marca / Conjunto / Assembly mark /
// Peça) e uma de COMPRIMENTO (Comprimento / Compr. / Length). Unidade:
//   • pelo cabeçalho: "(m)", "metros" → m; "(mm)" → mm;
//   • sem indicação: mediana < 100 → m, senão mm.
// Resultado sempre em mm por unidade (pecas_producao.comprimento).
// Plano: preencher (peça sem comprimento) · alterar (já tem outro valor —
// só com "sobrescrever") · igual · marcas não encontradas na obra.
// ============================================================

const semAcento = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
const normMarca = (s) => String(s ?? '').trim().toUpperCase();

const RE_MARCA = /^(marca|marcas|conjunto|conj\.?|assembly( mark)?|assembly_mark|mark|peca|codigo( da peca)?|marca da peca)$/;
const RE_COMP = /(comprimento|compr\.?|comp\.?\b|length|^l\b|^l \(|tamanho)/;

/** Número de célula (aceita 6000, "6.000", "6,5", "6.000,0", "12,35 m"). */
export function numeroCelula(v, { unidadeMm = true } = {}) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v ?? '').trim().replace(/\s|mm|m$/gi, '');
  if (!s) return null;
  if (s.includes('.') && s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (s.includes(',')) s = s.replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s) && unidadeMm) s = s.replace(/\./g, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function unidadeDoCabecalho(h) {
  const t = semAcento(h);
  if (/\(mm\)|\[mm\]|\bmm\b|milimet/.test(t)) return 'mm';
  if (/\(m\)|\[m\]|\bmetros?\b|\bm$/.test(t)) return 'm';
  return null;
}

/**
 * @param {Array<Array>} linhas sheet_to_json(header:1)
 * @returns {{ itens: Array<{marca, comprimentoMm, linha}>, unidade, avisos: string[], colunas }}
 */
export function parsePlanilhaComprimentos(linhas = []) {
  const avisos = [];
  let cab = -1, cMarca = -1, cComp = -1;
  for (let i = 0; i < Math.min(linhas.length, 20) && cab < 0; i++) {
    const row = (linhas[i] || []).map(semAcento);
    const im = row.findIndex((c) => RE_MARCA.test(c));
    const ic = row.findIndex((c, k) => k !== im && RE_COMP.test(c));
    if (im >= 0 && ic >= 0) { cab = i; cMarca = im; cComp = ic; }
  }
  if (cab < 0) {
    return { itens: [], unidade: null, avisos: ['Cabeçalho não encontrado: a planilha precisa de uma coluna "Marca" (ou Conjunto/Assembly mark) e uma "Comprimento" (ou Length).'], colunas: null };
  }
  const cabComp = linhas[cab][cComp];
  let unidade = unidadeDoCabecalho(cabComp);

  const brutos = [];
  for (let i = cab + 1; i < linhas.length; i++) {
    const r = linhas[i] || [];
    const marca = normMarca(r[cMarca]);
    if (!marca) continue;
    const raw = r[cComp];
    const n = numeroCelula(raw, { unidadeMm: unidade !== 'm' });
    if (n == null || n <= 0) {
      if (String(raw ?? '').trim()) avisos.push(`Linha ${i + 1} (${marca}): comprimento inválido "${raw}".`);
      continue;
    }
    brutos.push({ marca, valor: n, linha: i + 1 });
  }
  if (!unidade) {
    const vals = brutos.map((b) => b.valor).sort((a, b) => a - b);
    const med = vals.length ? vals[Math.floor(vals.length / 2)] : 0;
    unidade = med > 0 && med < 100 ? 'm' : 'mm';
    if (vals.length) avisos.push(`Unidade não indicada no cabeçalho: interpretado como ${unidade === 'm' ? 'METROS' : 'MILÍMETROS'} (mediana ${med.toLocaleString('pt-BR')}).`);
  }

  // Duplicadas: mesmo valor → uma; valores diferentes → maior + aviso
  const porMarca = new Map();
  for (const b of brutos) {
    const mm = Math.round((unidade === 'm' ? b.valor * 1000 : b.valor) * 10) / 10;
    const ex = porMarca.get(b.marca);
    if (!ex) porMarca.set(b.marca, { marca: b.marca, comprimentoMm: mm, linha: b.linha });
    else if (ex.comprimentoMm !== mm) {
      avisos.push(`${b.marca}: comprimentos diferentes na planilha (${ex.comprimentoMm} e ${mm} mm) — usado o maior.`);
      ex.comprimentoMm = Math.max(ex.comprimentoMm, mm);
    }
  }
  const itens = [...porMarca.values()];
  const fora = itens.filter((i) => i.comprimentoMm > 30000);
  if (fora.length) avisos.push(`${fora.length} marca(s) com mais de 30 m (${fora.slice(0, 3).map((i) => i.marca).join(', ')}…): confira a unidade.`);
  return { itens, unidade, avisos, colunas: { marca: linhas[cab][cMarca], comprimento: cabComp, linhaCabecalho: cab + 1 } };
}

/**
 * Cruza a planilha com as peças da obra.
 * @returns {{ preencher, alterar, iguais, manter, naoEncontradas, aplicar, unidadesAfetadas }}
 */
export function planoComprimentos(itens = [], pecasObra = [], { sobrescrever = false } = {}) {
  const atual = new Map(); // marca → { comprimento, qtd, tipo }
  for (const p of pecasObra || []) {
    const m = normMarca(p.marca ?? p.codigo);
    if (!m) continue;
    const g = atual.get(m) || { comprimento: 0, qtd: 0, tipo: p.tipo || '' };
    g.comprimento = Math.max(g.comprimento, Number(p.comprimento) || 0);
    g.qtd += Number(p.quantidade) || 1;
    atual.set(m, g);
  }
  const preencher = [], alterar = [], iguais = [], manter = [], naoEncontradas = [];
  for (const it of itens) {
    const g = atual.get(it.marca);
    if (!g) { naoEncontradas.push(it); continue; }
    const linha = { ...it, atualMm: g.comprimento || null, qtd: g.qtd, tipo: g.tipo };
    if (!(g.comprimento > 0)) preencher.push(linha);
    else if (Math.abs(g.comprimento - it.comprimentoMm) < 0.5) iguais.push(linha);
    else if (sobrescrever) alterar.push(linha);
    else manter.push(linha);
  }
  const aplicar = [...preencher, ...alterar];
  return {
    preencher, alterar, iguais, manter, naoEncontradas, aplicar,
    unidadesAfetadas: aplicar.reduce((s, l) => s + l.qtd, 0),
  };
}

/** Modelo XLSX (array de arrays): marcas da obra sem comprimento primeiro. */
export function modeloComprimentos(pecasObra = []) {
  const por = new Map();
  for (const p of pecasObra || []) {
    const m = normMarca(p.marca ?? p.codigo);
    if (!m) continue;
    const g = por.get(m) || { marca: m, tipo: p.tipo || '', perfil: p.perfil || '', qtd: 0, comp: 0 };
    g.qtd += Number(p.quantidade) || 1;
    g.comp = Math.max(g.comp, Number(p.comprimento) || 0);
    por.set(m, g);
  }
  const lista = [...por.values()].sort((a, b) => (a.comp > 0) - (b.comp > 0) || a.marca.localeCompare(b.marca, 'pt-BR', { numeric: true }));
  return [['Marca', 'Tipo', 'Perfil', 'Qtd', 'Comprimento (mm)'], ...lista.map((g) => [g.marca, g.tipo, g.perfil, g.qtd, g.comp > 0 ? g.comp : ''])];
}
