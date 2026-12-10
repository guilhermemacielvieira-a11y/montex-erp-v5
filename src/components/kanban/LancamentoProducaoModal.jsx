/**
 * LancamentoProducaoModal.jsx
 * Modal de Lançamento de Produção por Funcionário
 *
 * Exibe TODAS as etapas simultaneamente para cada peça.
 * Cada etapa pode ter um funcionário diferente, editável de forma independente.
 *
 * Dados persistidos em:
 *   1. entity_store (entity_type='producao_lancamento') — forma editável
 *   2. producao_historico — para analytics de ProducaoFuncionarioPage
 *   3. pecas_producao.funcionario_X — campo direto na peça
 *
 * Props:
 *   pecas        : Array<peca>  — peças a editar (pode ser 1 ou N)
 *   defaultEtapa : string       — etapa que fica destacada ao abrir (opcional)
 *   isOpen       : boolean
 *   onClose      : () => void
 *   onSaved      : () => void   — callback após salvar
 */

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import toast from 'react-hot-toast';
import {
  X, Save, CheckCircle2, User, Calendar, Flame, Droplets, Paintbrush, Truck,
  Loader2, RefreshCw, Search, AlertCircle, Check, ArrowRight, Layers
} from 'lucide-react';
import { supabase, supabaseAdmin } from '@/api/supabaseClient';
import { splitPeca, moverEtapa } from '@/api/producaoRpc';
import { normalizarEtapa, proximaEtapaProducao, passosAte, validarTransicao, obraTemPinturaExterna } from '@/services/fluxoEtapas';
import { parseLocalDate } from '@/utils/financeiroCalc';
import { useEquipes } from '@/contexts/ERPContext';

// ─── Constantes ────────────────────────────────────────────────────────────────
// Fluxo do Kanban Produção: Fabricação → Solda → Pintura → Expedido → Enviado
// Corte é tratado no KanbanCortePage (peças entram aqui já como conjuntos).
// Montagem é uma etapa externa (em obra) e não faz parte deste lançamento.
const ETAPAS = [
  { key: 'fabricacao', label: 'Fabricação',  icon: Flame,        color: 'purple',  bg: 'from-purple-500/20 to-indigo-500/20',  border: 'border-purple-500/30', text: 'text-purple-400',  rowBg: 'hover:bg-purple-500/5'  },
  { key: 'solda',      label: 'Solda',       icon: Droplets,     color: 'red',     bg: 'from-red-500/20 to-rose-500/20',       border: 'border-red-500/30',    text: 'text-red-400',     rowBg: 'hover:bg-red-500/5'     },
  { key: 'pintura',    label: 'Pintura',     icon: Paintbrush,   color: 'cyan',    bg: 'from-cyan-500/20 to-blue-500/20',      border: 'border-cyan-500/30',   text: 'text-cyan-400',    rowBg: 'hover:bg-cyan-500/5'    },
  { key: 'expedido',   label: 'Expedido',    icon: Truck,        color: 'emerald', bg: 'from-emerald-500/20 to-green-500/20',  border: 'border-emerald-500/30',text: 'text-emerald-400', rowBg: 'hover:bg-emerald-500/5' },
  { key: 'enviado',    label: 'Enviado',     icon: CheckCircle2, color: 'green',   bg: 'from-green-500/20 to-lime-500/20',     border: 'border-green-500/30',  text: 'text-green-400',   rowBg: 'hover:bg-green-500/5'   },
];

// "Não se aplica": a peça pula a etapa (ex.: terça vai da fabricação direto
// para a pintura, sem solda). Avança sem funcionário e grava no histórico a
// marca [NA] — a etapa NÃO conta como produção (setor nem pessoa). Ver
// services/bi/biProducao.normalizarHistorico.
const NA = '__na__';
const ETAPAS_COM_NA = ['fabricacao', 'solda', 'pintura'];

// Obra com pintura EXTERNA (terceirizada, obras.pintura_externa): a peça sai
// da Solda direto para Expedido — a linha de Pintura não aparece.
const obraDaPeca = (p) => p?.obraId || p?.obra_id || null;
// Peça que já estava em Pintura antes da mudança segue o fluxo normal.
const etapasDaPeca = (p) => (
  obraTemPinturaExterna(obraDaPeca(p)) && String(p?.etapa || p?.status || '').toLowerCase() !== 'pintura'
    ? ETAPAS.filter(e => e.key !== 'pintura')
    : ETAPAS
);

// Mapeamento etapa → campo funcionario em pecas_producao
const ETAPA_CAMPO_FUNC = {
  fabricacao: 'funcionario_fabricacao',
  solda:      'funcionario_solda',
  pintura:    'funcionario_pintura',
  expedido:   'funcionario_expedido',
  // 'enviado' não tem coluna em pecas_producao — o histórico cobre essa etapa
};

// Mapeamento etapa → campo data em pecas_producao
const ETAPA_CAMPO_DATA = {
  fabricacao: 'data_inicio_fabricacao',
  solda:      'data_inicio_solda',
  pintura:    'data_inicio_pintura',
};

// ─── Helpers ───────────────────────────────────────────────────────────────────
function formatPeso(kg) {
  if (!kg) return '—';
  return `${(Number(kg) || 0).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} kg`;
}

// Data LOCAL (YYYY-MM-DD). toISOString() dava o dia seguinte após 21h (UTC-3).
function hoje() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// 'YYYY-MM-DD' → ISO da MEIA-NOITE LOCAL (sem o shift de -1 dia do UTC-3).
function dataLocalISO(str) {
  const d = parseLocalDate(str);
  return d && !isNaN(d.getTime()) ? d.toISOString() : new Date().toISOString();
}

// timestamptz do banco → 'YYYY-MM-DD'. Usa a parte de data da string (UTC):
// cobre tanto o legado (meia-noite UTC) quanto o novo (meia-noite local = 03:00Z).
function dataDoBanco(v) {
  if (!v) return hoje();
  const m = String(v).match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : hoje();
}

// Lê a peça FRESCA do banco (etapa/quantidade reais — não a da tela).
async function lerPecaAtual(client, id) {
  const { data, error } = await client
    .from('pecas_producao')
    .select('id, etapa, quantidade')
    .eq('id', id)
    .single();
  if (error) throw new Error(`Peça ${id} não encontrada: ${error.message}`);
  return data;
}

// Move a peça INTEIRA até `destino` pela RPC mover_etapa (1 etapa por vez;
// 'aguardando' passa por 'fabricacao'). Valida o caminho antes de gravar.
async function moverAte(id, etapaDb, destino, opts, obraId = null) {
  const passos = passosAte(etapaDb, destino);
  let atual = etapaDb;
  for (const passo of passos) {
    const chk = validarTransicao(atual, passo, { obraId });
    if (!chk.ok) throw new Error(chk.motivo);
    atual = passo;
  }
  for (const passo of passos) await moverEtapa(id, passo, opts);
}

const MSG_ENVIO_EXPEDICAO = 'Envio para a obra é feito pela Expedição (romaneio) — a peça fica em Expedido';

function gerarId() {
  return 'LANC-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
}

/**
 * Expande peças com quantidade > 1 em entradas individuais por conjunto.
 * Cada conjunto recebe peso = pesoTotal / quantidade.
 * ID virtual: `${peca.id}__c${i}` para rastrear lançamentos independentes.
 */
function expandirPorQuantidade(lista) {
  const result = [];
  for (const peca of lista) {
    const qtd = Math.max(1, parseInt(peca.quantidade || peca.qtd || 1, 10) || 1);
    const pesoBase = parseFloat(peca.pesoTotal || peca.peso_total || peca.peso || 0);
    const pesoPorConj = qtd > 1 ? pesoBase / qtd : pesoBase;

    if (qtd <= 1) {
      result.push({ ...peca, _originalId: peca.id, _conjuntoIdx: 1, _conjuntoTotal: 1 });
    } else {
      for (let i = 1; i <= qtd; i++) {
        result.push({
          ...peca,
          id:            `${peca.id}__c${i}`,
          _originalId:   peca.id,
          _conjuntoIdx:  i,
          _conjuntoTotal: qtd,
          nome:          `${peca.nome || peca.marca || peca.id} — Conj. ${i}/${qtd}`,
          pesoTotal:     pesoPorConj,
          peso_total:    pesoPorConj,
          peso:          pesoPorConj,
          quantidade:    1,
        });
      }
    }
  }
  return result;
}

// ─── Componente principal ───────────────────────────────────────────────────────
export function LancamentoProducaoModal({ pecas = [], defaultEtapa = 'fabricacao', isOpen, onClose, onSaved }) {
  const { funcionarios: ctxFuncionarios } = useEquipes();

  const [lancamentos, setLancamentos] = useState({}); // { [peca_id__etapa]: { funcionario_id, funcionario_nome, data_producao, observacoes } }
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState({});            // { [peca_id__etapa]: boolean }
  const [busca, setBusca] = useState('');
  const [carregado, setCarregado] = useState(false);
  const [highlightEtapa, setHighlightEtapa] = useState(defaultEtapa);

  // Funcionários ativos
  const funcionariosAtivos = useMemo(() => {
    return (ctxFuncionarios || [])
      .filter(f => f.status !== 'inativo')
      .sort((a, b) => (a.nome || '').localeCompare(b.nome || ''));
  }, [ctxFuncionarios]);

  // MODO COMPACTO (default): cada peça vira UMA linha — qty é editável.
  // O split por quantidade ao salvar/avançar usa o campo Qtd da linha.
  // Para reativar a expansão antiga (1 linha por conjunto), passe expandir=true.
  const pecasExpandidas = useMemo(() => {
    return pecas.map(p => ({
      ...p,
      _originalId: p.id,
      _conjuntoIdx: 1,
      _conjuntoTotal: Math.max(1, parseInt(p.quantidade || p.qtd || 1, 10) || 1),
    }));
  }, [pecas]);

  // Chave composta peca_id + etapa
  const chave = (pecaId, etapa) => `${pecaId}__${etapa}`;

  // Peças filtradas por busca (sobre a lista já expandida)
  const pecasFiltradas = useMemo(() => {
    if (!busca) return pecasExpandidas;
    const q = busca.toLowerCase();
    return pecasExpandidas.filter(p =>
      (p.nome || '').toLowerCase().includes(q) ||
      (p.marca || '').toLowerCase().includes(q) ||
      (p.tipo || '').toLowerCase().includes(q) ||
      (p.id || '').toLowerCase().includes(q)
    );
  }, [pecasExpandidas, busca]);

  // ─── CARREGAR LANÇAMENTOS PRÉVIOS ────────────────────────────────────────────
  // Para cada peça do modal, busca:
  //   1. Em `entity_store` — TODOS os lançamentos cujo peca_id seja:
  //        a) o próprio id atual da peça
  //        b) o id-base derivado de splits (PEC-XXX__split_<etapa>_<ts> → PEC-XXX)
  //        c) o id-virtual antigo (PEC-XXX__c<n>)
  //      Assim, ao reabrir o modal de uma peça split, os lançamentos do
  //      original aparecem preenchidos.
  //   2. Em `pecas_producao` (campos funcionario_<etapa>, data_inicio_<etapa>) —
  //      fallback para casos onde entity_store não tem registro (ex.: peça
  //      criada via split tem os campos preenchidos mas sem registro no store).
  // ----------------------------------------------------------------------------
  const carregarLancamentos = useCallback(async () => {
    if (!pecasExpandidas.length) return;
    const client = supabaseAdmin || supabase;

    // Helper: extrai o id-base de uma peça split (ou retorna o próprio id)
    const baseIdDe = (id) => {
      if (!id) return id;
      const m = String(id).match(/^(.+?)__split_/);
      return m ? m[1] : id;
    };

    try {
      // Conjunto de IDs a buscar (próprio + base + variantes __cN)
      const idsSet = new Set();
      for (const p of pecasExpandidas) {
        if (!p.id) continue;
        idsSet.add(p.id);
        const base = baseIdDe(p.id);
        if (base !== p.id) idsSet.add(base);
      }
      const ids = Array.from(idsSet);

      // 1. entity_store — também busca registros com peca_id LIKE base__c% (legados)
      const [storeResp, basesPattern] = await Promise.all([
        client
          .from('entity_store')
          .select('id, data')
          .eq('entity_type', 'producao_lancamento')
          .in('data->>peca_id', ids),
        // Conjuntos legados (modo expandido antigo): peca_id LIKE base__cN
        (async () => {
          const baseIds = Array.from(new Set(pecasExpandidas.map(p => baseIdDe(p.id))));
          const out = [];
          for (const b of baseIds) {
            const r = await client
              .from('entity_store')
              .select('id, data')
              .eq('entity_type', 'producao_lancamento')
              .like('data->>peca_id', `${b}__c%`);
            if (r.data) out.push(...r.data);
          }
          return out;
        })(),
      ]);
      if (storeResp.error) throw storeResp.error;
      const storeRows = [...(storeResp.data || []), ...(basesPattern || [])];

      // 2. pecas_producao — campos funcionario_<etapa> e data_inicio_<etapa>
      const { data: pecasDb } = await client
        .from('pecas_producao')
        .select('id, quantidade, etapa, funcionario_fabricacao, funcionario_solda, funcionario_pintura, funcionario_expedido, data_inicio_fabricacao, data_inicio_solda, data_inicio_pintura')
        .in('id', ids);
      const dbById = {};
      (pecasDb || []).forEach(p => { dbById[p.id] = p; });

      // ─── Construir o mapa de lançamentos ──────────────────────────────────
      const mapa = {};

      // 2.1 — Preenche a partir de pecas_producao (fallback de base)
      for (const peca of pecasExpandidas) {
        const base = baseIdDe(peca.id);
        const dbPeca = dbById[peca.id] || dbById[base];
        if (!dbPeca) continue;
        const camposEtapa = [
          { etapa: 'fabricacao', func: dbPeca.funcionario_fabricacao, dt: dbPeca.data_inicio_fabricacao },
          { etapa: 'solda',      func: dbPeca.funcionario_solda,      dt: dbPeca.data_inicio_solda },
          { etapa: 'pintura',    func: dbPeca.funcionario_pintura,    dt: dbPeca.data_inicio_pintura },
          { etapa: 'expedido',   func: dbPeca.funcionario_expedido,   dt: null },
        ];
        for (const ce of camposEtapa) {
          if (!ce.func) continue;
          const k = chave(peca.id, ce.etapa);
          mapa[k] = {
            funcionario_id:   ce.func,
            funcionario_nome: '', // resolvido depois pela lista de funcionários
            data_producao:    ce.dt ? dataDoBanco(ce.dt) : hoje(),
            observacoes:      '',
            quantidade:       peca._conjuntoTotal || 1,
            _origem:          'pecas_producao',
          };
        }
      }

      // 2.2 — Sobrescreve/Completa com entity_store (mais detalhado, inclui qtd)
      storeRows.forEach(row => {
        const d = row.data || {};
        // Para cada peça aberta, identifica se este registro se aplica
        for (const peca of pecasExpandidas) {
          const base = baseIdDe(peca.id);
          const aplica = d.peca_id === peca.id
                       || d.peca_id === base
                       || (typeof d.peca_id === 'string' && d.peca_id.startsWith(base + '__c'));
          if (!aplica) continue;
          const k = chave(peca.id, d.etapa);
          const existente = mapa[k] || {};
          mapa[k] = {
            ...existente,
            _storeId:         row.id,
            funcionario_id:   d.nao_aplica ? '' : (d.funcionario_id || existente.funcionario_id || ''),
            funcionario_nome: d.funcionario_nome || existente.funcionario_nome || '',
            data_producao:    d.data_producao    || existente.data_producao    || hoje(),
            observacoes:      d.observacoes      || existente.observacoes      || '',
            quantidade:       d.quantidade       ?? existente.quantidade       ?? (peca._conjuntoTotal || 1),
            nao_aplica:       !!d.nao_aplica,
            _origem:          'entity_store',
          };
        }
      });

      setLancamentos(mapa);
    } catch (err) {
      console.error('[LancamentoModal] Erro ao carregar:', err);
    } finally {
      setCarregado(true);
    }
  }, [pecasExpandidas]);

  useEffect(() => {
    if (isOpen && !carregado) {
      carregarLancamentos();
    }
    if (!isOpen) {
      setCarregado(false);
      setLancamentos({});
    }
  }, [isOpen, carregado, carregarLancamentos]);

  // Resolve nomes dos funcionários quando a lista de funcionários chega
  // (entradas carregadas de pecas_producao só têm o ID).
  useEffect(() => {
    if (!carregado || !funcionariosAtivos.length) return;
    setLancamentos(prev => {
      let changed = false;
      const next = { ...prev };
      for (const [k, v] of Object.entries(prev)) {
        if (v?.funcionario_id && !v.funcionario_nome) {
          const f = funcionariosAtivos.find(x => x.id === v.funcionario_id);
          if (f?.nome) {
            next[k] = { ...v, funcionario_nome: f.nome };
            changed = true;
          }
        }
      }
      return changed ? next : prev;
    });
  }, [carregado, funcionariosAtivos]);

  useEffect(() => {
    if (isOpen) {
      setHighlightEtapa(defaultEtapa);
      setBusca('');
    }
  }, [isOpen, defaultEtapa]);

  // Atualizar campo de um lançamento
  const handleChange = (pecaId, etapa, campo, valor) => {
    const k = chave(pecaId, etapa);
    // "Não se aplica" vem como opção da lista de funcionários
    const ehNA = campo === 'funcionario_id' && valor === NA;
    if (ehNA) valor = '';
    setLancamentos(prev => ({
      ...prev,
      [k]: {
        ...prev[k],
        nao_aplica:       campo === 'funcionario_id' ? ehNA : !!prev[k]?.nao_aplica,
        funcionario_id:   campo === 'funcionario_id' ? valor : (prev[k]?.funcionario_id   || ''),
        funcionario_nome: campo === 'funcionario_id' ? (funcionariosAtivos.find(f => f.id === valor)?.nome || '') : (prev[k]?.funcionario_nome || ''),
        data_producao:    campo === 'data_producao'  ? valor : (prev[k]?.data_producao    || hoje()),
        observacoes:      campo === 'observacoes'    ? valor : (prev[k]?.observacoes       || ''),
        quantidade:       campo === 'quantidade'     ? valor : (prev[k]?.quantidade        ?? null),
        // ao editar manualmente, deixa de ser "lançamento anterior carregado"
        _origem:          null,
      },
    }));
  };

  // Salvar um lançamento individual
  const salvarUm = useCallback(async (peca, etapa) => {
    const k = chave(peca.id, etapa);
    const lan = lancamentos[k];
    const na = !!lan?.nao_aplica && ETAPAS_COM_NA.includes(etapa);
    if (!lan?.funcionario_id && !na) {
      toast.error('Selecione um funcionário');
      return;
    }

    // ID real no banco (sem sufixo __c1, __c2...)
    const originalId = peca._originalId || peca.id;
    const qtdLan = parseInt(lan.quantidade ?? peca._conjuntoTotal ?? 1, 10) || 1;
    // Label da quantidade: "20 de 51" quando há split
    const conjLabel = (peca._conjuntoTotal || 1) > 1 ? ` (${qtdLan} de ${peca._conjuntoTotal})` : '';

    setSaving(prev => ({ ...prev, [k]: true }));
    const client = supabaseAdmin || supabase;

    try {
      const dataLan = {
        peca_id:          peca.id,
        peca_nome:        peca.nome || peca.marca || '',
        etapa,
        funcionario_id:   na ? null : lan.funcionario_id,
        funcionario_nome: na ? null : lan.funcionario_nome,
        nao_aplica:       na,
        data_producao:    lan.data_producao || hoje(),
        observacoes:      lan.observacoes || '',
        obra_id:          peca.obraId || peca.obra_id || '',
        obra_nome:        peca.obraNome || peca.obra_nome || '',
        quantidade:       qtdLan,
        quantidade_total: peca._conjuntoTotal || 1,
        updated_at:       new Date().toISOString(),
      };

      // 1. Upsert em entity_store (por ID virtual — independente por conjunto)
      if (lan._storeId) {
        const { error: updErr } = await client
          .from('entity_store')
          .update({ data: dataLan })
          .eq('id', lan._storeId);
        if (updErr) throw updErr;
      } else {
        const novoId = gerarId();
        const { error: insErr } = await client
          .from('entity_store')
          .insert({ id: novoId, entity_type: 'producao_lancamento', data: dataLan, created_date: new Date().toISOString() });
        if (insErr) throw insErr;
        setLancamentos(prev => ({
          ...prev,
          [k]: { ...prev[k], _storeId: novoId },
        }));
      }

      // 2. Upsert em producao_historico — ID inclui conjunto para não sobrescrever
      // "Não se aplica" usa id FIXO por peça×etapa (marcar de novo não duplica;
      // desmarcar apaga a marca). Lançamento normal mantém id por momento.
      const histIdNA = `HIST-${originalId}-${etapa}-NA`;
      const histId = na ? histIdNA : `HIST-${originalId}-${etapa}-${Date.now()}`;
      const etapaParaMap = { fabricacao: 'solda', solda: 'pintura', pintura: 'expedido', expedido: 'enviado', enviado: 'concluido' };
      const obsHist = `${na ? '[NA] ' : ''}[QTD:${qtdLan}/${peca._conjuntoTotal || 1}] ${lan.observacoes || ''}`.trim();
      if (!na && ETAPAS_COM_NA.includes(etapa)) {
        const { error: delErr } = await client.from('producao_historico').delete().eq('id', histIdNA);
        if (delErr) console.warn('[LancamentoModal] remover marca NA:', delErr.message);
      }
      const { error: histErr } = await client
        .from('producao_historico')
        .upsert({
          id:               histId,
          peca_id:          originalId,
          etapa_de:         etapa,
          etapa_para:       etapaParaMap[etapa] || etapa,
          funcionario_id:   na ? null : lan.funcionario_id,
          funcionario_nome: na ? null : lan.funcionario_nome,
          data_inicio:      lan.data_producao ? dataLocalISO(lan.data_producao) : new Date().toISOString(),
          observacoes:      obsHist,
        }, { onConflict: 'id' });
      // A marca NA é o que tira a etapa da produção — precisa gravar
      if (histErr && na) throw histErr;
      if (histErr) console.warn('[LancamentoModal] producao_historico:', histErr.message); // analytics — não bloqueia

      // 3. Atualizar pecas_producao usando o ID ORIGINAL (não virtual)
      //    para peças com múltiplos conjuntos, grava o último conjunto salvo
      const campoFunc = ETAPA_CAMPO_FUNC[etapa];
      const campoData = ETAPA_CAMPO_DATA[etapa];
      if (campoFunc) {
        // Não se aplica: a etapa não tem responsável
        const update = { [campoFunc]: na ? null : lan.funcionario_id };
        if (campoData && lan.data_producao && !na) {
          update[campoData] = dataLocalISO(lan.data_producao);
        }
        const { error: pecaErr } = await client
          .from('pecas_producao')
          .update(update)
          .eq('id', originalId);
        if (pecaErr) throw pecaErr;
      }

      // 4. Para corte: atualizar materiais_corte usando ID original
      if (etapa === 'corte') {
        await client
          .from('materiais_corte')
          .update({ funcionario_corte: lan.funcionario_id })
          .eq('peca_id', originalId);
      }

      const etapaInfo = ETAPAS.find(e => e.key === etapa);
      toast.success(na ? `${etapaInfo?.label || etapa}${conjLabel}: não se aplica (não conta produção) ✓` : `${etapaInfo?.label || etapa}${conjLabel}: ${lan.funcionario_nome} ✓`);
      return true;
    } catch (err) {
      console.error('[LancamentoModal] Erro ao salvar:', err);
      toast.error(`Erro ao salvar lançamento: ${err?.message || ''}`);
      return false;
    } finally {
      setSaving(prev => ({ ...prev, [k]: false }));
    }
  }, [lancamentos, funcionariosAtivos]);

  // ─── SALVAR + AVANÇAR (com split por quantidade) ─────────────────────────────
  // Comportamento:
  //   - Lê a Qtd editada na linha.
  //   - Se Qtd == total → move a peça inteira para a próxima etapa.
  //   - Se Qtd < total → SPLIT: cria nova `pecas_producao` com qty=Qtd na próxima
  //     etapa, reduz a quantidade da peça original (que fica na etapa atual).
  //   - Se Qtd == 0 → ignora.
  const salvarEAvancar = useCallback(async (peca, etapa) => {
    const k = chave(peca.id, etapa);
    const lan = lancamentos[k];
    const na = !!lan?.nao_aplica && ETAPAS_COM_NA.includes(etapa);
    if (!lan?.funcionario_id && !na) {
      toast.error('Selecione um funcionário (ou "Não se aplica") antes de avançar');
      return;
    }

    const total = peca._conjuntoTotal || 1;
    const qtdAvancar = Math.max(0, Math.min(parseInt(lan.quantidade ?? total, 10) || total, total));
    if (qtdAvancar === 0) {
      toast.error('Quantidade a avançar deve ser maior que 0');
      return;
    }

    const originalId = peca._originalId || peca.id;
    const client = supabaseAdmin || supabase;
    const label = ETAPAS.find(e => e.key === etapa)?.label || etapa;

    // Etapa/quantidade REAIS do banco (a tela pode estar defasada)
    let atual;
    try {
      atual = await lerPecaAtual(client, originalId);
    } catch (err) {
      toast.error(err.message);
      return;
    }
    const etapaDb = atual.etapa || 'aguardando';
    const etapaAtualPeca = normalizarEtapa(etapaDb) === 'aguardando' ? 'fabricacao' : etapaDb;
    const totalDb = Math.max(1, parseInt(atual.quantidade, 10) || 1);

    // Avanço sequencial: só move +1 etapa SE a linha clicada for a ETAPA ATUAL
    // da peça (concluir a etapa). Linhas passadas (histórico) ou futuras
    // (pré-atribuição) apenas gravam o lançamento sem movimentar.
    if (etapa !== etapaAtualPeca) {
      const ok = await salvarUm(peca, etapa);
      if (!ok) return;
      const ordem = ['fabricacao', 'solda', 'pintura', 'expedido', 'enviado'];
      if (ordem.indexOf(etapa) < ordem.indexOf(etapaAtualPeca)) {
        toast.success(`Lançamento histórico de ${label} gravado ✓`);
      } else {
        toast(`Pré-atribuição de ${label} gravada — peça avança quando concluir ${ETAPAS.find(e => e.key === etapaAtualPeca)?.label || etapaAtualPeca}`, { icon: '⏳' });
      }
      return;
    }

    // 1. Persiste o lançamento (com a quantidade) — etapa concluída
    if (!(await salvarUm(peca, etapa))) return;

    // 2. Próxima etapa de PRODUÇÃO (+1). Enviado só pela Expedição.
    const obraPeca = atual.obra_id || obraDaPeca(peca);
    const proxima = proximaEtapaProducao(etapa, { obraId: obraPeca });
    if (!proxima) {
      toast.success(etapa === 'expedido' ? MSG_ENVIO_EXPEDICAO : 'Etapa final atingida — lançamento gravado ✓');
      onSaved?.();
      return;
    }

    // Qtd não informada = peça inteira (pela quantidade REAL do banco)
    const qtdMover = (lan.quantidade == null || lan.quantidade === '') ? totalDb : Math.min(qtdAvancar, totalDb);
    const proxLabel = ETAPAS.find(e => e.key === proxima)?.label || proxima;
    try {
      if (qtdMover >= totalDb) {
        // Move toda a peça (RPC mover_etapa — valida o fluxo no banco)
        await moverAte(originalId, etapaDb, proxima, {}, obraPeca);
        toast.success(`Peça ${peca.marca || peca.id} (${totalDb}) → ${proxLabel}`);
      } else {
        // SPLIT atômico (RPC split_peca): nova linha com qtdMover na próxima
        // etapa + original reduzida, numa única transação.
        await splitPeca(originalId, qtdMover, proxima, {
          funcionario: na ? undefined : lan.funcionario_id,
          data: lan.data_producao,
          etapaFuncionario: na ? undefined : etapa,
        });
        toast.success(`Split: ${qtdMover} → ${proxLabel} · ${totalDb - qtdMover} ficam em ${label}`);
      }
    } catch (err) {
      console.error('[LancamentoModal] Erro ao avançar etapa:', err);
      toast.error(`Erro ao avançar a peça: ${err.message}`);
      return;
    }

    onSaved?.();
  }, [lancamentos, salvarUm, onSaved]);

  // ─── SALVAR E AVANÇAR (com SPLIT por quantidade) ────────────────────────────
  //
  // Modelo "1 linha por peça": cada peça×etapa tem uma única atribuição com Qtd
  // editável. Cada atribuição com etapa != etapa-atual vira um SPLIT (nova
  // pecas_producao com aquela qtd). A peça original tem sua quantidade reduzida
  // pelo total movido. Se tudo for movido, a original é removida.
  // ----------------------------------------------------------------------------
  const ORDEM_KANBAN = ['fabricacao', 'solda', 'pintura', 'expedido', 'enviado'];

  const salvarTodosEAvancar = useCallback(async () => {
    setLoading(true);
    const client = supabaseAdmin || supabase;
    let lancOk = 0;
    let movsOk = 0;
    let splitsOk = 0;
    const erros = [];

    // ─── 1. SALVAR todos os lançamentos primeiro ──────────────────────────────
    for (const peca of pecasFiltradas) {
      for (const etapa of ETAPAS) {
        const k = chave(peca.id, etapa.key);
        if (lancamentos[k]?.funcionario_id || (lancamentos[k]?.nao_aplica && ETAPAS_COM_NA.includes(etapa.key))) {
          const ok = await salvarUm(peca, etapa.key);
          if (ok) lancOk++;
          else erros.push(`${peca.id}/${etapa.key}: falha ao gravar lançamento`);
        }
      }
    }

    if (lancOk === 0) {
      toast.error(erros.length ? 'Nenhum lançamento foi gravado — ver erros' : 'Nenhum funcionário selecionado em nenhuma etapa');
      setLoading(false);
      return;
    }

    // ─── 2. CASCADE — desmembramento em cascata etapa-por-etapa ────────────
    // Para cada peça, a partir da etapa REAL no banco:
    //   - qtd da etapa corrente >= restante → move a peça inteira (RPC mover_etapa)
    //   - qtd < restante → SPLIT atômico (RPC split_peca) e a nova linha segue
    //     como peça-corrente na próxima iteração
    // Resultado: 70 Fab → 70 Solda, 30 das 70 → Pintura, 30 das 30 → Expedido.
    // Cada passo é uma transação no banco: uma falha no meio NÃO perde nem
    // duplica unidades (o que já foi gravado fica consistente).
    // Expedido → Enviado NÃO é feito aqui (só pela Expedição/romaneio).
    let avisoEnvio = false;
    for (const peca of pecasFiltradas) {
      const originalId = peca._originalId || peca.id;

      try {
        const fresca = await lerPecaAtual(client, originalId);
        let currentId     = originalId;
        let currentQty    = Math.max(1, parseInt(fresca.quantidade, 10) || 1);
        let currentEtapaDb = fresca.etapa || 'aguardando';
        let currentEtapa  = normalizarEtapa(currentEtapaDb) === 'aguardando' ? 'fabricacao' : currentEtapaDb;

        for (let guard = 0; guard < ORDEM_KANBAN.length; guard++) {
          // Lê a atribuição da etapa atual (indexada pelo id que o usuário vê)
          const lan = lancamentos[chave(peca.id, currentEtapa)];
          const naCasc = !!lan?.nao_aplica && ETAPAS_COM_NA.includes(currentEtapa);
          if (!lan?.funcionario_id && !naCasc) break; // sem responsável aqui → para de cascatear

          const obraCasc = fresca.obra_id || obraDaPeca(peca);
          const proxEtapa = proximaEtapaProducao(currentEtapa, { obraId: obraCasc });
          if (!proxEtapa) {
            if (currentEtapa === 'expedido') avisoEnvio = true;
            break;
          }

          const qtdLanRaw = parseInt(lan.quantidade ?? currentQty, 10) || currentQty;
          const qtdAvancar = Math.max(0, Math.min(qtdLanRaw, currentQty));
          if (qtdAvancar <= 0) break;

          if (qtdAvancar >= currentQty) {
            await moverAte(currentId, currentEtapaDb, proxEtapa, {
              funcionario: naCasc ? undefined : lan.funcionario_id,
              etapaFuncionario: naCasc ? undefined : currentEtapa,
              data: lan.data_producao,
            }, obraCasc);
            movsOk++;
          } else {
            const res = await splitPeca(currentId, qtdAvancar, proxEtapa, {
              funcionario: naCasc ? undefined : lan.funcionario_id,
              data: lan.data_producao,
              etapaFuncionario: naCasc ? undefined : currentEtapa,
            });
            splitsOk++;
            currentId  = res?.nova?.id || currentId;
            currentQty = qtdAvancar;
          }
          currentEtapa = proxEtapa;
          currentEtapaDb = proxEtapa;
        }
      } catch (e) {
        erros.push(`cascade ${originalId}: ${e?.message || 'erro'}`);
      }
    }
    if (avisoEnvio) toast(MSG_ENVIO_EXPEDICAO, { icon: '🚚' });

    // ─── 4. Resumo ────────────────────────────────────────────────────────────
    const resumoPartes = [`${lancOk} lançamento(s)`];
    if (movsOk > 0) resumoPartes.push(`${movsOk} peça(s) movida(s)`);
    if (splitsOk > 0) resumoPartes.push(`${splitsOk} split(s)`);
    if (erros.length > 0) {
      console.error('[LancamentoModal] Erros durante salvar+avançar:', erros);
      toast.error(`${erros.length} erro(s): ${erros[0]}${erros.length > 1 ? ' …(ver console)' : ''}`);
    } else {
      toast.success(`✓ ${resumoPartes.join(' · ')}`);
    }
    onSaved?.();
    setLoading(false);
  }, [pecasFiltradas, pecasExpandidas, lancamentos, salvarUm, onSaved]);

  // Alias legado p/ não quebrar outras referências
  const salvarTodos = salvarTodosEAvancar;

  // Contagem de lançamentos com funcionário por etapa (sobre lista expandida)
  const contagemPorEtapa = useMemo(() => {
    const map = {};
    ETAPAS.forEach(e => {
      map[e.key] = pecasExpandidas.filter(p => {
        const l = lancamentos[chave(p.id, e.key)];
        return l?.funcionario_id || (l?.nao_aplica && ETAPAS_COM_NA.includes(e.key));
      }).length;
    });
    return map;
  }, [pecasExpandidas, lancamentos]);

  const totalAtribuidos = useMemo(() =>
    Object.values(contagemPorEtapa).reduce((a, b) => a + b, 0),
  [contagemPorEtapa]);

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
        {/* Backdrop */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="absolute inset-0 bg-black/70 backdrop-blur-sm"
          onClick={onClose}
        />

        {/* Modal */}
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 20 }}
          transition={{ duration: 0.2 }}
          className="relative w-full max-w-5xl max-h-[90vh] flex flex-col bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl overflow-hidden"
          onClick={e => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex items-center justify-between px-6 py-4 bg-gradient-to-r from-slate-800/80 to-slate-700/40 border-b border-slate-700/50">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl flex items-center justify-center bg-slate-800/80 border border-slate-600/50">
                <User className="h-5 w-5 text-purple-400" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-white">Lançamento de Produção por Funcionário</h2>
                <p className="text-xs text-slate-400">
                  {pecas.length} peça(s) · Todas as etapas editáveis de forma independente
                </p>
              </div>
            </div>
            <button
              onClick={onClose}
              className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-slate-700/50 text-slate-400 hover:text-white transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Resumo de etapas + busca */}
          <div className="flex items-center gap-3 px-4 py-2.5 bg-slate-800/40 border-b border-slate-700/50 overflow-x-auto">
            {/* Pills de resumo por etapa */}
            <div className="flex items-center gap-1.5 flex-shrink-0">
              {ETAPAS.map(e => {
                const EIcon = e.icon;
                const cnt = contagemPorEtapa[e.key] || 0;
                const isHL = highlightEtapa === e.key;
                return (
                  <button
                    key={e.key}
                    onClick={() => setHighlightEtapa(isHL ? null : e.key)}
                    title={`${e.label}: ${cnt} funcionário(s) atribuído(s)`}
                    className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-medium transition-all border ${
                      isHL
                        ? `bg-gradient-to-r ${e.bg} ${e.border} ${e.text}`
                        : cnt > 0
                          ? `bg-emerald-500/10 border-emerald-500/30 text-emerald-400`
                          : 'bg-slate-800/50 border-slate-700/50 text-slate-500 hover:text-slate-300'
                    }`}
                  >
                    <EIcon className="h-3 w-3" />
                    <span>{e.label}</span>
                    {cnt > 0 && (
                      <span className="px-1 rounded-full bg-slate-900/60 text-white">{cnt}</span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="ml-auto flex items-center gap-2 flex-shrink-0">
              {/* Busca */}
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-500" />
                <input
                  type="text"
                  placeholder="Buscar peça..."
                  value={busca}
                  onChange={e => setBusca(e.target.value)}
                  className="pl-8 pr-3 py-1.5 text-xs bg-slate-800 border border-slate-700 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:border-slate-500 w-44"
                />
              </div>
              <span className="text-xs text-slate-500">{pecasFiltradas.length} peça(s)</span>
              <button
                onClick={() => { setCarregado(false); }}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-slate-400 hover:text-white hover:bg-slate-700/50 transition-colors"
                title="Recarregar lançamentos do banco"
              >
                <RefreshCw className="h-3 w-3" />
                Atualizar
              </button>
            </div>
          </div>

          {/* Tabela — todas as etapas por peça */}
          <div className="flex-1 overflow-y-auto">
            {!carregado ? (
              <div className="flex items-center justify-center h-40 gap-2 text-slate-400">
                <Loader2 className="h-5 w-5 animate-spin" />
                Carregando lançamentos...
              </div>
            ) : pecasFiltradas.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-40 gap-2 text-slate-500">
                <AlertCircle className="h-8 w-8" />
                <p>Nenhuma peça encontrada</p>
              </div>
            ) : (
              <table className="w-full text-xs border-collapse">
                <thead className="sticky top-0 bg-slate-900/95 border-b border-slate-700/50 z-10">
                  <tr>
                    <th className="text-left px-4 py-2.5 text-slate-500 font-medium min-w-[160px]">Peça / Conjunto</th>
                    <th className="text-left px-3 py-2.5 text-slate-500 font-medium w-32">Etapa</th>
                    <th className="text-left px-3 py-2.5 text-slate-500 font-medium w-52">Funcionário</th>
                    <th className="text-left px-3 py-2.5 text-slate-500 font-medium w-36">Data</th>
                    <th className="text-left px-3 py-2.5 text-slate-500 font-medium">Observações</th>
                    <th className="text-center px-3 py-2.5 text-slate-500 font-medium w-16">Salvar</th>
                    <th className="text-center px-3 py-2.5 text-slate-500 font-medium w-36" title="Replicar a configuração desta linha para N conjuntos da mesma peça">
                      <div className="inline-flex items-center gap-1">
                        <Layers className="h-3 w-3" /> Qtd
                      </div>
                    </th>
                    <th className="text-center px-3 py-2.5 text-slate-500 font-medium w-20">Avançar</th>
                  </tr>
                </thead>
                <tbody>
                  {pecasFiltradas.map((peca, pecaIdx) => {
                    const peso = peca.pesoTotal || peca.peso_total || peca.peso || 0;
                    // Quantas etapas desta peça têm funcionário
                    const ETAPAS_PECA = etapasDaPeca(peca);
                    const atribuidos = ETAPAS_PECA.filter(e => lancamentos[chave(peca.id, e.key)]?.funcionario_id || lancamentos[chave(peca.id, e.key)]?.nao_aplica).length;

                    return ETAPAS_PECA.map((etapa, etapaIdx) => {
                      const k = chave(peca.id, etapa.key);
                      const lan = lancamentos[k] || {};
                      const naRow = !!lan.nao_aplica && ETAPAS_COM_NA.includes(etapa.key);
                      const temFunc = !!lan.funcionario_id || naRow;
                      const isSavingRow = saving[k];
                      const EtapaIcon = etapa.icon;
                      const isFirstEtapa = etapaIdx === 0;
                      const isLastEtapa = etapaIdx === ETAPAS_PECA.length - 1;
                      const isHL = highlightEtapa === etapa.key;

                      return (
                        <tr
                          key={`${peca.id}-${etapa.key}`}
                          className={[
                            'transition-colors',
                            etapa.rowBg,
                            isHL ? `bg-${etapa.color}-500/8` : '',
                            isFirstEtapa && pecaIdx > 0 ? 'border-t-2 border-slate-700' : '',
                            isLastEtapa ? 'border-b border-slate-800/60' : '',
                            temFunc ? 'bg-emerald-500/4' : '',
                          ].filter(Boolean).join(' ')}
                        >
                          {/* Peça info — só na primeira etapa, rowspan=6 */}
                          {isFirstEtapa && (
                            <td
                              rowSpan={ETAPAS_PECA.length}
                              className="px-4 py-3 align-top border-r border-slate-800/60"
                            >
                              <div className="flex flex-col gap-1 pt-0.5">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <div className={`w-2.5 h-2.5 rounded-full flex-shrink-0 ${atribuidos === ETAPAS_PECA.length ? 'bg-emerald-400' : atribuidos > 0 ? 'bg-amber-400' : 'bg-slate-600'}`} />
                                  <span className="font-bold text-white text-sm leading-tight">
                                    {peca.marca || (peca._originalId ? peca.nome : peca.nome) || peca.id}
                                  </span>
                                </div>
                                {/* Badge de quantidade total quando peça tem qty > 1 */}
                                {peca._conjuntoTotal > 1 && (
                                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-violet-500/20 border border-violet-500/40 text-violet-300 self-start font-semibold">
                                    {peca._conjuntoTotal} conjuntos
                                  </span>
                                )}
                                {peca.tipo && (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 self-start">{peca.tipo}</span>
                                )}
                                <span className="text-[11px] text-slate-400 font-mono">{formatPeso(peso)}</span>
                                {peca.obraNome && (
                                  <span className="text-[10px] text-slate-500 truncate max-w-[140px]">{peca.obraNome}</span>
                                )}
                                <span className="text-[10px] text-slate-600 mt-1">
                                  {atribuidos}/{ETAPAS_PECA.length} etapas
                                </span>
                              </div>
                            </td>
                          )}

                          {/* Etapa */}
                          {(() => {
                            const ordemK = ['fabricacao', 'solda', 'pintura', 'expedido', 'enviado'];
                            const idxL = ordemK.indexOf(etapa.key);
                            const _eRaw = peca.etapa || 'fabricacao';
                            const _eNorm = ['aguardando', 'corte'].includes(_eRaw) ? 'fabricacao' : _eRaw;
                            const idxA = ordemK.indexOf(_eNorm);
                            const isAtual = idxL === idxA;
                            const isPassada = idxL < idxA;
                            return (
                              <td className={`px-3 py-2 ${isHL ? 'font-semibold' : ''} ${isAtual ? 'bg-purple-500/5' : ''}`}>
                                <div className={`flex items-center gap-1.5 ${etapa.text}`}>
                                  <EtapaIcon className="h-3.5 w-3.5 flex-shrink-0" />
                                  <span className="text-xs">{etapa.label}</span>
                                  {temFunc && <Check className="h-3 w-3 text-emerald-400 ml-auto" />}
                                </div>
                                {/* Indicador: ATUAL / PASSADA / lançamento prévio */}
                                <div className="mt-1 flex flex-wrap gap-1">
                                  {isAtual && (
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] bg-purple-500/20 border border-purple-500/40 text-purple-200 font-semibold">
                                      ● ATUAL
                                    </span>
                                  )}
                                  {isPassada && (
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] bg-slate-700/40 border border-slate-600/40 text-slate-500">
                                      ✓ concluída
                                    </span>
                                  )}
                                  {naRow && (
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] bg-slate-600/30 border border-slate-500/40 text-slate-300 font-semibold" title="Etapa pulada — não conta produção nem produção por funcionário">
                                      ⊘ não se aplica
                                    </span>
                                  )}
                                  {temFunc && lan._origem && (
                                    <span
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] bg-amber-500/15 border border-amber-500/30 text-amber-300"
                                      title={`Carregado de ${lan._origem}`}
                                    >
                                      <Save className="h-2.5 w-2.5" />
                                      anterior
                                    </span>
                                  )}
                                </div>
                              </td>
                            );
                          })()}

                          {/* Funcionário */}
                          <td className="px-3 py-2">
                            <div className="relative">
                              <User className="absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-slate-500 pointer-events-none" />
                              <select
                                value={naRow ? NA : (lan.funcionario_id || '')}
                                onChange={e => handleChange(peca.id, etapa.key, 'funcionario_id', e.target.value)}
                                title={naRow ? 'Não se aplica: a peça pula esta etapa e ela não conta como produção' : undefined}
                                className={`w-full pl-6 pr-2 py-1.5 text-xs bg-slate-800 border rounded-lg focus:outline-none appearance-none transition-colors ${
                                  naRow
                                    ? 'border-slate-500/60 text-slate-300 italic'
                                    : temFunc
                                      ? 'border-emerald-600/50 focus:border-emerald-500 text-white'
                                      : 'border-slate-700 focus:border-slate-500 text-white'
                                }`}
                              >
                                <option value="">— Selecionar —</option>
                                {ETAPAS_COM_NA.includes(etapa.key) && (
                                  <option value={NA}>⊘ Não se aplica (pular etapa)</option>
                                )}
                                {funcionariosAtivos.map(f => (
                                  <option key={f.id} value={f.id}>{f.nome}</option>
                                ))}
                              </select>
                            </div>
                          </td>

                          {/* Data */}
                          <td className="px-3 py-2">
                            <div className="relative">
                              <Calendar className="absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-slate-500 pointer-events-none" />
                              <input
                                type="date"
                                value={lan.data_producao || hoje()}
                                onChange={e => handleChange(peca.id, etapa.key, 'data_producao', e.target.value)}
                                className="w-full pl-6 pr-2 py-1.5 text-xs bg-slate-800 border border-slate-700 rounded-lg text-white focus:outline-none focus:border-slate-500"
                              />
                            </div>
                          </td>

                          {/* Observações */}
                          <td className="px-3 py-2">
                            <input
                              type="text"
                              placeholder={`Obs. ${etapa.label.toLowerCase()}...`}
                              value={lan.observacoes || ''}
                              onChange={e => handleChange(peca.id, etapa.key, 'observacoes', e.target.value)}
                              className="w-full px-2 py-1.5 text-xs bg-slate-800 border border-slate-700 rounded-lg text-white placeholder-slate-600 focus:outline-none focus:border-slate-500"
                            />
                          </td>

                          {/* Salvar */}
                          <td className="px-3 py-2 text-center">
                            {isSavingRow ? (
                              <Loader2 className="h-4 w-4 animate-spin text-slate-400 mx-auto" />
                            ) : (
                              <button
                                onClick={() => salvarUm(peca, etapa.key)}
                                disabled={!temFunc}
                                className={`w-8 h-8 rounded-lg flex items-center justify-center mx-auto transition-colors ${
                                  temFunc
                                    ? 'bg-emerald-500/20 border border-emerald-500/40 hover:bg-emerald-500/30 text-emerald-400 cursor-pointer'
                                    : 'bg-slate-700/20 border border-slate-600/20 text-slate-600 cursor-not-allowed'
                                }`}
                                title={temFunc ? `Salvar ${etapa.label}` : 'Selecione um funcionário primeiro'}
                              >
                                {temFunc ? <Check className="h-3.5 w-3.5" /> : <Save className="h-3.5 w-3.5" />}
                              </button>
                            )}
                          </td>

                          {/* Quantidade editável — controla quantos conjuntos
                              recebem este lançamento e avançam de etapa.
                              Default = total da peça. Se editado para < total,
                              o "Avançar" faz SPLIT (cria nova peça com a qtd). */}
                          <td className="px-2 py-2 text-center">
                            {(() => {
                              const total = peca._conjuntoTotal || 1;
                              const valor = lan.quantidade ?? total;
                              return (
                                <div className="flex items-center justify-center gap-1">
                                  <input
                                    type="number"
                                    min={1}
                                    max={total}
                                    value={valor}
                                    onChange={e => {
                                      const v = Math.max(1, Math.min(parseInt(e.target.value || '1', 10) || 1, total));
                                      handleChange(peca.id, etapa.key, 'quantidade', v);
                                    }}
                                    title={`Quantidade que recebe este lançamento (1..${total})`}
                                    className="w-14 px-1 py-1 text-center text-xs bg-slate-800 border border-slate-700 rounded-md text-white focus:outline-none focus:border-purple-500"
                                  />
                                  <span className="text-[10px] text-slate-500">/{total}</span>
                                </div>
                              );
                            })()}
                          </td>

                          {/* Avançar para próxima etapa do Kanban —
                              só ativo na linha da etapa atual da peça */}
                          {(() => {
                            const ordemKanban = ETAPAS_PECA.map(e => e.key);
                            const _eRaw2 = peca.etapa || 'fabricacao';
                            const etapaAtualPeca = ['aguardando', 'corte'].includes(_eRaw2) ? 'fabricacao' : _eRaw2;
                            const idxLinha = ordemKanban.indexOf(etapa.key);
                            const idxAtualPeca = ordemKanban.indexOf(etapaAtualPeca);
                            const proxKey = ordemKanban[idxLinha + 1];
                            const proxLabel = ETAPAS.find(e => e.key === proxKey)?.label;
                            const isEtapaAtual = idxLinha === idxAtualPeca;
                            const isPassada = idxLinha < idxAtualPeca;
                            const isFutura = idxLinha > idxAtualPeca;
                            const podeAvancar = temFunc && isEtapaAtual && !isSavingRow && !!proxKey;

                            let titulo;
                            if (!temFunc) titulo = 'Selecione um funcionário (ou "Não se aplica") primeiro';
                            else if (isPassada) titulo = 'Esta etapa já foi concluída (lançamento histórico)';
                            else if (isFutura) titulo = `Peça ainda está em ${ETAPAS.find(e => e.key === etapaAtualPeca)?.label} — finalize primeiro`;
                            else if (!proxKey) titulo = 'Última etapa — peça concluída';
                            else titulo = naRow ? `Pular ${etapa.label} (não se aplica) e avançar para ${proxLabel}` : `Salvar e avançar para ${proxLabel}`;

                            return (
                              <td className="px-3 py-2 text-center">
                                <button
                                  onClick={() => salvarEAvancar(peca, etapa.key)}
                                  disabled={!podeAvancar}
                                  className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[10px] font-semibold transition-all ${
                                    podeAvancar
                                      ? 'bg-gradient-to-r from-purple-600/30 to-indigo-600/30 border border-purple-500/40 text-purple-200 hover:from-purple-600/50 hover:to-indigo-600/50 cursor-pointer'
                                      : isPassada && temFunc
                                        ? 'bg-slate-800/40 border border-slate-700/40 text-slate-500'
                                        : 'bg-slate-800/40 border border-slate-700/40 text-slate-600 cursor-not-allowed'
                                  }`}
                                  title={titulo}
                                >
                                  <ArrowRight className="h-3 w-3" />
                                  {!proxKey ? 'Final' : isEtapaAtual ? proxLabel : isPassada ? '—' : '⏳'}
                                </button>
                              </td>
                            );
                          })()}
                        </tr>
                      );
                    });
                  })}
                </tbody>
              </table>
            )}
          </div>

          {/* Footer */}
          <div className="flex items-center justify-between px-4 py-3 bg-slate-800/50 border-t border-slate-700/50">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
              <span>
                {totalAtribuidos} lançamento(s) com funcionário ou "não se aplica"
                {totalAtribuidos > 0 && (
                  <span className="ml-1 text-slate-600">
                    ({ETAPAS.filter(e => contagemPorEtapa[e.key] > 0).map(e => e.label).join(', ')})
                  </span>
                )}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={onClose}
                className="px-4 py-2 text-xs text-slate-400 hover:text-white hover:bg-slate-700/50 rounded-lg transition-colors"
              >
                Fechar
              </button>
              <button
                onClick={salvarTodos}
                disabled={loading || totalAtribuidos === 0}
                className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-all ${
                  loading || totalAtribuidos === 0
                    ? 'bg-slate-700 text-slate-400 cursor-not-allowed'
                    : 'bg-gradient-to-r from-emerald-600/80 to-teal-600/80 border border-emerald-500/40 text-emerald-300 hover:opacity-90'
                }`}
              >
                {loading ? (
                  <><Loader2 className="h-3.5 w-3.5 animate-spin" /> Salvando + avançando...</>
                ) : (
                  <><ArrowRight className="h-3.5 w-3.5" /> Salvar e Avançar ({totalAtribuidos})</>
                )}
              </button>
            </div>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
}

export default LancamentoProducaoModal;
