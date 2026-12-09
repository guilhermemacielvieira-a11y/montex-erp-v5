import { describe, it, expect } from 'vitest';
import { blocoDe, rotuloBloco, obraTemBlocos, fabricacaoPorBloco, planilhasBlocos, nomeArquivoBlocos } from './blocosObra';

const pecas = [
  { id: 'P1', marca: 'V16B', tipo: 'VIGA', perfil: 'W310X28.3', quantidade: 39, peso_total: 4291, comprimento: 3840, etapa: 'aguardando', bloco: 'Q1' },
  { id: 'P2', marca: 'C1A', tipo: 'COLUNA', perfil: 'HP200X53', quantidade: 1, peso_total: 549, comprimento: 9309, etapa: 'aguardando', observacoes: 'Bloco Q1 - Projeto' },
  { id: 'P3', marca: 'V58I', tipo: 'VIGA', perfil: 'W310X28.3', quantidade: 38, pesoTotal: 4181.1, comprimento: 3840, etapa: 'solda', bloco: 'Q3' },
  { id: 'P3__split_x', marca: 'V58I', tipo: 'VIGA', perfil: 'W310X28.3', quantidade: 14, pesoTotal: 1540.4, comprimento: 3840, etapa: 'pintura', bloco: 'Q3' },
  { id: 'P4', marca: 'C47A', tipo: 'COLUNA', perfil: 'HP200X53', quantidade: 1, peso_total: 550, comprimento: 0, etapa: 'expedido', bloco: 'Q3' },
  { id: 'P5', marca: 'X1', tipo: 'VIGA', quantidade: 2, peso_total: 10, etapa: 'aguardando' },
];
const cortes = [
  { id: 'a-1', perfil: 'HP200X53', material: 'A572', quantidade: 1, comprimento_mm: 9310, peso_teorico: 497.7, status_corte: 'finalizado', bloco: 'Q1' },
  { id: 'a-2', perfil: 'W310X28.3', material: 'A572', quantidade: 39, comprimento_mm: 3840, peso_teorico: 4237, status_corte: 'aguardando', bloco: 'Q1' },
  { id: 'c-1', perfil: 'W 310 X 28.3', material: 'A572', quantidade: 52, comprimento_mm: 3840, peso_teorico: 5650, status_corte: 'aguardando', observacoes: 'Bloco Q3 - x' },
];

describe('blocosObra', () => {
  it('identifica o bloco pela coluna ou pela observação', () => {
    expect(blocoDe({ bloco: 'q2' })).toBe('Q2');
    expect(blocoDe({ observacoes: 'Bloco 3 - Projeto' })).toBe('3');
    expect(blocoDe({ observacoes: 'sem' })).toBeNull();
    expect(rotuloBloco('Q1')).toBe('Bloco Q1');
    expect(obraTemBlocos(pecas)).toBe(true);
    expect(obraTemBlocos([{ marca: 'A' }])).toBe(false);
  });

  it('separa marcas por bloco somando as divididas e as etapas', () => {
    const r = fabricacaoPorBloco({ pecas, cortes });
    expect(r.blocos.map((b) => b.bloco)).toEqual(['Q1', 'Q3']);
    const q3 = r.blocos[1];
    const v58i = q3.marcas.find((m) => m.marca === 'V58I');
    expect(v58i).toMatchObject({ quantidade: 52, aFabricar: 38, situacao: 'Em produção' });
    expect(v58i.porEtapa).toMatchObject({ solda: 38, pintura: 14 });
    expect(q3.totais).toMatchObject({ marcas: 2, quantidade: 53, kgFabricado: 2090.4 });
    expect(q3.totais.semComprimento).toBe(1);
    expect(q3.marcas.find((m) => m.marca === 'C47A').situacao).toBe('Fabricada');
    const q1 = r.blocos[0];
    expect(q1.totais).toMatchObject({ quantidade: 40, pesoKg: 4840, pctFabricado: 0, metros: 159.1 });
    expect(r.semBloco.totais.quantidade).toBe(2);
    expect(r.total).toMatchObject({ blocos: 2, quantidade: 95 });
  });

  it('material por bloco: necessário, cortado, a cortar e falta do abastecimento', () => {
    const abastecimento = { estimado: false, porId: new Map([
      ['a-1', { estado: 'cortado', faltaKg: 0 }],
      ['a-2', { estado: 'parcial', faltaKg: 1237 }],
      ['c-1', { estado: 'sem_estoque', faltaKg: 5650 }],
    ]) };
    const r = fabricacaoPorBloco({ pecas, cortes, abastecimento });
    const q1 = r.blocos[0];
    expect(q1.totais).toMatchObject({ materialNecessarioKg: 4734.7, materialCortadoKg: 497.7, materialACortarKg: 4237, materialFaltaKg: 1237 });
    expect(r.blocos[1].material[0]).toMatchObject({ perfil: 'W310X28.3', aCortarKg: 5650, faltaKg: 5650 });
    expect(r.total.estoqueConsultado).toBe(true);
  });

  it('gera planilhas: resumo + uma aba por bloco', () => {
    const r = fabricacaoPorBloco({ pecas, cortes });
    const s = planilhasBlocos(r, { obraRotulo: '2026-41' });
    expect(Object.keys(s)).toEqual(['Resumo', 'Bloco Q1', 'Bloco Q3', 'Sem bloco']);
    expect(s.Resumo[3][0]).toBe('Bloco Q1');
    expect(s['Bloco Q3'].some((l) => l[0] === 'V58I' && l[3] === 52)).toBe(true);
    expect(nomeArquivoBlocos('2026-41 Vila Galé', new Date(2026, 11, 9))).toBe('fabricacao_por_bloco_2026-41_Vila_Gale_2026-12-09.xlsx');
  });
});
