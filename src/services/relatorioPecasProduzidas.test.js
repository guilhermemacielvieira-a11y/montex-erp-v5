import { describe, it, expect } from 'vitest';
import { pecasProduzidasPorObra, comprimentoMm, metrosLineares, fmtComprimento, fmtMetros, planilhasPecasProduzidas, nomeArquivoPecasProduzidas } from './relatorioPecasProduzidas';

const obras = [{ id: 'obra-010', codigo: '2026-41', nome: 'VILA GALÉ' }, { id: 'obra-003', codigo: '2025-36', nome: 'G1' }];
const pecas = [
  { id: 'P-TC63A', obra_id: 'obra-010', marca: 'TC63A', tipo: 'TERÇA', perfil: 'UE200', quantidade: 4, peso_total: 200, comprimento: 4045, etapa: 'enviado' },
  { id: 'P-TC63A__split_pintura_1', obra_id: 'obra-010', marca: 'TC63A', tipo: 'TERÇA', perfil: 'UE200', quantidade: 2, peso_total: 100, comprimento: 4045, etapa: 'pintura' },
  { id: 'P-C32A', obraId: 'obra-010', marca: 'C32A', tipo: 'COLUNA', quantidade: 3, pesoTotal: 2049, etapa: 'expedido' },
  { id: 'P-V1', obra_id: 'obra-010', marca: 'V1', quantidade: 5, peso_total: 500, comprimento: 6000, etapa: 'solda' },
  { id: 'P-V2', obra_id: 'obra-010', marca: 'V2', quantidade: 1, peso_total: 50, comprimento: 1000, etapa: 'aguardando' },
  { id: 'P-X10', obra_id: 'obra-003', marca: 'X10', quantidade: 1, peso_total: 10, comprimento: 2500, etapa: 'entregue' },
];

describe('relatorioPecasProduzidas', () => {
  it('comprimento e metros', () => {
    expect(comprimentoMm({ comprimento: 0 })).toBeNull();
    expect(comprimentoMm({ comprimento: '4045' })).toBe(4045);
    expect(metrosLineares(4045, 6)).toBe(24.27);
    expect(metrosLineares(null, 3)).toBeNull();
    expect(fmtComprimento(4045)).toBe('4.045 mm');
    expect(fmtComprimento(null)).toBe('—');
    expect(fmtMetros(24.27)).toBe('24,27 m');
  });

  it('fabricadas = entrou em pintura; soma divididas; por obra', () => {
    const r = pecasProduzidasPorObra(pecas, { criterio: 'fabricadas', obras });
    expect(r.obras.map((o) => o.codigo)).toEqual(['2025-36', '2026-41']);
    const vg = r.obras[1];
    expect(vg.linhas.map((l) => l.marca)).toEqual(['C32A', 'TC63A']);
    const tc = vg.linhas[1];
    expect(tc.quantidade).toBe(6);
    expect(tc.comprimentoMm).toBe(4045);
    expect(tc.metros).toBe(24.27);
    expect(tc.pesoTotal).toBe(300);
    expect(tc.pesoUnitario).toBe(50);
    expect(tc.etapas).toBe('2 pintura · 4 em obra');
    expect(vg.linhas[0].comprimentoMm).toBeNull();
    expect(vg.total).toMatchObject({ marcas: 2, unidades: 9, metros: 24.27, unidadesSemComprimento: 3, marcasSemComprimento: 1 });
    expect(r.total.unidades).toBe(10);
    expect(r.total.metros).toBe(26.77);
  });

  it('critérios prontas e em produção', () => {
    const prontas = pecasProduzidasPorObra(pecas, { criterio: 'prontas', obras });
    expect(prontas.obras[1].linhas.find((l) => l.marca === 'TC63A').quantidade).toBe(4);
    const emProd = pecasProduzidasPorObra(pecas, { criterio: 'em_producao', obras });
    const marcas = emProd.obras[1].linhas.map((l) => l.marca);
    expect(marcas).toContain('V1');
    expect(marcas).not.toContain('V2');
  });

  it('planilhas e nome de arquivo', () => {
    const r = pecasProduzidasPorObra(pecas, { obras });
    const p = planilhasPecasProduzidas(r);
    expect(Object.keys(p)).toEqual(['Peças produzidas', 'Resumo por obra']);
    expect(p['Peças produzidas'][2]).toContain('Comprimento un. (mm)');
    expect(p['Resumo por obra'].at(-1)[0]).toBe('TOTAL');
    expect(nomeArquivoPecasProduzidas('2026-41 | VILA GALÉ', 'xlsx', new Date(2026, 11, 7))).toBe('pecas_produzidas_2026-41_VILA_GALE_2026-12-07.xlsx');
  });
});
