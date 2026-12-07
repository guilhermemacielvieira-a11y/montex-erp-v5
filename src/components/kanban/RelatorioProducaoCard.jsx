// ============================================================
// RelatorioProducaoCard — card + geração de relatório PDF de produção
// ============================================================
// Gera um PDF completo do estado de produção (por etapa, por funcionário e
// detalhe de peças por etapa) a partir das peças (pecas_producao). Usa jsPDF
// com tabelas desenhadas manualmente (sem autotable). Lógica de agregação em
// services/relatorioProducao.js (pura/testada).
// ============================================================
import React, { useMemo, useState, useEffect } from 'react';
import toast from 'react-hot-toast';
import { FileDown, Loader2, Package, Weight, Activity, CheckCircle2, AlertTriangle, Factory, XCircle, FileSpreadsheet, Ruler } from 'lucide-react';
import { useObras } from '@/contexts/ERPContext';
import { CRITERIOS_PRODUZIDAS, pecasProduzidasPorObra, fmtMetros } from '@/services/relatorioPecasProduzidas';
import { resumoProducao, bloqueioFabricacao, fabricabilidadePecas, estadoProducao } from '@/services/relatorioProducao';
import { resumoMaterialObra, enriquecerNecessarioBOM } from '@/services/estoqueAnalytics';
// Geradores de PDF (jsPDF ~150 KB gzip) carregados sob demanda no clique.
import { supabase, supabaseAdmin } from '@/api/supabaseClient';

const fmtNum = (n) => (Number(n) || 0).toLocaleString('pt-BR', { maximumFractionDigits: 0 });
// Peso SEMPRE em kg (sem conversão para toneladas) — padronizado com a planilha.
const fmtPeso = (kg) => (Number(kg) || 0).toLocaleString('pt-BR', { maximumFractionDigits: 0 }) + ' kg';
export default function RelatorioProducaoCard({ pecas = [], obra = null, estoque = [] }) {
  const [gerando, setGerando] = useState(false);
  const [gerandoFab, setGerandoFab] = useState(false);
  const [gerandoProd, setGerandoProd] = useState(null);
  const [criterio, setCriterio] = useState('fabricadas');
  const { obras: listaObras = [] } = useObras() || {};
  // Prévia do relatório de peças produzidas (mesmo motor do arquivo)
  const produzidas = useMemo(() => pecasProduzidasPorObra(pecas, { criterio, obras: listaObras }), [pecas, criterio, listaObras]);
  const [logoDataUrl, setLogoDataUrl] = useState(null);
  // BOM (materiais_corte) da obra → "necessário/falta" derivado da fonte completa
  // (mesma base da página de Estoque), em vez do estoque.pedido (seed parcial).
  const [materiaisCorte, setMateriaisCorte] = useState([]);
  useEffect(() => {
    let alive = true;
    const obraId = obra?.id || obra?.codigo || null;
    if (!obraId) { setMateriaisCorte([]); return; }
    const client = supabaseAdmin || supabase;
    client.from('materiais_corte')
      .select('id,perfil,material,peso_teorico,obra_id')
      .eq('obra_id', obraId)
      .then(({ data }) => { if (alive) setMateriaisCorte(data || []); })
      .catch(() => { if (alive) setMateriaisCorte([]); });
    return () => { alive = false; };
  }, [obra]);
  const estoqueBOM = useMemo(
    () => enriquecerNecessarioBOM(estoque || [], materiaisCorte),
    [estoque, materiaisCorte]
  );

  const resumo = useMemo(() => resumoProducao(pecas), [pecas]);
  const estado = useMemo(() => estadoProducao(pecas), [pecas]);
  const bloqueio = useMemo(
    () => bloqueioFabricacao(pecas, resumoMaterialObra(estoqueBOM).linhas),
    [pecas, estoqueBOM]
  );
  const fab = useMemo(
    () => fabricabilidadePecas(pecas, resumoMaterialObra(estoqueBOM).linhas),
    [pecas, estoqueBOM]
  );

  // Pré-carrega o logo (para embutir no PDF). Falha em silêncio → usa só o texto.
  useEffect(() => {
    let alive = true;
    fetch('/logo-montex.png')
      .then((r) => (r.ok ? r.blob() : null))
      .then((blob) => {
        if (!blob || !alive) return;
        const fr = new FileReader();
        fr.onload = () => { if (alive) setLogoDataUrl(fr.result); };
        fr.readAsDataURL(blob);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  const gerar = async () => {
    if (!pecas.length) { toast.error('Sem peças para gerar o relatório'); return; }
    setGerando(true);
    try {
      const { gerarRelatorioProducaoPDF } = await import('@/services/relatorioProducaoPDF');
      const { paginas } = gerarRelatorioProducaoPDF(pecas, obra, { estoque: estoqueBOM, logoDataUrl });
      toast.success(`Relatório PDF gerado (${paginas} páginas)`);
    } catch (e) {
      toast.error('Erro ao gerar PDF: ' + (e.message || e));
    } finally { setGerando(false); }
  };

  const gerarFab = async () => {
    if (!pecas.length) { toast.error('Sem peças para o relatório'); return; }
    if (!(estoque || []).length) { toast.error('Sem estoque cadastrado para esta obra'); return; }
    setGerandoFab(true);
    try {
      const { gerarRelatorioFabricabilidadePDF } = await import('@/services/relatorioFabricabilidadePDF');
      const { paginas } = gerarRelatorioFabricabilidadePDF(pecas, obra, { estoque: estoqueBOM, logoDataUrl });
      toast.success(`Relatório de fabricabilidade gerado (${paginas} páginas)`);
    } catch (e) {
      toast.error('Erro ao gerar PDF: ' + (e.message || e));
    } finally { setGerandoFab(false); }
  };

  const exportarProduzidas = async (formato) => {
    if (!produzidas.total.marcas) { toast.error('Nenhuma peça produzida no critério escolhido'); return; }
    setGerandoProd(formato);
    try {
      const { exportarPecasProduzidas } = await import('@/services/exportarPecasProduzidas');
      const rotulo = obra ? `${obra.codigo ? obra.codigo + ' ' : ''}${obra.nome || ''}`.trim() : 'Todas as obras';
      await exportarPecasProduzidas({ pecas, obras: listaObras, criterio, formatos: [formato], rotulo, logoDataUrl });
      toast.success(`Peças produzidas exportadas (${formato.toUpperCase()}): ${produzidas.total.marcas} marcas · ${fmtMetros(produzidas.total.metros)}`);
    } catch (e) {
      toast.error('Erro ao exportar: ' + (e.message || e));
    } finally { setGerandoProd(null); }
  };

  return (
    <div className="bg-slate-800/60 border border-slate-700/60 rounded-xl p-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h3 className="text-white font-semibold flex items-center gap-2"><Activity className="w-4 h-4 text-orange-400" /> Relatório de Produção</h3>
          <p className="text-xs text-slate-400 mt-0.5">
            {obra ? `${obra.codigo ? obra.codigo + ' · ' : ''}${obra.nome || ''}` : 'Todas as obras'} · PDF completo (por etapa, por funcionário e detalhe de peças)
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button onClick={gerarFab} disabled={gerandoFab || !pecas.length}
            className="flex items-center gap-2 px-4 py-2 rounded-lg bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white text-sm font-semibold disabled:opacity-50"
            title="PDF: quais marcas conseguem e quais não conseguem ser fabricadas (estoque necessário × entregue)">
            {gerandoFab ? <Loader2 className="w-4 h-4 animate-spin" /> : <Factory className="w-4 h-4" />}
            Relatório de Fabricabilidade
          </button>
          <button onClick={gerar} disabled={gerando || !pecas.length}
            className="flex items-center gap-2 px-4 py-2 rounded-lg bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 text-white text-sm font-semibold disabled:opacity-50">
            {gerando ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileDown className="w-4 h-4" />}
            Relatório de Produção
          </button>
        </div>
      </div>

      {/* Exportar peças produzidas por obra (com comprimento) */}
      <div className="mt-3 rounded-lg border border-cyan-700/40 bg-cyan-950/20 p-3" data-testid="exportar-pecas-produzidas">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-cyan-200">
            <Ruler className="w-4 h-4" /> Peças produzidas por obra
          </div>
          <select value={criterio} onChange={(e) => setCriterio(e.target.value)} aria-label="Critério de peça produzida"
            className="rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-slate-200">
            {Object.entries(CRITERIOS_PRODUZIDAS).map(([k, c]) => <option key={k} value={k}>{c.label}</option>)}
          </select>
          <div className="ml-auto flex gap-2">
            <button type="button" onClick={() => exportarProduzidas('xlsx')} disabled={!!gerandoProd}
              className="flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-600 disabled:opacity-50">
              {gerandoProd === 'xlsx' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileSpreadsheet className="w-3.5 h-3.5" />} Excel
            </button>
            <button type="button" onClick={() => exportarProduzidas('pdf')} disabled={!!gerandoProd}
              className="flex items-center gap-1.5 rounded-md bg-cyan-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-cyan-600 disabled:opacity-50">
              {gerandoProd === 'pdf' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileDown className="w-3.5 h-3.5" />} PDF
            </button>
          </div>
        </div>
        <p className="mt-1.5 text-[11px] text-slate-400">
          {fmtNum(produzidas.total.marcas)} marcas · {fmtNum(produzidas.total.unidades)} un · <span className="text-cyan-300">{fmtMetros(produzidas.total.metros)}</span> · {fmtPeso(produzidas.total.pesoKg)}
          {produzidas.obras.length > 1 && ` · ${produzidas.obras.length} obras`}
          {produzidas.total.unidadesSemComprimento > 0 && <span className="text-amber-300"> · {fmtNum(produzidas.total.unidadesSemComprimento)} un sem comprimento cadastrado</span>}
        </p>
      </div>

      {/* Fabricabilidade: já fabricado × consegue × não consegue (reparte o material entregue) */}
      {(fab.resumo.nFabricaveis > 0 || fab.resumo.nNaoFabricaveis > 0 || fab.resumo.nJaFabricado > 0) && (
        <div className="mt-3 rounded-lg border border-slate-600/50 bg-slate-900/40 p-3">
          <div className="flex items-center gap-2 text-xs text-slate-300 font-semibold">
            <Factory className="w-4 h-4 text-emerald-400" /> Fabricabilidade — já fabricado × ainda dá para fabricar
          </div>
          <p className="text-[10px] text-slate-500 mt-0.5">Do material entregue: desconta o que a produção atual já consumiu (Solda em diante) e aloca o restante às peças pendentes (Aguardando/Fabricação), por unidade. Peso de peça é convertido em kg de perfil pelo BOM (uma tesoura de 530 kg usa ~250 kg do perfil principal) — por isso "não consegue" fecha com "falta comprar".</p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mt-2">
            <Painel tone="text-teal-300" label="◐ Já fabricado (atual)" value={fmtPeso(fab.resumo.pesoJaFabricado)} sub={`${fmtNum(fab.resumo.nJaFabricado)} marcas · ${fmtNum(fab.resumo.qtdJaFabricado)} un`} />
            <Painel tone="text-emerald-400" label="✓ Consegue (ainda)" value={fmtPeso(fab.resumo.pesoFabricavel)} sub={`${fmtNum(fab.resumo.nFabricaveis)} marcas · ${fmtNum(fab.resumo.qtdFabricaveis)} un`} />
            <Painel tone="text-red-400" label="✗ Não consegue" value={fmtPeso(fab.resumo.pesoNaoFabricavel)} sub={`${fmtNum(fab.resumo.nNaoFabricaveis)} marcas · ${fmtNum(fab.resumo.qtdNaoFabricaveis)} un · ${fmtNum(fab.resumo.pctNaoFabricavel)}% do pendente`} />
            <Painel tone="text-sky-400" label="Falta comprar" value={fmtPeso(fab.resumo.faltaComprarTotal)} sub={`${fmtNum(fab.resumo.nPerfisNaoFabricaveis)} perfil(is) travando peças`} />
          </div>
          {/* barra empilhada (peças pendentes) */}
          <div className="flex h-2 rounded-full overflow-hidden mt-2 bg-slate-700/60">
            {[['#22c55e', fab.resumo.pesoFabricavel], ['#ef4444', fab.resumo.pesoNaoFabricavel], ['#94a3b8', fab.resumo.pesoSemInfo]].map(([cor, v], i) => (
              <div key={i} style={{ width: `${fab.resumo.pesoTotal > 0 ? (v / fab.resumo.pesoTotal) * 100 : 0}%`, background: cor }} />
            ))}
          </div>
          <p className="text-[10px] text-slate-500 mt-1.5 flex items-center gap-1">
            <XCircle className="w-3 h-3 text-emerald-400" /> Com o material entregue: já fabricado {fmtPeso(fab.resumo.pesoJaFabricado)} + ainda dá p/ fabricar {fmtPeso(fab.resumo.pesoFabricavel)} = {fmtPeso(fab.resumo.pesoViavelEntregue)} · {fmtNum(fab.resumo.pctFabricavel)}% do peso pendente liberado · comprando {fmtPeso(fab.resumo.faltaComprarTotal)} de perfil libera o restante · detalhe por perfil no PDF.
          </p>
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-4">
        <Mini icon={Package} label="Peças" value={fmtNum(resumo.totalPecas)} sub={`${fmtNum(resumo.totalQtd)} un`} />
        <Mini icon={Weight} label="Peso total" value={fmtPeso(resumo.totalPeso)} sub={resumo.totalMetros > 0 ? `${fmtMetros(resumo.totalMetros)} lineares` : undefined} />
        <Mini icon={CheckCircle2} label="Concluído" value={fmtPeso(resumo.pesoConcluido)} tone="text-emerald-400" />
        <Mini icon={Activity} label="Progresso" value={`${resumo.progressoPct}%`} tone="text-orange-400" />
      </div>
      <p className="text-[10px] text-slate-500 mt-1.5">
        Peso total = soma das peças cadastradas (pode diferir do peso contratual da obra) · Progresso = ponderado por etapa · Concluído = Enviado + Entregue.
      </p>

      {/* Painel analítico: material faltante × peças impactadas (por perfil, base da fabricabilidade) */}
      {fab.porPerfil.some((g) => g.pesoNaoFabricavel > 0) && (() => {
        const travados = fab.porPerfil.filter((g) => g.pesoNaoFabricavel > 0);
        const pctImpacto = resumo.totalPeso > 0 ? Math.round((fab.resumo.pesoNaoFabricavel / resumo.totalPeso) * 100) : 0;
        return (
          <div className="mt-3 rounded-lg border border-slate-600/50 bg-slate-900/40 p-3">
            <div className="flex items-center gap-2 text-xs text-slate-300 font-semibold">
              <AlertTriangle className="w-4 h-4 text-red-400" /> Material faltante × peças travadas (por perfil)
            </div>
            <p className="text-[10px] text-slate-500 mt-0.5">Só as unidades que de fato não cabem no material entregue (o restante do perfil continua liberado).</p>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mt-2">
              <Painel tone="text-red-400" label="Perfil zerado" value={fmtPeso(bloqueio.pesoBloqueado)} sub={`${fmtNum(bloqueio.nBloqueadas)} pç · ${fmtNum(bloqueio.nPerfisFaltando)} perfis sem nada entregue`} />
              <Painel tone="text-amber-400" label="Travadas (total)" value={fmtPeso(fab.resumo.pesoNaoFabricavel)} sub={`${fmtNum(fab.resumo.qtdNaoFabricaveis)} un · ${fmtNum(travados.length)} perfis`} />
              <Painel tone="text-sky-400" label="Falta comprar" value={fmtPeso(fab.resumo.faltaComprarTotal)} sub="kg de perfil p/ liberar tudo" />
              <Painel tone="text-slate-200" label="% peso travado" value={`${pctImpacto}%`} sub={`de ${fmtPeso(resumo.totalPeso)} (obra)`} />
            </div>
            <div className="mt-2 space-y-1">
              {travados.slice(0, 6).map((g) => (
                <div key={g.chave} className="flex items-center gap-2 text-[11px]">
                  <span className="w-36 truncate text-slate-300 font-semibold">{g.perfil}</span>
                  <span className="text-slate-500">entregue {fmtPeso(g.entregue)} · falta <span className="text-sky-400">{fmtPeso(g.faltaComprar)}</span></span>
                  <span className="ml-auto text-red-400 font-semibold">{fmtPeso(g.pesoNaoFabricavel)} · {fmtNum(g.qtdNaoFabricavel)} un travadas</span>
                </div>
              ))}
              {travados.length > 6 && <p className="text-[10px] text-slate-500">… e mais {travados.length - 6} perfis no PDF.</p>}
            </div>
          </div>
        );
      })()}

      {/* Estado da produção (consolidado): não iniciado / em processo / já fabricado / entregue */}
      <div className="mt-4">
        <div className="flex items-center gap-2 text-xs text-slate-300 font-semibold mb-2">
          <Factory className="w-4 h-4 text-teal-300" /> Estado da produção
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          <Painel tone="text-slate-300" label="Não iniciado" value={fmtPeso(estado.naoIniciado.peso)} sub={`${fmtNum(estado.naoIniciado.pecas)} pç · ${estado.naoIniciado.pct}%`} />
          <Painel tone="text-blue-400" label="Em processo" value={fmtPeso(estado.emProcesso.peso)} sub={`${fmtNum(estado.emProcesso.pecas)} pç · ${estado.emProcesso.pct}%`} />
          <Painel tone="text-teal-300" label="Já fabricado" value={fmtPeso(estado.jaFabricado.peso)} sub={`${fmtNum(estado.jaFabricado.pecas)} pç · ${estado.jaFabricado.pct}%`} />
          <Painel tone="text-emerald-400" label="Entregue" value={fmtPeso(estado.entregue.peso)} sub={`${fmtNum(estado.entregue.pecas)} pç · ${estado.entregue.pct}%`} />
        </div>
        <div className="flex h-2 rounded-full overflow-hidden mt-2 bg-slate-700/60">
          {estado.estados.map((e) => (
            <div key={e.key} title={`${e.label}: ${fmtPeso(e.peso)} (${e.pct}%)`} style={{ width: `${estado.totalPeso > 0 ? (e.peso / estado.totalPeso) * 100 : 0}%`, background: e.cor }} />
          ))}
        </div>
      </div>

      {/* Distribuição por etapa (barra) */}
      <div className="mt-4 space-y-1.5">
        {resumo.porEtapa.filter((e) => e.peso > 0).map((e) => (
          <div key={e.key} className="flex items-center gap-2 text-xs">
            <span className="w-40 text-slate-300 truncate">{e.label}</span>
            <div className="flex-1 h-2 bg-slate-700/60 rounded-full overflow-hidden">
              <div className="h-full rounded-full" style={{ width: `${e.pct}%`, background: e.cor }} />
            </div>
            <span className="w-20 text-right text-slate-500">{e.metros > 0 ? fmtMetros(e.metros) : ''}</span>
            <span className="w-24 text-right text-slate-400">{fmtPeso(e.peso)}</span>
            <span className="w-16 text-right text-slate-500">{fmtNum(e.pecas)} pç</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Painel({ label, value, sub, tone = 'text-white' }) {
  return (
    <div className="bg-slate-800/60 border border-slate-700/40 rounded-lg px-2.5 py-2">
      <div className="text-slate-400 text-[10px]">{label}</div>
      <div className={`text-base font-bold ${tone}`}>{value}</div>
      {sub && <div className="text-[9px] text-slate-500">{sub}</div>}
    </div>
  );
}

function Mini({ icon: Icon, label, value, sub, tone = 'text-white' }) {
  return (
    <div className="bg-slate-900/50 border border-slate-700/40 rounded-lg p-3">
      <div className="flex items-center gap-1.5 text-slate-400 text-[11px]"><Icon className="w-3.5 h-3.5" /> {label}</div>
      <div className={`text-lg font-bold ${tone}`}>{value}</div>
      {sub && <div className="text-[10px] text-slate-500">{sub}</div>}
    </div>
  );
}
