import { describe, it, expect } from 'vitest';
import { parsePlanilhaComposicao, planoComposicao, numeroBR } from './importarComposicao';

describe('importarComposicao', () => {
  it('numeroBR', () => {
    expect(numeroBR('2')).toBe(2);
    expect(numeroBR('1,5')).toBe(1.5);
    expect(numeroBR(3)).toBe(3);
  });

  it('plana: Marca | Posição | Qtd por unidade (marca em branco repete; repetidas somam; peça única ignorada)', () => {
    const r = parsePlanilhaComposicao([
      ['Composição G5'],
      ['Conjunto', 'Posição', 'Qtd por unidade', 'Perfil'],
      ['c32a', '1001', 2, 'W200'],
      ['', '1002', 4, 'CH8'],
      ['C32A', '1002', 1, 'CH8'],
      ['TC1', 'TC1', 1, 'UE'],
    ]);
    expect(r.formato).toBe('plana');
    expect(r.porUnidade).toBe(true);
    expect(r.itens).toEqual([
      { marca: 'C32A', pos: '1001', qtdPorUnidade: 2 },
      { marca: 'C32A', pos: '1002', qtdPorUnidade: 5 },
    ]);
  });

  it('hierárquica do Tekla (linha sem perfil = marca)', () => {
    const r = parsePlanilhaComposicao([
      ['Pos', 'Qtd', 'Perfil'],
      ['TS22A', 3, ''],
      ['431', 2, 'UE200'],
      ['432', 6, 'UE150'],
      ['TS25A', 1, ''],
      ['431', 2, 'UE200'],
    ]);
    expect(r.formato).toBe('hierarquica');
    expect(r.itens).toEqual([
      { marca: 'TS22A', pos: '431', qtdPorUnidade: 2 },
      { marca: 'TS22A', pos: '432', qtdPorUnidade: 6 },
      { marca: 'TS25A', pos: '431', qtdPorUnidade: 2 },
    ]);
  });

  it('qtd total da obra ÷ quantidade da marca', () => {
    const r = parsePlanilhaComposicao(
      [['Marca', 'Posição', 'Qtd total'], ['V1', '10', 12], ['V2', '10', 5]],
      { qtdPorMarca: new Map([['V1', 3]]) },
    );
    expect(r.porUnidade).toBe(false);
    expect(r.itens).toEqual([{ marca: 'V1', pos: '10', qtdPorUnidade: 4 }, { marca: 'V2', pos: '10', qtdPorUnidade: 5 }]);
    expect(r.avisos.some((a) => a.includes('V2'))).toBe(true);
  });

  it('sem cabeçalho', () => {
    expect(parsePlanilhaComposicao([['a', 'b']]).avisos[0]).toMatch(/Cabeçalho/);
  });

  it('plano: novas, substituídas, iguais, POS sem corte e marcas fora da obra', () => {
    const itens = [
      { marca: 'C32A', pos: '1001', qtdPorUnidade: 2 }, { marca: 'C32A', pos: '9999', qtdPorUnidade: 1 },
      { marca: 'TS22A', pos: '431', qtdPorUnidade: 2 },
      { marca: 'V9', pos: '50', qtdPorUnidade: 1 },
      { marca: 'ZZ', pos: '1', qtdPorUnidade: 1 },
    ];
    const p = planoComposicao(itens, {
      pecasObra: [{ marca: 'C32A', quantidade: 3 }, { marca: 'TS22A', quantidade: 1 }, { marca: 'V9', quantidade: 2 }],
      cortes: [{ marca: '1001' }, { marca: '431' }, { marca: '50' }],
      composicaoAtual: [{ marca: 'TS22A', pos: '431', qtd_por_unidade: 2 }, { marca: 'V9', pos: '51', qtd_por_unidade: 1 }],
    });
    expect(p.marcas.map((m) => [m.marca, m.status])).toEqual([['C32A', 'nova'], ['TS22A', 'igual'], ['V9', 'substitui']]);
    expect(p.posSemCorte).toEqual(['9999']);
    expect(p.naoEncontradas).toEqual([{ marca: 'ZZ', posicoes: 1 }]);
    expect(p.aplicar.map((i) => `${i.marca}|${i.pos}`)).toEqual(['C32A|1001', 'C32A|9999', 'V9|50']);
    expect([p.novas, p.substituidas, p.iguais]).toEqual([1, 1, 1]);
  });
});
