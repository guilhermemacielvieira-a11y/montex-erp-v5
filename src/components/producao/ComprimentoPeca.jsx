// ============================================================
// Comprimento da peça (mm por unidade) — exibe e permite cadastrar
// ============================================================
// Peça única já vem da lista de corte (trigger no banco). Marca composta sem
// composição fica vazia: aqui o usuário informa e grava em TODAS as linhas da
// marca na obra (peça + divididas). Usado nos relatórios de produção.
// ============================================================
import React, { useEffect, useState } from 'react';
import { Pencil, Ruler, Check, X, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/api/supabaseClient';

const fmtMm = (mm) => `${Math.round(mm).toLocaleString('pt-BR')} mm`;
const fmtM = (m) => `${m.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m`;

export default function ComprimentoPeca({ obraId, marca, comprimento, quantidade = 1, onSalvo }) {
  const [editando, setEditando] = useState(false);
  const [valor, setValor] = useState('');
  const [salvando, setSalvando] = useState(false);
  const atual = Number(comprimento) > 0 ? Number(comprimento) : null;
  useEffect(() => { setValor(atual ? String(atual) : ''); setEditando(false); }, [atual, marca, obraId]);

  const salvar = async () => {
    const mm = Number(String(valor).replace(',', '.'));
    if (!(mm > 0) || mm > 100000) { toast.error('Informe o comprimento em mm (ex.: 6000)'); return; }
    if (!obraId || !marca) { toast.error('Peça sem obra/marca'); return; }
    setSalvando(true);
    const { error } = await supabase.from('pecas_producao').update({ comprimento: mm }).eq('obra_id', obraId).eq('marca', marca);
    setSalvando(false);
    if (error) { toast.error(`Erro ao salvar: ${error.message}`); return; }
    toast.success(`${marca}: comprimento ${fmtMm(mm)}`);
    setEditando(false);
    onSalvo?.(mm);
  };

  return (
    <div className="bg-slate-800/50 rounded-lg p-4" data-testid="comprimento-peca">
      <p className="text-slate-400 text-sm flex items-center gap-1"><Ruler className="h-4 w-4" /> Comprimento (por unidade)</p>
      {!editando ? (
        <div className="flex items-center gap-2">
          <p className={atual ? 'text-white font-medium' : 'text-amber-300 text-sm'}>
            {atual ? `${fmtMm(atual)} · ${fmtM((atual * (quantidade || 1)) / 1000)} no total` : 'Não cadastrado'}
          </p>
          <button type="button" onClick={() => setEditando(true)} aria-label="Editar comprimento"
            className="ml-auto rounded p-1 text-slate-400 hover:bg-slate-700 hover:text-white"><Pencil className="h-4 w-4" /></button>
        </div>
      ) : (
        <div className="mt-1 flex items-center gap-2">
          <input type="number" inputMode="decimal" min="1" step="1" value={valor} autoFocus
            onChange={(e) => setValor(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') salvar(); }}
            className="w-32 rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-sm text-white" placeholder="mm" />
          <span className="text-xs text-slate-400">mm · vale para todas as unidades da marca</span>
          <button type="button" onClick={salvar} disabled={salvando} aria-label="Salvar comprimento"
            className="ml-auto rounded p-1 text-emerald-400 hover:bg-slate-700">{salvando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}</button>
          <button type="button" onClick={() => setEditando(false)} aria-label="Cancelar" className="rounded p-1 text-slate-400 hover:bg-slate-700"><X className="h-4 w-4" /></button>
        </div>
      )}
    </div>
  );
}
