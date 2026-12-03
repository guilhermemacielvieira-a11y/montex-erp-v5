// ============================================================
// Painel do estoque UNIFICADO (grupo de estoque, ex.: GRUPO AÇO 2026)
// ============================================================
// O grupo não é obra: é o dono do saldo comum das obras ligadas em
// estoque_grupos. A baixa do corte de qualquer obra membro sai do grupo
// (estoque_aplicar_movimento: grupo → obra → fábrica).
// RESERVA por obra (estoque_reservas): separa kg de um item do grupo para uma
// obra; o corte dela consome a reserva primeiro e as outras obras veem só o
// livre (fluxo_material_obra). Dados: RPC estoque_grupo_resumo.
// ============================================================
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Boxes, ListOrdered, Loader2, Lock, Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/api/supabaseClient';
import { obrasMembroDoGrupo } from '@/lib/gruposEstoque';
import { useAuth } from '@/lib/AuthContext';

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

function NovaReserva({ membros, itens, obraInicial, onCriar, onFechar }) {
  const [obra, setObra] = useState(obraInicial || membros[0]?.obra_id || '');
  const livres = useMemo(() => itens.filter((i) => i.livre_kg > 0.5), [itens]);
  const [item, setItem] = useState(livres[0]?.id || '');
  const [qtd, setQtd] = useState('');
  const sel = itens.find((i) => i.id === item);
  const campo = 'w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 text-sm text-slate-100';
  return (
    <div className="mb-3 rounded-lg border border-purple-500/40 bg-slate-900/80 p-3" data-testid="nova-reserva">
      <div className="mb-2 flex items-center justify-between text-sm font-semibold text-purple-200">
        Nova reserva
        <button type="button" onClick={onFechar} className="text-slate-400 hover:text-white"><X className="h-4 w-4" /></button>
      </div>
      <div className="grid grid-cols-1 gap-2 md:grid-cols-4">
        <label className="text-[11px] text-slate-400">Obra
          <select className={campo} value={obra} onChange={(e) => setObra(e.target.value)}>
            {membros.map((m) => <option key={m.obra_id} value={m.obra_id}>{m.codigo} · {m.nome}</option>)}
          </select>
        </label>
        <label className="text-[11px] text-slate-400 md:col-span-2">Item do grupo (perfil)
          <select className={campo} value={item} onChange={(e) => setItem(e.target.value)}>
            {livres.length === 0 && <option value="">Nenhum item com saldo livre</option>}
            {livres.map((i) => <option key={i.id} value={i.id}>{i.perfil} {i.material ? `· ${i.material}` : ''} — livre {kg(i.livre_kg)}</option>)}
          </select>
        </label>
        <label className="text-[11px] text-slate-400">Quantidade (kg)
          <input className={campo} type="number" inputMode="decimal" min="0" step="0.1" value={qtd}
            placeholder={sel ? `até ${Math.floor(sel.livre_kg)}` : ''} onChange={(e) => setQtd(e.target.value)} />
        </label>
      </div>
      <div className="mt-2 flex justify-end gap-2">
        {sel && <button type="button" className="text-xs text-slate-400 underline" onClick={() => setQtd(String(Math.floor(sel.livre_kg)))}>usar todo o livre</button>}
        <button type="button" disabled={!obra || !item || !(Number(qtd) > 0)}
          onClick={() => onCriar({ obra, item, kg: Number(qtd) })}
          className="rounded-md bg-purple-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40">Reservar</button>
      </div>
    </div>
  );
}

function PainelUmGrupo({ grupo, obraAtual }) {
  const { user } = useAuth() || {};
  const usuario = user?.name || user?.email || null;
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState(null);
  const [ocupado, setOcupado] = useState(null);
  const [novaAberta, setNovaAberta] = useState(false);
  const [verReservas, setVerReservas] = useState(false);

  const carregar = useCallback(() => {
    let vivo = true;
    setErro(null);
    supabase.rpc('estoque_grupo_resumo', { p_grupo: grupo.id })
      .then(({ data, error }) => {
        if (!vivo) return;
        if (error) setErro(error.message); else setDados(data);
      });
    return () => { vivo = false; };
  }, [grupo.id]);
  useEffect(() => carregar(), [carregar]);

  const membros = dados?.membros || [];
  const itens = dados?.itens_lista || [];
  const reservas = dados?.reservas || [];
  const nomeObra = (id) => { const m = membros.find((x) => x.obra_id === id); return m ? `${m.codigo} · ${m.nome}` : id; };
  const aCortar = membros.reduce((s, m) => s + (Number(m.a_cortar_kg) || 0), 0);
  const consumido = membros.reduce((s, m) => s + (Number(m.consumido_grupo_kg) || 0), 0);
  const saldo = Number(dados?.saldo_kg) || 0;
  const reservado = Number(dados?.reservado_kg) || 0;
  const livre = Math.max(0, saldo - reservado);
  const cobertura = aCortar > 0 ? Math.min(100, Math.round((saldo / aCortar) * 100)) : 100;

  const rpc = async (fn, args, ok) => {
    const { data, error } = await supabase.rpc(fn, args);
    if (error) { toast.error(error.message); return null; }
    if (ok) toast.success(ok(data));
    carregar();
    return data;
  };
  const reservarNecessario = async (m) => {
    setOcupado(m.obra_id);
    await rpc('estoque_reservar_necessario', { p_obra: m.obra_id, p_usuario: usuario },
      (d) => d.kg > 0
        ? `${m.codigo}: ${kg(d.kg)} reservados em ${d.reservas} perfil(is)${d.sem_saldo_kg > 0.5 ? ` · ${kg(d.sem_saldo_kg)} sem saldo livre` : ''}`
        : `${m.codigo}: nada a reservar (sem saldo livre nos perfis que faltam cortar ou já reservado)`);
    setOcupado(null);
  };
  const criar = async ({ obra, item, kg: q }) => {
    const d = await rpc('estoque_reservar', { p_obra: obra, p_item: item, p_kg: q, p_usuario: usuario }, (x) => `Reserva criada: ${kg(x.kg)}`);
    if (d) setNovaAberta(false);
  };
  const mover = async (idx, dir) => {
    const ordem = membros.map((m) => m.obra_id);
    const j = idx + dir;
    if (j < 0 || j >= ordem.length) return;
    [ordem[idx], ordem[j]] = [ordem[j], ordem[idx]];
    setOcupado('prioridade');
    await rpc('estoque_grupo_definir_prioridade', { p_grupo: grupo.id, p_ordem: ordem });
    setOcupado(null);
  };
  const distribuir = async () => {
    if (!window.confirm('Distribuir o saldo livre do grupo pela ordem de prioridade?\n\nAs reservas AUTOMÁTICAS atuais são refeitas: cada obra, da 1ª à última, reserva o que falta cortar até o saldo acabar. Reservas manuais são mantidas.')) return;
    setOcupado('distribuir');
    await rpc('estoque_distribuir_por_prioridade', { p_grupo: grupo.id, p_usuario: usuario }, (d) => {
      const obras = (d.obras || []).filter((o) => o.kg > 0.5).map((o) => `${o.prioridade}º ${o.codigo}: ${kg(o.kg)}`);
      return obras.length ? `Reservado por prioridade — ${obras.join(' · ')}` : 'Sem saldo livre para distribuir';
    });
    setOcupado(null);
  };
  const cancelar = async (r) => {
    if (!window.confirm(`Cancelar a reserva de ${kg(r.restante_kg)} de ${r.perfil} para ${nomeObra(r.obra_id)}? O saldo volta a ficar livre para todas as obras do grupo.`)) return;
    await rpc('estoque_reserva_cancelar', { p_id: r.id }, () => 'Reserva cancelada');
  };

  return (
    <div className="rounded-xl border border-purple-500/30 bg-purple-950/20 p-4" data-testid="painel-grupo-estoque">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-purple-200">
            <Boxes className="h-4 w-4" /> {dados?.nome || grupo.nome || 'Estoque unificado'}
          </div>
          <div className="text-xs text-slate-400">
            Estoque compartilhado pelas obras abaixo: o corte de qualquer uma delas baixa daqui. A reserva separa material para uma obra.
          </div>
        </div>
        {dados && (
          <div className="flex flex-wrap gap-2">
          <button type="button" disabled={!!ocupado} onClick={distribuir}
            title="Refaz as reservas automáticas: cada obra, na ordem de prioridade, reserva o que falta cortar até o saldo livre acabar"
            className="flex items-center gap-1 rounded-md bg-purple-600 px-2 py-1 text-xs font-medium text-white hover:bg-purple-500 disabled:opacity-40">
            {ocupado === 'distribuir' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ListOrdered className="h-3.5 w-3.5" />} Distribuir por prioridade
          </button>
          <button type="button" onClick={() => setNovaAberta((v) => !v)}
            className="flex items-center gap-1 rounded-md border border-purple-500/50 px-2 py-1 text-xs text-purple-200 hover:bg-purple-500/10">
            <Plus className="h-3.5 w-3.5" /> Nova reserva
          </button>
          </div>
        )}
      </div>

      {erro && <div className="text-xs text-red-400">Não foi possível carregar o grupo: {erro}</div>}
      {!dados && !erro && <div className="flex items-center gap-2 text-xs text-slate-400"><Loader2 className="h-3.5 w-3.5 animate-spin" /> carregando…</div>}

      {dados && (
        <>
          {novaAberta && <NovaReserva membros={membros} itens={itens} obraInicial={obraAtual} onCriar={criar} onFechar={() => setNovaAberta(false)} />}
          <div className="mb-3 grid grid-cols-2 gap-2 md:grid-cols-5">
            <Resumo titulo="Saldo do grupo" valor={kg(saldo)} sub={`${dados.itens} itens · ${dados.itens_zerados} zerados`} cor="text-sky-300" />
            <Resumo titulo="Reservado" valor={kg(reservado)} sub={`${reservas.length} reserva(s) ativa(s)`} cor="text-purple-300" />
            <Resumo titulo="Livre" valor={kg(livre)} sub="sem reserva" cor="text-emerald-300" />
            <Resumo titulo="Consumido pelas obras" valor={kg(consumido)} sub={`entrou ${kg(dados.entrou_kg)}`} cor="text-amber-300" />
            <Resumo titulo="A cortar (todas)" valor={kg(aCortar)} sub={`saldo cobre ${cobertura}%`} cor={cobertura >= 100 ? 'text-emerald-300' : 'text-red-300'} />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-xs">
              <thead>
                <tr className="border-b border-slate-700 text-left text-[10px] uppercase text-slate-500">
                  <th className="py-1.5 pr-2" title="1 = mais prioritária">Prior.</th>
                  <th className="py-1.5 pr-2">Obra</th>
                  <th className="py-1.5 pr-2 text-right">Necessário</th>
                  <th className="py-1.5 pr-2 text-right">Cortado</th>
                  <th className="py-1.5 pr-2 text-right">A cortar</th>
                  <th className="py-1.5 pr-2 text-right">Consumiu do grupo</th>
                  <th className="py-1.5 pr-2 text-right">Reservado</th>
                  <th className="py-1.5 pr-2"></th>
                </tr>
              </thead>
              <tbody>
                {membros.map((m, idx) => (
                  <tr key={m.obra_id} className={`border-b border-slate-800/70 ${m.obra_id === obraAtual ? 'bg-orange-500/10' : ''}`}>
                    <td className="py-1.5 pr-2 whitespace-nowrap">
                      <span className="mr-1 inline-block w-5 text-center font-bold text-purple-200">{idx + 1}º</span>
                      <button type="button" aria-label="Subir prioridade" disabled={!!ocupado || idx === 0} onClick={() => mover(idx, -1)}
                        className="rounded p-0.5 text-slate-400 hover:bg-slate-700 hover:text-white disabled:opacity-25"><ArrowUp className="h-3.5 w-3.5" /></button>
                      <button type="button" aria-label="Descer prioridade" disabled={!!ocupado || idx === membros.length - 1} onClick={() => mover(idx, 1)}
                        className="rounded p-0.5 text-slate-400 hover:bg-slate-700 hover:text-white disabled:opacity-25"><ArrowDown className="h-3.5 w-3.5" /></button>
                    </td>
                    <td className="py-1.5 pr-2 text-slate-200">
                      <span className="text-orange-300">{m.codigo}</span> {m.nome}
                      {m.obra_id === obraAtual && <span className="ml-1 rounded bg-orange-500/20 px-1 text-[10px] text-orange-300">selecionada</span>}
                    </td>
                    <td className="py-1.5 pr-2 text-right text-slate-300">{m.necessario_kg > 0 ? kg(m.necessario_kg) : '—'}</td>
                    <td className="py-1.5 pr-2 text-right text-violet-300">{kg(m.cortado_kg)}</td>
                    <td className="py-1.5 pr-2 text-right text-amber-300">{kg(m.a_cortar_kg)}</td>
                    <td className="py-1.5 pr-2 text-right font-semibold text-sky-300">{kg(m.consumido_grupo_kg)}</td>
                    <td className="py-1.5 pr-2 text-right font-semibold text-purple-300">{m.reservado_kg > 0 ? kg(m.reservado_kg) : '—'}</td>
                    <td className="py-1.5 pr-2 text-right">
                      {m.a_cortar_kg > 0.5 && (
                        <button type="button" disabled={!!ocupado} onClick={() => reservarNecessario(m)}
                          title="Reserva, por perfil, o que falta cortar desta obra (até o saldo livre)"
                          className="inline-flex items-center gap-1 whitespace-nowrap rounded border border-purple-500/40 px-1.5 py-0.5 text-[11px] text-purple-200 hover:bg-purple-500/10 disabled:opacity-40">
                          {ocupado === m.obra_id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Lock className="h-3 w-3" />} Reservar a cortar
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {reservas.length > 0 && (
            <div className="mt-3">
              <button type="button" onClick={() => setVerReservas((v) => !v)} className="text-xs text-purple-300 hover:text-purple-100">
                {verReservas ? '▾' : '▸'} Reservas ativas ({reservas.length})
              </button>
              {verReservas && (
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full min-w-[620px] text-xs">
                    <thead>
                      <tr className="border-b border-slate-700 text-left text-[10px] uppercase text-slate-500">
                        <th className="py-1.5 pr-2">Obra</th>
                        <th className="py-1.5 pr-2">Perfil</th>
                        <th className="py-1.5 pr-2 text-right">Reservado</th>
                        <th className="py-1.5 pr-2 text-right">Consumido</th>
                        <th className="py-1.5 pr-2 text-right">Restante</th>
                        <th className="py-1.5 pr-2"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {reservas.map((r) => (
                        <tr key={r.id} className="border-b border-slate-800/70">
                          <td className="py-1.5 pr-2 text-slate-200">{nomeObra(r.obra_id)}</td>
                          <td className="py-1.5 pr-2 text-slate-300">{r.perfil} <span className="text-slate-500">{r.material}</span></td>
                          <td className="py-1.5 pr-2 text-right text-slate-300">{kg(r.kg_reservado)}</td>
                          <td className="py-1.5 pr-2 text-right text-sky-300">{kg(r.consumido_kg)}</td>
                          <td className="py-1.5 pr-2 text-right font-semibold text-purple-300">{kg(r.restante_kg)}</td>
                          <td className="py-1.5 pr-2 text-right">
                            <button type="button" onClick={() => cancelar(r)} className="text-[11px] text-red-300 hover:text-red-200">cancelar</button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
          <div className="mt-2 text-[10px] text-slate-500">
            Prioridade: 1º recebe o saldo primeiro em “Distribuir por prioridade”, que também roda SOZINHO a cada entrada de material no grupo (refaz só as reservas automáticas; manuais ficam). O corte da obra consome primeiro a própria reserva (estorno devolve). As outras obras enxergam no Kanban de Corte só o saldo livre. Lista de material sem cadastro aparece com “—”.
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
