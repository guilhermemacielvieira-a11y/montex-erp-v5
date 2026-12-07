// ============================================================
// Importação da COMPOSIÇÃO das marcas (MARCA × POSIÇÃO) — motor puro
// ============================================================
// Só a composição (não mexe na lista de corte). Formatos:
//   • plana: Marca/Conjunto/Assembly mark | Posição/POS/Part mark | Qtd
//   • hierárquica (Tekla): uma coluna de código + Perfil; a linha SEM perfil
//     é a marca e as linhas seguintes (com perfil) são as posições dela.
// Quantidade: coluna "Qtd por unidade"/"Qtd/conj" = por unidade da marca;
// coluna genérica "Qtd" segue o modo escolhido ('unidade' padrão | 'total' da
// obra → ÷ quantidade da marca). Repetidas (marca+pos) somam.
// Plano: marcas novas / substituídas / iguais, posições que não existem na
// lista de corte (avisam: não serão cortadas nem baixadas) e marcas que não
// existem na obra (ignoradas).
// ============================================================

const nrm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
const cod = (s) => String(s ?? '').trim().toUpperCase();
const r3 = (n) => Math.round(n * 1000) / 1000;

const NOMES = {
  marca: ['marca', 'conjunto', 'assembly mark', 'assembly', 'marca do conjunto', 'marca conjunto', 'conj'],
  pos: ['posicao', 'pos', 'pos.', 'part mark', 'part', 'marca da peca', 'marca peca', 'peca marca', 'posicao (pos)'],
  qtdUn: ['qtd por unidade', 'qtd/un', 'qtd/conj', 'qtd por conjunto', 'qtd conj', 'qtd p/ conj', 'quantidade por unidade', 'qtd por marca'],
  qtd: ['qtd', 'qtde', 'quantidade', 'qty', 'quant', 'no.', 'n', 'qtd total', 'quantidade total'],
  perfil: ['perfil', 'profile', 'bitola'],
};

export function numeroBR(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const s = String(v ?? '').trim();
  if (!s) return 0;
  const t = /,\d{1,3}$/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  return Number(t) || 0;
}

function acharColunas(linhas) {
  for (let i = 0; i < Math.min(linhas.length, 25); i++) {
    const cab = (linhas[i] || []).map(nrm);
    const usadas = new Set();
    const achar = (nomes) => {
      for (const n of nomes) {
        const j = cab.findIndex((c, ci) => c === n && !usadas.has(ci));
        if (j >= 0) { usadas.add(j); return j; }
      }
      return -1;
    };
    const pos = achar(NOMES.pos);
    const marca = achar(NOMES.marca);
    const qtdUn = achar(NOMES.qtdUn);
    const qtd = achar(NOMES.qtd);
    const perfil = achar(NOMES.perfil);
    if (pos >= 0 && marca >= 0) return { linha: i, formato: 'plana', pos, marca, qtdUn, qtd, perfil, cab: linhas[i] };
    const codigo = pos >= 0 ? pos : marca;
    if (codigo >= 0 && perfil >= 0) return { linha: i, formato: 'hierarquica', pos: codigo, marca: -1, qtdUn, qtd, perfil, cab: linhas[i] };
  }
  return null;
}

/**
 * @param {Array<Array>} linhas
 * @param {object} o { qtdPorMarca: Map(marca→qtd total na obra), modoQtd: 'unidade'|'total' }
 */
export function parsePlanilhaComposicao(linhas = [], { qtdPorMarca = new Map(), modoQtd = 'unidade' } = {}) {
  const avisos = [];
  const c = acharColunas(linhas);
  if (!c) {
    return { itens: [], avisos: ['Cabeçalho não encontrado: use colunas Marca (ou Conjunto/Assembly mark) + Posição (ou POS/Part mark) + Qtd, ou o formato hierárquico do Tekla (código + Perfil).'], formato: null, colunas: null };
  }
  const colQtd = c.qtdUn >= 0 ? c.qtdUn : c.qtd;
  const porUnidade = c.qtdUn >= 0 || (modoQtd !== 'total' && !/total/.test(nrm(c.cab[c.qtd])));
  const mapa = new Map();
  let marcaAtual = null;
  for (let i = c.linha + 1; i < linhas.length; i++) {
    const l = linhas[i] || [];
    let marca, pos;
    if (c.formato === 'plana') {
      marca = cod(l[c.marca]) || marcaAtual; // marca em branco = repete a de cima
      pos = cod(l[c.pos]);
      if (cod(l[c.marca])) marcaAtual = cod(l[c.marca]);
    } else {
      const codigo = cod(l[c.pos]);
      if (!codigo) continue;
      if (!String(l[c.perfil] ?? '').trim()) { marcaAtual = codigo; continue; } // linha da marca
      marca = marcaAtual; pos = codigo;
    }
    if (!marca || !pos) continue;
    if (marca === pos) continue; // peça única: liga sozinha
    let q = colQtd >= 0 ? numeroBR(l[colQtd]) : 1;
    if (!(q > 0)) { avisos.push(`Linha ${i + 1} (${marca} × ${pos}): quantidade inválida — usado 1.`); q = 1; }
    if (!porUnidade) {
      const n = qtdPorMarca.get(marca) || 0;
      if (n > 0) q /= n;
      else avisos.push(`${marca}: quantidade total informada mas a marca não tem quantidade na obra — usado como por unidade.`);
    }
    const k = `${marca}|${pos}`;
    const e = mapa.get(k) || { marca, pos, qtdPorUnidade: 0 };
    e.qtdPorUnidade += q;
    mapa.set(k, e);
  }
  const itens = [...mapa.values()].map((e) => ({ ...e, qtdPorUnidade: r3(e.qtdPorUnidade) }));
  if (!itens.length) avisos.push('Nenhuma ligação marca × posição encontrada.');
  return {
    itens, avisos, formato: c.formato, porUnidade,
    colunas: { marca: c.marca >= 0 ? c.cab[c.marca] : null, pos: c.cab[c.pos], qtd: colQtd >= 0 ? c.cab[colQtd] : null, linhaCabecalho: c.linha + 1 },
  };
}

/**
 * @param {Array} itens  [{marca,pos,qtdPorUnidade}]
 * @param {object} o { pecasObra, cortes (materiais_corte), composicaoAtual }
 */
export function planoComposicao(itens = [], { pecasObra = [], cortes = [], composicaoAtual = [] } = {}) {
  const marcasObra = new Map();
  for (const p of pecasObra) {
    const m = cod(p.marca ?? p.codigo);
    if (m) marcasObra.set(m, (marcasObra.get(m) || 0) + (Number(p.quantidade) || 1));
  }
  const posCorte = new Set(cortes.map((x) => cod(x.marca)).filter(Boolean));
  const atual = new Map();
  for (const r of composicaoAtual) {
    const m = cod(r.marca);
    if (!atual.has(m)) atual.set(m, new Map());
    atual.get(m).set(cod(r.pos), Number(r.qtd_por_unidade ?? r.qtdPorUnidade) || 0);
  }
  const porMarca = new Map();
  for (const it of itens) {
    if (!porMarca.has(it.marca)) porMarca.set(it.marca, []);
    porMarca.get(it.marca).push(it);
  }
  const marcas = [], naoEncontradas = [];
  const posSemCorte = new Set();
  for (const [marca, lista] of porMarca) {
    if (!marcasObra.has(marca)) { naoEncontradas.push({ marca, posicoes: lista.length }); continue; }
    const semCorte = lista.filter((l) => !posCorte.has(l.pos)).map((l) => l.pos);
    semCorte.forEach((p) => posSemCorte.add(p));
    const a = atual.get(marca);
    let status = 'nova';
    if (a) {
      const igual = a.size === lista.length && lista.every((l) => Math.abs((a.get(l.pos) ?? -1) - l.qtdPorUnidade) < 0.0005);
      status = igual ? 'igual' : 'substitui';
    }
    marcas.push({ marca, qtdMarca: marcasObra.get(marca), posicoes: lista.length, semCorte, status, itens: lista });
  }
  marcas.sort((a, b) => a.marca.localeCompare(b.marca, 'pt-BR', { numeric: true }));
  const aplicar = marcas.filter((m) => m.status !== 'igual').flatMap((m) => m.itens);
  return {
    marcas, naoEncontradas, aplicar,
    novas: marcas.filter((m) => m.status === 'nova').length,
    substituidas: marcas.filter((m) => m.status === 'substitui').length,
    iguais: marcas.filter((m) => m.status === 'igual').length,
    posSemCorte: [...posSemCorte].sort(),
  };
}
