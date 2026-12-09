import { describe, it, expect } from 'vitest';
import {
  passosAte, normalizarEtapa, ordemEtapa, proximaEtapaProducao, etapaAnterior,
  validarTransicao, validarSplit, statusDaEtapa,
} from './fluxoEtapas';

describe('fluxoEtapas', () => {
  it('normaliza corte/vazio para aguardando', () => {
    expect(normalizarEtapa('corte')).toBe('aguardando');
    expect(normalizarEtapa('')).toBe('aguardando');
    expect(normalizarEtapa(' Solda ')).toBe('solda');
    expect(ordemEtapa('fabricacao')).toBe(1);
    expect(ordemEtapa('xyz')).toBe(-1);
  });

  it('próxima etapa de produção para em expedido', () => {
    expect(proximaEtapaProducao('aguardando')).toBe('fabricacao');
    expect(proximaEtapaProducao('pintura')).toBe('expedido');
    expect(proximaEtapaProducao('expedido')).toBeNull();
    expect(etapaAnterior('solda')).toBe('fabricacao');
    expect(etapaAnterior('aguardando')).toBeNull();
  });

  it('aceita avanço de 1 etapa e no-op', () => {
    expect(validarTransicao('aguardando', 'fabricacao').ok).toBe(true);
    expect(validarTransicao('corte', 'fabricacao').ok).toBe(true);
    expect(validarTransicao('pintura', 'expedido').ok).toBe(true);
    expect(validarTransicao('solda', 'solda').ok).toBe(true);
  });

  it('rejeita saltos e destino enviado/entregue', () => {
    expect(validarTransicao('fabricacao', 'pintura').ok).toBe(false);
    expect(validarTransicao('expedido', 'enviado').ok).toBe(false);
    expect(validarTransicao('expedido', 'entregue', { force: true }).ok).toBe(false);
    expect(validarTransicao('solda', 'xyz').ok).toBe(false);
  });

  it('retorno de 1 etapa só com force', () => {
    expect(validarTransicao('solda', 'fabricacao').ok).toBe(false);
    expect(validarTransicao('solda', 'fabricacao', { force: true }).ok).toBe(true);
    expect(validarTransicao('enviado', 'expedido', { force: true }).ok).toBe(true);
    expect(validarTransicao('pintura', 'fabricacao', { force: true }).ok).toBe(false);
    expect(validarTransicao('entregue', 'expedido', { force: true }).ok).toBe(true);
    expect(validarTransicao('entregue', 'expedido').ok).toBe(false);
    expect(validarTransicao('enviado', 'solda', { force: true }).ok).toBe(false);
  });

  it('passosAte: aguardando exibido em Fabricação pode ir a Solda passando por fabricação', () => {
    expect(passosAte('aguardando', 'solda')).toEqual(['fabricacao', 'solda']);
    expect(passosAte('corte', 'solda')).toEqual(['fabricacao', 'solda']);
    expect(passosAte('aguardando', 'fabricacao')).toEqual(['fabricacao']);
    expect(passosAte('fabricacao', 'solda')).toEqual(['solda']);
    expect(passosAte('aguardando', 'pintura')).toEqual(['pintura']);
  });

  it('valida split', () => {
    expect(validarSplit(10, 3, 'solda', 'fabricacao').ok).toBe(true);
    expect(validarSplit(10, 10, 'solda', 'fabricacao').ok).toBe(false);
    expect(validarSplit(10, 0, 'solda', 'fabricacao').ok).toBe(false);
    expect(validarSplit(10, 2, 'enviado', 'pintura').ok).toBe(false);
    expect(validarSplit(10, 2, 'enviado', 'expedido').ok).toBe(true);
    expect(validarSplit(10, 2, 'entregue', 'expedido').ok).toBe(false);
  });

  it('status coerente com a etapa', () => {
    expect(statusDaEtapa('expedido')).toBe('concluido');
    expect(statusDaEtapa('solda')).toBe('em_producao');
    expect(statusDaEtapa('aguardando', 'pendente')).toBe('pendente');
    expect(statusDaEtapa('aguardando')).toBe('pendente');
  });
});

describe('pintura externa (obras.pintura_externa)', () => {
  it('obra marcada: solda → expedido e retorno com confirmação', async () => {
    const m = await import('./fluxoEtapas');
    m.definirObrasPinturaExterna([{ id: 'obra-010', pinturaExterna: true }, { id: 'obra-009', pinturaExterna: false }, 'obra-233']);
    expect(m.obraTemPinturaExterna('obra-010')).toBe(true);
    expect(m.obraTemPinturaExterna('obra-233')).toBe(true);
    expect(m.obraTemPinturaExterna('obra-009')).toBe(false);
    expect(m.proximaEtapaProducao('solda', { obraId: 'obra-010' })).toBe('expedido');
    expect(m.proximaEtapaProducao('solda', { obraId: 'obra-009' })).toBe('pintura');
    expect(m.validarTransicao('solda', 'expedido', { obraId: 'obra-010' }).ok).toBe(true);
    expect(m.validarTransicao('solda', 'expedido', { obraId: 'obra-009' }).ok).toBe(false);
    expect(m.validarTransicao('expedido', 'solda', { obraId: 'obra-010' }).ok).toBe(false);
    expect(m.validarTransicao('expedido', 'solda', { obraId: 'obra-010', force: true }).ok).toBe(true);
    expect(m.etapaAnterior('expedido', { obraId: 'obra-010' })).toBe('solda');
    expect(m.etapaAnterior('expedido', { obraId: 'obra-009' })).toBe('pintura');
    expect(m.etapasProducaoDaObra({ pinturaExterna: true })).not.toContain('pintura');
    // pintura ainda aceita (peças que já estavam nela seguem o fluxo)
    expect(m.validarTransicao('pintura', 'expedido', { obraId: 'obra-010' }).ok).toBe(true);
    m.definirObrasPinturaExterna([]);
    expect(m.proximaEtapaProducao('solda', { obraId: 'obra-010' })).toBe('pintura');
  });
});
