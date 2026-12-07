// ============================================================
// Importar COMPOSIÇÃO das marcas (MARCA × POSIÇÃO × qtd/unidade)
// ============================================================
// Só a composição — não mexe na lista de corte. Planilha plana (Marca |
// Posição | Qtd) ou hierárquica do Tekla (linha sem perfil = marca). Prévia:
// marcas novas / substituídas / iguais, posições que não estão na lista de
// corte e marcas fora da obra. Grava na RPC composicao_importar. Com a
// composição, a liberação da marca e a baixa automática ao fabricar passam a
// ser EXATAS por posição. Motor: services/importarComposicao.js (testado).
// ============================================================
import React, { useMemo, useState } from 'react';
import { Upload, Loader2, AlertTriangle, Layers } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { supabase } from '@/api/supabaseClient';
import { parsePlanilhaComposicao, planoComposicao } from '@/services/importarComposicao';

const ROT = { nova: ['nova', 'text-emerald-300'], substitui: ['substitui', 'text-amber-300'], igual: ['igual', 'text-slate-500'] };

export default function ImportarComposicaoDialog({ open, onOpenChange, obra, pecasObra = [], cortes = [], composicaoAtual = [], onImportado }) {
  const [arquivo, setArquivo] = useState(null);
  const [linhas, setLinhas] = useState(null);
  const [modoQtd, setModoQtd] = useState('unidade');
  const [erro, setErro] = useState(null);
  const [salvando, setSalvando] = useState(false);

  const qtdPorMarca = useMemo(() => {
    const m = new Map();
    for (const p of pecasObra) { const k = String(p.marca || '').trim().toUpperCase(); if (k) m.set(k, (m.get(k) || 0) + (Number(p.quantidade) || 1)); }
    return m;
  }, [pecasObra]);
  const lido = useMemo(() => (linhas ? parsePlanilhaComposicao(linhas, { qtdPorMarca, modoQtd }) : null), [linhas, qtdPorMarca, modoQtd]);
  const plano = useMemo(() => (lido?.itens.length ? planoComposicao(lido.itens, { pecasObra, cortes, composicaoAtual }) : null), [lido, pecasObra, cortes, composicaoAtual]);
  const comComposicao = useMemo(() => new Set(composicaoAtual.map((c) => String(c.marca).toUpperCase())).size, [composicaoAtual]);

  const limpar = () => { setArquivo(null); setLinhas(null); setErro(null); };
  const fechar = (v) => { if (salvando) return; if (!v) limpar(); onOpenChange?.(v); };

  const lerArquivo = async (file) => {
    limpar();
    if (!file) return;
    setArquivo(file);
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      setLinhas(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' }));
    } catch (e) {
      setErro(`Não foi possível ler a planilha: ${e.message}`);
    }
  };

  const gravar = async () => {
    if (!plano?.aplicar.length || !obra?.id) return;
    setSalvando(true);
    setErro(null);
    const { data, error } = await supabase.rpc('composicao_importar', {
      p_obra: obra.id,
      p_itens: plano.aplicar.map((i) => ({ marca: i.marca, pos: i.pos, qtd: i.qtdPorUnidade })),
      p_substituir: true,
    });
    setSalvando(false);
    if (error) { setErro(`Erro ao gravar: ${error.message}`); return; }
    toast.success(`Composição gravada: ${data?.marcas ?? 0} marca(s), ${data?.ligacoes ?? 0} ligação(ões) marca × posição`);
    onImportado?.(data);
    limpar();
    onOpenChange?.(false);
  };

  return (
    <Dialog open={open} onOpenChange={fechar}>
      <DialogContent className="max-w-2xl bg-slate-900 border-slate-700 text-slate-100">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Layers className="h-5 w-5 text-violet-400" /> Importar composição das marcas</DialogTitle>
          <DialogDescription className="text-slate-400">
            {obra ? `${obra.codigo ? obra.codigo + ' · ' : ''}${obra.nome || ''}` : ''} — quais posições (POS) formam cada marca e quantas por unidade.
            Planilha plana (<b>Marca</b> | <b>Posição</b> | <b>Qtd</b>) ou a lista hierárquica do Tekla (linha sem perfil = marca). Não altera a lista de corte.
          </DialogDescription>
        </DialogHeader>

        <div className="rounded-lg border border-slate-700/60 bg-slate-800/40 p-3 text-xs text-slate-300">
          {comComposicao} de {qtdPorMarca.size} marcas desta obra já têm composição. Com a composição, a marca só é liberada quando todas as posições estão cortadas e a baixa automática ao fabricar fica <b>exata</b> por posição.
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-300">
          <span>A quantidade da planilha é:</span>
          <label className="flex items-center gap-1"><input type="radio" checked={modoQtd === 'unidade'} onChange={() => setModoQtd('unidade')} /> por unidade da marca</label>
          <label className="flex items-center gap-1"><input type="radio" checked={modoQtd === 'total'} onChange={() => setModoQtd('total')} /> total da obra (÷ qtd da marca)</label>
        </div>

        <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border-2 border-dashed border-slate-600 p-4 text-sm text-slate-300 hover:border-violet-500">
          <Upload className="h-4 w-4" />
          {arquivo ? arquivo.name : 'Escolher planilha (.xlsx, .xls, .csv)'}
          <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => lerArquivo(e.target.files?.[0])} />
        </label>

        {erro && <div className="flex items-start gap-2 text-xs text-red-300"><AlertTriangle className="h-4 w-4 shrink-0" /> {erro}</div>}

        {lido && (
          <div className="space-y-2 text-xs" data-testid="previa-composicao">
            <div className="text-slate-400">
              {lido.formato ? `Formato ${lido.formato === 'plana' ? 'plano' : 'hierárquico (Tekla)'} · ${lido.itens.length} ligação(ões) lidas` : ''}
              {lido.colunas?.qtd ? ` · qtd de “${lido.colunas.qtd}” ${lido.porUnidade ? 'por unidade' : 'total da obra'}` : ' · sem coluna de quantidade (1 por unidade)'}
            </div>
            {lido.avisos.length > 0 && (
              <ul className="list-disc pl-5 text-[11px] text-amber-300">
                {lido.avisos.slice(0, 6).map((a) => <li key={a}>{a}</li>)}
                {lido.avisos.length > 6 && <li>… e mais {lido.avisos.length - 6}</li>}
              </ul>
            )}
            {plano && (
              <>
                <div className="grid grid-cols-3 gap-2">
                  <Caixa rotulo="Marcas novas" valor={plano.novas} cor="text-emerald-300" />
                  <Caixa rotulo="Substituídas" valor={plano.substituidas} cor="text-amber-300" />
                  <Caixa rotulo="Iguais" valor={plano.iguais} cor="text-slate-300" />
                </div>
                <div className="max-h-48 overflow-auto rounded border border-slate-700/60">
                  <table className="w-full">
                    <tbody>
                      {plano.marcas.slice(0, 300).map((m) => (
                        <tr key={m.marca} className="border-b border-slate-800/70">
                          <td className="px-2 py-1 font-medium text-slate-200">{m.marca}</td>
                          <td className="px-2 py-1 text-slate-400">{m.posicoes} posição(ões){m.qtdMarca ? ` · ${m.qtdMarca} un` : ''}</td>
                          <td className="px-2 py-1 text-slate-500">{m.itens.slice(0, 4).map((i) => `${i.pos}×${i.qtdPorUnidade}`).join(', ')}{m.itens.length > 4 ? '…' : ''}</td>
                          <td className={`px-2 py-1 text-right ${ROT[m.status][1]}`}>{ROT[m.status][0]}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {plano.posSemCorte.length > 0 && (
                  <div className="text-amber-300">
                    {plano.posSemCorte.length} posição(ões) não estão na lista de corte desta obra (não serão cortadas nem baixadas até serem importadas): {plano.posSemCorte.slice(0, 12).join(', ')}{plano.posSemCorte.length > 12 ? '…' : ''}
                  </div>
                )}
                {plano.naoEncontradas.length > 0 && (
                  <div className="text-red-300">Marcas que não existem nesta obra (ignoradas): {plano.naoEncontradas.slice(0, 12).map((m) => m.marca).join(', ')}{plano.naoEncontradas.length > 12 ? '…' : ''}</div>
                )}
                <div className="text-slate-500">A composição anterior das marcas da planilha é substituída; as demais marcas não são alteradas.</div>
              </>
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" className="border-slate-600 text-slate-300" onClick={() => fechar(false)} disabled={salvando}>Cancelar</Button>
          <Button onClick={gravar} disabled={salvando || !plano?.aplicar.length} className="bg-violet-600 hover:bg-violet-500">
            {salvando ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}
            Gravar {plano ? plano.novas + plano.substituidas : 0} marca(s)
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Caixa({ rotulo, valor, cor }) {
  return (
    <div className="rounded border border-slate-700 bg-slate-950/60 p-2">
      <div className="text-[10px] uppercase text-slate-500">{rotulo}</div>
      <div className={`text-lg font-bold ${cor}`}>{valor}</div>
    </div>
  );
}
