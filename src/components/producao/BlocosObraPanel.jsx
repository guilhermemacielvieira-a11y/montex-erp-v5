// ============================================================
// Aba "Blocos" da obra — fabricação dividida por bloco (sub-abas)
// ============================================================
// Resumo + uma sub-aba por bloco (ex.: Vila Galé 2026-41 = Q1..Q5): marcas
// com a quantidade necessária e onde estão no fluxo, peso, metros, %
// fabricado e o material da lista de corte (necessário × cortado × a cortar
// × falta de estoque). Motor: services/blocosObra.js. Exporta Excel com uma
// aba por bloco.
// ============================================================
import React, { useMemo, useState } from 'react';
import { Layers, Download, Search } from 'lucide-react';
import { toast } from 'sonner';
import { fabricacaoPorBloco, planilhasBlocos, nomeArquivoBlocos } from '@/services/blocosObra';

const fmt = (v, d = 0) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtKg = (v) => `${fmt(v)} kg`;

const ETAPAS_COL = [
  { k: 'aguardando', label: 'Corte', cor: 'text-amber-400' },
  { k: 'fabricacao', label: 'Fabr.', cor: 'text-blue-400' },
  { k: 'solda', label: 'Solda', cor: 'text-violet-400' },
  { k: 'pintura', label: 'Pint.', cor: 'text-pink-400' },
  { k: 'expedido', label: 'Exped.', cor: 'text-emerald-400' },
  { k: 'enviado', label: 'Obra', cor: 'text-green-400' },
];

const COR_SIT = { Fabricada: 'text-emerald-400', 'Em produção': 'text-amber-400', 'Não iniciada': 'text-slate-500' };

function Barra({ pct }) {
  return (
    <div className="h-1.5 w-full rounded-full bg-slate-700/60 overflow-hidden">
      <div className="h-full rounded-full bg-emerald-500" style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
    </div>
  );
}

function Kpi({ label, valor, sub, cor = 'text-white' }) {
  return (
    <div className="rounded-lg bg-slate-800/60 border border-slate-700 px-3 py-2">
      <p className="text-[10px] uppercase tracking-wide text-slate-500">{label}</p>
      <p className={`text-base font-bold ${cor}`}>{valor}</p>
      {sub && <p className="text-[10px] text-slate-500">{sub}</p>}
    </div>
  );
}

function TabelaMaterial({ material, consultado }) {
  if (!material.length) return <p className="text-xs text-slate-500">Sem lista de corte neste bloco.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="text-slate-400 border-b border-slate-700">
            <th className="text-left p-2">Perfil</th>
            <th className="text-left p-2">Material</th>
            <th className="text-right p-2">Peças</th>
            <th className="text-right p-2">Metros</th>
            <th className="text-right p-2">Necessário</th>
            <th className="text-right p-2">Cortado</th>
            <th className="text-right p-2">A cortar</th>
            <th className="text-right p-2">Falta estoque</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-800">
          {material.map((x) => (
            <tr key={x.perfil} className="hover:bg-slate-800/40">
              <td className="p-2 text-white font-medium">{x.perfil}</td>
              <td className="p-2 text-slate-400">{x.material}</td>
              <td className="p-2 text-right text-slate-300">{fmt(x.pecas)}</td>
              <td className="p-2 text-right text-slate-300">{fmt(x.metros, 1)}</td>
              <td className="p-2 text-right text-slate-200">{fmtKg(x.necessarioKg)}</td>
              <td className="p-2 text-right text-emerald-400">{x.cortadoKg ? fmtKg(x.cortadoKg) : '—'}</td>
              <td className="p-2 text-right text-amber-400">{x.aCortarKg ? fmtKg(x.aCortarKg) : '—'}</td>
              <td className={`p-2 text-right ${x.faltaKg > 0 ? 'text-red-400 font-semibold' : 'text-slate-500'}`}>
                {consultado ? (x.faltaKg > 0 ? fmtKg(x.faltaKg) : 'ok') : 'n/c'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AbaBloco({ b, consultado }) {
  const [busca, setBusca] = useState('');
  const [so, setSo] = useState('todas');
  const t = b.totais;
  const marcas = b.marcas.filter((m) => {
    if (so === 'pendentes' && m.aFabricar === 0) return false;
    if (so === 'fabricadas' && m.aFabricar > 0) return false;
    const q = busca.trim().toUpperCase();
    return !q || m.marca.includes(q) || String(m.tipo).toUpperCase().includes(q) || String(m.perfil).toUpperCase().includes(q);
  });
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
        <Kpi label="Marcas" valor={fmt(t.marcas)} sub={`${fmt(t.quantidade)} peças necessárias`} />
        <Kpi label="Peso" valor={fmtKg(t.pesoKg)} sub={`${fmt(t.metros, 1)} m${t.semComprimento ? ` · ${t.semComprimento} un s/ compr.` : ''}`} />
        <Kpi label="A fabricar" valor={`${fmt(t.aFabricar)} un`} sub="corte + fabricação + solda" cor="text-amber-400" />
        <Kpi label="Fabricado" valor={`${fmt(t.pctFabricado, 1)}%`} sub={fmtKg(t.kgFabricado)} cor="text-emerald-400" />
        <Kpi label="Material a cortar" valor={fmtKg(t.materialACortarKg)} sub={`de ${fmtKg(t.materialNecessarioKg)}`} />
        <Kpi label="Falta estoque" valor={consultado ? fmtKg(t.materialFaltaKg) : 'n/c'} sub={consultado ? 'após o saldo disponível' : 'estoque não consultado'} cor={t.materialFaltaKg > 0 ? 'text-red-400' : 'text-emerald-400'} />
      </div>

      <div className="flex flex-wrap gap-1.5">
        {b.porTipo.map((x) => (
          <span key={x.tipo} className="text-[10px] px-2 py-1 rounded-md bg-slate-800 border border-slate-700 text-slate-300">
            {x.tipo}: <b className="text-white">{fmt(x.quantidade)} un</b> · {fmtKg(x.pesoKg)}
          </span>
        ))}
      </div>

      <div className="rounded-xl border border-slate-700 bg-slate-900/40">
        <div className="flex flex-wrap items-center gap-2 p-3 border-b border-slate-700">
          <h4 className="text-sm font-semibold text-white mr-auto">Peças do {b.label} — quantidade necessária</h4>
          <div className="relative">
            <Search className="h-3.5 w-3.5 absolute left-2 top-1/2 -translate-y-1/2 text-slate-500" />
            <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Marca, tipo ou perfil"
              className="pl-7 pr-2 py-1 text-xs rounded-md bg-slate-800 border border-slate-700 text-white w-44 focus:outline-none focus:border-blue-500" />
          </div>
          {['todas', 'pendentes', 'fabricadas'].map((k) => (
            <button key={k} onClick={() => setSo(k)}
              className={`text-[11px] px-2 py-1 rounded-md border ${so === k ? 'bg-blue-500/20 border-blue-500/40 text-blue-300' : 'border-slate-700 text-slate-400 hover:text-white'}`}>
              {k === 'todas' ? 'Todas' : k === 'pendentes' ? 'A fabricar' : 'Fabricadas'}
            </button>
          ))}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-slate-400 border-b border-slate-700">
                <th className="text-left p-2">Marca</th>
                <th className="text-left p-2">Tipo</th>
                <th className="text-left p-2">Perfil</th>
                <th className="text-right p-2">Qtd nec.</th>
                <th className="text-right p-2">Compr. un.</th>
                <th className="text-right p-2">Peso un.</th>
                <th className="text-right p-2">Peso total</th>
                {ETAPAS_COL.map((e) => <th key={e.k} className="text-right p-2">{e.label}</th>)}
                <th className="text-right p-2">A fabricar</th>
                <th className="text-left p-2">Situação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {marcas.map((m) => (
                <tr key={m.marca} className="hover:bg-slate-800/40">
                  <td className="p-2 text-white font-semibold">{m.marca}</td>
                  <td className="p-2 text-slate-400">{m.tipo}</td>
                  <td className="p-2 text-slate-400">{m.perfil}</td>
                  <td className="p-2 text-right text-white font-medium">{fmt(m.quantidade)}</td>
                  <td className="p-2 text-right text-slate-300">{m.comprimento ? `${fmt(m.comprimento)} mm` : '—'}</td>
                  <td className="p-2 text-right text-slate-300">{fmt(m.pesoUnitario, 1)}</td>
                  <td className="p-2 text-right text-slate-200">{fmtKg(m.pesoKg)}</td>
                  {ETAPAS_COL.map((e) => (
                    <td key={e.k} className={`p-2 text-right ${m.porEtapa[e.k] ? e.cor : 'text-slate-700'}`}>{m.porEtapa[e.k] || '·'}</td>
                  ))}
                  <td className="p-2 text-right text-amber-300 font-medium">{m.aFabricar || '—'}</td>
                  <td className={`p-2 ${COR_SIT[m.situacao] || 'text-slate-400'}`}>{m.situacao}</td>
                </tr>
              ))}
              {!marcas.length && (
                <tr><td colSpan={8 + ETAPAS_COL.length} className="p-4 text-center text-slate-500">Nenhuma marca no filtro.</td></tr>
              )}
            </tbody>
            <tfoot>
              <tr className="border-t border-slate-600 text-white font-semibold">
                <td className="p-2" colSpan={3}>Total do {b.label}</td>
                <td className="p-2 text-right">{fmt(t.quantidade)}</td>
                <td className="p-2" />
                <td className="p-2" />
                <td className="p-2 text-right">{fmtKg(t.pesoKg)}</td>
                {ETAPAS_COL.map((e) => <td key={e.k} className="p-2 text-right">{t.porEtapa[e.k] || ''}</td>)}
                <td className="p-2 text-right text-amber-300">{fmt(t.aFabricar)}</td>
                <td className="p-2" />
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      <div className="rounded-xl border border-slate-700 bg-slate-900/40 p-3 space-y-2">
        <h4 className="text-sm font-semibold text-white">Material do {b.label} (lista de corte)</h4>
        <TabelaMaterial material={b.material} consultado={consultado} />
      </div>
    </div>
  );
}

export default function BlocosObraPanel({ pecas = [], cortes = [], abastecimento = null, obra = null, carregando = false }) {
  const res = useMemo(() => fabricacaoPorBloco({ pecas, cortes, abastecimento }), [pecas, cortes, abastecimento]);
  const [aba, setAba] = useState('resumo');
  const consultado = res.total.estoqueConsultado;
  const obraRotulo = obra ? [obra.codigo, obra.nome].filter(Boolean).join(' - ') : 'obra';
  const blocoAtual = res.blocos.find((b) => b.bloco === aba) || (aba === '__sem' ? res.semBloco : null);

  const exportar = async () => {
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.utils.book_new();
      Object.entries(planilhasBlocos(res, { obraRotulo, geradoEm: new Date().toLocaleString('pt-BR') })).forEach(([nome, aoa]) => {
        const ws = XLSX.utils.aoa_to_sheet(aoa);
        ws['!cols'] = (nome === 'Resumo'
          ? [12, 8, 10, 12, 10, 12, 10, 8, 8, 9, 9, 13, 11, 20, 12, 12, 15]
          : [10, 16, 16, 12, 12, 10, 12, 12, 12, 12, 10, 8, 8, 9, 9, 13]).map((wch) => ({ wch }));
        XLSX.utils.book_append_sheet(wb, ws, nome.slice(0, 31));
      });
      XLSX.writeFile(wb, nomeArquivoBlocos(obra?.codigo || obraRotulo));
    } catch (e) {
      toast.error(`Falha ao exportar: ${e.message}`);
    }
  };

  if (!res.blocos.length) {
    return (
      <div className="rounded-xl border border-slate-700 bg-slate-800/30 p-6 text-center text-slate-400 text-sm">
        Esta obra não tem peças divididas por bloco. O bloco vem da importação (coluna/observação "Bloco X").
      </div>
    );
  }

  const tabs = [{ k: 'resumo', label: 'Resumo' }, ...res.blocos.map((b) => ({ k: b.bloco, label: b.label })),
    ...(res.semBloco?.marcas.length ? [{ k: '__sem', label: 'Sem bloco' }] : [])];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Layers className="h-5 w-5 text-cyan-400" />
        <h3 className="text-white font-semibold mr-auto">
          Fabricação por bloco <span className="text-slate-400 font-normal text-sm">— {obraRotulo}</span>
        </h3>
        {carregando && <span className="text-[11px] text-slate-500">atualizando material…</span>}
        <button onClick={exportar}
          className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-emerald-600/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20">
          <Download className="h-3.5 w-3.5" /> Excel (uma aba por bloco)
        </button>
      </div>

      {/* Sub-abas por bloco */}
      <div className="flex gap-1 overflow-x-auto border-b border-slate-700">
        {tabs.map((t) => (
          <button key={t.k} onClick={() => setAba(t.k)}
            className={`px-3 py-2 text-sm whitespace-nowrap border-b-2 -mb-px transition-colors ${aba === t.k
              ? 'border-cyan-400 text-cyan-300 font-semibold'
              : 'border-transparent text-slate-400 hover:text-white'}`}>
            {t.label}
          </button>
        ))}
      </div>

      {aba === 'resumo' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            <Kpi label="Blocos" valor={fmt(res.total.blocos)} sub={`${fmt(res.total.marcas)} marcas`} />
            <Kpi label="Peças necessárias" valor={fmt(res.total.quantidade)} sub={`${fmt(res.total.metros, 1)} m`} />
            <Kpi label="Peso total" valor={fmtKg(res.total.pesoKg)} />
            <Kpi label="Fabricado" valor={`${fmt(res.total.pctFabricado, 1)}%`} sub={fmtKg(res.total.kgFabricado)} cor="text-emerald-400" />
            <Kpi label="Material a cortar" valor={fmtKg(res.total.materialACortarKg)} sub={`de ${fmtKg(res.total.materialNecessarioKg)}`} cor="text-amber-400" />
            <Kpi label="Falta estoque" valor={consultado ? fmtKg(res.total.materialFaltaKg) : 'n/c'} cor={res.total.materialFaltaKg > 0 ? 'text-red-400' : 'text-emerald-400'} />
          </div>
          <div className="overflow-x-auto rounded-xl border border-slate-700 bg-slate-900/40">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-slate-400 border-b border-slate-700">
                  <th className="text-left p-2">Bloco</th>
                  <th className="text-right p-2">Marcas</th>
                  <th className="text-right p-2">Peças nec.</th>
                  <th className="text-right p-2">Peso</th>
                  <th className="text-right p-2">Metros</th>
                  {ETAPAS_COL.map((e) => <th key={e.k} className="text-right p-2">{e.label}</th>)}
                  <th className="text-right p-2">A fabricar</th>
                  <th className="p-2 w-32">% fabricado</th>
                  <th className="text-right p-2">A cortar</th>
                  <th className="text-right p-2">Falta estoque</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {res.blocos.map((b) => (
                  <tr key={b.bloco} className="hover:bg-slate-800/40 cursor-pointer" onClick={() => setAba(b.bloco)}>
                    <td className="p-2 text-cyan-300 font-semibold">{b.label}</td>
                    <td className="p-2 text-right text-slate-300">{fmt(b.totais.marcas)}</td>
                    <td className="p-2 text-right text-white font-medium">{fmt(b.totais.quantidade)}</td>
                    <td className="p-2 text-right text-slate-200">{fmtKg(b.totais.pesoKg)}</td>
                    <td className="p-2 text-right text-slate-300">{fmt(b.totais.metros, 1)}</td>
                    {ETAPAS_COL.map((e) => (
                      <td key={e.k} className={`p-2 text-right ${b.totais.porEtapa[e.k] ? e.cor : 'text-slate-700'}`}>{b.totais.porEtapa[e.k] || '·'}</td>
                    ))}
                    <td className="p-2 text-right text-amber-300">{fmt(b.totais.aFabricar)}</td>
                    <td className="p-2">
                      <div className="flex items-center gap-2"><Barra pct={b.totais.pctFabricado} /><span className="text-slate-300 w-10 text-right">{fmt(b.totais.pctFabricado, 0)}%</span></div>
                    </td>
                    <td className="p-2 text-right text-amber-400">{fmtKg(b.totais.materialACortarKg)}</td>
                    <td className={`p-2 text-right ${b.totais.materialFaltaKg > 0 ? 'text-red-400 font-semibold' : 'text-slate-500'}`}>
                      {consultado ? (b.totais.materialFaltaKg > 0 ? fmtKg(b.totais.materialFaltaKg) : 'ok') : 'n/c'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-slate-500">
            Fabricado = entrou em pintura ou além (obra com pintura externa: saiu da solda para expedido). Falta de estoque: saldo disponível da obra/grupo
            alocado às posições em ordem de bloco; o saldo do grupo é compartilhado com as outras obras. Clique num bloco para ver as peças.
          </p>
        </div>
      )}

      {blocoAtual && <AbaBloco key={blocoAtual.bloco || '__sem'} b={blocoAtual} consultado={consultado} />}
    </div>
  );
}
