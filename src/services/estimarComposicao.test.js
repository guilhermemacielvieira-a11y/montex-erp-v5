import { describe, it, expect } from 'vitest';
import { estimarComposicao, blocoDaPos, blocoDaMarca, numeroDaMarca } from './estimarComposicao';

const blocos = [{ bloco: 'A', de: 1, ate: 26 }, { bloco: 'B', de: 27, ate: 46 }];

describe('estimarComposicao', () => {
  it('blocos de POS e marca', () => {
    expect(blocoDaPos('b-12')).toBe('B');
    expect(blocoDaPos('6', { blocoNumerico: 'A' })).toBe('A');
    expect(blocoDaPos('TC24A')).toBeNull();
    expect(numeroDaMarca('C32A')).toBe(32);
    expect(blocoDaMarca('C32A', blocos)).toBe('B');
    expect(blocoDaMarca('C32A', null)).toBe('*');
  });

  it('perfil principal pelo peso, chapas pelo déficit, fixadores no chumbador, peça única fora', () => {
    const marcas = [
      { marca: 'C1A', tipo: 'COLUNA', perfil: 'HP200X53', qtd: 1, kg: 600 },
      { marca: 'C2A', tipo: 'COLUNA', perfil: 'HP200X53', qtd: 2, kg: 800 },
      { marca: 'CB26A', tipo: 'CHUMBADOR', perfil: 'FERRO Ø1', qtd: 4, kg: 12 },
      { marca: 'TC3A', tipo: 'TERÇA', perfil: 'UE127', qtd: 2, kg: 30 },
      { marca: 'C30A', tipo: 'COLUNA', perfil: 'HP200X53', qtd: 1, kg: 100 },
    ];
    const posicoes = [
      { pos: 'A-1', tipo: 'COLUNA', perfil: 'HP200X53', qtd: 1, kg: 500 },
      { pos: 'A-2', tipo: 'COLUNA', perfil: 'HP200 X53', qtd: 2, kg: 700 },
      { pos: 'A-9', tipo: 'CHAPA', perfil: 'CH8', qtd: 5, kg: 150 },
      { pos: '6', tipo: 'CHUMBADOR', perfil: 'FERRO Ø1', qtd: 4, kg: 8 },
      { pos: '8', tipo: 'PORCA', perfil: 'PORCA', qtd: 12, kg: 4 },
      { pos: 'TC3A', tipo: 'TERÇA', perfil: 'UE127', qtd: 2, kg: 30 },
      { pos: 'B-1', tipo: 'COLUNA', perfil: 'HP200X53', qtd: 1, kg: 90 },
    ];
    const r = estimarComposicao({ posicoes, marcas, blocos, blocoNumerico: 'A' });
    const de = (m) => Object.fromEntries(r.itens.filter((i) => i.marca === m).map((i) => [i.pos, i.qtdPorUnidade]));
    expect(de('C1A')['A-1']).toBe(1);
    expect(de('C2A')['A-2']).toBe(1);
    expect(de('CB26A')).toEqual({ 6: 1, 8: 3 });
    expect(de('C30A')).toEqual({ 'B-1': 1 });
    expect(de('TC3A')).toEqual({});
    // chapas: 5 un repartidas pelas colunas do bloco A (falta de peso)
    const chapasA = (de('C1A')['A-9'] || 0) * 1 + (de('C2A')['A-9'] || 0) * 2;
    expect(chapasA).toBeCloseTo(5, 5);
    expect(r.resumo.posSobrando).toEqual([]);
    expect(r.resumo.kgAlocado).toBeCloseTo(r.resumo.kgPosicoes, 5);
  });
});
