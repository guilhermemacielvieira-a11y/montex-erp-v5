// ============================================================
// PDF — Peças produzidas por obra (paisagem A4)
// ============================================================
// Uma seção por obra: marcas produzidas com quantidade, comprimento (mm por
// unidade e metros no total), peso e etapas; subtotal por obra e total geral.
// Dados de services/relatorioPecasProduzidas.js (testado).
// ============================================================
import { jsPDF } from 'jspdf';
import { fmtComprimento, fmtMetros } from './relatorioPecasProduzidas';

const fmtNum = (n) => (Number(n) || 0).toLocaleString('pt-BR', { maximumFractionDigits: 0 });
const fmtPeso = (kg) => `${fmtNum(kg)} kg`;
const fmtData = (iso) => (iso ? iso.split('-').reverse().join('/') : '');

const M = 10, W = 277, BOTTOM = 195;

function tabela(doc, cols, rows, y, { total = null } = {}) {
  const rowH = 5.6, headH = 6.5;
  const header = () => {
    doc.setFillColor(30, 41, 59); doc.rect(M, y, W, headH, 'F');
    doc.setTextColor(226, 232, 240); doc.setFontSize(7.5); doc.setFont(undefined, 'bold');
    cols.forEach((c) => doc.text(c.label, c.align === 'right' ? c.x + c.w : c.x, y + 4.4, { align: c.align === 'right' ? 'right' : 'left' }));
    y += headH; doc.setFont(undefined, 'normal');
  };
  header();
  const linha = (row, i, destaque) => {
    if (y > BOTTOM) { doc.addPage(); y = M; header(); }
    if (destaque) { doc.setFillColor(226, 232, 240); doc.rect(M, y, W, rowH, 'F'); }
    else if (i % 2) { doc.setFillColor(241, 245, 249); doc.rect(M, y, W, rowH, 'F'); }
    doc.setFontSize(7.5);
    if (destaque) doc.setFont(undefined, 'bold');
    cols.forEach((c) => {
      const raw = row[c.k] == null ? '' : String(row[c.k]);
      const txt = doc.splitTextToSize(raw, c.w - 1.5)[0] || '';
      const cor = raw === '—' ? [148, 163, 184] : [15, 23, 42];
      doc.setTextColor(cor[0], cor[1], cor[2]);
      doc.text(txt, c.align === 'right' ? c.x + c.w : c.x, y + 3.9, { align: c.align === 'right' ? 'right' : 'left' });
    });
    if (destaque) doc.setFont(undefined, 'normal');
    y += rowH;
  };
  rows.forEach((r, i) => linha(r, i, false));
  if (total) linha(total, 0, true);
  return y + 4;
}

export function montarPecasProduzidasDoc(rel, { escopoRotulo = '', logoDataUrl = null, data } = {}) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const hoje = data || new Date().toLocaleString('pt-BR');

  doc.setFillColor(15, 23, 42); doc.rect(0, 0, 297, 22, 'F');
  if (logoDataUrl) {
    try { const h = 11, w = h * 1.341; doc.addImage(logoDataUrl, 'PNG', 287 - w, 5, w, h); } catch (_) { /* ignora logo inválido */ }
  }
  doc.setTextColor(255, 255, 255); doc.setFontSize(15); doc.setFont(undefined, 'bold');
  doc.text('MONTEX — Peças Produzidas', M, 10);
  doc.setFontSize(8.5); doc.setFont(undefined, 'normal');
  doc.text(`${escopoRotulo || 'Todas as obras'}   ·   Critério: ${rel.criterioLabel}   ·   Gerado em ${hoje}`, M, 16.5);
  let y = 28;

  // KPIs gerais
  const t = rel.total;
  const kpis = [
    ['Obras', fmtNum(rel.obras.length)],
    ['Marcas', fmtNum(t.marcas)],
    ['Unidades', fmtNum(t.unidades)],
    ['Metros lineares', fmtMetros(t.metros)],
    ['Peso', fmtPeso(t.pesoKg)],
    ['Un. sem comprimento', fmtNum(t.unidadesSemComprimento)],
  ];
  const kw = W / kpis.length;
  kpis.forEach((k, i) => {
    const x = M + i * kw;
    doc.setDrawColor(203, 213, 225); doc.setFillColor(248, 250, 252); doc.roundedRect(x + 1, y, kw - 2, 14, 1.5, 1.5, 'FD');
    doc.setTextColor(100, 116, 139); doc.setFontSize(7); doc.text(k[0], x + 3.5, y + 4.6);
    doc.setTextColor(15, 23, 42); doc.setFontSize(10.5); doc.setFont(undefined, 'bold'); doc.text(k[1], x + 3.5, y + 11);
    doc.setFont(undefined, 'normal');
  });
  y += 19;
  doc.setFontSize(7); doc.setTextColor(100, 116, 139);
  doc.text('Comprimento por unidade em mm (lista de corte / cadastro da peça) · metros = comprimento × quantidade · "—" = comprimento não cadastrado (marca composta sem composição).', M, y);
  y += 5;

  let x = M;
  const col = (k, label, w, align) => { const c = { k, label, x, w, align }; x += w; return c; };
  const cols = [
    col('marca', 'Marca', 24), col('tipo', 'Tipo', 30), col('perfil', 'Perfil', 38), col('material', 'Material', 22),
    col('qtd', 'Qtd', 13, 'right'), col('comp', 'Compr. un.', 22, 'right'), col('metros', 'Compr. total', 24, 'right'),
    col('pu', 'Peso un.', 20, 'right'), col('pt', 'Peso total', 24, 'right'),
    col('gap', '', 3), col('etapas', 'Etapas', 37), col('pint', 'Pintura', 20),
  ];

  rel.obras.forEach((o) => {
    if (y > BOTTOM - 20) { doc.addPage(); y = M; }
    doc.setTextColor(15, 23, 42); doc.setFontSize(10.5); doc.setFont(undefined, 'bold');
    doc.text(`${o.codigo ? o.codigo + ' · ' : ''}${o.nome}`, M, y); doc.setFont(undefined, 'normal');
    doc.setFontSize(8); doc.setTextColor(100, 116, 139);
    doc.text(`${fmtNum(o.total.marcas)} marcas · ${fmtNum(o.total.unidades)} un · ${fmtMetros(o.total.metros)} · ${fmtPeso(o.total.pesoKg)}`, W + M, y, { align: 'right' });
    y += 2.5;
    y = tabela(doc, cols, o.linhas.map((l) => ({
      marca: l.marca, tipo: l.tipo, perfil: l.perfil, material: l.material, qtd: fmtNum(l.quantidade),
      comp: fmtComprimento(l.comprimentoMm), metros: fmtMetros(l.metros),
      pu: fmtPeso(l.pesoUnitario), pt: fmtPeso(l.pesoTotal), etapas: l.etapas, pint: fmtData(l.dataPintura),
    })), y, {
      total: {
        marca: 'Subtotal', qtd: fmtNum(o.total.unidades), metros: fmtMetros(o.total.metros), pt: fmtPeso(o.total.pesoKg),
        etapas: o.total.unidadesSemComprimento ? `${fmtNum(o.total.unidadesSemComprimento)} un sem compr.` : '',
      },
    });
  });

  if (!rel.obras.length) {
    doc.setFontSize(10); doc.setTextColor(100, 116, 139);
    doc.text('Nenhuma peça produzida no escopo e critério selecionados.', M, y + 4);
  }

  const total = doc.getNumberOfPages();
  for (let p = 1; p <= total; p++) {
    doc.setPage(p);
    doc.setDrawColor(203, 213, 225); doc.setLineWidth(0.2); doc.line(M, 202, M + W, 202);
    doc.setFontSize(7.5); doc.setTextColor(100, 116, 139); doc.setFont(undefined, 'bold');
    doc.text('GRUPO MONTEX', M, 206);
    doc.setFont(undefined, 'normal'); doc.setTextColor(148, 163, 184);
    doc.text(`Peças produzidas · ${escopoRotulo || 'Todas as obras'}`, M + 25, 206);
    doc.text(`Página ${p}/${total}`, M + W, 206, { align: 'right' });
  }
  return { doc, paginas: total };
}
