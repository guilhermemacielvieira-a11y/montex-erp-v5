// ============================================================
// Exporta o relatório de peças produzidas (Excel e/ou PDF)
// ============================================================
// Usado pelo card de Relatório do Kanban de Produção e pela Central de
// Relatórios. Bibliotecas pesadas (xlsx, jsPDF) carregadas sob demanda.
// ============================================================
import { pecasProduzidasPorObra, planilhasPecasProduzidas, nomeArquivoPecasProduzidas } from './relatorioPecasProduzidas';

/**
 * @param {object} p
 * @param {Array} p.pecas         peças do escopo
 * @param {Array} p.obras         obras [{id,codigo,nome}]
 * @param {string} p.criterio     chave de CRITERIOS_PRODUZIDAS
 * @param {Array<'xlsx'|'pdf'>} p.formatos
 * @param {string} p.rotulo       rótulo do escopo (nome do arquivo/cabeçalho)
 * @param {string} [p.logoDataUrl]
 * @returns {Promise<object>} relatório calculado (para resumo/toast)
 */
export async function exportarPecasProduzidas({ pecas, obras, criterio, formatos = ['xlsx'], rotulo, logoDataUrl }) {
  const rel = pecasProduzidasPorObra(pecas, { criterio, obras });
  const geradoEm = new Date().toLocaleString('pt-BR');

  if (formatos.includes('xlsx')) {
    const XLSX = await import('xlsx');
    const wb = XLSX.utils.book_new();
    Object.entries(planilhasPecasProduzidas(rel, { geradoEm })).forEach(([nome, aoa]) => {
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      ws['!cols'] = nome === 'Peças produzidas'
        ? [28, 10, 12, 16, 22, 12, 9, 18, 18, 12, 14, 30, 14, 12].map((wch) => ({ wch }))
        : [34, 10, 10, 10, 18, 14, 18].map((wch) => ({ wch }));
      XLSX.utils.book_append_sheet(wb, ws, nome.slice(0, 31));
    });
    XLSX.writeFile(wb, nomeArquivoPecasProduzidas(rotulo, 'xlsx'));
  }

  if (formatos.includes('pdf')) {
    const { montarPecasProduzidasDoc } = await import('./relatorioPecasProduzidasPDF');
    const { doc } = montarPecasProduzidasDoc(rel, { escopoRotulo: rotulo, logoDataUrl, data: geradoEm });
    doc.save(nomeArquivoPecasProduzidas(rotulo, 'pdf'));
  }
  return rel;
}
