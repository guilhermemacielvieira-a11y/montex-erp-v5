/**
 * MONTEX ERP Premium - Kanban Produção Integrado
 *
 * Fluxo: FABRICAÇÃO → SOLDA → PINTURA → EXPEDIDO
 * BASE DE DADOS DE PRODUÇÃO INDEPENDENTE COM CONTROLE DE PESO/STATUS
 * Importação de LISTA DE CONJUNTOS
 */

import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import toast from 'react-hot-toast';
import { motion, AnimatePresence } from 'framer-motion';
import { exportToExcel } from '@/utils/exportUtils';
import {
  Package, Wrench, Zap, Paintbrush, Truck,
  ChevronDown, Search, Plus, Eye, Edit,
  Building2, ArrowRight, ArrowLeft, TrendingUp,
  Layers, BarChart3,
  Download, FileSpreadsheet, X as XIcon,
  Database, Play, LayoutGrid, Table2,
  ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight,
  AlertTriangle, CheckCircle2, FileText, Scissors, UserCheck
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import * as Select from '@radix-ui/react-select';
import * as Dialog from '@radix-ui/react-dialog';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, PieChart, Pie, Cell
} from 'recharts';

// Contexto ERP e Database
import { useObras, useProducao, useEstoque, useEquipes } from '@/contexts/ERPContext';
import RastreioPecaDialog from '@/components/producao/RastreioPecaDialog';
import { grupoDoEscopo, rotuloEscopo } from '@/lib/escopoObra';
import { supabase } from '@/api/supabaseClient';
import { splitPeca, distribuirPeca } from '@/api/producaoRpc';
import { validarTransicao, validarSplit, passosAte, normalizarEtapa, etapaAnterior, proximaEtapaProducao, obraTemPinturaExterna } from '@/services/fluxoEtapas';
// FuncionarioSelectorModal removido — substituído pelo LancamentoProducaoModal completo
import { LancamentoProducaoModal } from '@/components/kanban/LancamentoProducaoModal';
import RelatorioProducaoCard from '@/components/kanban/RelatorioProducaoCard';
import { useProducaoHistorico } from '@/hooks/useProducaoHistorico';
import { listasMaterial, obras as obrasDB } from '@/data/database';
import { getDetalhamentoByNumero } from '@/data/detalhamentoDatabase';
import { getEMInfoByConjunto } from '@/data/producaoMapping';
import { getCroquiByMarca } from '@/data/croquiDatabase';
import { useFluxoIntegrado } from '@/hooks/useFluxoIntegrado';
import { podeIniciarFabricacao } from '@/services/fluxoIntegrado';
import FluxoObraPainel from '@/components/fluxo/FluxoObraPainel';
import ComprimentoPeca from '@/components/producao/ComprimentoPeca';
import ImportarComprimentosDialog from '@/components/producao/ImportarComprimentosDialog';
import ImportarComposicaoDialog from '@/components/fluxo/ImportarComposicaoDialog';
import { Ruler, Layers as LayersIcon } from 'lucide-react';
import BlocosObraPanel from '@/components/producao/BlocosObraPanel';
import { obraTemBlocos } from '@/services/blocosObra';
import { hojeLocalISO } from '@/utils/financeiroCalc';
import { idsEstoqueDoEscopo } from '@/lib/gruposEstoque';

// Colunas do Kanban de Produção
// 1ª coluna = marcas ainda não iniciadas (etapa 'aguardando'): o corte das
// POSIÇÕES (Kanban de Corte) libera a marca para a Fabricação.
const COLUNAS_PRODUCAO = [
  {
    id: 'aguardando',
    title: '✂️ Corte',
    subtitle: 'Liberação',
    cor: '#f59e0b',
    icon: Scissors,
    valorKg: 0,
    descricao: 'Aguardando corte das posições'
  },
  {
    id: 'fabricacao',
    title: '🔧 Fabricação',
    subtitle: 'Montagem',
    cor: '#3b82f6',
    icon: Wrench,
    valorKg: 0,
    descricao: 'Montagem de conjuntos'
  },
  {
    id: 'solda',
    title: '⚡ Solda',
    subtitle: 'Soldagem',
    cor: '#8b5cf6',
    icon: Zap,
    valorKg: 0,
    descricao: 'Processo de soldagem'
  },
  {
    id: 'pintura',
    title: '🎨 Pintura',
    subtitle: 'Acabamento',
    cor: '#ec4899',
    icon: Paintbrush,
    valorKg: 0,
    descricao: 'Jateamento e pintura'
  },
  {
    id: 'expedido',
    title: '✅ Expedido',
    subtitle: 'Pronto',
    cor: '#10b981',
    icon: Truck,
    valorKg: 0,
    descricao: 'Pronto para envio'
  },
];

// Cores para gráficos
const COLORS = ['#3b82f6', '#8b5cf6', '#ec4899', '#10b981'];

export default function KanbanProducaoIntegrado() {
  // ERPContext - dados reais
  const { obras, obraAtual, escopoObra, obraIdsEscopo, gruposEstoque } = useObras();
  // Estoque do escopo: obra membro de grupo de estoque (ex.: GRUPO AÇO) usa o saldo do grupo
  const idsEstoqueEscopo = useMemo(() => idsEstoqueDoEscopo(obraIdsEscopo, gruposEstoque), [obraIdsEscopo, gruposEstoque]);
  const { moverPecaEtapa: moverPecaEtapaContext, pecasObraAtual: pecasSupabase, addPecas: addPecasContext, reloadPecas } = useProducao();
  const { estoque: estoqueGlobal } = useEstoque();
  const { funcionarios: funcionariosCtx } = useEquipes();

  // Rastreio de peça (busca por marca → fluxo completo)
  const [rastreio, setRastreio] = useState({ open: false, marca: '' });
  const [termoRastreio, setTermoRastreio] = useState('');
  const abrirRastreio = (marca = termoRastreio) => setRastreio({ open: true, marca: String(marca || '').trim() });

  // ========================================
  // BASE DE DADOS DE PRODUÇÃO INDEPENDENTE
  // ========================================
  const [producaoFabrica, setProducaoFabrica] = useState([]);
  const [ordemProducaoAtual, setOrdemProducaoAtual] = useState(null);
  const initialLoadDone = useRef(false);

  // Escopo de obra = seletor ÚNICO do topo (Geral = todas as obras consolidadas).
  // Mapa nome→id para cards legados que só têm obraNome.
  const obraIdPorNome = useMemo(() => {
    const m = {};
    (obras || []).forEach(o => { if (o?.nome) m[o.nome] = o.id; });
    return m;
  }, [obras]);

  const nomeObraPorId = useMemo(() => {
    const m = {};
    (obras || []).forEach(o => { if (o?.id) m[o.id] = o.nome; });
    return m;
  }, [obras]);

  // Helper: testa se peça/conjunto pertence ao escopo do topo (obra, grupo ou Geral)
  const matchObraFiltroFn = useCallback((c) => {
    if (!obraIdsEscopo) return true; // Geral
    const oid = c?.obraId || obraIdPorNome[c?.obraNome] || null;
    return !!oid && obraIdsEscopo.includes(oid);
  }, [obraIdsEscopo, obraIdPorNome]);
  const [prioridadeFiltro, setPrioridadeFiltro] = useState('todas');
  const [tipoFiltro, setTipoFiltro] = useState('todos');
  const [busca, setBusca] = useState('');
  const [conjuntoSelecionado, setConjuntoSelecionado] = useState(null);
  const [importComprAberto, setImportComprAberto] = useState(false);
  const [importCompAberto, setImportCompAberto] = useState(false);
  const [modalAberto, setModalAberto] = useState(false);
  // Estados para modal de edição por unidade
  const [modalEdicaoAberto, setModalEdicaoAberto] = useState(false);
  const [unidadesEdicao, setUnidadesEdicao] = useState([]);

  // Estados para Nova Ordem de Produção
  const [modalNovaOrdem, setModalNovaOrdem] = useState(false);
  const [etapaModal, setEtapaModal] = useState(1);
  const [obraSelecionada, setObraSelecionada] = useState(null);
  const [planilhaSelecionada, setPlanilhaSelecionada] = useState(null);
  const [itensImportados, setItensImportados] = useState([]);

  // Estado para modo de visualização (kanban ou lista)
  const [modoVisualizacao, setModoVisualizacao] = useState('kanban');

  // Hook de histórico de produção
  const { registrarTransicao } = useProducaoHistorico();

  // Estado para modal de seleção de funcionário
  const [modalFuncionarioProd, setModalFuncionarioProd] = useState(false);
  const [conjuntoPendente, setConjuntoPendente] = useState(null);
  const [statusPendenteProd, setStatusPendenteProd] = useState(null);

  // Modal Lançamento de Produção por Funcionário
  const [modalLancamento, setModalLancamento] = useState(false);
  const [pecasLancamento, setPecasLancamento] = useState([]);
  const [etapaLancamento, setEtapaLancamento] = useState('fabricacao');

  // Estado para modal de quantidade parcial (split)
  const [modalQtdAberto, setModalQtdAberto] = useState(false);
  const [qtdMover, setQtdMover] = useState(1);
  const [conjuntoQtdPendente, setConjuntoQtdPendente] = useState(null);
  const [statusQtdDestino, setStatusQtdDestino] = useState(null);

  // Fluxo integrado: posições cortadas (materiais_corte) × composição da
  // marca → liberação para Fabricação; estoque da obra (escopo de UMA obra).
  const fluxoObra = useFluxoIntegrado({ obraIds: obraIdsEscopo, pecas: pecasSupabase || [] });
  const infoMarca = fluxoObra.infoMarca;

  // Aba "Blocos": obra (UMA, no seletor do topo) detalhada por bloco (ex.: Q1..Q5)
  const pecasObraBlocos = useMemo(
    () => (obraAtual ? (pecasSupabase || []).filter((p) => (p.obraId || p.obra_id) === obraAtual) : []),
    [pecasSupabase, obraAtual],
  );
  const temBlocos = useMemo(() => obraTemBlocos(pecasObraBlocos), [pecasObraBlocos]);
  useEffect(() => {
    if (modoVisualizacao === 'blocos' && !temBlocos) setModoVisualizacao('kanban');
  }, [modoVisualizacao, temBlocos]);

  // Paginação para modo lista
  const [paginaAtual, setPaginaAtual] = useState(1);
  const [itensPorPagina, setItensPorPagina] = useState(25);
  const [ordenacao, setOrdenacao] = useState({ campo: 'conjunto', direcao: 'asc' });

  // Reset ao mudar de escopo (obra/grupo/Geral) no topo
  useEffect(() => {
    initialLoadDone.current = false;
    setProducaoFabrica([]);
  }, [escopoObra]);

  // ========================================
  // AUTO-CARREGAR dados do SUPABASE (via ERPContext) no mount
  // Antes usava pecasProducao (arquivo estático) — agora usa pecasSupabase
  // ========================================
  useEffect(() => {
    // Recarrega sempre que pecasSupabase muda — necessário para que o
    // botão "Avançar" do LancamentoProducaoModal (que altera pecas_producao.etapa
    // e dispara reloadPecas) reflita imediatamente o pulo de coluna.
    if (!pecasSupabase || pecasSupabase.length === 0) return;

    initialLoadDone.current = true;
    console.log(`[Kanban] Sincronizando ${pecasSupabase.length} peças com Supabase...`);

    // Mapear etapa do Supabase → status do kanban
    // Peças com etapa 'enviado' ou 'entregue' NÃO devem aparecer no Kanban
    const mapEtapaToStatus = (etapa) => {
      switch (etapa) {
        case 'aguardando': return 'aguardando';
        case 'corte': return 'aguardando';
        case 'fabricacao': return 'fabricacao';
        case 'solda': return 'solda';
        case 'pintura': return 'pintura';
        case 'expedido': return 'expedido';
        case 'enviado': return null;   // excluir do Kanban
        case 'entregue': return null;  // excluir do Kanban
        case 'montagem': return null;  // excluir do Kanban
        default: return 'aguardando';
      }
    };

    const conjuntosConvertidos = pecasSupabase.map((peca) => {
      const status = mapEtapaToStatus(peca.etapa);
      // Peças com status null (enviado, entregue, montagem) não entram no Kanban
      if (status === null) return null;
      return {
        id: peca.id,
        conjunto: peca.marca || peca.nome || '',
        tipo: peca.tipo || '',
        descricao: `${peca.tipo || ''} - ${peca.perfil || peca.material || ''}`,
        pecas: 1,
        quantidade: peca.quantidade || 1,
        pesoTotal: peca.pesoTotal || peca.peso || 0,
        pesoUnitario: peca.quantidade > 0 ? (peca.pesoTotal || peca.peso || 0) / peca.quantidade : 0,
        // Comprimento por unidade (mm) — lista de corte / cadastro da peça
        comprimento: Number(peca.comprimento) > 0 ? Number(peca.comprimento) : null,
        comprimentoTotalM: Number(peca.comprimento) > 0 ? Math.round(Number(peca.comprimento) * (peca.quantidade || 1) / 10) / 100 : null,
        perfil: peca.perfil || '',
        material: peca.material || peca.perfil || '',
        prioridade: peca.prioridade || 'normal',
        status,
        progresso: peca.percentualConclusao || 0,
        obraId: peca.obraId || null,
        obraNome: peca.obraNome || nomeObraPorId[peca.obraId] || '',
        marca: peca.marca || '',
        dataImportacao: peca.createdAt || new Date().toISOString(),
        statusProducao: {
          fabricado: ['solda', 'pintura', 'expedido'].includes(status),
          soldado: ['pintura', 'expedido'].includes(status),
          pintado: status === 'expedido',
          expedido: status === 'expedido',
          dataFabricacao: peca.dataInicio || null,
          dataSolda: null,
          dataPintura: null,
          dataExpedicao: peca.dataFimReal || null,
          equipe: peca.equipeId || null,
          observacoes: peca.observacoes || ''
        }
      };
    });

    const conjuntosValidos = conjuntosConvertidos.filter(Boolean);
    const somaQtd = conjuntosValidos.reduce((s, c) => s + (parseInt(c.quantidade) || 1), 0);
    console.log(`[Kanban] ✅ ${conjuntosValidos.length} peças carregadas, soma qtd=${somaQtd} (${pecasSupabase.length - conjuntosValidos.length} excluídas: enviadas/entregues)`);
    setProducaoFabrica(conjuntosValidos);
  }, [pecasSupabase, nomeObraPorId]);

  // Obter obras disponíveis (priorizar Supabase/Context)
  const obrasDisponiveis = useMemo(() => {
    const obrasFromContext = obras || [];
    const obrasFromDB = obrasDB || [];
    // Supabase first, then static as fallback
    const todasObras = [...obrasFromContext];
    obrasFromDB.forEach(o => {
      if (!todasObras.find(ob => ob.id === o.id)) {
        todasObras.push(o);
      }
    });
    return todasObras;
  }, [obras]);

  // Obter listas de conjuntos por obra
  const listasPorObra = useMemo(() => {
    if (!obraSelecionada) return [];
    return listasMaterial.filter(l =>
      l.obraId === obraSelecionada.id && l.tipo === 'lista_conjuntos'
    );
  }, [obraSelecionada]);

  // Formatar peso
  const formatPeso = (kg) => {
    if (!kg || isNaN(kg)) return '0 kg';
    return `${(Number(kg) || 0).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} kg`;
  };

  // Formatar valor
  const formatValor = (valor) => {
    return `R$ ${valor.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`;
  };

  // ========================================
  // FUNÇÕES DE IMPORTAÇÃO
  // ========================================

  const importarPlanilhaCompleta = () => {
    if (!planilhaSelecionada || !planilhaSelecionada.itens) return;

    const itensConvertidos = planilhaSelecionada.itens.map((item, idx) => {
      return {
        id: `PROD-FAB-${Date.now()}-${idx}`,
        // Dados do conjunto
        conjunto: item.conjunto || `CJ${idx + 1}`,
        tipo: item.tipo || 'DIVERSOS',
        descricao: item.descricao || 'Conjunto',
        pecas: item.pecas || 1,
        quantidade: item.quantidade || 1,
        pesoTotal: item.peso || 0,
        pesoUnitario: item.quantidade > 0 ? (item.peso || 0) / item.quantidade : 0,
        material: item.material || 'A36',
        prioridade: item.prioridade || 'normal',

        // Dados de produção — entra aguardando o corte das posições
        status: 'aguardando',
        progresso: 0,

        // Rastreamento
        obraId: obraSelecionada?.id || 'OBR001',
        obraNome: obraSelecionada?.nome || 'SUPER LUNA - BELO VALE',
        planilhaOrigem: planilhaSelecionada.arquivo,
        dataImportacao: new Date().toISOString(),

        // Status de produção
        statusProducao: {
          fabricado: false,
          soldado: false,
          pintado: false,
          expedido: false,
          dataFabricacao: null,
          dataSolda: null,
          dataPintura: null,
          dataExpedicao: null,
          equipe: null,
          observacoes: ''
        }
      };
    });

    setItensImportados(itensConvertidos);
    setEtapaModal(3);
  };

  // Confirmar importação — agora persiste no Supabase via ERPContext.addPecas
  const confirmarImportacao = async () => {
    const totalConjuntos = itensImportados.length;
    const totalPecas = itensImportados.reduce((sum, item) => sum + item.pecas * item.quantidade, 0);
    const pesoTotal = itensImportados.reduce((sum, item) => sum + item.pesoTotal, 0);

    const novaOrdem = {
      id: `OP-${Date.now()}`,
      numero: `OP-${new Date().getFullYear()}-${String(Date.now()).slice(-4)}`,
      obra: obraSelecionada,
      planilha: planilhaSelecionada,
      totalConjuntos,
      totalPecas,
      pesoTotal,
      dataGeracao: new Date().toISOString(),
      status: 'em_producao',
      itens: itensImportados
    };

    // Atualizar estado local
    setProducaoFabrica(prev => [...prev, ...itensImportados]);
    setOrdemProducaoAtual(novaOrdem);

    // Persistir no Supabase via ERPContext.addPecas
    try {
      const pecasParaSupabase = itensImportados.map(item => ({
        id: item.id,
        marca: item.conjunto,
        tipo: item.tipo,
        nome: `${item.tipo} ${item.conjunto}`.trim(),
        material: item.material,
        pesoTotal: item.pesoTotal,
        pesoUnitario: item.pesoUnitario,
        quantidade: item.quantidade,
        etapa: 'aguardando',
        status: 'aguardando',
        obraId: item.obraId,
        obraNome: item.obraNome,
      }));
      await addPecasContext(pecasParaSupabase);
      console.log(`[Kanban] ✅ ${pecasParaSupabase.length} peças importadas e salvas no Supabase`);
      toast.success(`${pecasParaSupabase.length} peças importadas com sucesso!`);
    } catch (err) {
      console.error('[Kanban] ❌ Erro ao persistir importação:', err);
      toast.error('Erro ao salvar importação no banco de dados');
    }

    setModalNovaOrdem(false);
    setEtapaModal(1);
    setObraSelecionada(null);
    setPlanilhaSelecionada(null);
    setItensImportados([]);
  };

  // ========================================
  // GESTÃO DE PRODUÇÃO
  // ========================================

  // Avançar peça → abre o modal de Lançamento de Produção por Funcionário
  // (modal completo com todas as etapas editáveis, ao invés do
  // FuncionarioSelectorModal antigo que mostrava só uma etapa)
  // Sair de 'aguardando' (iniciar fabricação) exige o corte das posições da
  // marca concluído. Sem composição cadastrada: só avisa.
  const conferirLiberacao = (conjunto) => {
    if (conjunto.status !== 'aguardando') return true;
    const info = infoMarca({ obraId: conjunto.obraId, marca: conjunto.marca || conjunto.conjunto });
    const qtd = parseInt(conjunto.quantidade) || 1;
    const chk = podeIniciarFabricacao(info, qtd);
    if (chk.ok) {
      if (chk.aviso) toast(chk.aviso, { icon: '⚠️' });
      return true;
    }
    return window.confirm(`${conjunto.conjunto}: ${chk.aviso}\n\nAo iniciar a fabricação, as posições pendentes desta marca são cortadas e baixadas do estoque AUTOMATICAMENTE (o saldo pode ficar negativo se faltar material).\n\nIniciar a fabricação?`);
  };

  const abrirLancamento = (conjunto, etapa) => {
    // Na coluna Corte o lançamento é o início da fabricação
    const destino = etapa === 'aguardando' ? 'fabricacao' : etapa;
    if (!conferirLiberacao(conjunto)) return;
    setPecasLancamento([conjunto]);
    setEtapaLancamento(destino || 'fabricacao');
    setModalLancamento(true);
  };

  // Fluxo da obra do card: obra com pintura externa (terceirizada) vai da
  // Solda direto para Expedido (obras.pintura_externa).
  const pinturaExternaEscopo = useMemo(() => (
    (obraIdsEscopo || []).length > 0 && obraIdsEscopo.every((id) => obraTemPinturaExterna(id))
  ), [obraIdsEscopo, obras]); // eslint-disable-line react-hooks/exhaustive-deps
  const colunaPorId = (id) => (id ? COLUNAS_PRODUCAO.find(c => c.id === id) || null : null);
  const proximaColunaDe = (colId, conjunto) => colunaPorId(proximaEtapaProducao(colId, { obraId: conjunto?.obraId }));
  const colunaAnteriorDe = (colId, conjunto) => colunaPorId(etapaAnterior(colId, { obraId: conjunto?.obraId }));

  const moverConjunto = (conjuntoId, novoStatus) => {
    const conjunto = producaoFabrica.find(c => c.id === conjuntoId);
    if (!conjunto) return;
    abrirLancamento(conjunto, novoStatus || conjunto.status || 'fabricacao');
  };

  // Etapa REAL no banco (o card mostra 'aguardando' na coluna Fabricação)
  const etapaDbDe = useCallback((id, fallback) => {
    const p = (pecasSupabase || []).find(x => x.id === id);
    return p?.etapa || fallback || 'aguardando';
  }, [pecasSupabase]);

  // ─── VOLTAR ETAPA: regride a peça 1 etapa (correção manual) ─────
  // Usa a RPC mover_etapa com force (o banco valida: só 1 etapa para trás, ou
  // estorno de envio enviado/entregue → expedido). Sem modal de funcionário.
  const [voltandoId, setVoltandoId] = useState(null);
  const voltarEtapaDireto = async (conjuntoId, etapaDestino = null) => {
    const conjunto = producaoFabrica.find(c => c.id === conjuntoId)
      || pecasEnviadasColuna?.find(c => c.id === conjuntoId);
    if (!conjunto) { toast.error('Peça não encontrada'); return; }

    const etapaAtual = etapaDbDe(conjuntoId, conjunto.etapa || conjunto.status);
    const destino = etapaDestino || etapaAnterior(etapaAtual, { obraId: conjunto.obraId });
    if (!destino) { toast.error('Já está na primeira etapa'); return; }
    const check = validarTransicao(etapaAtual, destino, { force: true, obraId: conjunto.obraId });
    if (!check.ok) { toast.error(check.motivo); return; }

    const qtd = parseInt(conjunto.quantidade) || 1;
    if (!window.confirm(
      `Voltar ${conjunto.conjunto || conjuntoId} (${qtd} un) de "${etapaAtual.toUpperCase()}" para "${destino.toUpperCase()}"?\n\nA peça volta no Kanban e o histórico fica registrado.`
    )) return;

    setVoltandoId(conjuntoId);
    try {
      await moverPecaEtapaContext(conjuntoId, destino, null, { force: true, silencioso: true, etapaAtual });

      // Registrar histórico (opcional)
      try {
        await supabase.from('producao_historico').insert([{
          id: `HIST-VOLT-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          peca_id: conjuntoId,
          etapa_de: etapaAtual,
          etapa_para: destino,
          funcionario_id: null,
          funcionario_nome: 'Reversão manual (admin)',
          data_inicio: new Date().toISOString(),
          observacoes: `Voltou de ${etapaAtual} → ${destino} via botão Kanban (${qtd} un)`,
        }]);
      } catch (_) { /* histórico é opcional */ }

      toast.success(`${conjunto.conjunto || conjuntoId} voltou para ${destino.toUpperCase()}`);
    } catch (e) {
      console.error('[Kanban] Erro ao voltar etapa:', e);
      toast.error('Erro ao voltar etapa: ' + (e?.message || ''));
    } finally {
      try { await reloadPecas?.(); } catch (_) {}
      setVoltandoId(null);
    }
  };

  // ─── DESMEMBRAR peça com qty > 1 em N peças individuais (qty=1 cada) ─────
  // Cada unidade é destacada por uma RPC split_peca ATÔMICA (trava a linha,
  // valida a quantidade REAL do banco, copia todas as colunas e redistribui o
  // peso). A peça original permanece com 1 unidade. Falha no meio deixa o
  // banco consistente (nenhuma unidade some ou duplica).
  const [desmembrandoId, setDesmembrandoId] = useState(null);
  const desmembrarConjunto = async (conjuntoId) => {
    const conjunto = producaoFabrica.find(c => c.id === conjuntoId);
    if (!conjunto) return;
    const qtd = parseInt(conjunto.quantidade) || 1;
    if (qtd <= 1) {
      toast.error('Peça já tem quantidade=1');
      return;
    }
    if (!window.confirm(`Desmembrar ${conjunto.conjunto || conjuntoId} em ${qtd} peças individuais?\n\nIsso cria ${qtd} cards independentes no Kanban.`)) {
      return;
    }

    setDesmembrandoId(conjuntoId);
    const etapa = normalizarEtapa(etapaDbDe(conjuntoId, conjunto.status));
    let criadas = 0;
    try {
      for (let i = 1; i < qtd; i++) {
        await splitPeca(conjuntoId, 1, etapa);
        criadas++;
      }
      toast.success(`${qtd} peças individuais a partir de ${conjunto.conjunto || conjuntoId}`);
    } catch (e) {
      console.error('[Kanban] Erro ao desmembrar:', e);
      toast.error(`Erro ao desmembrar (${criadas} de ${qtd - 1} unidades destacadas): ${e?.message || ''}`);
    } finally {
      try { await reloadPecas?.(); } catch (_) {}
      setDesmembrandoId(null);
    }
  };

  // Confirmar quantidade parcial → abrir seleção de funcionário
  const handleConfirmarQtdParcial = () => {
    if (!conjuntoQtdPendente || !statusQtdDestino) return;
    const qtdTotal = parseInt(conjuntoQtdPendente.quantidade) || 1;
    const qtdParaMover = Math.max(1, Math.min(qtdMover, qtdTotal));
    // Armazenar info de split junto com o conjunto pendente
    setConjuntoPendente({ ...conjuntoQtdPendente, _qtdMover: qtdParaMover, _qtdTotal: qtdTotal });
    setStatusPendenteProd(statusQtdDestino);
    setModalQtdAberto(false);
    setModalFuncionarioProd(true);
  };

  // Helper para atualizar statusProducao conforme etapa
  const buildStatusProducao = (statusProducaoAtual, novoStatus) => {
    const agora = new Date().toISOString();
    const sp = { ...statusProducaoAtual };
    const ordemEtapas = ['fabricacao', 'solda', 'pintura', 'expedido'];
    const idx = ordemEtapas.indexOf(novoStatus);
    // Marcar todas as etapas até a nova como concluídas
    if (idx >= 1) { sp.fabricado = true; sp.dataFabricacao = sp.dataFabricacao || agora; }
    if (idx >= 2) { sp.soldado = true; sp.dataSolda = sp.dataSolda || agora; }
    if (idx >= 3) { sp.pintado = true; sp.dataPintura = sp.dataPintura || agora; sp.expedido = true; sp.dataExpedicao = sp.dataExpedicao || agora; }
    // Se voltando para status anterior, desmarcar etapas futuras
    if (idx < 3) { sp.expedido = false; sp.dataExpedicao = null; }
    if (idx < 2) { sp.pintado = false; sp.dataPintura = null; }
    if (idx < 1) { sp.soldado = false; sp.dataSolda = null; }
    if (idx < 0) { sp.fabricado = false; sp.dataFabricacao = null; }
    return sp;
  };

  // Executar movimentação após seleção de funcionário
  // Persistência ATÔMICA no banco:
  //   - parcial  → RPC split_peca (valida a qtd REAL do banco, 1 transação)
  //   - inteira  → RPC mover_etapa (via contexto; valida o fluxo; rollback)
  //   - edição manual (editor por quantidade, destino único) → distribuir_peca
  // Toast de sucesso e histórico SÓ quando o banco confirmou.
  const handleFuncionarioProducaoConfirm = async (funcionarioId, funcionarioNome) => {
    if (!conjuntoPendente || !statusPendenteProd) return;

    const conjuntoId = conjuntoPendente.id;
    const novoStatus = statusPendenteProd;
    const statusAnterior = conjuntoPendente.status || 'fabricacao';
    const etapaDb = etapaDbDe(conjuntoId, statusAnterior);
    const qtdTotal = conjuntoPendente._qtdTotal || (parseInt(conjuntoPendente.quantidade) || 1);
    const qtdMoverFinal = conjuntoPendente._qtdMover || qtdTotal;
    const isSplit = qtdMoverFinal < qtdTotal;
    const edicaoManual = !!conjuntoPendente._edicaoManual;
    const colDestino = COLUNAS_PRODUCAO.find(c => c.id === novoStatus);

    const limpar = () => {
      setConjuntoPendente(null);
      setStatusPendenteProd(null);
      setConjuntoQtdPendente(null);
      setStatusQtdDestino(null);
    };

    // Fechar modal
    setModalFuncionarioProd(false);

    if (isSplit) {
      // ===== SPLIT: mover parcial → RPC split_peca =====
      const origemVisual = normalizarEtapa(etapaDb) === 'aguardando' ? 'fabricacao' : etapaDb;
      const fluxo = novoStatus === origemVisual ? { ok: true } : validarTransicao(origemVisual, novoStatus, { obraId: conjuntoPendente.obraId });
      const chk = fluxo.ok ? validarSplit(qtdTotal, qtdMoverFinal, novoStatus, etapaDb) : fluxo;
      if (!chk.ok) { toast.error(chk.motivo); limpar(); return; }
      try {
        await splitPeca(conjuntoId, qtdMoverFinal, novoStatus, { funcionario: funcionarioId });
        console.log(`[Kanban] ✅ SPLIT: ${conjuntoPendente.conjunto} — ${qtdMoverFinal}un → ${novoStatus}`);
      } catch (err) {
        console.error('[Kanban] ❌ Erro ao salvar split no Supabase:', err);
        toast.error(`Erro ao salvar split parcial: ${err.message}`);
        try { await reloadPecas?.(); } catch (_) {}
        limpar();
        return;
      }
      try { await reloadPecas?.(); } catch (_) {}

      await registrarTransicao(
        conjuntoId,
        statusAnterior,
        novoStatus,
        funcionarioId,
        funcionarioNome,
        `Split: ${qtdMoverFinal}/${qtdTotal} unidades movidas de ${statusAnterior} para ${novoStatus}`
      );
      toast.success(`${conjuntoPendente.conjunto}: ${qtdMoverFinal} un → ${colDestino?.title || novoStatus} (${qtdTotal - qtdMoverFinal} un ficam em ${statusAnterior})`);
      limpar();
      return;
    }

    // ===== MOVER TUDO (sem split) =====
    const snapshot = producaoFabrica.find(c => c.id === conjuntoId);
    setProducaoFabrica(prev => prev.map(c => (c.id === conjuntoId
      ? { ...c, status: novoStatus, statusProducao: buildStatusProducao(c.statusProducao, novoStatus) }
      : c)));

    try {
      if (edicaoManual) {
        // Correção manual pelo editor de quantidades (pode saltar etapas)
        await distribuirPeca(conjuntoId, { [novoStatus]: qtdTotal }, { funcionario: funcionarioId });
        try { await reloadPecas?.(); } catch (_) {}
      } else {
        // Fluxo normal: 1 etapa por vez ('aguardando' exibido em Fabricação
        // passa por fabricação antes de ir a Solda).
        const passos = passosAte(etapaDb, novoStatus);
        let atual = etapaDb;
        for (const passo of passos) {
          const chk = validarTransicao(atual, passo, { obraId: conjuntoPendente.obraId });
          if (!chk.ok) throw new Error(chk.motivo);
          atual = passo;
        }
        atual = etapaDb;
        for (const passo of passos) {
          await moverPecaEtapaContext(conjuntoId, passo, funcionarioId, { silencioso: true, etapaAtual: atual });
          atual = passo;
        }
      }
      console.log(`[Kanban] ✅ Peça ${conjuntoId} → ${novoStatus} (${funcionarioNome}) salva no Supabase`);
    } catch (err) {
      console.error('[Kanban] ❌ Erro ao persistir no Supabase:', err);
      // Rollback do otimista local
      if (snapshot) setProducaoFabrica(prev => prev.map(c => (c.id === conjuntoId ? snapshot : c)));
      toast.error(`Não foi possível mover: ${err.message}`);
      try { await reloadPecas?.(); } catch (_) {}
      limpar();
      return;
    }

    await registrarTransicao(
      conjuntoId,
      statusAnterior,
      novoStatus,
      funcionarioId,
      funcionarioNome,
      `Movido de ${statusAnterior} para ${novoStatus} (${qtdTotal} un)`
    );

    toast.success(`${conjuntoPendente.conjunto || conjuntoId} → ${colDestino?.title || novoStatus} (${funcionarioNome})`);
    limpar();
  };


  // ============================================================
  // EDIÇÃO POR UNIDADE - Para peças com quantidade > 1
  // ============================================================

  // Abre o modal de edição por unidade — agora com interface de QUANTIDADE por etapa
  const handleAbrirEdicaoUnidades = (conjunto) => {
    const qtd = parseInt(conjunto.quantidade) || 1;
    if (qtd <= 1) {
      // Para peça com qty=1, abrir diretamente o seletor de status
      setConjuntoQtdPendente(conjunto);
      setStatusQtdDestino(null); // será definido pelos botões
      setModalEdicaoAberto(true);
      setModalAberto(false);
      return;
    }
    // Para peças com qty > 1, abrir modal de edição por quantidade
    setConjuntoQtdPendente(conjunto);

    // Calcular distribuição atual por etapa
    const unidadesExistentes = conjunto.unidadesStatus || [];
    const ordemEtapas = ['aguardando', 'fabricacao', 'solda', 'pintura', 'expedido'];
    const distribuicao = {};
    ordemEtapas.forEach(e => { distribuicao[e] = 0; });
    if (unidadesExistentes.length > 0) {
      unidadesExistentes.forEach(u => {
        distribuicao[u.status] = (distribuicao[u.status] || 0) + 1;
      });
    } else {
      distribuicao[conjunto.status] = qtd;
    }
    setUnidadesEdicao(distribuicao);
    setModalEdicaoAberto(true);
    setModalAberto(false);
  };

  // Salva a edição por quantidade — faz split real se necessário
  const handleSalvarEdicaoUnidades = async () => {
    if (!conjuntoQtdPendente) return;
    const conjunto = conjuntoQtdPendente;
    const qtdTotal = parseInt(conjunto.quantidade) || 1;
    const ordemEtapas = ['aguardando', 'fabricacao', 'solda', 'pintura', 'expedido'];
    const distribuicao = unidadesEdicao;
    // Unidades saindo de 'aguardando' = início de fabricação: exige corte liberado
    if (conjunto.status === 'aguardando' && (distribuicao.aguardando || 0) < qtdTotal) {
      const info = infoMarca({ obraId: conjunto.obraId, marca: conjunto.marca || conjunto.conjunto });
      const chk = podeIniciarFabricacao(info, qtdTotal - (distribuicao.aguardando || 0));
      if (!chk.ok && !window.confirm(`${conjunto.conjunto}: ${chk.aviso}\n\nAs posições pendentes serão cortadas e baixadas do estoque AUTOMATICAMENTE.\n\nSalvar?`)) return;
    }

    // Verificar que soma bate
    const somaQtd = ordemEtapas.reduce((s, e) => s + (distribuicao[e] || 0), 0);
    if (somaQtd !== qtdTotal) {
      toast.error(`A soma (${somaQtd}) deve ser igual ao total (${qtdTotal})`);
      return;
    }

    // Identificar quais etapas têm quantidade
    const etapasComQtd = ordemEtapas.filter(e => (distribuicao[e] || 0) > 0);
    if (etapasComQtd.length === 0) return;

    // Se só uma etapa, mover tudo para lá
    if (etapasComQtd.length === 1) {
      const etapaDestino = etapasComQtd[0];
      if (etapaDestino === conjunto.status) {
        toast('Nenhuma alteração detectada.');
        setModalEdicaoAberto(false);
        return;
      }
      // Mover tudo — correção manual pelo editor (pode saltar etapas):
      // RPC distribuir_peca (confere a quantidade REAL do banco, 1 transação).
      // Antes abria um seletor de funcionário que não é mais renderizado
      // (o clique não fazia nada).
      setModalEdicaoAberto(false);
      try {
        await distribuirPeca(conjunto.id, { [etapaDestino]: qtdTotal });
      } catch (err) {
        console.error('[Kanban] ❌ Erro na edição (destino único):', err);
        toast.error(`Erro ao salvar edição: ${err.message}`);
        try { await reloadPecas?.(); } catch (_) {}
        return;
      }
      try { await reloadPecas?.(); } catch (_) {}
      await registrarTransicao(conjunto.id, conjunto.status, etapaDestino, null, null,
        `Edição por quantidade: ${qtdTotal}×${etapaDestino}`);
      const col = COLUNAS_PRODUCAO.find(c => c.id === etapaDestino);
      toast.success(`${conjunto.conjunto || conjunto.id} → ${col?.title || etapaDestino}`);
      setConjuntoQtdPendente(null);
      return;
    }

    // Múltiplas etapas → RPC distribuir_peca: a etapa mais atrasada fica na
    // linha original e as demais viram splits, TUDO numa transação (o banco
    // confere que a soma bate com a quantidade REAL). Antes: update da original
    // + createMany sem id → PK duplicada → unidades sumiam.
    try {
      await distribuirPeca(conjunto.id, Object.fromEntries(etapasComQtd.map(e => [e, distribuicao[e]])));
      console.log(`[Kanban] ✅ SPLIT múltiplo: ${conjunto.conjunto} — ${etapasComQtd.map(e => `${distribuicao[e]}×${e}`).join(', ')}`);
      toast.success(`${conjunto.conjunto}: ${etapasComQtd.map(e => `${distribuicao[e]} un → ${e}`).join(', ')}`);
    } catch (err) {
      console.error('[Kanban] ❌ Erro split múltiplo:', err);
      toast.error(`Erro ao salvar edição de quantidades: ${err.message}`);
      try { await reloadPecas?.(); } catch (_) {}
      return;
    }
    try { await reloadPecas?.(); } catch (_) {}

    // Registrar no histórico
    await registrarTransicao(
      conjunto.id,
      conjunto.status,
      etapasComQtd.join('+'),
      null,
      null,
      `Edição por quantidade: ${etapasComQtd.map(e => `${distribuicao[e]}×${e}`).join(', ')}`
    );

    setModalEdicaoAberto(false);
    setConjuntoQtdPendente(null);
  };

  // Agrupar conjuntos por coluna
  const conjuntosPorColuna = useMemo(() => {
    const conjuntosFiltrados = producaoFabrica.filter(c => {
      if (!matchObraFiltroFn(c)) return false;
      if (prioridadeFiltro !== 'todas' && c.prioridade !== prioridadeFiltro) return false;
      if (tipoFiltro !== 'todos' && c.tipo !== tipoFiltro) return false;
      if (busca) {
        const termoBusca = busca.toLowerCase();
        if (!c.conjunto.toLowerCase().includes(termoBusca) &&
            !c.tipo.toLowerCase().includes(termoBusca) &&
            !c.descricao.toLowerCase().includes(termoBusca)) {
          return false;
        }
      }
      return true;
    });

    const agrupado = {};
    COLUNAS_PRODUCAO.forEach(col => {
      agrupado[col.id] = conjuntosFiltrados.filter(c => c.status === col.id);
    });
    return agrupado;
  }, [producaoFabrica, matchObraFiltroFn, prioridadeFiltro, tipoFiltro, busca]);

  // KPIs
  const kpis = useMemo(() => {
    const conjuntosFiltrados = producaoFabrica.filter(c => {
      if (!matchObraFiltroFn(c)) return false;
      return true;
    });

    const totalConjuntos = conjuntosFiltrados.length;
    const totalPecas = conjuntosFiltrados.reduce((sum, c) => sum + c.pecas * c.quantidade, 0);
    const expedidos = conjuntosFiltrados.filter(c => c.status === 'expedido').length;
    const altaPrioridade = conjuntosFiltrados.filter(c => c.prioridade === 'alta').length;

    // Peso por status (só das peças no kanban ativo)
    const pesoFabricacao = conjuntosFiltrados.filter(c => c.status === 'fabricacao').reduce((sum, c) => sum + c.pesoTotal, 0);
    const pesoSolda = conjuntosFiltrados.filter(c => c.status === 'solda').reduce((sum, c) => sum + c.pesoTotal, 0);
    const pesoPintura = conjuntosFiltrados.filter(c => c.status === 'pintura').reduce((sum, c) => sum + c.pesoTotal, 0);
    const pesoExpedido = conjuntosFiltrados.filter(c => c.status === 'expedido').reduce((sum, c) => sum + c.pesoTotal, 0);

    // Contagem por status (nº de cards/conjuntos)
    const qtdFabricacao = conjuntosFiltrados.filter(c => c.status === 'fabricacao').length;
    const qtdSolda = conjuntosFiltrados.filter(c => c.status === 'solda').length;
    const qtdPintura = conjuntosFiltrados.filter(c => c.status === 'pintura').length;

    // ----- Quantidade de PEÇAS (unidades) por etapa = sum(c.quantidade) -----
    const sumQty = (arr) => arr.reduce((s, c) => s + (parseInt(c.quantidade) || 1), 0);
    const pcsFabricacao = sumQty(conjuntosFiltrados.filter(c => c.status === 'fabricacao'));
    const pcsSolda      = sumQty(conjuntosFiltrados.filter(c => c.status === 'solda'));
    const pcsPintura    = sumQty(conjuntosFiltrados.filter(c => c.status === 'pintura'));
    const pcsExpedido   = sumQty(conjuntosFiltrados.filter(c => c.status === 'expedido'));
    const pcsAguardando = sumQty(conjuntosFiltrados.filter(c => c.status === 'aguardando'));
    const pcsTotalKanban = pcsAguardando + pcsFabricacao + pcsSolda + pcsPintura + pcsExpedido;

    // Peso alta prioridade
    const pesoAltaPrioridade = conjuntosFiltrados
      .filter(c => c.prioridade === 'alta')
      .reduce((sum, c) => sum + c.pesoTotal, 0);

    // Peças enviadas/entregues/montagem — excluídas do kanban mas contam para peso total da obra
    const ETAPAS_ENVIADAS = ['enviado', 'entregue', 'montagem'];
    const pecasEnviadasSupabase = (pecasSupabase || []).filter(p => ETAPAS_ENVIADAS.includes(p.etapa));
    const conjuntosEnviados = pecasEnviadasSupabase.length; // nº de conjuntos distintos
    const qtdEnviadas = pecasEnviadasSupabase.reduce((sum, p) => sum + (p.quantidade || 1), 0); // total de peças
    const pesoEnviadas = pecasEnviadasSupabase.reduce((sum, p) => sum + (p.pesoTotal || p.peso || 0), 0);

    // Peso total REAL da obra = kanban ativo + enviadas
    const pesoKanban = conjuntosFiltrados.reduce((sum, c) => sum + c.pesoTotal, 0);
    const pesoPecas = pesoKanban + pesoEnviadas;

    // Peso CADASTRADO da obra (do registro em obras) — usado como referência se maior que peso de peças
    let pesoCadastroObra = 0;
    if (Array.isArray(obras) && obras.length > 0) {
      // Obra / grupo: soma do cadastro das obras do escopo · Geral: todas as obras
      pesoCadastroObra = obras
        .filter(o => !obraIdsEscopo || obraIdsEscopo.includes(o.id))
        .reduce((s, o) => s + (parseFloat(o.pesoTotal || o.peso_total) || 0), 0);
    }

    // Usa o MAIOR: cadastro da obra (planejado) OU soma real das peças (produzido)
    const pesoTotal = Math.max(pesoCadastroObra, pesoPecas);

    // Valor de medição
    const valorFabricacao = pesoFabricacao * 2.50;
    const valorSolda = pesoSolda * 3.00;
    const valorPintura = pesoPintura * 1.80;
    const valorTotal = valorFabricacao + valorSolda + valorPintura;

    const progressoGeral = pesoTotal > 0 ? Math.round(((pesoExpedido + pesoEnviadas) / pesoTotal) * 100) : 0;

    return {
      totalConjuntos,
      totalPecas,
      pesoTotal,
      expedidos,
      altaPrioridade,
      pesoFabricacao,
      pesoSolda,
      pesoPintura,
      pesoExpedido,
      valorTotal,
      progressoGeral,
      // Contagens por status (cards/conjuntos)
      qtdFabricacao,
      qtdSolda,
      qtdPintura,
      // Quantidade de PEÇAS (unidades) por etapa
      pcsFabricacao,
      pcsSolda,
      pcsPintura,
      pcsExpedido,
      pcsTotalKanban,
      // Alta prioridade peso
      pesoAltaPrioridade,
      // Enviadas
      conjuntosEnviados,
      qtdEnviadas,
      pesoEnviadas,
    };
  }, [producaoFabrica, matchObraFiltroFn, pecasSupabase, obras, obraIdsEscopo]);

  // Dados para gráfico
  const dadosGrafico = COLUNAS_PRODUCAO.map((col, idx) => {
    const conjuntosColuna = conjuntosPorColuna[col.id] || [];
    return {
      name: col.title.replace(/[^\w\s]/g, '').trim(),
      quantidade: conjuntosColuna.length,
      peso: conjuntosColuna.reduce((sum, c) => sum + c.pesoTotal, 0),
      fill: col.cor
    };
  });

  // Lista de peças enviadas/entregues para a coluna Enviadas do kanban
  const pecasEnviadasColuna = useMemo(() => {
    const ETAPAS_ENVIADAS = ['enviado', 'entregue', 'montagem'];
    return (pecasSupabase || [])
      .filter(p => ETAPAS_ENVIADAS.includes(p.etapa))
      .filter(p => matchObraFiltroFn(p))
      .map(p => ({
        id: p.id,
        conjunto: p.marca || p.nome || '',
        tipo: p.tipo || '',
        descricao: `${p.tipo || ''} - ${p.perfil || p.material || ''}`,
        pecas: 1,
        quantidade: p.quantidade || 1,
        pesoTotal: p.pesoTotal || p.peso || 0,
        pesoUnitario: p.quantidade > 0 ? (p.pesoTotal || p.peso || 0) / (p.quantidade || 1) : 0,
        material: p.material || p.perfil || '',
        prioridade: p.prioridade || 'normal',
        status: 'enviado',
        etapa: p.etapa,
        obraId: p.obraId || '',
        obraNome: p.obraNome || '',
        dataExpedicao: p.dataFimReal || p.updatedAt || null,
      }));
  }, [pecasSupabase, matchObraFiltroFn]);

  // Obter tipos únicos para filtro
  const tiposUnicos = useMemo(() => {
    const tipos = new Set(producaoFabrica.map(c => c.tipo));
    return Array.from(tipos);
  }, [producaoFabrica]);

  // Lista filtrada para modo Lista
  const listaFiltrada = useMemo(() => {
    let conjuntosFiltrados = producaoFabrica.filter(c => {
      if (!matchObraFiltroFn(c)) return false;
      if (prioridadeFiltro !== 'todas' && c.prioridade !== prioridadeFiltro) return false;
      if (tipoFiltro !== 'todos' && c.tipo !== tipoFiltro) return false;
      if (busca) {
        const termoBusca = busca.toLowerCase();
        if (!c.conjunto.toLowerCase().includes(termoBusca) &&
            !c.tipo.toLowerCase().includes(termoBusca) &&
            !c.descricao.toLowerCase().includes(termoBusca)) {
          return false;
        }
      }
      return true;
    });

    conjuntosFiltrados.sort((a, b) => {
      let valA = a[ordenacao.campo];
      let valB = b[ordenacao.campo];

      if (typeof valA === 'number' && typeof valB === 'number') {
        return ordenacao.direcao === 'asc' ? valA - valB : valB - valA;
      }

      valA = String(valA || '').toLowerCase();
      valB = String(valB || '').toLowerCase();
      if (valA < valB) return ordenacao.direcao === 'asc' ? -1 : 1;
      if (valA > valB) return ordenacao.direcao === 'asc' ? 1 : -1;
      return 0;
    });

    return conjuntosFiltrados;
  }, [producaoFabrica, matchObraFiltroFn, prioridadeFiltro, tipoFiltro, busca, ordenacao]);

  // Paginação
  const totalPaginas = Math.ceil(listaFiltrada.length / itensPorPagina);
  const indiceInicio = (paginaAtual - 1) * itensPorPagina;
  const indiceFim = indiceInicio + itensPorPagina;
  const itensPaginados = listaFiltrada.slice(indiceInicio, indiceFim);

  const ordenarPor = (campo) => {
    setOrdenacao(prev => ({
      campo,
      direcao: prev.campo === campo && prev.direcao === 'asc' ? 'desc' : 'asc'
    }));
    setPaginaAtual(1);
  };

  useEffect(() => {
    setPaginaAtual(1);
  }, [busca, escopoObra, prioridadeFiltro, tipoFiltro]);

  // Cor da prioridade
  const corPrioridade = (p) => {
    if (p === 'alta') return 'bg-red-500/20 text-red-400 border-red-500/30';
    if (p === 'normal') return 'bg-blue-500/20 text-blue-400 border-blue-500/30';
    return 'bg-slate-500/20 text-slate-400 border-slate-500/30';
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white flex items-center gap-3">
            <Package className="h-7 w-7 text-blue-500" />
            Kanban Produção
          </h1>
          <p className="text-slate-400 mt-1">Base de dados de produção independente • Controle por conjuntos</p>
        </div>
        <div className="flex flex-wrap gap-3">
          {/* Rastrear peça: marca → corte, fabricação, solda, pintura, carga, entrega, montagem */}
          <form
            className="relative"
            onSubmit={(e) => { e.preventDefault(); abrirRastreio(); }}
          >
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input
              value={termoRastreio}
              onChange={(e) => setTermoRastreio(e.target.value)}
              placeholder="Rastrear peça (ex.: TS55A)"
              aria-label="Rastrear peça pela marca"
              className="h-10 w-56 rounded-md border border-sky-700/60 bg-slate-900 pl-9 pr-3 text-sm text-white outline-none placeholder:text-slate-500 focus:border-sky-500"
            />
          </form>
          <Button
            onClick={() => {
              const columns = [
                { header: 'Conjunto', key: 'conjunto' },
                { header: 'Descrição', key: 'descricao' },
                { header: 'Quantidade', key: 'quantidade' },
                { header: 'Comprimento un. (mm)', key: 'comprimento' },
                { header: 'Comprimento total (m)', key: 'comprimentoTotalM' },
                { header: 'Peso Unitário (kg)', key: 'pesoUnitario' },
                { header: 'Peso Total (kg)', key: 'pesoTotal' },
                { header: 'Valor Unit. (R$)', key: 'valorUnitario' },
                { header: 'Valor Total (R$)', key: 'valorTotal' },
                { header: 'Status', key: 'status' },
                { header: 'Prioridade', key: 'prioridade' },
                { header: 'Obra', key: 'obraNome' }
              ];
              const timestamp = hojeLocalISO();
              exportToExcel(producaoFabrica, columns, `producao-integrada-${timestamp}`);
              toast.success('Produção exportada para Excel com sucesso!');
            }}
            variant="outline"
            className="border-slate-700 text-slate-300 hover:bg-slate-800"
          >
            <Download className="h-4 w-4 mr-2" />
            Exportar
          </Button>
          <Button
            variant="outline"
            className="border-cyan-700/60 text-cyan-300 hover:bg-cyan-900/20"
            title="Importar o comprimento das peças (marcas) por planilha: Marca + Comprimento"
            onClick={() => {
              if (!obraAtual) { toast.error('Selecione UMA obra no seletor do topo para importar comprimentos.'); return; }
              setImportComprAberto(true);
            }}
          >
            <Ruler className="h-4 w-4 mr-2" />
            Importar comprimentos
          </Button>
          <Button
            variant="outline"
            className="border-violet-700/60 text-violet-300 hover:bg-violet-900/20"
            title="Importar a composição das marcas por planilha: Marca × Posição × Qtd por unidade"
            onClick={() => {
              if (!obraAtual) { toast.error('Selecione UMA obra no seletor do topo para importar a composição.'); return; }
              setImportCompAberto(true);
            }}
          >
            <LayersIcon className="h-4 w-4 mr-2" />
            Importar composição
          </Button>
          <Button
            variant="outline"
            className="border-purple-700/50 text-purple-300 hover:bg-purple-900/20"
            onClick={() => {
              setPecasLancamento(producaoFabrica);
              setEtapaLancamento('fabricacao');
              setModalLancamento(true);
            }}
          >
            <UserCheck className="h-4 w-4 mr-2" />
            Lançar Produção
          </Button>
          <Button
            className="bg-blue-600 hover:bg-blue-700"
            onClick={() => {
              setModalNovaOrdem(true);
              setEtapaModal(1);
            }}
          >
            <Plus className="h-4 w-4 mr-2" />
            Nova Ordem de Produção
          </Button>
        </div>
      </div>

      <ImportarComprimentosDialog
        open={importComprAberto}
        onOpenChange={setImportComprAberto}
        obra={(obras || []).find((o) => o.id === obraAtual) || null}
        pecasObra={(pecasSupabase || []).filter((p) => (p.obraId || p.obra_id) === obraAtual)}
        onImportado={() => reloadPecas?.()}
      />

      <ImportarComposicaoDialog
        open={importCompAberto}
        onOpenChange={setImportCompAberto}
        obra={(obras || []).find((o) => o.id === obraAtual) || null}
        pecasObra={(pecasSupabase || []).filter((p) => (p.obraId || p.obra_id) === obraAtual)}
        cortes={(fluxoObra.cortes || []).filter((c) => c.obra_id === obraAtual)}
        composicaoAtual={(fluxoObra.composicao || []).filter((c) => c.obra_id === obraAtual)}
        onImportado={() => fluxoObra.recarregar?.()}
      />

      {/* Relatório de Produção (card + PDF completo) */}
      <RelatorioProducaoCard
        pecas={pecasSupabase || []}
        obra={(obras || []).find(o => o.id === obraAtual) || null}
        estoque={(estoqueGlobal || []).filter(e => !idsEstoqueEscopo || idsEstoqueEscopo.includes(e.obraId || e.obra_id))}
      />

      {/* Ordem de Produção Atual */}
      {ordemProducaoAtual && (
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-gradient-to-r from-blue-500/10 to-purple-500/10 border border-blue-500/30 rounded-xl p-4"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-4">
              <div className="p-3 bg-blue-500/20 rounded-lg">
                <Database className="h-6 w-6 text-blue-400" />
              </div>
              <div>
                <h3 className="text-white font-bold flex items-center gap-2">
                  Ordem de Produção: {ordemProducaoAtual.numero}
                  <span className="px-2 py-0.5 bg-emerald-500/20 text-emerald-400 text-xs rounded-full">
                    EM PRODUÇÃO
                  </span>
                </h3>
                <p className="text-slate-400 text-sm">
                  {ordemProducaoAtual.obra?.nome} • {ordemProducaoAtual.totalConjuntos} conjuntos • {formatPeso(ordemProducaoAtual.pesoTotal)}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-6">
              <div className="text-right">
                <p className="text-slate-400 text-xs">Progresso</p>
                <p className="text-2xl font-bold text-blue-400">{kpis.progressoGeral}%</p>
              </div>
              <div className="w-32 h-3 bg-slate-700 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-blue-500 to-emerald-500 rounded-full transition-all"
                  style={{ width: `${kpis.progressoGeral}%` }}
                />
              </div>
            </div>
          </div>
        </motion.div>
      )}

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
        {[
          {
            label: 'Total Peças',
            value: (kpis.pcsTotalKanban + kpis.qtdEnviadas).toLocaleString('pt-BR'),
            icon: Package,
            cor: 'blue',
            sub: `${kpis.totalConjuntos.toLocaleString('pt-BR')} conjuntos`,
          },
          {
            label: 'Peso Total Obra',
            value: formatPeso(kpis.pesoTotal),
            icon: Layers,
            cor: 'purple',
            sub: `${kpis.progressoGeral}% concluído`,
          },
          {
            label: 'Em Fabricação',
            value: `${kpis.pcsFabricacao.toLocaleString('pt-BR')} pcs`,
            icon: Wrench,
            cor: 'blue',
            sub: formatPeso(kpis.pesoFabricacao),
          },
          {
            label: 'Expedido',
            value: `${kpis.pcsExpedido.toLocaleString('pt-BR')} pcs`,
            icon: Truck,
            cor: 'emerald',
            sub: formatPeso(kpis.pesoExpedido),
          },
          {
            label: 'Peças Enviadas',
            value: `${kpis.qtdEnviadas.toLocaleString('pt-BR')} pcs`,
            icon: CheckCircle2,
            cor: 'cyan',
            sub: `${formatPeso(kpis.pesoEnviadas)} · ${Math.round(kpis.pesoTotal > 0 ? (kpis.pesoEnviadas / kpis.pesoTotal) * 100 : 0)}% da obra`,
          },
          {
            label: 'Alta Prioridade',
            value: kpis.altaPrioridade,
            icon: AlertTriangle,
            cor: 'red',
            sub: formatPeso(kpis.pesoAltaPrioridade),
          },
        ].map((kpi, idx) => (
          <motion.div
            key={idx}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: idx * 0.05 }}
            className="bg-slate-800/50 border border-slate-700 rounded-xl p-4"
          >
            <div className="flex items-center justify-between">
              <div>
                <p className="text-slate-400 text-xs">{kpi.label}</p>
                <p className="text-xl font-bold text-white mt-1">{kpi.value}</p>
                {kpi.sub && (
                  <p className="text-xs text-slate-500 mt-0.5">{kpi.sub}</p>
                )}
              </div>
              <div className={cn(
                "p-2 rounded-lg",
                kpi.cor === 'blue' && "bg-blue-500/20 text-blue-400",
                kpi.cor === 'purple' && "bg-purple-500/20 text-purple-400",
                kpi.cor === 'emerald' && "bg-emerald-500/20 text-emerald-400",
                kpi.cor === 'cyan' && "bg-cyan-500/20 text-cyan-400",
                kpi.cor === 'red' && "bg-red-500/20 text-red-400",
              )}>
                <kpi.icon className="h-5 w-5" />
              </div>
            </div>
          </motion.div>
        ))}
      </div>

      {/* Fluxo Visual */}
      <div className="bg-slate-800/30 border border-slate-700 rounded-xl p-4">
        <div className="flex items-center justify-center gap-3 text-sm flex-wrap">
          {COLUNAS_PRODUCAO.map((col, idx) => {
            const ColIcon = col.icon;
            const conjuntosCol = conjuntosPorColuna[col.id] || [];
            const pcsCol = conjuntosCol.reduce((sum, c) => sum + (parseInt(c.quantidade) || 1), 0);
            const pesoCol = conjuntosCol.reduce((sum, c) => sum + c.pesoTotal, 0);
            return (
              <React.Fragment key={col.id}>
                <div
                  className="flex items-center gap-2 px-4 py-2.5 rounded-lg border"
                  style={{ backgroundColor: `${col.cor}20`, borderColor: `${col.cor}50` }}
                >
                  <ColIcon className="h-4 w-4" style={{ color: col.cor }} />
                  <div>
                    <span className="font-semibold text-white text-sm">{col.title.split(' ').slice(1).join(' ')}</span>
                    <p className="text-xs font-bold" style={{ color: col.cor }}>{pcsCol.toLocaleString('pt-BR')} pcs</p>
                    <p className="text-xs text-slate-500">{formatPeso(pesoCol)}</p>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-slate-600 shrink-0" />
              </React.Fragment>
            );
          })}
          {/* Nó Enviadas */}
          <div className="flex items-center gap-2 px-4 py-2.5 rounded-lg border border-teal-500/50 bg-teal-500/10">
            <CheckCircle2 className="h-4 w-4 text-teal-400" />
            <div>
              <span className="font-semibold text-white text-sm">Enviadas</span>
              <p className="text-xs font-bold text-teal-400">{kpis.qtdEnviadas.toLocaleString('pt-BR')} pcs</p>
              <p className="text-xs text-slate-500">{formatPeso(kpis.pesoEnviadas)} · {kpis.pesoTotal > 0 ? Math.round((kpis.pesoEnviadas / kpis.pesoTotal) * 100) : 0}% da obra</p>
            </div>
          </div>
        </div>
      </div>

      {/* Filtros */}
      <div className="flex flex-col lg:flex-row gap-4">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
          <Input
            placeholder="Buscar por conjunto, tipo ou descrição..."
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            className="pl-10 bg-slate-800/50 border-slate-700 text-white"
          />
        </div>
        {/* Escopo de obra — definido pelo seletor do topo (somente leitura) */}
        <div
          className="flex items-center gap-2 px-3 py-2 bg-slate-800/30 border border-slate-700/60 rounded-lg text-xs text-slate-400 max-w-xs"
          title="Altere a obra no seletor do topo"
        >
          <Building2 className="h-4 w-4 text-slate-500 shrink-0" />
          <span className="truncate">
            Escopo: <span className={grupoDoEscopo(escopoObra) ? 'text-purple-300' : 'text-slate-200'}>{rotuloEscopo(escopoObra, obras)}</span>
          </span>
        </div>
        <Select.Root value={tipoFiltro} onValueChange={setTipoFiltro}>
          <Select.Trigger className="flex items-center justify-between w-40 px-3 py-2 bg-slate-800/50 border border-slate-700 rounded-lg text-sm text-white">
            <Select.Value placeholder="Tipo" />
            <ChevronDown className="h-4 w-4 text-slate-400" />
          </Select.Trigger>
          <Select.Portal>
            <Select.Content className="bg-slate-800 border border-slate-700 rounded-lg shadow-xl z-50">
              <Select.Viewport className="p-1">
                <Select.Item value="todos" className="px-3 py-2 text-sm text-white hover:bg-slate-700 rounded cursor-pointer outline-none">
                  <Select.ItemText>Todos</Select.ItemText>
                </Select.Item>
                {tiposUnicos.map(tipo => (
                  <Select.Item key={tipo} value={tipo} className="px-3 py-2 text-sm text-white hover:bg-slate-700 rounded cursor-pointer outline-none">
                    <Select.ItemText>{tipo}</Select.ItemText>
                  </Select.Item>
                ))}
              </Select.Viewport>
            </Select.Content>
          </Select.Portal>
        </Select.Root>
        <Select.Root value={prioridadeFiltro} onValueChange={setPrioridadeFiltro}>
          <Select.Trigger className="flex items-center justify-between w-40 px-3 py-2 bg-slate-800/50 border border-slate-700 rounded-lg text-sm text-white">
            <Select.Value placeholder="Prioridade" />
            <ChevronDown className="h-4 w-4 text-slate-400" />
          </Select.Trigger>
          <Select.Portal>
            <Select.Content className="bg-slate-800 border border-slate-700 rounded-lg shadow-xl z-50">
              <Select.Viewport className="p-1">
                <Select.Item value="todas" className="px-3 py-2 text-sm text-white hover:bg-slate-700 rounded cursor-pointer outline-none">
                  <Select.ItemText>Todas</Select.ItemText>
                </Select.Item>
                <Select.Item value="alta" className="px-3 py-2 text-sm text-white hover:bg-slate-700 rounded cursor-pointer outline-none">
                  <Select.ItemText>🔴 Alta</Select.ItemText>
                </Select.Item>
                <Select.Item value="normal" className="px-3 py-2 text-sm text-white hover:bg-slate-700 rounded cursor-pointer outline-none">
                  <Select.ItemText>🔵 Normal</Select.ItemText>
                </Select.Item>
                <Select.Item value="baixa" className="px-3 py-2 text-sm text-white hover:bg-slate-700 rounded cursor-pointer outline-none">
                  <Select.ItemText>⚪ Baixa</Select.ItemText>
                </Select.Item>
              </Select.Viewport>
            </Select.Content>
          </Select.Portal>
        </Select.Root>

        {/* Toggle Kanban/Lista */}
        <div className="flex items-center gap-1 bg-slate-800/50 border border-slate-700 rounded-lg p-1">
          <Button
            variant="ghost"
            size="sm"
            className={cn(
              "flex items-center gap-2 px-3 py-1.5 rounded-md transition-all",
              modoVisualizacao === 'kanban'
                ? "bg-blue-500/20 text-blue-400"
                : "text-slate-400 hover:text-white"
            )}
            onClick={() => setModoVisualizacao('kanban')}
          >
            <LayoutGrid className="h-4 w-4" />
            Kanban
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className={cn(
              "flex items-center gap-2 px-3 py-1.5 rounded-md transition-all",
              modoVisualizacao === 'lista'
                ? "bg-blue-500/20 text-blue-400"
                : "text-slate-400 hover:text-white"
            )}
            onClick={() => setModoVisualizacao('lista')}
          >
            <Table2 className="h-4 w-4" />
            Lista
          </Button>
          {temBlocos && (
            <Button
              variant="ghost"
              size="sm"
              className={cn(
                "flex items-center gap-2 px-3 py-1.5 rounded-md transition-all",
                modoVisualizacao === 'blocos'
                  ? "bg-cyan-500/20 text-cyan-300"
                  : "text-slate-400 hover:text-white"
              )}
              onClick={() => setModoVisualizacao('blocos')}
              title="Fabricação dividida por bloco da obra (sub-abas por bloco)"
            >
              <LayersIcon className="h-4 w-4" />
              Blocos
            </Button>
          )}
        </div>
      </div>

      {/* Mensagem se não há conjuntos ativos NEM enviados */}
      {producaoFabrica.length === 0 && pecasEnviadasColuna.length === 0 && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="bg-slate-800/30 border border-dashed border-slate-600 rounded-xl p-12 text-center"
        >
          <div className="p-4 bg-slate-800 rounded-full w-fit mx-auto mb-4">
            <Layers className="h-12 w-12 text-slate-500" />
          </div>
          <h3 className="text-white font-semibold text-lg mb-2">Nenhuma ordem de produção ativa</h3>
          <p className="text-slate-400 mb-6">
            Clique em "Nova Ordem de Produção" para importar uma lista de conjuntos e iniciar a fabricação.
          </p>
          <Button
            className="bg-blue-600 hover:bg-blue-700"
            onClick={() => {
              setModalNovaOrdem(true);
              setEtapaModal(1);
            }}
          >
            <Plus className="h-4 w-4 mr-2" />
            Nova Ordem de Produção
          </Button>
        </motion.div>
      )}

      {/* Fluxo integrado: necessário → estoque → corte → marcas → produção */}
      {(pecasSupabase || []).length > 0 && (
        <FluxoObraPainel abastecimento={fluxoObra.abastecimento} liberacao={fluxoObra.liberacao}
          pecas={pecasSupabase} compacto={!obraAtual} semComposicaoTabela={fluxoObra.semTabela} />
      )}

      {/* Kanban Board — renderiza se houver produção ativa OU peças enviadas */}
      {(producaoFabrica.length > 0 || pecasEnviadasColuna.length > 0) && modoVisualizacao === 'kanban' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6 gap-4">
          {COLUNAS_PRODUCAO.filter((c) => !(pinturaExternaEscopo && c.id === 'pintura')).map((coluna, colIdx) => {
            const ColunaIcon = coluna.icon;
            const conjuntosColuna = conjuntosPorColuna[coluna.id] || [];
            const qtdColuna = conjuntosColuna.length; // nº de conjuntos (cards)
            const pcsColuna = conjuntosColuna.reduce((sum, c) => sum + (parseInt(c.quantidade) || 1), 0); // nº de peças (unidades)
            const pesoColuna = conjuntosColuna.reduce((sum, c) => sum + c.pesoTotal, 0);
            const valorColuna = pesoColuna * coluna.valorKg;

            return (
              <div
                key={coluna.id}
                className="bg-slate-800/30 border border-slate-700 rounded-xl overflow-hidden"
              >
                {/* Header da Coluna — modelo KPI */}
                <div
                  className="p-4 border-b"
                  style={{ borderColor: `${coluna.cor}50`, backgroundColor: `${coluna.cor}10` }}
                >
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                      <ColunaIcon className="h-4 w-4" style={{ color: coluna.cor }} />
                      <div>
                        <h3 className="text-white font-semibold text-sm">{coluna.title}</h3>
                        <p className="text-slate-500 text-xs">{coluna.subtitle}</p>
                        {coluna.id === 'solda' && pinturaExternaEscopo && (
                          <p className="text-amber-400 text-[10px] mt-0.5" title="Pintura terceirizada: as peças saem da Solda direto para Expedido">
                            Próxima: Expedido (pintura terceirizada)
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                  {/* Mini KPIs da coluna */}
                  <div className="grid grid-cols-2 gap-2">
                    <div
                      className="rounded-lg px-2.5 py-2"
                      style={{ backgroundColor: `${coluna.cor}18`, border: `1px solid ${coluna.cor}30` }}
                    >
                      <p className="text-slate-500 text-[10px] uppercase tracking-wide">Peças</p>
                      <p className="text-white font-bold text-base mt-0.5">{pcsColuna.toLocaleString('pt-BR')}</p>
                      <p className="text-slate-500 text-[10px] mt-0.5">
                        {qtdColuna} {qtdColuna === 1 ? 'conjunto' : 'conjuntos'}
                      </p>
                    </div>
                    <div
                      className="rounded-lg px-2.5 py-2"
                      style={{ backgroundColor: `${coluna.cor}18`, border: `1px solid ${coluna.cor}30` }}
                    >
                      <p className="text-slate-500 text-[10px] uppercase tracking-wide">Peso</p>
                      <p className="font-bold text-base mt-0.5" style={{ color: coluna.cor }}>{formatPeso(pesoColuna)}</p>
                      <p className="text-slate-500 text-[10px] mt-0.5">
                        {kpis.pesoTotal > 0
                          ? `${Math.round((pesoColuna / kpis.pesoTotal) * 100)}% da obra`
                          : '—'}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Cards dos Conjuntos — altura relativa à viewport (aproveita monitores
                    grandes no desktop; piso de 300px em telas baixas) */}
                <div className="p-2 space-y-2 min-h-[300px] max-h-[70vh] overflow-y-auto">
                  <AnimatePresence>
                    {conjuntosColuna.map((conjunto, idx) => (
                      <motion.div
                        key={conjunto.id}
                        initial={{ opacity: 0, scale: 0.9 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.9 }}
                        transition={{ delay: idx * 0.02 }}
                        className={cn(
                          "bg-slate-900/80 border rounded-lg p-3 cursor-pointer hover:border-slate-500 transition-all",
                          conjunto.prioridade === 'alta' ? "border-red-500/50" : "border-slate-700"
                        )}
                        onClick={() => { setConjuntoSelecionado(conjunto); setModalAberto(true); }}
                      >
                        {/* Conjunto e Prioridade */}
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-white font-mono font-bold text-sm">
                            {conjunto.conjunto}
                          </span>
                          {conjunto.prioridade === 'alta' && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-red-500/20 text-red-400 border border-red-500/30">
                              🔴 ALTA
                            </span>
                          )}
                        </div>

                        {/* Tipo + EM Detalhamento */}
                        <div className="flex items-center justify-between mb-1">
                          <p className="text-slate-300 text-xs">{conjunto.tipo}</p>
                          {(() => {
                            const info = getEMInfoByConjunto(conjunto.conjunto);
                            if (!info) return null;
                            if (info.emExato) {
                              return (
                                <span className="text-[10px] text-amber-400/80 font-mono">
                                  EM-{info.emExato}
                                </span>
                              );
                            }
                            return (
                              <span className="text-[10px] text-amber-400/50 font-mono">
                                EM-{info.emInicio}~{info.emFim}
                              </span>
                            );
                          })()}
                        </div>

                        {/* Descrição */}
                        <p className="text-slate-500 text-xs line-clamp-2">
                          {conjunto.descricao}
                        </p>

                        {/* Peso e Quantidade */}
                        <div className="flex items-center justify-between mt-2 pt-2 border-t border-slate-700">
                          <span className="text-xs text-slate-400">
                            {conjunto.pecas} pçs × {conjunto.quantidade}
                          </span>
                          <span className="text-xs text-blue-400 font-medium">
                            {formatPeso(conjunto.pesoTotal)}
                          </span>
                        </div>

                        {/* Botão DESMEMBRAR (só peças com qty > 1) */}
                        {(parseInt(conjunto.quantidade) || 1) > 1 && (
                          <button
                            onClick={(e) => { e.stopPropagation(); desmembrarConjunto(conjunto.id); }}
                            disabled={desmembrandoId === conjunto.id}
                            title={`Desmembrar em ${conjunto.quantidade} cards individuais (1 por unidade)`}
                            className="w-full mt-2 px-2 py-1 rounded-md text-[10px] font-medium bg-cyan-500/15 border border-cyan-500/30 text-cyan-300 hover:bg-cyan-500/25 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-1"
                          >
                            {desmembrandoId === conjunto.id ? '⏳ desmembrando...' : `⇲ Desmembrar (${conjunto.quantidade})`}
                          </button>
                        )}

                        {/* Link Detalhamento EM */}
                        {(() => {
                          const info = getEMInfoByConjunto(conjunto.conjunto);
                          if (!info) return null;
                          const emRef = info.emExato || info.emInicio;
                          const detalhe = getDetalhamentoByNumero(emRef);
                          if (detalhe?.pdf) {
                            return (
                              <a
                                href={detalhe.pdf}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex items-center gap-1 text-[10px] text-cyan-400 hover:text-cyan-300 mt-1"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <FileText className="h-3 w-3" />
                                {info.emExato ? `EM-${info.emExato}` : `EM-${info.emInicio}~${info.emFim}`} Detalhamento
                              </a>
                            );
                          }
                          return null;
                        })()}

                        {/* Corte das posições → liberação da marca (materiais_corte real) */}
                        {coluna.id === 'aguardando' && <LiberacaoCorte info={infoMarca(conjunto)} />}

                        {/* Botões de Ação Rápida de Status */}
                        <div className="flex gap-1 mt-2">
                          {/* Botão Voltar */}
                          {(() => {
                            const colunaAnterior = colunaAnteriorDe(coluna.id, conjunto);
                            return colunaAnterior ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="flex-1 text-[10px] text-orange-400 hover:text-orange-300 hover:bg-orange-900/20 h-7"
                                disabled={voltandoId === conjunto.id}
                                onClick={(e) => { e.stopPropagation(); voltarEtapaDireto(conjunto.id); }}
                                title={`Voltar para ${colunaAnterior.title} (desfaz a etapa)`}
                              >
                                <ArrowLeft className="h-3 w-3 mr-0.5" />
                                {colunaAnterior.title.replace(/[^\w\s]/g, '').trim().split(' ')[0]}
                              </Button>
                            ) : null;
                          })()}
                          {/* Botão Avançar (pintura externa: Solda → Expedido) */}
                          {(() => {
                            const prox = proximaColunaDe(coluna.id, conjunto);
                            const externa = coluna.id === 'solda' && prox?.id === 'expedido';
                            return prox ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="flex-1 text-[10px] text-emerald-400 hover:text-emerald-300 hover:bg-emerald-900/20 h-7"
                                onClick={(e) => { e.stopPropagation(); moverConjunto(conjunto.id, prox.id); }}
                                title={externa ? 'Pintura externa (terceirizada): avançar direto para Expedido' : `Avançar para ${prox.title}`}
                              >
                                {externa ? 'Expedir p/ pintura' : prox.title.replace(/[^\w\s]/g, '').trim().split(' ')[0]}
                                <ArrowRight className="h-3 w-3 ml-0.5" />
                              </Button>
                            ) : null;
                          })()}
                        </div>

                        {/* Botão Lançamento de Produção */}
                        <button
                          className="w-full flex items-center justify-center gap-1 mt-1 py-1 rounded-lg text-[10px] text-purple-400 hover:text-purple-300 hover:bg-purple-900/20 transition-colors border border-dashed border-purple-700/30 hover:border-purple-600/50"
                          onClick={(e) => { e.stopPropagation(); abrirLancamento(conjunto, coluna.id); }}
                          title="Lançar produção por funcionário"
                        >
                          <UserCheck className="h-3 w-3" />
                          Lançar Funcionário
                        </button>
                      </motion.div>
                    ))}
                  </AnimatePresence>

                  {conjuntosColuna.length === 0 && (
                    <div className="flex flex-col items-center justify-center py-8 text-slate-500">
                      <ColunaIcon className="h-8 w-8 mb-2 opacity-30" />
                      <p className="text-sm">Nenhum conjunto</p>
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {/* ===== COLUNA 5: ENVIADAS ===== */}
          {(() => {
            const qtdEnv = pecasEnviadasColuna.length; // conjuntos (cards)
            const pcsEnv = pecasEnviadasColuna.reduce((sum, p) => sum + (parseInt(p.quantidade) || 1), 0); // peças (unidades)
            const pesoEnv = pecasEnviadasColuna.reduce((sum, p) => sum + p.pesoTotal, 0);
            const totalPcsGeral = kpis.pcsTotalKanban + pcsEnv;
            const pctConj = totalPcsGeral > 0 ? Math.round((pcsEnv / totalPcsGeral) * 100) : 0;
            const pctPeso = kpis.pesoTotal > 0 ? Math.round((pesoEnv / kpis.pesoTotal) * 100) : 0;
            return (
              <div className="bg-slate-800/30 border border-teal-700/40 rounded-xl overflow-hidden">
                {/* Header — mesmo padrão das outras colunas */}
                <div className="p-4 border-b border-teal-700/40 bg-teal-500/10">
                  <div className="flex items-center gap-2 mb-3">
                    <CheckCircle2 className="h-4 w-4 text-teal-400" />
                    <div>
                      <h3 className="text-white font-semibold text-sm">✅ Enviadas</h3>
                      <p className="text-slate-500 text-xs">Entregues / Montagem</p>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-lg px-2.5 py-2 bg-teal-500/15 border border-teal-500/30">
                      <p className="text-slate-500 text-[10px] uppercase tracking-wide">Peças</p>
                      <p className="text-white font-bold text-base mt-0.5">{pcsEnv.toLocaleString('pt-BR')}</p>
                      <p className="text-slate-500 text-[10px] mt-0.5">{qtdEnv} {qtdEnv === 1 ? 'conjunto' : 'conjuntos'} · {pctConj}%</p>
                    </div>
                    <div className="rounded-lg px-2.5 py-2 bg-teal-500/15 border border-teal-500/30">
                      <p className="text-slate-500 text-[10px] uppercase tracking-wide">Peso</p>
                      <p className="text-teal-400 font-bold text-base mt-0.5">{formatPeso(pesoEnv)}</p>
                      <p className="text-slate-500 text-[10px] mt-0.5">{pctPeso}% da obra</p>
                    </div>
                  </div>
                  {/* Barra de progresso: peso enviado × total da obra */}
                  <div className="mt-2">
                    <div className="flex items-center justify-between mb-1">
                      <p className="text-slate-500 text-[10px] uppercase tracking-wide">Peso Enviado / Total</p>
                      <p className="text-teal-400 text-[10px] font-bold">{pctPeso}%</p>
                    </div>
                    <div className="w-full h-2 bg-slate-700/60 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-teal-500 to-emerald-400 rounded-full transition-all"
                        style={{ width: `${pctPeso}%` }}
                      />
                    </div>
                    <div className="flex justify-between mt-1">
                      <span className="text-[10px] text-teal-400">{formatPeso(pesoEnv)}</span>
                      <span className="text-[10px] text-slate-500">de {formatPeso(kpis.pesoTotal)}</span>
                    </div>
                  </div>
                </div>

                {/* Cards das peças enviadas — mesma altura relativa das demais colunas */}
                <div className="p-2 space-y-2 min-h-[300px] max-h-[70vh] overflow-y-auto">
                  <AnimatePresence>
                    {pecasEnviadasColuna.map((peca, idx) => (
                      <motion.div
                        key={peca.id}
                        initial={{ opacity: 0, scale: 0.9 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.9 }}
                        transition={{ delay: idx * 0.02 }}
                        className="bg-slate-900/80 border border-teal-700/30 rounded-lg p-3"
                      >
                        <div className="flex items-center justify-between mb-1.5">
                          <span className="text-white font-mono font-bold text-sm">{peca.conjunto}</span>
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-teal-500/20 text-teal-400 border border-teal-500/30 uppercase">
                            {peca.etapa}
                          </span>
                        </div>
                        <p className="text-slate-300 text-xs mb-1">{peca.tipo}</p>
                        <p className="text-slate-500 text-xs line-clamp-1">{peca.descricao}</p>
                        <div className="flex items-center justify-between mt-2 pt-2 border-t border-teal-700/20">
                          <span className="text-xs text-slate-400">{peca.pecas} pçs × {peca.quantidade}</span>
                          <span className="text-xs text-teal-400 font-medium">{formatPeso(peca.pesoTotal)}</span>
                        </div>
                        {peca.obraNome && (
                          <p className="text-[10px] text-slate-600 mt-1 truncate">{peca.obraNome}</p>
                        )}
                        {/* Ações: estorno de envio (volta para a Fila de Embarque) */}
                        <div className="flex gap-1 mt-2 pt-2 border-t border-teal-700/20">
                          <button
                            className="flex-1 flex items-center justify-center gap-1 py-1 rounded-lg text-[10px] text-orange-400 hover:text-orange-300 hover:bg-orange-900/20 transition-colors border border-dashed border-orange-700/30 hover:border-orange-600/50 disabled:opacity-50"
                            disabled={voltandoId === peca.id}
                            onClick={(e) => { e.stopPropagation(); voltarEtapaDireto(peca.id, 'expedido'); }}
                            title="Estornar envio: a peça volta para Expedido (Fila de Embarque). Para recuar mais, use a edição da peça no Kanban."
                          >
                            <ArrowLeft className="h-3 w-3" />
                            {voltandoId === peca.id ? 'voltando...' : '↩ Voltar p/ Expedido'}
                          </button>
                        </div>
                      </motion.div>
                    ))}
                  </AnimatePresence>
                  {pecasEnviadasColuna.length === 0 && (
                    <div className="flex flex-col items-center justify-center py-8 text-slate-500">
                      <CheckCircle2 className="h-8 w-8 mb-2 opacity-30" />
                      <p className="text-sm">Nenhuma peça enviada</p>
                    </div>
                  )}
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* ===== VISUALIZAÇÃO POR BLOCO (sub-abas) ===== */}
      {modoVisualizacao === 'blocos' && temBlocos && (
        <BlocosObraPanel
          pecas={pecasObraBlocos}
          cortes={(fluxoObra.cortes || []).filter((c) => c.obra_id === obraAtual)}
          abastecimento={fluxoObra.abastecimento}
          obra={(obras || []).find((o) => o.id === obraAtual) || null}
          carregando={fluxoObra.carregando}
        />
      )}

      {/* ===== VISUALIZAÇÃO EM LISTA ===== */}
      {producaoFabrica.length > 0 && modoVisualizacao === 'lista' && (
        <div className="space-y-4">
          {/* Mini KPIs por status — modo lista */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {COLUNAS_PRODUCAO.map(col => {
              const ColIcon = col.icon;
              const conjuntosCol = (conjuntosPorColuna[col.id] || []);
              const qtdCol = conjuntosCol.length; // nº de cards
              const pcsCol = conjuntosCol.reduce((sum, c) => sum + (parseInt(c.quantidade) || 1), 0); // unidades
              const pesoCol = conjuntosCol.reduce((sum, c) => sum + c.pesoTotal, 0);
              const pctQtd = kpis.pcsTotalKanban > 0 ? Math.round((pcsCol / kpis.pcsTotalKanban) * 100) : 0;
              return (
                <div
                  key={col.id}
                  className="rounded-xl p-4 border"
                  style={{ backgroundColor: `${col.cor}12`, borderColor: `${col.cor}40` }}
                >
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-1.5">
                      <ColIcon className="h-4 w-4" style={{ color: col.cor }} />
                      <span className="text-xs font-semibold text-white">{col.title.split(' ').slice(1).join(' ')}</span>
                    </div>
                    <span
                      className="text-[10px] font-bold px-1.5 py-0.5 rounded-full"
                      style={{ backgroundColor: `${col.cor}30`, color: col.cor }}
                    >{pctQtd}%</span>
                  </div>
                  <p className="text-xl font-bold text-white">{pcsCol.toLocaleString('pt-BR')} <span className="text-xs text-slate-400 font-normal">pcs</span></p>
                  <p className="text-xs mt-0.5" style={{ color: col.cor }}>{formatPeso(pesoCol)}</p>
                  <p className="text-[10px] text-slate-500 mt-0.5">{qtdCol} {qtdCol === 1 ? 'conjunto' : 'conjuntos'}</p>
                </div>
              );
            })}
            {/* Card Enviadas */}
            <div className="rounded-xl p-4 border border-teal-500/40 bg-teal-500/10">
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-teal-400" />
                  <span className="text-xs font-semibold text-white">Enviadas</span>
                </div>
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-teal-500/30 text-teal-400">
                  {kpis.pesoTotal > 0 ? `${Math.round((kpis.pesoEnviadas / kpis.pesoTotal) * 100)}%` : '0%'}
                </span>
              </div>
              <p className="text-xl font-bold text-white">{kpis.qtdEnviadas.toLocaleString('pt-BR')} <span className="text-xs text-slate-400 font-normal">pcs</span></p>
              <p className="text-xs mt-0.5 text-teal-400">{formatPeso(kpis.pesoEnviadas)}</p>
              <p className="text-[10px] text-slate-500 mt-0.5">{kpis.conjuntosEnviados} {kpis.conjuntosEnviados === 1 ? 'conjunto' : 'conjuntos'} · {kpis.pesoTotal > 0 ? Math.round((kpis.pesoEnviadas / kpis.pesoTotal) * 100) : 0}% do peso</p>
              <div className="mt-2 w-full h-1.5 bg-slate-700/60 rounded-full overflow-hidden">
                <div className="h-full bg-teal-500 rounded-full" style={{ width: `${kpis.pesoTotal > 0 ? Math.round((kpis.pesoEnviadas / kpis.pesoTotal) * 100) : 0}%` }} />
              </div>
            </div>
          </div>

          {/* Header da Lista */}
          <div className="flex items-center justify-between bg-slate-800/50 border border-slate-700 rounded-xl p-4">
            <div className="flex items-center gap-4">
              <div className="text-sm text-slate-400">
                Exibindo <span className="text-white font-medium">{indiceInicio + 1}-{Math.min(indiceFim, listaFiltrada.length)}</span> de <span className="text-white font-medium">{listaFiltrada.length}</span> conjuntos
              </div>
              <div className="h-4 w-px bg-slate-700" />
              <div className="text-sm text-slate-400">
                Peso total: <span className="text-blue-400 font-medium">{formatPeso(listaFiltrada.reduce((sum, c) => sum + c.pesoTotal, 0))}</span>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-sm text-slate-400">Itens por página:</span>
              <Select.Root value={String(itensPorPagina)} onValueChange={(v) => { setItensPorPagina(Number(v)); setPaginaAtual(1); }}>
                <Select.Trigger className="flex items-center justify-between w-20 px-3 py-1.5 bg-slate-700 border border-slate-600 rounded-lg text-sm text-white">
                  <Select.Value />
                  <ChevronDown className="h-4 w-4 text-slate-400" />
                </Select.Trigger>
                <Select.Portal>
                  <Select.Content className="bg-slate-800 border border-slate-700 rounded-lg shadow-xl z-50">
                    <Select.Viewport className="p-1">
                      {[25, 50, 100, 200].map(n => (
                        <Select.Item key={n} value={String(n)} className="px-3 py-2 text-sm text-white hover:bg-slate-700 rounded cursor-pointer outline-none">
                          <Select.ItemText>{n}</Select.ItemText>
                        </Select.Item>
                      ))}
                    </Select.Viewport>
                  </Select.Content>
                </Select.Portal>
              </Select.Root>
            </div>
          </div>

          {/* Tabela */}
          <div className="bg-slate-800/30 border border-slate-700 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="bg-slate-800 sticky top-0">
                  <tr>
                    <th className="text-left p-4 text-slate-400 text-xs font-medium cursor-pointer hover:text-white transition-colors" onClick={() => ordenarPor('conjunto')}>
                      <div className="flex items-center gap-1">
                        Conjunto
                        {ordenacao.campo === 'conjunto' && <span className="text-blue-400">{ordenacao.direcao === 'asc' ? '↑' : '↓'}</span>}
                      </div>
                    </th>
                    <th className="text-left p-4 text-slate-400 text-xs font-medium cursor-pointer hover:text-white transition-colors" onClick={() => ordenarPor('tipo')}>
                      <div className="flex items-center gap-1">
                        Tipo
                        {ordenacao.campo === 'tipo' && <span className="text-blue-400">{ordenacao.direcao === 'asc' ? '↑' : '↓'}</span>}
                      </div>
                    </th>
                    <th className="text-left p-4 text-slate-400 text-xs font-medium">Descrição</th>
                    <th className="text-right p-4 text-slate-400 text-xs font-medium cursor-pointer hover:text-white transition-colors" onClick={() => ordenarPor('pecas')}>
                      <div className="flex items-center justify-end gap-1">
                        Peças
                        {ordenacao.campo === 'pecas' && <span className="text-blue-400">{ordenacao.direcao === 'asc' ? '↑' : '↓'}</span>}
                      </div>
                    </th>
                    <th className="text-right p-4 text-slate-400 text-xs font-medium cursor-pointer hover:text-white transition-colors" onClick={() => ordenarPor('quantidade')}>
                      <div className="flex items-center justify-end gap-1">
                        Qtd
                        {ordenacao.campo === 'quantidade' && <span className="text-blue-400">{ordenacao.direcao === 'asc' ? '↑' : '↓'}</span>}
                      </div>
                    </th>
                    <th className="text-right p-4 text-slate-400 text-xs font-medium cursor-pointer hover:text-white transition-colors" onClick={() => ordenarPor('pesoTotal')}>
                      <div className="flex items-center justify-end gap-1">
                        Peso Total
                        {ordenacao.campo === 'pesoTotal' && <span className="text-blue-400">{ordenacao.direcao === 'asc' ? '↑' : '↓'}</span>}
                      </div>
                    </th>
                    <th className="text-left p-4 text-slate-400 text-xs font-medium">Material</th>
                    <th className="text-center p-4 text-slate-400 text-xs font-medium">Detalhamento</th>
                    <th className="text-center p-4 text-slate-400 text-xs font-medium cursor-pointer hover:text-white transition-colors" onClick={() => ordenarPor('status')}>
                      <div className="flex items-center justify-center gap-1">
                        Status
                        {ordenacao.campo === 'status' && <span className="text-blue-400">{ordenacao.direcao === 'asc' ? '↑' : '↓'}</span>}
                      </div>
                    </th>
                    <th className="text-center p-4 text-slate-400 text-xs font-medium">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-700/50">
                  {itensPaginados.map((conjunto, idx) => {
                    const colunaAtual = COLUNAS_PRODUCAO.find(c => c.id === conjunto.status);
                    const proximaColuna = proximaColunaDe(conjunto.status, conjunto);

                    return (
                      <motion.tr
                        key={conjunto.id}
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        transition={{ delay: idx * 0.01 }}
                        className="hover:bg-slate-800/50 transition-colors cursor-pointer"
                        onClick={() => { setConjuntoSelecionado(conjunto); setModalAberto(true); }}
                      >
                        <td className="p-4">
                          <div className="flex items-center gap-2">
                            {conjunto.prioridade === 'alta' && <span className="w-2 h-2 rounded-full bg-red-500" />}
                            <span className="text-white font-mono font-medium">{conjunto.conjunto}</span>
                          </div>
                        </td>
                        <td className="p-4 text-slate-300 text-sm">{conjunto.tipo}</td>
                        <td className="p-4 text-slate-400 text-xs max-w-xs truncate">{conjunto.descricao}</td>
                        <td className="p-4 text-right text-slate-300">{conjunto.pecas}</td>
                        <td className="p-4 text-right text-white font-medium">{conjunto.quantidade}</td>
                        <td className="p-4 text-right text-blue-400 font-medium">{formatPeso(conjunto.pesoTotal)}</td>
                        <td className="p-4 text-slate-400 text-xs">{conjunto.material}</td>
                        <td className="p-4 text-center">
                          {(() => {
                            const info = getEMInfoByConjunto(conjunto.conjunto);
                            if (!info) return <span className="text-slate-600 text-xs">—</span>;
                            const emRef = info.emExato || info.emInicio;
                            const detalhe = getDetalhamentoByNumero(emRef);
                            const label = info.emExato ? `EM-${info.emExato}` : `EM-${info.emInicio}~${info.emFim}`;
                            if (detalhe?.pdf) {
                              return (
                                <a href={detalhe.pdf} target="_blank" rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-xs text-cyan-400 hover:text-cyan-300"
                                  onClick={(e) => e.stopPropagation()}>
                                  <FileText className="h-3 w-3" /> {label}
                                </a>
                              );
                            }
                            return <span className="text-slate-500 text-xs font-mono">{label}</span>;
                          })()}
                        </td>
                        <td className="p-4">
                          <div className="flex justify-center">
                            <span
                              className="px-2 py-1 rounded-full text-xs font-medium whitespace-nowrap"
                              style={{ backgroundColor: `${colunaAtual?.cor}20`, color: colunaAtual?.cor }}
                            >
                              {colunaAtual?.title.replace(/[^\w\s]/g, '').trim()}
                            </span>
                          </div>
                        </td>
                        <td className="p-4">
                          <div className="flex justify-center gap-1">
                            <Button variant="ghost" size="sm" className="h-7 w-7 p-0 text-slate-400 hover:text-white"
                              onClick={(e) => { e.stopPropagation(); setConjuntoSelecionado(conjunto); setModalAberto(true); }}>
                              <Eye className="h-4 w-4" />
                            </Button>
                            <Button variant="ghost" size="sm" className="h-7 w-7 p-0 text-purple-400 hover:text-purple-300 hover:bg-purple-900/20"
                              onClick={(e) => { e.stopPropagation(); abrirLancamento(conjunto, conjunto.status || 'fabricacao'); }}
                              title="Lançar produção por funcionário">
                              <UserCheck className="h-4 w-4" />
                            </Button>
                            {proximaColuna && (
                              <Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-slate-400 hover:text-emerald-400"
                                onClick={(e) => { e.stopPropagation(); moverConjunto(conjunto.id, proximaColuna.id); }}>
                                <ArrowRight className="h-3 w-3 mr-1" />
                                Avançar
                              </Button>
                            )}
                            {(parseInt(conjunto.quantidade) || 1) > 1 && (
                              <Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-cyan-400 hover:text-cyan-300"
                                disabled={desmembrandoId === conjunto.id}
                                onClick={(e) => { e.stopPropagation(); desmembrarConjunto(conjunto.id); }}
                                title={`Desmembrar em ${conjunto.quantidade} cards individuais`}>
                                ⇲ Desmembrar
                              </Button>
                            )}
                          </div>
                        </td>
                      </motion.tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Paginação */}
          {totalPaginas > 1 && (
            <div className="flex items-center justify-between bg-slate-800/50 border border-slate-700 rounded-xl p-4">
              <div className="text-sm text-slate-400">
                Página <span className="text-white font-medium">{paginaAtual}</span> de <span className="text-white font-medium">{totalPaginas}</span>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="ghost" size="sm" className="h-8 w-8 p-0 text-slate-400 hover:text-white disabled:opacity-30" disabled={paginaAtual === 1} onClick={() => setPaginaAtual(1)}>
                  <ChevronsLeft className="h-4 w-4" />
                </Button>
                <Button variant="ghost" size="sm" className="h-8 w-8 p-0 text-slate-400 hover:text-white disabled:opacity-30" disabled={paginaAtual === 1} onClick={() => setPaginaAtual(p => Math.max(1, p - 1))}>
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <div className="flex items-center gap-1">
                  {Array.from({ length: Math.min(5, totalPaginas) }, (_, i) => {
                    let pageNum;
                    if (totalPaginas <= 5) pageNum = i + 1;
                    else if (paginaAtual <= 3) pageNum = i + 1;
                    else if (paginaAtual >= totalPaginas - 2) pageNum = totalPaginas - 4 + i;
                    else pageNum = paginaAtual - 2 + i;
                    return (
                      <Button key={pageNum} variant="ghost" size="sm"
                        className={cn("h-8 w-8 p-0 text-sm", paginaAtual === pageNum ? "bg-blue-500/20 text-blue-400" : "text-slate-400 hover:text-white")}
                        onClick={() => setPaginaAtual(pageNum)}>
                        {pageNum}
                      </Button>
                    );
                  })}
                </div>
                <Button variant="ghost" size="sm" className="h-8 w-8 p-0 text-slate-400 hover:text-white disabled:opacity-30" disabled={paginaAtual === totalPaginas} onClick={() => setPaginaAtual(p => Math.min(totalPaginas, p + 1))}>
                  <ChevronRight className="h-4 w-4" />
                </Button>
                <Button variant="ghost" size="sm" className="h-8 w-8 p-0 text-slate-400 hover:text-white disabled:opacity-30" disabled={paginaAtual === totalPaginas} onClick={() => setPaginaAtual(totalPaginas)}>
                  <ChevronsRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Gráficos */}
      {producaoFabrica.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-2 gap-6">
          <div className="bg-slate-800/50 border border-slate-700 rounded-xl p-6">
            <h3 className="text-white font-semibold mb-4 flex items-center gap-2">
              <BarChart3 className="h-5 w-5 text-slate-400" />
              Conjuntos por Etapa
            </h3>
            <div className="h-64">
              <ResponsiveContainer>
                <BarChart data={dadosGrafico}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
                  <XAxis dataKey="name" tick={{ fill: '#94a3b8', fontSize: 10 }} />
                  <YAxis tick={{ fill: '#94a3b8', fontSize: 12 }} />
                  <Tooltip contentStyle={{ backgroundColor: '#1e293b', border: '1px solid #334155' }} labelStyle={{ color: '#fff' }} />
                  <Bar dataKey="quantidade" radius={[4, 4, 0, 0]}>
                    {dadosGrafico.map((entry, index) => (<Cell key={`cell-${index}`} fill={entry.fill} />))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="bg-slate-800/50 border border-slate-700 rounded-xl p-6">
            <h3 className="text-white font-semibold mb-4 flex items-center gap-2">
              <TrendingUp className="h-5 w-5 text-slate-400" />
              Peso por Etapa
            </h3>
            <div className="h-64">
              <ResponsiveContainer>
                <PieChart>
                  <Pie data={dadosGrafico.filter(d => d.peso > 0)} cx="50%" cy="50%" innerRadius={50} outerRadius={80} paddingAngle={3} dataKey="peso" nameKey="name">
                    {dadosGrafico.map((entry, index) => (<Cell key={`cell-${index}`} fill={entry.fill} />))}
                  </Pie>
                  <Tooltip formatter={(value) => formatPeso(value)} contentStyle={{ backgroundColor: '#1e293b', border: '1px solid #334155' }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Detalhes do Conjunto */}
      <Dialog.Root open={modalAberto} onOpenChange={setModalAberto}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50" />
          <Dialog.Content className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-slate-900 border border-slate-700 rounded-2xl p-6 z-50">
            {conjuntoSelecionado && (
              <>
                <Dialog.Title className="text-xl font-bold text-white flex items-center justify-between">
                  <span className="flex items-center gap-2">
                    <Package className="h-5 w-5 text-blue-500" />
                    {conjuntoSelecionado.conjunto}
                  </span>
                  <span className={cn("px-3 py-1 rounded-full text-sm font-medium border", corPrioridade(conjuntoSelecionado.prioridade))}>
                    {conjuntoSelecionado.prioridade.toUpperCase()}
                  </span>
                </Dialog.Title>

                <div className="mt-6 space-y-4">
                  <div className="bg-slate-800/50 rounded-lg p-4">
                    <p className="text-slate-400 text-sm">Descrição</p>
                    <p className="text-white font-medium">{conjuntoSelecionado.descricao}</p>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div className="bg-slate-800/50 rounded-lg p-4">
                      <p className="text-slate-400 text-sm">Tipo</p>
                      <p className="text-white font-medium">{conjuntoSelecionado.tipo}</p>
                    </div>
                    <div className="bg-slate-800/50 rounded-lg p-4">
                      <p className="text-slate-400 text-sm">Material</p>
                      <p className="text-white font-medium">{conjuntoSelecionado.material}</p>
                    </div>
                    <div className="bg-slate-800/50 rounded-lg p-4">
                      <p className="text-slate-400 text-sm">Peças × Qtd</p>
                      <p className="text-white font-medium">{conjuntoSelecionado.pecas} × {conjuntoSelecionado.quantidade}</p>
                    </div>
                    <div className="bg-blue-500/10 border border-blue-500/30 rounded-lg p-4">
                      <p className="text-blue-400 text-sm">Peso Total</p>
                      <p className="text-white font-bold text-lg">{formatPeso(conjuntoSelecionado.pesoTotal)}</p>
                    </div>
                  </div>

                  <div className="bg-slate-800/50 rounded-lg p-4">
                    <p className="text-slate-400 text-sm flex items-center gap-1"><Building2 className="h-4 w-4" /> Obra</p>
                    <p className="text-white font-medium">{conjuntoSelecionado.obraNome}</p>
                  </div>

                  <ComprimentoPeca
                    obraId={conjuntoSelecionado.obraId}
                    marca={conjuntoSelecionado.marca || conjuntoSelecionado.conjunto}
                    comprimento={conjuntoSelecionado.comprimento}
                    quantidade={conjuntoSelecionado.quantidade}
                    onSalvo={(mm) => { setConjuntoSelecionado((c) => (c ? { ...c, comprimento: mm } : c)); reloadPecas?.(); }}
                  />

                  {/* Detalhamento EM - Desenho Técnico */}
                  {(() => {
                    const info = getEMInfoByConjunto(conjuntoSelecionado.conjunto);
                    if (!info) return null;
                    const emRef = info.emExato || info.emInicio;
                    const detalhe = getDetalhamentoByNumero(emRef);
                    if (!detalhe) return null;
                    const label = info.emExato
                      ? `EM-${info.emExato}`
                      : `EM-${info.emInicio} a EM-${info.emFim} (${info.totalDetalhamentos} detalhamentos)`;
                    return (
                      <div className="bg-amber-500/10 border border-amber-500/30 rounded-lg p-4">
                        <p className="text-amber-400 text-sm flex items-center gap-1 mb-1">
                          <FileText className="h-4 w-4" /> Detalhamento: {label}
                        </p>
                        <p className="text-amber-400/60 text-xs mb-3">
                          {info.mapeamento1para1
                            ? `Mapeamento direto — ${conjuntoSelecionado.conjunto} = EM-${info.emExato}`
                            : `${info.tipo} — ${info.totalDetalhamentos} detalhamentos para este tipo`}
                        </p>
                        <div className="flex gap-2">
                          {detalhe.pdf && (
                            <a href={detalhe.pdf} target="_blank" rel="noopener noreferrer"
                              className="flex-1 bg-amber-600 hover:bg-amber-700 text-white text-sm py-2 px-3 rounded-lg text-center transition-colors">
                              {info.emExato ? `Visualizar EM-${info.emExato}` : `Ver EM-${info.emInicio}`}
                            </a>
                          )}
                          {detalhe.dwg && (
                            <a href={detalhe.dwg} download
                              className="flex-1 bg-slate-700 hover:bg-slate-600 text-white text-sm py-2 px-3 rounded-lg text-center transition-colors">
                              Baixar DWG
                            </a>
                          )}
                        </div>
                      </div>
                    );
                  })()}

                  {/* Posições (corte) que formam a marca — materiais_corte + composição */}
                  <PosicoesMarca info={infoMarca(conjuntoSelecionado)} />

                  <div className="bg-slate-800/50 rounded-lg p-4">
                    <p className="text-slate-400 text-sm mb-3">Status de Produção</p>
                    <div className="flex gap-4">
                      {[
                        { key: 'fabricado', label: 'Fabricado' },
                        { key: 'soldado', label: 'Soldado' },
                        { key: 'pintado', label: 'Pintado' },
                        { key: 'expedido', label: 'Expedido' },
                      ].map(s => (
                        <div key={s.key} className={cn("flex items-center gap-2 text-sm",
                          conjuntoSelecionado.statusProducao?.[s.key] ? "text-emerald-400" : "text-slate-500")}>
                          <CheckCircle2 className="h-4 w-4" />
                          {s.label}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex justify-end gap-3 mt-6 pt-4 border-t border-slate-700">
                  <Button
                    variant="outline"
                    className="border-sky-700/60 text-sky-300"
                    onClick={() => { setModalAberto(false); abrirRastreio(conjuntoSelecionado.marca || conjuntoSelecionado.conjunto); }}
                  >
                    <Search className="h-4 w-4 mr-2" />
                    Rastrear fluxo
                  </Button>
                  <Button 
                    variant="outline" 
                    className="border-slate-700 text-slate-300"
                    onClick={() => handleAbrirEdicaoUnidades(conjuntoSelecionado)}
                  >
                    <Edit className="h-4 w-4 mr-2" />
                    {conjuntoSelecionado.quantidade > 1 ? `Editar Unidades (${conjuntoSelecionado.quantidade})` : 'Editar'}
                  </Button>
                  <Dialog.Close asChild>
                    <Button className="bg-blue-600 hover:bg-blue-700">Fechar</Button>
                  </Dialog.Close>
                </div>
              </>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>


      {/* ===== MODAL EDIÇÃO POR QUANTIDADE / ETAPA ===== */}
      <Dialog.Root open={modalEdicaoAberto} onOpenChange={setModalEdicaoAberto}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-black/70 backdrop-blur-sm z-[60]" />
          <Dialog.Content className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-full max-w-lg max-h-[90vh] overflow-y-auto bg-slate-900 border border-slate-700 rounded-2xl p-6 z-[60]">
            {conjuntoQtdPendente && (
              <>
                <Dialog.Title className="text-xl font-bold text-white flex items-center gap-3 mb-2">
                  <div className="p-2 bg-blue-500/20 rounded-lg">
                    <Scissors className="h-5 w-5 text-blue-400" />
                  </div>
                  <div>
                    <span className="text-white">Editar Quantidade por Etapa</span>
                    <p className="text-sm text-slate-400 font-normal mt-0.5">
                      {conjuntoQtdPendente.conjunto} — {conjuntoQtdPendente.descricao}
                    </p>
                  </div>
                </Dialog.Title>

                <div className="mt-1 mb-4 p-3 bg-blue-500/10 border border-blue-500/20 rounded-lg">
                  <p className="text-blue-300 text-sm">
                    <strong>{parseInt(conjuntoQtdPendente.quantidade) || 1} unidades</strong> totais.
                    Distribua entre as etapas. Se dividir, peças separadas serão criadas automaticamente.
                  </p>
                </div>

                {/* Inputs de quantidade por etapa */}
                <div className="space-y-3">
                  {[
                    { id: 'aguardando', label: 'Corte / aguardando', icon: '✂️', cor: 'amber' },
                    { id: 'fabricacao', label: 'Fabricação', icon: '🔧', cor: 'blue' },
                    { id: 'solda', label: 'Solda', icon: '⚡', cor: 'yellow' },
                    { id: 'pintura', label: 'Pintura', icon: '🎨', cor: 'pink' },
                    { id: 'expedido', label: 'Expedido', icon: '✅', cor: 'green' },
                  ].map(etapa => {
                    const qtdEtapa = (typeof unidadesEdicao === 'object' && !Array.isArray(unidadesEdicao)) ? (unidadesEdicao[etapa.id] || 0) : 0;
                    const isAtual = conjuntoQtdPendente.status === etapa.id;
                    const corMap = { amber: 'border-amber-500 bg-amber-500/10', blue: 'border-blue-500 bg-blue-500/10', yellow: 'border-yellow-500 bg-yellow-500/10', pink: 'border-pink-500 bg-pink-500/10', green: 'border-emerald-500 bg-emerald-500/10' };
                    const corTexto = { amber: 'text-amber-400', blue: 'text-blue-400', yellow: 'text-yellow-400', pink: 'text-pink-400', green: 'text-emerald-400' };
                    return (
                      <div key={etapa.id} className={cn(
                        "flex items-center justify-between p-4 rounded-xl border transition-all",
                        qtdEtapa > 0 ? corMap[etapa.cor] : "border-slate-700 bg-slate-800/40"
                      )}>
                        <div className="flex items-center gap-3">
                          <span className="text-lg">{etapa.icon}</span>
                          <div>
                            <p className={cn("font-medium text-sm", qtdEtapa > 0 ? corTexto[etapa.cor] : "text-slate-400")}>{etapa.label}</p>
                            {isAtual && <p className="text-[10px] text-slate-500">Etapa atual</p>}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => {
                              if (qtdEtapa > 0) {
                                setUnidadesEdicao(prev => ({ ...prev, [etapa.id]: qtdEtapa - 1 }));
                              }
                            }}
                            className="w-8 h-8 rounded-lg bg-slate-700 hover:bg-slate-600 text-white flex items-center justify-center font-bold"
                          >−</button>
                          <input
                            type="number"
                            min={0}
                            max={parseInt(conjuntoQtdPendente.quantidade) || 1}
                            value={qtdEtapa}
                            onChange={e => {
                              const val = Math.max(0, parseInt(e.target.value) || 0);
                              setUnidadesEdicao(prev => ({ ...prev, [etapa.id]: val }));
                            }}
                            className="w-16 text-center bg-slate-800 text-white text-lg font-bold border border-slate-600 rounded-lg py-1 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                          />
                          <button
                            onClick={() => {
                              setUnidadesEdicao(prev => ({ ...prev, [etapa.id]: qtdEtapa + 1 }));
                            }}
                            className="w-8 h-8 rounded-lg bg-slate-700 hover:bg-slate-600 text-white flex items-center justify-center font-bold"
                          >+</button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Validação da soma */}
                {(() => {
                  const qtdTotal = parseInt(conjuntoQtdPendente.quantidade) || 1;
                  const soma = typeof unidadesEdicao === 'object' && !Array.isArray(unidadesEdicao)
                    ? Object.values(unidadesEdicao).reduce((s, v) => s + (v || 0), 0) : 0;
                  const valido = soma === qtdTotal;
                  return (
                    <div className={cn(
                      "mt-4 p-3 rounded-lg border text-sm font-medium",
                      valido ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400" : "bg-red-500/10 border-red-500/30 text-red-400"
                    )}>
                      Distribuídas: <strong>{soma}</strong> / {qtdTotal} unidades
                      {!valido && <span className="ml-2">({soma > qtdTotal ? `Excesso de ${soma - qtdTotal}` : `Faltam ${qtdTotal - soma}`})</span>}
                      {valido && <span className="ml-2">✓ OK</span>}
                    </div>
                  );
                })()}

                <div className="flex justify-end gap-3 mt-6 pt-4 border-t border-slate-700">
                  <Button
                    variant="outline"
                    className="border-slate-700 text-slate-300"
                    onClick={() => {
                      setModalEdicaoAberto(false);
                      setModalAberto(true);
                      setConjuntoQtdPendente(null);
                    }}
                  >
                    Voltar
                  </Button>
                  <Button
                    className="bg-emerald-600 hover:bg-emerald-700"
                    onClick={handleSalvarEdicaoUnidades}
                    disabled={(() => {
                      const qtdTotal = parseInt(conjuntoQtdPendente?.quantidade) || 1;
                      const soma = typeof unidadesEdicao === 'object' && !Array.isArray(unidadesEdicao)
                        ? Object.values(unidadesEdicao).reduce((s, v) => s + (v || 0), 0) : 0;
                      return soma !== qtdTotal;
                    })()}
                  >
                    <CheckCircle2 className="h-4 w-4 mr-2" />
                    Salvar Alterações
                  </Button>
                </div>
              </>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* ===== MODAL QUANTIDADE PARCIAL (ao avançar/voltar com botão rápido) ===== */}
      <Dialog.Root open={modalQtdAberto} onOpenChange={setModalQtdAberto}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-black/70 backdrop-blur-sm z-[60]" />
          <Dialog.Content className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-full max-w-md bg-slate-900 border border-slate-700 rounded-2xl p-6 z-[60]">
            {conjuntoQtdPendente && statusQtdDestino && (
              <>
                <Dialog.Title className="text-lg font-bold text-white mb-4 flex items-center gap-2">
                  <Scissors className="h-5 w-5 text-blue-400" />
                  Quantidade para mover
                </Dialog.Title>
                <div className="mb-4 p-3 bg-slate-800 rounded-lg">
                  <p className="text-white font-medium">{conjuntoQtdPendente.conjunto}</p>
                  <p className="text-slate-400 text-sm">{conjuntoQtdPendente.descricao}</p>
                  <p className="text-slate-500 text-xs mt-1">
                    {conjuntoQtdPendente.status} → {statusQtdDestino} | Total: {parseInt(conjuntoQtdPendente.quantidade) || 1} un
                  </p>
                </div>
                <div className="mb-4">
                  <label className="text-sm text-slate-400 block mb-2">Quantas unidades mover para <strong className="text-white">{statusQtdDestino}</strong>?</label>
                  <div className="flex items-center gap-3">
                    <button
                      onClick={() => setQtdMover(Math.max(1, qtdMover - 1))}
                      className="w-10 h-10 rounded-lg bg-slate-700 hover:bg-slate-600 text-white flex items-center justify-center font-bold text-lg"
                    >−</button>
                    <input
                      type="number"
                      min={1}
                      max={parseInt(conjuntoQtdPendente.quantidade) || 1}
                      value={qtdMover}
                      onChange={e => setQtdMover(Math.max(1, Math.min(parseInt(e.target.value) || 1, parseInt(conjuntoQtdPendente.quantidade) || 1)))}
                      className="flex-1 text-center bg-slate-800 text-white text-2xl font-bold border border-slate-600 rounded-lg py-2 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                    />
                    <button
                      onClick={() => setQtdMover(Math.min(qtdMover + 1, parseInt(conjuntoQtdPendente.quantidade) || 1))}
                      className="w-10 h-10 rounded-lg bg-slate-700 hover:bg-slate-600 text-white flex items-center justify-center font-bold text-lg"
                    >+</button>
                  </div>
                  <div className="flex justify-between mt-2">
                    <button onClick={() => setQtdMover(1)} className="text-xs text-blue-400 hover:text-blue-300">Mínimo (1)</button>
                    <button onClick={() => setQtdMover(parseInt(conjuntoQtdPendente.quantidade) || 1)} className="text-xs text-blue-400 hover:text-blue-300">Todas ({parseInt(conjuntoQtdPendente.quantidade) || 1})</button>
                  </div>
                </div>
                {qtdMover < (parseInt(conjuntoQtdPendente.quantidade) || 1) && (
                  <div className="mb-4 p-3 bg-amber-500/10 border border-amber-500/20 rounded-lg text-amber-300 text-sm">
                    <strong>{qtdMover}</strong> un → {statusQtdDestino} | <strong>{(parseInt(conjuntoQtdPendente.quantidade) || 1) - qtdMover}</strong> un ficam em {conjuntoQtdPendente.status}
                  </div>
                )}
                <div className="flex gap-3">
                  <Button variant="outline" className="flex-1 border-slate-700 text-slate-300" onClick={() => { setModalQtdAberto(false); setConjuntoQtdPendente(null); }}>
                    Cancelar
                  </Button>
                  <Button className="flex-1 bg-emerald-600 hover:bg-emerald-700" onClick={handleConfirmarQtdParcial}>
                    <ArrowRight className="h-4 w-4 mr-2" />
                    Mover {qtdMover} un
                  </Button>
                </div>
              </>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* ===== MODAL NOVA ORDEM DE PRODUÇÃO ===== */}
      <Dialog.Root open={modalNovaOrdem} onOpenChange={setModalNovaOrdem}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50" />
          <Dialog.Content className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-full max-w-5xl max-h-[90vh] bg-slate-900 border border-slate-700 rounded-2xl overflow-hidden z-50">
            {/* Header */}
            <div className="flex items-center justify-between p-6 border-b border-slate-700 bg-slate-800/50">
              <Dialog.Title className="text-xl font-bold text-white flex items-center gap-3">
                <div className="p-2 bg-blue-500/20 rounded-lg">
                  <Package className="h-6 w-6 text-blue-500" />
                </div>
                Nova Ordem de Produção
                <div className="flex items-center gap-2 ml-4">
                  {[1, 2, 3].map((step) => (
                    <div key={step} className={cn("w-8 h-8 rounded-full flex items-center justify-center text-sm font-medium",
                      etapaModal >= step ? "bg-blue-500 text-white" : "bg-slate-700 text-slate-400")}>
                      {step}
                    </div>
                  ))}
                </div>
              </Dialog.Title>
              <Dialog.Close asChild>
                <Button variant="ghost" size="icon" className="text-slate-400 hover:text-white">
                  <XIcon className="h-5 w-5" />
                </Button>
              </Dialog.Close>
            </div>

            {/* Conteúdo */}
            <div className="p-6 overflow-y-auto max-h-[calc(90vh-180px)]">

              {/* ETAPA 1: Selecionar Obra */}
              {etapaModal === 1 && (
                <div className="space-y-6">
                  <div className="text-center mb-8">
                    <h3 className="text-lg font-semibold text-white mb-2">Selecione a Obra</h3>
                    <p className="text-slate-400">Escolha a obra para gerar a ordem de produção</p>
                  </div>

                  <div className="grid gap-4">
                    {obrasDisponiveis.map((obra) => (
                      <div key={obra.id}
                        onClick={() => { setObraSelecionada(obra); setEtapaModal(2); }}
                        className={cn("p-5 rounded-xl border-2 cursor-pointer transition-all",
                          obraSelecionada?.id === obra.id ? "border-blue-500 bg-blue-500/10" : "border-slate-700 hover:border-slate-500 bg-slate-800/30")}>
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-4">
                            <div className="p-3 bg-purple-500/20 rounded-lg">
                              <Building2 className="h-6 w-6 text-purple-400" />
                            </div>
                            <div>
                              <h4 className="text-white font-semibold text-lg">{obra.nome}</h4>
                              <p className="text-slate-400 text-sm">Código: {obra.codigo} • Cliente: {obra.clienteId || 'MONTEX'}</p>
                            </div>
                          </div>
                          <ArrowRight className="h-5 w-5 text-slate-500" />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* ETAPA 2: Selecionar Planilha */}
              {etapaModal === 2 && (
                <div className="space-y-6">
                  <div className="flex items-center gap-3 mb-6">
                    <Button variant="ghost" size="sm" onClick={() => setEtapaModal(1)} className="text-slate-400">← Voltar</Button>
                    <div>
                      <h3 className="text-lg font-semibold text-white">Selecione a Lista de Conjuntos</h3>
                      <p className="text-slate-400 text-sm">Obra: <span className="text-blue-400">{obraSelecionada?.nome}</span></p>
                    </div>
                  </div>

                  {listasPorObra.length > 0 ? (
                    <div className="grid gap-4">
                      {listasPorObra.map((lista) => {
                        const totalConjuntos = lista.itens?.length || 0;
                        const pesoTotal = lista.itens?.reduce((sum, i) => sum + (i.peso || 0), 0) || 0;
                        const totalPecas = lista.itens?.reduce((sum, i) => sum + ((i.pecas || 1) * (i.quantidade || 1)), 0) || 0;

                        return (
                          <div key={lista.id}
                            onClick={() => { setPlanilhaSelecionada(lista); importarPlanilhaCompleta(); }}
                            className={cn("p-5 rounded-xl border-2 cursor-pointer transition-all",
                              planilhaSelecionada?.id === lista.id ? "border-blue-500 bg-blue-500/10" : "border-slate-700 hover:border-emerald-500/50 bg-slate-800/30")}>
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-4">
                                <div className="p-3 bg-emerald-500/20 rounded-lg">
                                  <FileSpreadsheet className="h-6 w-6 text-emerald-400" />
                                </div>
                                <div>
                                  <h4 className="text-white font-semibold">{lista.arquivo}</h4>
                                  <p className="text-slate-400 text-sm">{totalConjuntos} conjuntos • Data: {lista.dataImportacao}</p>
                                  <div className="flex items-center gap-4 mt-2">
                                    <span className="text-xs px-2 py-1 bg-emerald-500/20 text-emerald-400 rounded">{totalPecas} peças</span>
                                    <span className="text-xs px-2 py-1 bg-blue-500/20 text-blue-400 rounded">{formatPeso(pesoTotal)}</span>
                                  </div>
                                </div>
                              </div>
                              <div className="flex items-center gap-2">
                                <span className="text-emerald-400 text-sm font-medium">Importar</span>
                                <ArrowRight className="h-5 w-5 text-emerald-400" />
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="text-center py-12 bg-slate-800/30 rounded-xl border border-dashed border-slate-600">
                      <FileSpreadsheet className="h-12 w-12 text-slate-500 mx-auto mb-4" />
                      <p className="text-white font-medium mb-2">Nenhuma lista de conjuntos encontrada</p>
                      <p className="text-slate-400 text-sm">Importe uma lista de conjuntos para esta obra.</p>
                    </div>
                  )}
                </div>
              )}

              {/* ETAPA 3: Confirmar Importação */}
              {etapaModal === 3 && (
                <div className="space-y-6">
                  <div className="flex items-center gap-3 mb-6">
                    <Button variant="ghost" size="sm" onClick={() => setEtapaModal(2)} className="text-slate-400">← Voltar</Button>
                    <div>
                      <h3 className="text-lg font-semibold text-white">Confirmar Importação</h3>
                      <p className="text-slate-400 text-sm">{planilhaSelecionada?.arquivo}</p>
                    </div>
                  </div>

                  {/* Resumo */}
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
                    <div className="bg-slate-800/50 border border-slate-700 rounded-lg p-4 text-center">
                      <p className="text-slate-400 text-xs mb-1">Total Conjuntos</p>
                      <p className="text-2xl font-bold text-white">{itensImportados.length}</p>
                    </div>
                    <div className="bg-slate-800/50 border border-slate-700 rounded-lg p-4 text-center">
                      <p className="text-slate-400 text-xs mb-1">Total Peças</p>
                      <p className="text-2xl font-bold text-white">{itensImportados.reduce((sum, i) => sum + i.pecas * i.quantidade, 0).toLocaleString()}</p>
                    </div>
                    <div className="bg-blue-500/10 border border-blue-500/30 rounded-lg p-4 text-center">
                      <p className="text-blue-400 text-xs mb-1">Peso Total</p>
                      <p className="text-2xl font-bold text-blue-400">{formatPeso(itensImportados.reduce((sum, i) => sum + i.pesoTotal, 0))}</p>
                    </div>
                    <div className="bg-purple-500/10 border border-purple-500/30 rounded-lg p-4 text-center">
                      <p className="text-purple-400 text-xs mb-1">Obra</p>
                      <p className="text-sm font-bold text-purple-400 truncate">{obraSelecionada?.nome}</p>
                    </div>
                  </div>

                  {/* Tabela */}
                  <div className="border border-slate-700 rounded-lg overflow-hidden">
                    <div className="max-h-[350px] overflow-y-auto">
                      <table className="w-full">
                        <thead className="bg-slate-800 sticky top-0">
                          <tr>
                            <th className="text-left p-3 text-slate-400 text-xs font-medium">Conjunto</th>
                            <th className="text-left p-3 text-slate-400 text-xs font-medium">Tipo</th>
                            <th className="text-left p-3 text-slate-400 text-xs font-medium">Descrição</th>
                            <th className="text-right p-3 text-slate-400 text-xs font-medium">Peças</th>
                            <th className="text-right p-3 text-slate-400 text-xs font-medium">Qtd</th>
                            <th className="text-right p-3 text-slate-400 text-xs font-medium">Peso Total</th>
                            <th className="text-left p-3 text-slate-400 text-xs font-medium">Material</th>
                            <th className="text-center p-3 text-slate-400 text-xs font-medium">Prioridade</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-700">
                          {itensImportados.slice(0, 50).map((item, idx) => (
                            <tr key={item.id} className="hover:bg-slate-800/50">
                              <td className="p-3 text-white font-mono text-sm">{item.conjunto}</td>
                              <td className="p-3 text-slate-300 text-sm">{item.tipo}</td>
                              <td className="p-3 text-slate-400 text-xs max-w-xs truncate">{item.descricao}</td>
                              <td className="p-3 text-right text-slate-300">{item.pecas}</td>
                              <td className="p-3 text-right text-white font-medium">{item.quantidade}</td>
                              <td className="p-3 text-right text-blue-400 font-medium">{formatPeso(item.pesoTotal)}</td>
                              <td className="p-3 text-slate-400 text-xs">{item.material}</td>
                              <td className="p-3 text-center">
                                <span className={cn("px-2 py-0.5 rounded text-xs", corPrioridade(item.prioridade))}>
                                  {item.prioridade}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {itensImportados.length > 50 && (
                      <div className="p-3 bg-slate-800 text-center text-slate-400 text-sm border-t border-slate-700">
                        Mostrando 50 de {itensImportados.length} conjuntos
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between p-6 border-t border-slate-700 bg-slate-800/50">
              <div className="text-sm text-slate-400">
                {etapaModal === 1 && "Passo 1 de 3: Selecione uma obra"}
                {etapaModal === 2 && "Passo 2 de 3: Selecione a lista de conjuntos"}
                {etapaModal === 3 && `Passo 3 de 3: ${itensImportados.length} conjuntos prontos para importar`}
              </div>
              <div className="flex gap-3">
                <Dialog.Close asChild>
                  <Button variant="outline" className="border-slate-600 text-slate-300">Cancelar</Button>
                </Dialog.Close>
                {etapaModal === 3 && (
                  <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={confirmarImportacao}>
                    <Play className="h-4 w-4 mr-2" />
                    Iniciar Produção ({itensImportados.length} conjuntos)
                  </Button>
                )}
              </div>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* ===== MODAL LANÇAMENTO DE PRODUÇÃO POR FUNCIONÁRIO ===== */}
      {/* Substitui o antigo FuncionarioSelectorModal — agora todas as
          etapas (Corte/Fabricação/Solda/Pintura/Montagem/Expedição) são
          editáveis simultaneamente para uma ou várias peças. */}
      <LancamentoProducaoModal
        isOpen={modalLancamento}
        onClose={() => setModalLancamento(false)}
        pecas={pecasLancamento}
        defaultEtapa={etapaLancamento}
        onSaved={async () => {
          // Recarrega as peças do Supabase para refletir a mudança de etapa
          // feita pelo botão "Avançar" do LancamentoProducaoModal
          try { await reloadPecas?.(); } catch (e) { console.warn('[Kanban] reloadPecas falhou:', e); }
          setModalLancamento(false);
        }}
      />
      <RastreioPecaDialog
        open={rastreio.open}
        onOpenChange={(v) => setRastreio((r) => ({ ...r, open: v }))}
        marcaInicial={rastreio.marca}
        pecas={pecasSupabase || []}
        obraIds={obraIdsEscopo}
        funcionarios={funcionariosCtx || []}
        obras={obras || []}
      />
    </div>
  );
}

// ==========================================
// Corte das posições × marca (dados reais)
// ==========================================
const STATUS_LIB = {
  liberada: { txt: 'Corte completo — liberada', cls: 'text-emerald-400', bar: 'bg-emerald-500' },
  parcial: { txt: 'Liberada parcialmente', cls: 'text-amber-400', bar: 'bg-amber-500' },
  aguardando_corte: { txt: 'Aguardando corte', cls: 'text-slate-300', bar: 'bg-blue-500' },
  sem_composicao: { txt: 'Sem composição de posições', cls: 'text-slate-500', bar: 'bg-slate-600' },
  em_producao: { txt: 'Em produção', cls: 'text-sky-400', bar: 'bg-sky-500' },
};

function LiberacaoCorte({ info }) {
  if (!info) return null;
  const st = STATUS_LIB[info.status] || STATUS_LIB.aguardando_corte;
  const pct = info.pctCorte ?? 0;
  return (
    <div className="mt-2 pt-2 border-t border-slate-700/50" title={info.posicoes.map(p => `POS ${p.pos}: ${Math.min(p.cortadaPos, p.necessaria)}/${p.necessaria}`).join('\n')}>
      <div className="flex items-center justify-between mb-1">
        <span className="text-[10px] text-slate-400 flex items-center gap-1"><Scissors className="h-3 w-3" />Corte</span>
        <span className={`text-[10px] font-mono ${st.cls}`}>
          {info.composicao === 'sem' ? '—' : `${info.liberadasAguardando}/${info.qtdAguardando} un · ${pct}%`}
        </span>
      </div>
      {info.composicao !== 'sem' && (
        <div className="w-full h-1.5 bg-slate-700 rounded-full overflow-hidden">
          <div className={`h-full ${st.bar} rounded-full transition-all`} style={{ width: `${pct}%` }} />
        </div>
      )}
      <div className={`text-[9px] text-center mt-1 font-medium ${st.cls}`}>{st.txt}</div>
    </div>
  );
}

function PosicoesMarca({ info }) {
  if (!info) return null;
  if (info.composicao === 'sem') {
    return (
      <div className="bg-slate-800/50 border border-slate-700 rounded-lg p-4 text-xs text-slate-400">
        <p className="text-slate-300 text-sm font-medium flex items-center gap-1 mb-1"><Layers className="h-4 w-4" /> Posições de corte</p>
        Composição desta marca ainda não cadastrada. Importe a lista de posições (com a coluna Conjunto) no Kanban de Corte.
      </div>
    );
  }
  const st = STATUS_LIB[info.status] || STATUS_LIB.aguardando_corte;
  return (
    <div className="bg-cyan-500/10 border border-cyan-500/30 rounded-lg p-4">
      <div className="flex items-center justify-between mb-2">
        <p className="text-cyan-400 text-sm font-medium flex items-center gap-1">
          <Layers className="h-4 w-4" /> Posições de corte {info.composicao === 'automatica' && <span className="text-[10px] text-slate-400">(peça única)</span>}{info.composicao === 'estimada' && <span className="text-[10px] text-amber-300" title="Estimada pela lista de corte e perfil principal (sem a lista de conjuntos do Tekla). A importação da composição real substitui.">(estimada)</span>}
        </p>
        <span className={`text-xs font-mono ${st.cls}`}>{info.pctCorte ?? 0}% · {st.txt}</span>
      </div>
      <div className="w-full h-2 bg-slate-700 rounded-full overflow-hidden mb-3">
        <div className={`h-full ${st.bar} rounded-full transition-all`} style={{ width: `${info.pctCorte ?? 0}%` }} />
      </div>
      <div className="max-h-48 overflow-y-auto space-y-1">
        {info.posicoes.map((p) => {
          const croqui = getCroquiByMarca(p.pos);
          const ok = p.cortadaPos >= p.necessaria;
          return (
            <div key={p.pos} className={cn('flex items-center justify-between py-1.5 px-2 rounded text-xs', ok ? 'bg-emerald-500/10' : 'bg-slate-800/50')}>
              <div className="flex items-center gap-2">
                <span className={cn('w-2 h-2 rounded-full', ok ? 'bg-emerald-500' : p.existe ? 'bg-amber-500' : 'bg-red-500')} />
                <span className="font-mono text-white">POS {p.pos}</span>
                <span className="text-slate-400">{p.qtdPorUn}/un</span>
                {!p.existe && <span className="text-red-400">não está na lista de corte</span>}
              </div>
              <div className="flex items-center gap-3">
                <span className={cn('font-mono', ok ? 'text-emerald-400' : 'text-slate-300')}>
                  {Math.min(p.cortadaPos, p.necessaria)}/{p.necessaria} cortadas
                </span>
                {croqui?.pdf && (
                  <a href={croqui.pdf} target="_blank" rel="noopener noreferrer" className="text-cyan-400 hover:text-cyan-300" onClick={(e) => e.stopPropagation()}>
                    <FileText className="h-3 w-3" />
                  </a>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <div className="mt-2 text-[11px] text-slate-400">
        {info.liberadasAguardando}/{info.qtdAguardando} un aguardando liberada(s) para fabricação · {info.qtdEmProducao} un já em produção
      </div>
    </div>
  );
}
