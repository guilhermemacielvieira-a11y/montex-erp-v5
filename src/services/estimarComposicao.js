// ============================================================
// ESTIMATIVA da composição MARCA × POS (sem a lista de conjuntos do Tekla)
// ============================================================
// Entradas: lista de corte (POS: código, tipo, perfil, qtd, kg) e lista de
// conjuntos (MARCA: tipo, perfil principal, qtd, kg). Regras:
//   • BLOCO: POS com prefixo de letra ("B-12") pertence ao bloco "B"; a marca
//     pertence ao bloco pela faixa do número (opção `blocos`). Sem blocos,
//     tudo é um bloco só.
//   • Peça única (POS com o código da marca) fica de fora (já liga sozinha).
//   • 1ª passada — PERFIL PRINCIPAL: dentro de (bloco, família, perfil), as
//     POS são repartidas entre as marcas do grupo pelo PESO: alvo de cada
//     unidade = peso da marca × (kg das POS ÷ kg das marcas do grupo); as mais
//     pesadas primeiro, melhor encaixe (maior POS que cabe no alvo).
//   • 2ª passada — SECUNDÁRIAS: POS sem marca do mesmo perfil (mesma família
//     no bloco, ex.: W310 nas vigas W410) e CHAPAS do bloco preenchem o que
//     falta de peso em cada marca (melhor encaixe); sobra → rateio pelo déficit.
//   • FIXADORES (arruela, porca) vão para o chumbador do bloco, proporcionais.
//   Resultado em qtd por unidade da marca (pode ser fracionária nas sobras).
//   É ESTIMATIVA: a composição real do Tekla substitui quando importada.
// ============================================================
import { familiaCorte } from './fluxoIntegrado';

const cod = (s) => String(s ?? '').trim().toUpperCase();
const perfilN = (s) => String(s ?? '').replace(/\s+/g, '').toUpperCase();
const r4 = (n) => Math.round(n * 10000) / 10000;
const FIXADOR = /^(ARRUELA|PORCA|PARAFUSO)/;
const CHAPA = /^CHAPA/;

export function numeroDaMarca(m) {
  const x = cod(m).match(/^[A-Z]+(\d+)/);
  return x ? Number(x[1]) : null;
}

/** Bloco da POS ("B-12" → "B"); código só número → `blocoNumerico`. */
export function blocoDaPos(pos, { blocoNumerico = null } = {}) {
  const c = cod(pos);
  const x = c.match(/^([A-Z]+)-/);
  if (x) return x[1];
  if (/^\d+$/.test(c)) return blocoNumerico;
  return null;
}

export function blocoDaMarca(marca, blocos = null) {
  if (!blocos?.length) return '*';
  const n = numeroDaMarca(marca);
  const b = blocos.find((f) => n != null && n >= f.de && n <= f.ate);
  return b ? b.bloco : null;
}

/**
 * @param {object} p
 * @param {Array} p.posicoes [{pos, tipo, perfil, qtd, kg}] (kg = total da linha)
 * @param {Array} p.marcas   [{marca, tipo, perfil, qtd, kg}] (kg = total)
 * @param {Array} [p.blocos] [{bloco:'A', de:1, ate:26}]
 * @param {string} [p.blocoNumerico] bloco das POS de código só numérico
 * @returns {{ itens: [{marca,pos,qtdPorUnidade}], porMarca: Map, resumo }}
 */
export function estimarComposicao({ posicoes = [], marcas = [], blocos = null, blocoNumerico = null } = {}) {
  const codMarcas = new Set(marcas.map((m) => cod(m.marca)));
  const semBloco = !blocos?.length;
  const bPos = (p) => (semBloco ? '*' : blocoDaPos(p.pos, { blocoNumerico }));

  // Estoque de unidades por POS (exclui peça única)
  const pool = [];
  for (const p of posicoes) {
    const c = cod(p.pos);
    if (codMarcas.has(c)) continue;
    const q = Number(p.qtd) || 0;
    if (q <= 0) continue;
    pool.push({ pos: c, tipo: cod(p.tipo), fam: familiaCorte(p.tipo), perfil: perfilN(p.perfil), bloco: bPos(p), un: (Number(p.kg) || 0) / q, livre: q, total: q });
  }

  const mk = marcas
    .filter((m) => !posicoes.some((p) => cod(p.pos) === cod(m.marca)))
    .map((m) => {
      const q = Number(m.qtd) || 1;
      return { marca: cod(m.marca), tipo: cod(m.tipo), fam: familiaCorte(m.tipo), perfil: perfilN(m.perfil), bloco: blocoDaMarca(m.marca, blocos), qtd: q, un: (Number(m.kg) || 0) / q, usado: 0, comp: new Map() };
    });

  const dar = (m, p, unidadesTotais) => {
    if (unidadesTotais <= 0) return;
    p.livre -= unidadesTotais;
    m.comp.set(p.pos, (m.comp.get(p.pos) || 0) + unidadesTotais / m.qtd);
    m.usado += (unidadesTotais / m.qtd) * p.un;
  };

  // Melhor encaixe inteiro: cada unidade da marca recebe 1 POS por rodada
  const encaixar = (m, candidatas, alvoUn, { garantirUma = false } = {}) => {
    let falta = alvoUn - m.usado;
    let deu = false;
    for (let guarda = 0; guarda < 200; guarda++) {
      const cabe = candidatas.filter((p) => p.livre >= m.qtd && p.un <= falta * 1.15 + 0.01).sort((a, b) => b.un - a.un);
      let p = cabe[0];
      if (!p && garantirUma && !deu) p = candidatas.filter((x) => x.livre >= m.qtd).sort((a, b) => a.un - b.un)[0];
      if (!p) break;
      dar(m, p, m.qtd);
      deu = true;
      falta = alvoUn - m.usado;
      if (falta <= 0.01) break;
    }
  };

  // Sobra: unidades INTEIRAS (um lote = qtd da marca) para a marca com maior
  // falta de peso por unidade; só a última fração pode ficar quebrada.
  const distribuirSobra = (candidatas, alvos) => {
    if (!alvos.length) return;
    for (const p of [...candidatas].sort((a, b) => b.un - a.un)) {
      for (let guarda = 0; p.livre > 1e-9 && guarda < 10000; guarda++) {
        const m = alvos.reduce((best, x) => ((x.un - x.usado) > (best.un - best.usado) ? x : best), alvos[0]);
        dar(m, p, Math.min(p.livre, m.qtd));
      }
    }
  };
  // Fixadores: proporcional à quantidade dos chumbadores (ex.: 3 porcas/un)
  const ratearPorQtd = (candidatas, alvos) => {
    const tot = alvos.reduce((s, m) => s + m.qtd, 0);
    if (!tot) return;
    for (const p of candidatas) {
      const livre = p.livre;
      alvos.forEach((m) => dar(m, p, (livre * m.qtd) / tot));
    }
  };

  const blocosList = [...new Set(mk.map((m) => m.bloco))].filter((b) => b != null);

  for (const bloco of blocosList) {
    const marcasB = mk.filter((m) => m.bloco === bloco);
    const poolB = pool.filter((p) => p.bloco === bloco);

    // 1) perfil principal por (família, perfil)
    const grupos = new Map();
    for (const m of marcasB) {
      const k = `${m.fam}|${m.perfil}`;
      if (!grupos.has(k)) grupos.set(k, []);
      grupos.get(k).push(m);
    }
    for (const [k, ms] of grupos) {
      const [fam, perfil] = k.split('|');
      const cand = poolB.filter((p) => p.fam === fam && p.perfil === perfil && !FIXADOR.test(p.tipo));
      if (!cand.length) continue;
      const kgPos = cand.reduce((s, p) => s + p.un * p.livre, 0);
      const kgMk = ms.reduce((s, m) => s + m.un * m.qtd, 0);
      const r = kgMk > 0 ? Math.min(1, kgPos / kgMk) : 1;
      ms.sort((a, b) => b.un - a.un);
      for (const m of ms) encaixar(m, cand, m.un * r, { garantirUma: true });
    }

    // 2) fixadores → chumbadores do bloco (ou do bloco numérico)
    const chumb = marcasB.filter((m) => /CHUMBADOR/.test(m.tipo));
    if (chumb.length) ratearPorQtd(pool.filter((p) => FIXADOR.test(p.tipo) && p.livre > 1e-9 && (p.bloco === bloco || p.bloco == null)), chumb);

    // 3) secundárias da mesma família (perfil sem marca no bloco)
    const fams = [...new Set(marcasB.map((m) => m.fam))].filter((f) => f !== 'GERAL');
    for (const fam of fams) {
      const alvo = marcasB.filter((m) => m.fam === fam);
      const cand = poolB.filter((p) => p.fam === fam && p.livre > 1e-9 && !FIXADOR.test(p.tipo) && !CHAPA.test(p.tipo));
      if (!cand.length) continue;
      alvo.sort((a, b) => (b.un - b.usado) - (a.un - a.usado));
      for (const m of alvo) encaixar(m, cand, m.un);
      distribuirSobra(cand.filter((p) => p.livre > 1e-9), alvo);
    }

    // 4) chapas e restantes do bloco → déficit de peso das marcas compostas
    const alvo = marcasB.filter((m) => m.fam !== 'GERAL');
    const resto = poolB.filter((p) => p.livre > 1e-9 && !FIXADOR.test(p.tipo));
    if (alvo.length && resto.length) {
      const chapas = resto.filter((p) => CHAPA.test(p.tipo));
      alvo.sort((a, b) => (b.un - b.usado) - (a.un - a.usado));
      for (const m of alvo) encaixar(m, chapas, m.un);
      distribuirSobra(resto.filter((p) => p.livre > 1e-9), alvo);
    }
  }

  const itens = [];
  for (const m of mk) for (const [pos, q] of m.comp) if (q > 1e-6) itens.push({ marca: m.marca, pos, qtdPorUnidade: r4(q) });

  const kgPosTotal = pool.reduce((s, p) => s + p.un * p.total, 0);
  const kgPosAlocado = pool.reduce((s, p) => s + p.un * (p.total - Math.max(0, p.livre)), 0);
  const porMarca = new Map(mk.map((m) => [m.marca, { bloco: m.bloco, kgMarca: m.un * m.qtd, kgPosicoes: m.usado * m.qtd, posicoes: m.comp.size }]));
  const desvios = [...porMarca.values()].filter((x) => x.kgMarca > 0).map((x) => Math.abs(x.kgPosicoes - x.kgMarca) / x.kgMarca);
  return {
    itens,
    porMarca,
    resumo: {
      marcas: mk.length,
      marcasSemBloco: mk.filter((m) => m.bloco == null).map((m) => m.marca),
      ligacoes: itens.length,
      kgPosicoes: kgPosTotal,
      kgAlocado: kgPosAlocado,
      posSobrando: pool.filter((p) => p.livre > 1e-6).map((p) => p.pos),
      desvioMedioPct: desvios.length ? Math.round((desvios.reduce((s, d) => s + d, 0) / desvios.length) * 1000) / 10 : 0,
    },
  };
}
