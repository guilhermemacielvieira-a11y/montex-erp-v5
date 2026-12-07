// ============================================================
// Importar comprimentos das peças (marcas) por planilha
// ============================================================
// Planilha com Marca + Comprimento (mm ou m). Prévia: preencher · alterar
// (só com "sobrescrever") · iguais · não encontradas. Grava em lote na RPC
// pecas_definir_comprimentos (todas as linhas da marca na obra).
// Motor: services/importarComprimentos.js (testado).
// ============================================================
import React, { useMemo, useState } from 'react';
import { Upload, Loader2, AlertTriangle, Download, Ruler } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { supabase } from '@/api/supabaseClient';
import { parsePlanilhaComprimentos, planoComprimentos, modeloComprimentos } from '@/services/importarComprimentos';

const mm = (v) => (v > 0 ? `${Math.round(v).toLocaleString('pt-BR')} mm` : '—');

function Lista({ titulo, cor, itens, mostrarAtual = false }) {
  if (!itens.length) return null;
  return (
    <div className="mt-3">
      <div className={`text-xs font-semibold ${cor}`}>{titulo} ({itens.length})</div>
      <div className="mt-1 max-h-40 overflow-auto rounded border border-slate-700/60">
        <table className="w-full text-xs">
          <tbody>
            {itens.slice(0, 300).map((l) => (
              <tr key={l.marca} className="border-b border-slate-800/70">
                <td className="px-2 py-1 font-medium text-slate-200">{l.marca}</td>
                <td className="px-2 py-1 text-slate-400">{l.tipo || ''}</td>
                {mostrarAtual && <td className="px-2 py-1 text-right text-slate-500">{mm(l.atualMm)} →</td>}
                <td className="px-2 py-1 text-right text-slate-200">{mm(l.comprimentoMm)}</td>
                {l.qtd != null && <td className="px-2 py-1 text-right text-slate-500">{l.qtd} un</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function ImportarComprimentosDialog({ open, onOpenChange, obra, pecasObra = [], onImportado }) {
  const [arquivo, setArquivo] = useState(null);
  const [lido, setLido] = useState(null);
  const [erro, setErro] = useState(null);
  const [sobrescrever, setSobrescrever] = useState(false);
  const [salvando, setSalvando] = useState(false);

  const plano = useMemo(() => (lido ? planoComprimentos(lido.itens, pecasObra, { sobrescrever }) : null), [lido, pecasObra, sobrescrever]);
  const semComprimento = useMemo(() => {
    const marcas = new Map();
    for (const p of pecasObra) {
      const m = String(p.marca || '').toUpperCase();
      if (!m) continue;
      marcas.set(m, Math.max(marcas.get(m) || 0, Number(p.comprimento) || 0));
    }
    let n = 0; for (const v of marcas.values()) if (!(v > 0)) n += 1;
    return { total: marcas.size, sem: n };
  }, [pecasObra]);

  const limpar = () => { setArquivo(null); setLido(null); setErro(null); };
  const fechar = (v) => { if (!v) limpar(); onOpenChange?.(v); };

  const lerArquivo = async (file) => {
    limpar();
    if (!file) return;
    setArquivo(file);
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const linhas = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' });
      const r = parsePlanilhaComprimentos(linhas);
      if (!r.itens.length) setErro(r.avisos[0] || 'Nenhuma marca com comprimento encontrada na planilha.');
      setLido(r);
    } catch (e) {
      setErro(`Não foi possível ler a planilha: ${e.message}`);
    }
  };

  const baixarModelo = async () => {
    const XLSX = await import('xlsx');
    const ws = XLSX.utils.aoa_to_sheet(modeloComprimentos(pecasObra));
    ws['!cols'] = [{ wch: 14 }, { wch: 18 }, { wch: 22 }, { wch: 8 }, { wch: 18 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Comprimentos');
    XLSX.writeFile(wb, `comprimentos_${String(obra?.codigo || obra?.id || 'obra').replace(/[^\w.-]+/g, '_')}.xlsx`);
  };

  const importar = async () => {
    if (!plano?.aplicar.length || !obra?.id) return;
    setSalvando(true);
    const { data, error } = await supabase.rpc('pecas_definir_comprimentos', {
      p_obra: obra.id,
      p_itens: plano.aplicar.map((l) => ({ marca: l.marca, mm: l.comprimentoMm })),
      p_sobrescrever: sobrescrever,
    });
    setSalvando(false);
    if (error) { setErro(`Erro ao gravar: ${error.message}`); return; }
    toast.success(`Comprimentos gravados: ${data?.marcas ?? plano.aplicar.length} marca(s), ${data?.linhas ?? 0} linha(s) de peça`);
    onImportado?.(data);
    fechar(false);
  };

  return (
    <Dialog open={open} onOpenChange={fechar}>
      <DialogContent className="max-w-2xl bg-slate-900 border-slate-700 text-slate-100">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Ruler className="h-5 w-5 text-cyan-400" /> Importar comprimentos das peças</DialogTitle>
          <DialogDescription className="text-slate-400">
            {obra ? `${obra.codigo ? obra.codigo + ' · ' : ''}${obra.nome || ''}` : ''} — planilha com uma coluna de <b>Marca</b> (ou Conjunto / Assembly mark) e uma de <b>Comprimento</b> (ou Length), em mm ou m.
            Vale para todas as unidades da marca.
          </DialogDescription>
        </DialogHeader>

        <div className="rounded-lg border border-slate-700/60 bg-slate-800/40 p-3 text-xs text-slate-300">
          {semComprimento.sem} de {semComprimento.total} marcas desta obra estão sem comprimento.
          <button type="button" onClick={baixarModelo} className="ml-2 inline-flex items-center gap-1 text-cyan-300 underline">
            <Download className="h-3.5 w-3.5" /> Baixar modelo com as marcas da obra
          </button>
        </div>

        <label className="mt-2 flex cursor-pointer items-center justify-center gap-2 rounded-lg border-2 border-dashed border-slate-600 p-4 text-sm text-slate-300 hover:border-cyan-500">
          <Upload className="h-4 w-4" />
          {arquivo ? arquivo.name : 'Escolher planilha (.xlsx, .xls, .csv)'}
          <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => lerArquivo(e.target.files?.[0])} />
        </label>

        {erro && <div className="mt-2 flex items-start gap-2 text-xs text-red-300"><AlertTriangle className="h-4 w-4 shrink-0" /> {erro}</div>}

        {lido?.itens.length > 0 && plano && (
          <div className="mt-2" data-testid="previa-comprimentos">
            <div className="text-xs text-slate-400">
              {lido.itens.length} marca(s) lidas · colunas “{lido.colunas.marca}” e “{lido.colunas.comprimento}” · unidade <b>{lido.unidade === 'm' ? 'metros' : 'milímetros'}</b>
            </div>
            {lido.avisos.length > 0 && (
              <ul className="mt-1 list-disc pl-5 text-[11px] text-amber-300">
                {lido.avisos.slice(0, 6).map((a) => <li key={a}>{a}</li>)}
                {lido.avisos.length > 6 && <li>… e mais {lido.avisos.length - 6}</li>}
              </ul>
            )}
            <Lista titulo="Vão ser preenchidas" cor="text-emerald-300" itens={plano.preencher} />
            <Lista titulo={sobrescrever ? 'Vão ser alteradas' : 'Já têm outro comprimento (mantidas)'} cor={sobrescrever ? 'text-amber-300' : 'text-slate-400'}
              itens={sobrescrever ? plano.alterar : plano.manter} mostrarAtual />
            {plano.iguais.length > 0 && <div className="mt-2 text-xs text-slate-500">{plano.iguais.length} marca(s) já com o mesmo comprimento.</div>}
            <Lista titulo="Não encontradas nesta obra (ignoradas)" cor="text-red-300" itens={plano.naoEncontradas} />
            <label className="mt-3 flex items-center gap-2 text-xs text-slate-300">
              <input type="checkbox" checked={sobrescrever} onChange={(e) => setSobrescrever(e.target.checked)} />
              Sobrescrever comprimentos já cadastrados
            </label>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" className="border-slate-600 text-slate-300" onClick={() => fechar(false)}>Cancelar</Button>
          <Button onClick={importar} disabled={salvando || !plano?.aplicar.length} className="bg-cyan-600 hover:bg-cyan-500">
            {salvando ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}
            Gravar {plano?.aplicar.length || 0} marca(s){plano?.unidadesAfetadas ? ` · ${plano.unidadesAfetadas} un` : ''}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
