// ============================================================
// Painel do estoque UNIFICADO (grupo de estoque, ex.: GRUPO AÇO 2026)
// ============================================================
// O grupo não é obra: é o dono do saldo comum das obras ligadas em
// estoque_grupos. A baixa do corte de qualquer obra membro sai do grupo
// (estoque_aplicar_movimento: grupo → obra → fábrica). Aqui: saldo do grupo
// e, por obra, necessário × cortado × a cortar × consumido do grupo
// (RPC estoque_grupo_resumo).
// ============================================================
import React, { useEffect, useState } from 'react';
import { Boxes, Loader2 } from 'lucide-react';
import { supabase } from '@/api/supabaseClient';
import { obrasMembroDoGrupo } from '@/lib/gruposEstoque';

const kg = (v) => `${Math.round(Number(v) || 0).toLocaleString('pt-BR')} kg`;

function Resumo({ titulo, valor, sub, cor }) {
  return (
    <div className="rounded-lg border border-slate-700/60 bg-slate-900/60 px-3 py-2">
      <div className="text-[10px] uppercase tracking-wide text-slate-400">{titulo}</div>
      <div className={`text-lg font-bold ${cor}`}>{valor}</div>
      {sub && <div className="text-[10px] text-slate-500">{sub}</div>}
    </div>
  );
}

function PainelUmGrupo({ grupo, obraAtual }) {
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState(null);

  useEffect(() => {
    let vivo = true;
    setDados(null); setErro(null);
    supabase.rpc('estoque_grupo_resumo', { p_grupo: grupo.id })
      .then(({ data, error }) => {
        if (!vivo) return;
        if (error) setErro(error.message); else setDados(data);
      });
    return () => { vivo = false; };
  }, [grupo.id]);

  const membros = dados?.membros || [];
  const aCortar = membros.reduce((s, m) => s + (Number(m.a_cortar_kg) || 0), 0);
  const consumido = membros.reduce((s, m) => s + (Number(m.consumido_grupo_kg) || 0), 0);
  const saldo = Number(dados?.saldo_kg) || 0;
  const cobertura = aCortar > 0 ? Math.min(100, Math.round((saldo / aCortar) * 100)) : 100;

  return (
    <div className="rounded-xl border border-purple-500/30 bg-purple-950/20 p-4" data-testid="painel-grupo-estoque">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-purple-200">
            <Boxes className="h-4 w-4" /> {dados?.nome || grupo.nome || 'Estoque unificado'}
          </div>
          <div className="text-xs text-slate-400">
            Estoque compartilhado pelas obras abaixo: o corte de qualquer uma delas baixa daqui.
          </div>
        </div>
      </div>

      {erro && <div className="text-xs text-red-400">Não foi possível carregar o grupo: {erro}</div>}
      {!dados && !erro && <div className="flex items-center gap-2 text-xs text-slate-400"><Loader2 className="h-3.5 w-3.5 animate-spin" /> carregando…</div>}

      {dados && (
        <>
          <div className="mb-3 grid grid-cols-2 gap-2 md:grid-cols-4">
            <Resumo titulo="Saldo do grupo" valor={kg(saldo)} sub={`${dados.itens} itens · ${dados.itens_zerados} zerados`} cor="text-sky-300" />
            <Resumo titulo="Entrou no grupo" valor={kg(dados.entrou_kg)} sub="entradas lançadas" cor="text-emerald-300" />
            <Resumo titulo="Consumido pelas obras" valor={kg(consumido)} sub="baixas do corte" cor="text-amber-300" />
            <Resumo titulo="A cortar (todas)" valor={kg(aCortar)} sub={`saldo cobre ${cobertura}%`} cor={cobertura >= 100 ? 'text-emerald-300' : 'text-red-300'} />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-xs">
              <thead>
                <tr className="border-b border-slate-700 text-left text-[10px] uppercase text-slate-500">
                  <th className="py-1.5 pr-2">Obra</th>
                  <th className="py-1.5 pr-2 text-right">Necessário</th>
                  <th className="py-1.5 pr-2 text-right">Cortado</th>
                  <th className="py-1.5 pr-2 text-right">A cortar</th>
                  <th className="py-1.5 pr-2 text-right">Consumiu do grupo</th>
                </tr>
              </thead>
              <tbody>
                {membros.map((m) => (
                  <tr key={m.obra_id} className={`border-b border-slate-800/70 ${m.obra_id === obraAtual ? 'bg-orange-500/10' : ''}`}>
                    <td className="py-1.5 pr-2 text-slate-200">
                      <span className="text-orange-300">{m.codigo}</span> {m.nome}
                      {m.obra_id === obraAtual && <span className="ml-1 rounded bg-orange-500/20 px-1 text-[10px] text-orange-300">selecionada</span>}
                    </td>
                    <td className="py-1.5 pr-2 text-right text-slate-300">{m.necessario_kg > 0 ? kg(m.necessario_kg) : '—'}</td>
                    <td className="py-1.5 pr-2 text-right text-violet-300">{kg(m.cortado_kg)}</td>
                    <td className="py-1.5 pr-2 text-right text-amber-300">{kg(m.a_cortar_kg)}</td>
                    <td className="py-1.5 pr-2 text-right font-semibold text-sky-300">{kg(m.consumido_grupo_kg)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-2 text-[10px] text-slate-500">
            Saldo compartilhado (sem reserva por obra). Lista de material sem cadastro aparece com “—”.
          </div>
        </>
      )}
    </div>
  );
}

/** Mostra os grupos de estoque que atendem o escopo (Geral = todos). */
export default function PainelGrupoEstoque({ grupos = [], obraIdsEscopo = null, obraAtual = null }) {
  const visiveis = grupos.filter((g) => !obraIdsEscopo || obrasMembroDoGrupo(g).some((id) => obraIdsEscopo.includes(id)));
  if (!visiveis.length) return null;
  return (
    <div className="space-y-3">
      {visiveis.map((g) => <PainelUmGrupo key={g.id} grupo={g} obraAtual={obraAtual} />)}
    </div>
  );
}
