import { describe, it, expect } from 'vitest';
import { parsePlanilhaComprimentos, planoComprimentos, numeroCelula, modeloComprimentos } from './importarComprimentos';

describe('importarComprimentos', () => {
  it('números pt-BR', () => {
    expect(numeroCelula(6000)).toBe(6000);
    expect(numeroCelula('6.000')).toBe(6000);
    expect(numeroCelula('6.000,5')).toBe(6000.5);
    expect(numeroCelula('12,35')).toBe(12.35);
    expect(numeroCelula('6.5', { unidadeMm: false })).toBe(6.5);
    expect(numeroCelula('')).toBeNull();
    expect(numeroCelula('abc')).toBeNull();
  });

  it('lê cabeçalho Tekla (Assembly mark / Length) com título antes, em mm', () => {
    const r = parsePlanilhaComprimentos([
      ['Relatório de conjuntos'], [],
      ['Assembly mark', 'Name', 'Length (mm)'],
      ['c32a', 'COLUNA', 7250],
      ['TS22A', 'TESOURA', '12.540'],
      ['TS22A', 'TESOURA', '12.540'],
      ['', '', ''],
      ['V9', 'VIGA', 'x'],
    ]);
    expect(r.unidade).toBe('mm');
    expect(r.itens).toEqual([
      { marca: 'C32A', comprimentoMm: 7250, linha: 4 },
      { marca: 'TS22A', comprimentoMm: 12540, linha: 5 },
    ]);
    expect(r.avisos.some((a) => a.includes('V9'))).toBe(true);
  });

  it('unidade em metros pelo cabeçalho ou pela mediana', () => {
    expect(parsePlanilhaComprimentos([['Marca', 'Comprimento (m)'], ['VM1A', '12,5']]).itens[0].comprimentoMm).toBe(12500);
    const r = parsePlanilhaComprimentos([['Conjunto', 'Comprimento'], ['A', 6.2], ['B', 7.5], ['C', 12]]);
    expect(r.unidade).toBe('m');
    expect(r.itens.map((i) => i.comprimentoMm)).toEqual([6200, 7500, 12000]);
    expect(r.avisos[0]).toMatch(/METROS/);
  });

  it('sem cabeçalho reconhecível → aviso', () => {
    const r = parsePlanilhaComprimentos([['x', 'y'], [1, 2]]);
    expect(r.itens).toEqual([]);
    expect(r.avisos[0]).toMatch(/Cabeçalho/);
  });

  it('plano: preencher, iguais, manter/alterar e não encontradas', () => {
    const pecas = [
      { marca: 'C32A', quantidade: 2, comprimento: 0, tipo: 'COLUNA' },
      { marca: 'C32A', quantidade: 1, comprimento: null },
      { marca: 'TC1', quantidade: 4, comprimento: 6000 },
      { marca: 'TS22A', quantidade: 3, comprimento: 12000 },
    ];
    const itens = [
      { marca: 'C32A', comprimentoMm: 7250 }, { marca: 'TC1', comprimentoMm: 6000 },
      { marca: 'TS22A', comprimentoMm: 12540 }, { marca: 'ZZ9', comprimentoMm: 100 },
    ];
    const p = planoComprimentos(itens, pecas);
    expect(p.preencher.map((l) => [l.marca, l.qtd])).toEqual([['C32A', 3]]);
    expect(p.iguais.map((l) => l.marca)).toEqual(['TC1']);
    expect(p.manter.map((l) => l.marca)).toEqual(['TS22A']);
    expect(p.naoEncontradas.map((l) => l.marca)).toEqual(['ZZ9']);
    expect(p.aplicar.map((l) => l.marca)).toEqual(['C32A']);
    const s = planoComprimentos(itens, pecas, { sobrescrever: true });
    expect(s.alterar.map((l) => [l.marca, l.atualMm])).toEqual([['TS22A', 12000]]);
    expect(s.unidadesAfetadas).toBe(6);
  });

  it('modelo: marcas sem comprimento primeiro', () => {
    const m = modeloComprimentos([{ marca: 'TC1', comprimento: 6000, quantidade: 2 }, { marca: 'C2', quantidade: 1 }, { marca: 'C10' }]);
    expect(m[0]).toEqual(['Marca', 'Tipo', 'Perfil', 'Qtd', 'Comprimento (mm)']);
    expect(m.slice(1).map((r) => r[0])).toEqual(['C2', 'C10', 'TC1']);
    expect(m[3][4]).toBe(6000);
  });
});
