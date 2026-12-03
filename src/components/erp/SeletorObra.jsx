/**
 * MONTEX ERP Premium - Seletor de Obra Global
 *
 * Componente para selecionar a obra ativa em toda a aplicação
 */

import React from 'react';
import { motion } from 'framer-motion';
import {
  Building2,
  ChevronDown,
  Check,
  AlertCircle,
  Clock,
  Hammer,
  Truck,
  CheckCircle2,
  Factory,
  Layers,
  Globe
} from 'lucide-react';
import * as Select from '@radix-ui/react-select';
import { useObras } from '../../contexts/ERPContext';
import { STATUS_OBRA } from '../../data/constants';
import { OBRA_GERAL, GRUPOS_OBRAS, rotuloEscopo, isEscopoGeral, grupoDoEscopo } from '../../lib/escopoObra';

// Dispositivo de toque (dedo, não mouse): iPhone, iPad, Android
function usePonteiroGrosso() {
  const consulta = '(pointer: coarse)';
  const [grosso, setGrosso] = React.useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(consulta).matches);
  React.useEffect(() => {
    const mq = window.matchMedia?.(consulta);
    if (!mq) return undefined;
    const fn = () => setGrosso(mq.matches);
    mq.addEventListener?.('change', fn);
    return () => mq.removeEventListener?.('change', fn);
  }, []);
  return grosso;
}

// Opções fixas do topo: Geral (padrão) + grupos consolidados
const itemClass = 'flex items-center gap-3 px-3 py-2 rounded-lg cursor-pointer hover:bg-slate-700/50 outline-none data-[highlighted]:bg-slate-700/50';
function OpcoesEscopo() {
  return (
    <>
      <Select.Item value={OBRA_GERAL} className={itemClass}>
        <Globe className="w-4 h-4 text-cyan-400" />
        <div className="flex-1 min-w-0">
          <Select.ItemText><span className="text-sm text-white font-medium">Geral</span></Select.ItemText>
          <div className="text-xs text-slate-400 truncate">Todas as obras · financeiro da fábrica</div>
        </div>
        <Select.ItemIndicator><Check className="w-4 h-4 text-orange-400" /></Select.ItemIndicator>
      </Select.Item>
      {Object.values(GRUPOS_OBRAS).map(g => (
        <Select.Item key={g.id} value={g.id} className={itemClass}>
          <Layers className="w-4 h-4 text-purple-400" />
          <div className="flex-1 min-w-0">
            <Select.ItemText><span className="text-sm text-white font-medium truncate">{g.label}</span></Select.ItemText>
            <div className="text-xs text-slate-400 truncate">Grupo · {g.obraIds.length} obras</div>
          </div>
          <Select.ItemIndicator><Check className="w-4 h-4 text-orange-400" /></Select.ItemIndicator>
        </Select.Item>
      ))}
      <Select.Separator className="h-px bg-slate-700 my-1" />
    </>
  );
}

const statusConfig = {
  [STATUS_OBRA.ORCAMENTO]: { label: 'Orçamento', color: 'text-gray-400', bg: 'bg-gray-500/20', icon: Clock },
  [STATUS_OBRA.APROVADA]: { label: 'Aprovada', color: 'text-green-400', bg: 'bg-green-500/20', icon: Check },
  [STATUS_OBRA.EM_PROJETO]: { label: 'Em Projeto', color: 'text-blue-400', bg: 'bg-blue-500/20', icon: Building2 },
  [STATUS_OBRA.AGUARDANDO_MATERIAL]: { label: 'Aguard. Material', color: 'text-yellow-400', bg: 'bg-yellow-500/20', icon: AlertCircle },
  [STATUS_OBRA.EM_PRODUCAO]: { label: 'Em Produção', color: 'text-orange-400', bg: 'bg-orange-500/20', icon: Factory },
  [STATUS_OBRA.EM_EXPEDICAO]: { label: 'Em Expedição', color: 'text-cyan-400', bg: 'bg-cyan-500/20', icon: Truck },
  [STATUS_OBRA.EM_MONTAGEM]: { label: 'Em Montagem', color: 'text-purple-400', bg: 'bg-purple-500/20', icon: Hammer },
  [STATUS_OBRA.CONCLUIDA]: { label: 'Concluída', color: 'text-emerald-400', bg: 'bg-emerald-500/20', icon: CheckCircle2 },
  [STATUS_OBRA.CANCELADA]: { label: 'Cancelada', color: 'text-red-400', bg: 'bg-red-500/20', icon: AlertCircle },
  // Aliases para status do Supabase
  'ativo': { label: 'Em Produção', color: 'text-orange-400', bg: 'bg-orange-500/20', icon: Factory },
  'concluido': { label: 'Concluída', color: 'text-emerald-400', bg: 'bg-emerald-500/20', icon: CheckCircle2 },
  'pausado': { label: 'Pausada', color: 'text-yellow-400', bg: 'bg-yellow-500/20', icon: AlertCircle },
  'cancelado': { label: 'Cancelada', color: 'text-red-400', bg: 'bg-red-500/20', icon: AlertCircle }
};

export default function SeletorObra({ compact = false }) {
  const { obras, escopoObra, obraAtualData, setObraAtual } = useObras();
  const valorEscopo = escopoObra || OBRA_GERAL;
  const geral = isEscopoGeral(valorEscopo);
  const grupo = grupoDoEscopo(valorEscopo);

  const obrasAtivas = obras.filter(o => o.status !== STATUS_OBRA.CANCELADA);
  const toqueNativo = usePonteiroGrosso();

  const StatusIcon = obraAtualData ? statusConfig[obraAtualData.status]?.icon || Building2 : Building2;
  const statusInfo = obraAtualData ? statusConfig[obraAtualData.status] : null;

  // Tela de toque (iPhone/iPad): o Select do Radix falha no Safari iOS (lista
  // não rola / toque não seleciona). Usa o <select> NATIVO (roleta do sistema),
  // invisível por cima do mesmo botão visual.
  if (compact && toqueNativo) {
    return (
      <div className="relative inline-flex min-w-0 max-w-full">
        <div className="flex items-center gap-2 px-3 py-2 bg-slate-800/50 border border-slate-700/50 rounded-lg min-w-0 pointer-events-none">
          <Building2 className="w-4 h-4 text-orange-400 shrink-0" />
          <span className="text-sm text-white font-medium truncate max-w-[200px]">{rotuloEscopo(valorEscopo, obras)}</span>
          <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
        </div>
        <select
          aria-label="Selecionar obra"
          data-testid="seletor-obra-nativo"
          value={valorEscopo}
          onChange={(e) => setObraAtual(e.target.value)}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer text-base"
        >
          <optgroup label="Visão">
            <option value={OBRA_GERAL}>Geral (todas as obras)</option>
            {Object.values(GRUPOS_OBRAS).map(g => <option key={g.id} value={g.id}>{g.label}</option>)}
          </optgroup>
          <optgroup label="Obras">
            {obrasAtivas.map(o => <option key={o.id} value={o.id}>{o.codigo ? `${o.codigo} · ` : ''}{o.nome}</option>)}
          </optgroup>
        </select>
      </div>
    );
  }

  if (compact) {
    return (
      <Select.Root value={valorEscopo} onValueChange={setObraAtual}>
        <Select.Trigger className="flex items-center gap-2 px-3 py-2 bg-slate-800/50 border border-slate-700/50 rounded-lg hover:bg-slate-700/50 transition-colors outline-none cursor-pointer">
          <Building2 className="w-4 h-4 text-orange-400" />
          <Select.Value>
            <span className="text-sm text-white font-medium truncate max-w-[200px]">
              {rotuloEscopo(valorEscopo, obras)}
            </span>
          </Select.Value>
          <ChevronDown className="w-4 h-4 text-slate-400" />
        </Select.Trigger>

        <Select.Portal>
          <Select.Content
            position="popper"
            sideOffset={8}
            className="bg-slate-800 border border-slate-700 rounded-xl shadow-2xl overflow-hidden z-[9999] min-w-[300px]"
          >
            <Select.Viewport className="p-2 max-h-[400px]">
              <OpcoesEscopo />
              {obrasAtivas.map(obra => {
                const Icon = statusConfig[obra.status]?.icon || Building2;
                return (
                  <Select.Item
                    key={obra.id}
                    value={obra.id}
                    className="flex items-center gap-3 px-3 py-2 rounded-lg cursor-pointer hover:bg-slate-700/50 outline-none data-[highlighted]:bg-slate-700/50"
                  >
                    <Icon className={`w-4 h-4 ${statusConfig[obra.status]?.color}`} />
                    <div className="flex-1 min-w-0">
                      <div className="text-sm text-white font-medium truncate">{obra.codigo}</div>
                      <div className="text-xs text-slate-400 truncate">{obra.nome}</div>
                    </div>
                    <Select.ItemIndicator>
                      <Check className="w-4 h-4 text-orange-400" />
                    </Select.ItemIndicator>
                  </Select.Item>
                );
              })}
            </Select.Viewport>
          </Select.Content>
        </Select.Portal>
      </Select.Root>
    );
  }

  return (
    <div className="bg-gradient-to-br from-slate-800/80 to-slate-900/80 backdrop-blur-xl rounded-2xl border border-slate-700/50 p-4">
      <div className="flex items-center gap-3 mb-3">
        <div className={`p-2 rounded-xl ${statusInfo?.bg || 'bg-slate-700/50'}`}>
          <StatusIcon className={`w-5 h-5 ${statusInfo?.color || 'text-slate-400'}`} />
        </div>
        <div>
          <div className="text-xs text-slate-400 uppercase tracking-wider">Obra Ativa</div>
          <div className={`text-xs font-medium ${statusInfo?.color || 'text-slate-400'}`}>
            {statusInfo?.label || (geral ? 'Sem obra selecionada' : grupo ? 'Consolidado' : 'Nenhuma')}
          </div>
        </div>
      </div>

      <Select.Root value={valorEscopo} onValueChange={setObraAtual}>
        <Select.Trigger className="w-full flex items-center justify-between gap-3 px-4 py-3 bg-slate-900/50 border border-slate-700/50 rounded-xl hover:bg-slate-800/50 transition-colors outline-none group">
          <div className="flex-1 text-left min-w-0">
            <div className="text-lg font-bold text-white truncate">
              {obraAtualData?.codigo || (geral ? 'Geral' : grupo ? 'Grupo' : 'Selecione')}
            </div>
            <div className="text-sm text-slate-400 truncate">
              {obraAtualData?.nome || (geral ? 'Todas as obras' : grupo ? grupo.label : 'Nenhuma obra selecionada')}
            </div>
          </div>
          <ChevronDown className="w-5 h-5 text-slate-400 group-hover:text-white transition-colors" />
        </Select.Trigger>

        <Select.Portal>
          <Select.Content
            position="popper"
            sideOffset={8}
            className="bg-slate-800 border border-slate-700 rounded-xl shadow-2xl overflow-hidden z-[9999] min-w-[320px]"
          >
            <Select.Viewport className="p-2 max-h-[400px]">
              <OpcoesEscopo />
              {obrasAtivas.map(obra => {
                const Icon = statusConfig[obra.status]?.icon || Building2;
                const info = statusConfig[obra.status];
                const pe2 = obra.pesoPorEtapa;
                const progressoTotal = pe2 && pe2.total > 0
                  ? ((pe2.corte + pe2.fabricacao + pe2.solda + pe2.pintura + pe2.expedicao + pe2.montagem) / (6 * pe2.total)) * 100
                  : Object.values(obra.progresso || {}).reduce((a, b) => a + b, 0) / 6;

                return (
                  <Select.Item
                    key={obra.id}
                    value={obra.id}
                    className="flex items-start gap-3 px-3 py-3 rounded-xl cursor-pointer hover:bg-slate-700/50 outline-none data-[highlighted]:bg-slate-700/50 mb-1"
                  >
                    <div className={`p-2 rounded-lg ${info?.bg}`}>
                      <Icon className={`w-5 h-5 ${info?.color}`} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold text-white">{obra.codigo}</span>
                        <span className={`text-xs px-2 py-0.5 rounded-full ${info?.bg} ${info?.color}`}>
                          {info?.label}
                        </span>
                      </div>
                      <div className="text-sm text-slate-300 truncate mt-0.5">{obra.nome}</div>
                      <div className="flex items-center gap-3 mt-2 text-xs text-slate-500">
                        <span>{(Number(obra.pesoTotal) || 0).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} kg</span>
                        <span>•</span>
                        <span>R$ {(obra.valorContrato / 1000000).toFixed(2)}M</span>
                        <span>•</span>
                        <span>{progressoTotal.toFixed(0)}% concluído</span>
                      </div>
                      {/* Barra de progresso */}
                      <div className="mt-2 h-1.5 bg-slate-700 rounded-full overflow-hidden">
                        <motion.div
                          initial={{ width: 0 }}
                          animate={{ width: `${progressoTotal}%` }}
                          className="h-full bg-gradient-to-r from-orange-500 to-amber-500 rounded-full"
                        />
                      </div>
                    </div>
                    <Select.ItemIndicator className="flex items-center">
                      <Check className="w-5 h-5 text-orange-400" />
                    </Select.ItemIndicator>
                  </Select.Item>
                );
              })}
            </Select.Viewport>
          </Select.Content>
        </Select.Portal>
      </Select.Root>

      {/* Info da obra selecionada */}
      {obraAtualData && (() => {
        const pe = obraAtualData.pesoPorEtapa;
        const pesoTotal = obraAtualData.pesoTotal || 0;
        // Peso produzido (pintado) = peso real das pecas que passaram por pintura
        const pesoProduzido = pe ? pe.pintura : (pesoTotal * ((obraAtualData.progresso?.pintura || 0) / 100));
        // Em processo = peso das pecas em corte ate solda (corte - pintura em peso)
        const pesoEmProcesso = pe ? Math.max(0, pe.corte - pe.pintura) : (pesoTotal * (Math.max(0, ((obraAtualData.progresso?.corte || 0) - (obraAtualData.progresso?.pintura || 0))) / 100));
        // Progresso = média ponderada das etapas aplicáveis à obra
        // 🔧 FIX: nem toda obra tem etapa de montagem (ex: TMC-CC027 é fornecimento
        // puro, só vai até expedição). Antes dividia por 6 fixo → 83% mesmo com tudo
        // pronto. Agora detectamos a maior etapa atingida e usamos como divisor.
        // - Obra que para em "expedição" → divisor 5 (corte/fab/solda/pintura/expedição)
        // - Obra que chega a "montagem" → divisor 6 (inclui montagem em campo)
        const progresso = (() => {
          if (!pe || pe.total <= 0) {
            return Object.values(obraAtualData.progresso || {}).reduce((a, b) => a + b, 0) / 6 | 0;
          }
          const valores = [pe.corte, pe.fabricacao, pe.solda, pe.pintura, pe.expedicao, pe.montagem];
          let ultimaEtapa = 0;
          valores.forEach((v, i) => { if (v > 0) ultimaEtapa = i + 1; });
          if (ultimaEtapa < 1) return 0;
          const numerador = valores.slice(0, ultimaEtapa).reduce((s, v) => s + v, 0);
          return Math.round((numerador / (ultimaEtapa * pe.total)) * 100);
        })();

        return (
        <div className="mt-4 grid grid-cols-2 gap-2">
          <div className="bg-slate-900/50 rounded-lg p-2 text-center">
            <div className="text-lg font-bold text-white">
              {(Number(pesoTotal) || 0).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} kg
            </div>
            <div className="text-xs text-slate-400">Peso Total</div>
          </div>
          <div className="bg-slate-900/50 rounded-lg p-2 text-center">
            <div className="text-lg font-bold text-emerald-400">
              {(Number(pesoProduzido) || 0).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} kg
            </div>
            <div className="text-xs text-slate-400">Produzido (Pintado)</div>
          </div>
          <div className="bg-slate-900/50 rounded-lg p-2 text-center">
            <div className="text-lg font-bold text-amber-400">
              {(Number(pesoEmProcesso) || 0).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} kg
            </div>
            <div className="text-xs text-slate-400">Em Processo</div>
          </div>
          <div className="bg-slate-900/50 rounded-lg p-2 text-center">
            <div className="text-lg font-bold text-white">
              {progresso}%
            </div>
            <div className="text-xs text-slate-400">Progresso</div>
          </div>
        </div>
        );
      })()}
    </div>
  );
}
