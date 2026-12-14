// ============================================================
// EXPEDIÇÃO MOBILE - Fila de embarque → romaneio → conferência → despacho
// ============================================================
// MONTAR ROMANEIO: "Montar romaneio" abre a Fila de Embarque (peças
// `expedido` com saldo) para selecionar peças e quantidades (remessa
// parcial) e gerar o romaneio (NovoRomaneioMobile → RPC criar_romaneio).
// Lista de romaneios (expedicoes) da obra → detalhe com as peças →
// CONFERÊNCIA: bipa/escaneia cada peça ao carregar no caminhão →
// quando conferido, CONFIRMA DESPACHO (updateExpedicao status=em_transito,
// que move as peças para 'enviado' = Aguardando Montagem em campo).
// A conferência é local (localStorage por romaneio); o despacho é a escrita real.
// ============================================================
import React, { useMemo, useState, useCallback, useRef, useLayoutEffect } from 'react';
import { toast } from 'react-hot-toast';
import {
  Truck, Package, ScanLine, ChevronRight, ChevronLeft, CheckCircle2,
  Circle, MapPin, Loader2, Send, FileText, FileCode2,
} from 'lucide-react';
import MobileLayout from '../MobileLayout';
import Scanner from '../ui/Scanner';
import Sheet from '../ui/Sheet';
import Folha from '../kit/Folha';
import PhotoInput from '../ui/PhotoInput';
import { uploadFoto } from '../ui/upload';
import { tap, success } from '../ui/haptics';
import { isOnline } from '../ui/online';
import { enqueue } from '../ui/offlineQueue';
import { useERP, useExpedicao } from '@/contexts/ERPContext';
import { useAuth } from '@/lib/AuthContext';
import { useObraFiltro } from '../ObraContext';
import { fmtPeso } from '../ui/format';
import PrevisaoCargasMobile from '../components/PrevisaoCargasMobile';
import NovoRomaneioMobile from '../components/NovoRomaneioMobile';
import { montarFilaEmbarque } from '@/services/romaneio';
import { dadosRelatorioRomaneio, htmlRelatorioRomaneio, pdfRelatorioRomaneio, nomeArquivoRomaneio } from '@/services/relatorioRomaneio';
import { abrirJanelaRelatorio, mostrarHtmlRelatorio, fecharJanelaRelatorio, carregarLogoMontex } from '@/utils/abrirRelatorio';

const norm = (s) => String(s || '').toUpperCase().replace(/\s+/g, '');

const STATUS = {
  preparando: { label: 'Preparando', cls: 'bg-mx-teal/15 text-mx-tealhi border-mx-teal/30' },
  aguardando_transporte: { label: 'Aguardando transporte', cls: 'bg-orange-500/15 text-orange-300 border-orange-500/30' },
  em_transito: { label: 'Em trânsito', cls: 'bg-blue-500/15 text-blue-300 border-blue-500/30' },
  entregue: { label: 'Entregue', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' },
  problema: { label: 'Problema', cls: 'bg-red-500/15 text-red-300 border-red-500/30' },
};
const statusInfo = (s) => STATUS[String(s || 'preparando').toLowerCase()] || STATUS.preparando;
const podeDespachar = (s) => ['preparando', 'aguardando_transporte'].includes(String(s || '').toLowerCase());

const confKey = (id) => `montex_exped_conf_${id}`;
const loadConf = (id) => { try { return JSON.parse(localStorage.getItem(confKey(id)) || '{}'); } catch { return {}; } };
const saveConf = (id, obj) => { try { localStorage.setItem(confKey(id), JSON.stringify(obj)); } catch { /* noop */ } };

// Entrega o arquivo: compartilhar (celular) ou baixar (navegador).
async function entregarArquivo(blob, nome) {
  const arquivo = typeof File !== 'undefined' ? new File([blob], nome, { type: blob.type }) : null;
  try {
    if (arquivo && navigator.canShare?.({ files: [arquivo] })) {
      await navigator.share({ files: [arquivo], title: nome });
      return 'compartilhado';
    }
  } catch (e) {
    if (e?.name === 'AbortError') return 'cancelado';
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = nome; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return 'baixado';
}

const idsDoRomaneio = (rom) => {
  const arr = rom?.pecas || rom?.pecasIds || rom?.pecas_ids || [];
  return arr.map(p => (typeof p === 'object' ? (p.id || p) : p)).filter(Boolean).map(String);
};

export default function ExpedicaoMobile() {
  const { pecas = [], obras = [] } = useERP?.() || {};
  const { expedicoes = [], updateExpedicao } = useExpedicao?.() || {};
  const { hasPermission } = useAuth() || {};
  // Conferir/despachar é EDIÇÃO de expedição: exige expedicao.edit. Quem só tem
  // expedicao.view (viewer) acompanha os romaneios em modo leitura, sem bipar
  // nem despachar. Sem hasPermission (fallback) libera.
  const podeDespacharExp = !hasPermission || hasPermission('expedicao.edit');
  const { matchObra, isTodas, obraSelecionada, setObraFiltro } = useObraFiltro();

  const [selId, setSelId] = useState(null);     // romaneio aberto
  const [scanOpen, setScanOpen] = useState(false);
  const [conf, setConf] = useState({});         // {pecaId: true} do romaneio aberto
  const [despachar, setDespachar] = useState(false); // sheet de confirmação
  const [saving, setSaving] = useState(false);
  const [fotoCarga, setFotoCarga] = useState(null); // { file, url } evidência da carga
  const [montando, setMontando] = useState(false); // tela de novo romaneio (fila de embarque)
  const [relatorio, setRelatorio] = useState(false); // folha PDF/HTML do romaneio aberto
  const [gerando, setGerando] = useState(null);      // 'pdf' | 'html' em andamento
  const listScroll = useRef(0); // posição do scroll da lista, p/ restaurar ao voltar do detalhe

  // Ao voltar do detalhe para a lista, restaura a posição de scroll anterior.
  useLayoutEffect(() => {
    if (!selId) {
      const sc = document.querySelector('main .overflow-y-auto');
      if (sc) sc.scrollTop = listScroll.current;
    }
  }, [selId]);

  const pecasById = useMemo(() => {
    const m = new Map();
    for (const p of pecas) m.set(String(p.id), p);
    return m;
  }, [pecas]);

  const romaneios = useMemo(
    () => expedicoes.filter(matchObra).sort((a, b) => {
      const pa = podeDespachar(a.status) ? 0 : 1, pb = podeDespachar(b.status) ? 0 : 1;
      return pa - pb || String(b.dataExpedicao || '').localeCompare(String(a.dataExpedicao || ''));
    }),
    [expedicoes, matchObra]
  );

  // Fila de embarque no escopo (mesma regra da tela de novo romaneio)
  const fila = useMemo(() => {
    const itens = montarFilaEmbarque(pecas, expedicoes).filter((f) => matchObra(f.peca));
    // marcas = obra + marca distintas (a mesma marca pode estar em várias linhas)
    const marcas = new Set(itens.map((f) => `${f.obraId}|${String(f.marca).trim().toUpperCase()}`)).size;
    return { marcas, kg: itens.reduce((s, f) => s + f.pesoDisponivel, 0) };
  }, [pecas, expedicoes, matchObra]);

  const romaneio = useMemo(() => romaneios.find(r => r.id === selId) || expedicoes.find(r => r.id === selId) || null, [romaneios, expedicoes, selId]);

  const itens = useMemo(() => {
    if (!romaneio) return [];
    return idsDoRomaneio(romaneio).map(id => {
      const p = pecasById.get(id);
      return { id, marca: p?.marca || id, tipo: p?.tipo || '', peso: Number(p?.peso) || 0, quantidade: Number(p?.quantidade) || 1 };
    });
  }, [romaneio, pecasById]);

  const conferidas = itens.filter(i => conf[i.id]).length;
  const total = itens.length;
  const pct = total ? Math.round((conferidas / total) * 100) : 0;

  const abrirRomaneio = (r) => {
    tap('light');
    // Guarda o scroll atual da lista antes de abrir o detalhe.
    listScroll.current = document.querySelector('main .overflow-y-auto')?.scrollTop || 0;
    setSelId(r.id);
    setConf(loadConf(r.id));
  };
  const voltar = () => { setSelId(null); setConf({}); };

  const toggleConf = useCallback((itemId) => {
    setConf(prev => {
      const nova = { ...prev };
      if (nova[itemId]) delete nova[itemId]; else { nova[itemId] = true; tap('medium'); }
      if (selId) saveConf(selId, nova);
      return nova;
    });
  }, [selId]);

  const onScan = (codigo) => {
    const alvo = norm(codigo);
    const item = itens.find(i => norm(i.marca) === alvo)
              || (alvo.length >= 3 ? itens.find(i => norm(i.marca).includes(alvo)) : null);
    if (!item) { toast.error(`"${codigo}" não está neste romaneio`); return; }
    if (conf[item.id]) { toast(`${item.marca} já conferida`, { icon: '✓' }); return; }
    toggleConf(item.id);
    success();
    toast.success(`${item.marca} conferida (${conferidas + 1}/${total})`);
  };

  const gerarRelatorio = async (formato) => {
    if (!romaneio || gerando) return;
    // HTML abre direto no navegador: a aba é aberta AGORA (no toque), antes
    // de qualquer await, senão o navegador bloqueia a janela.
    const janela = formato === 'html' ? abrirJanelaRelatorio() : null;
    setGerando(formato);
    try {
      const obraId = romaneio.obraId ?? romaneio.obra_id;
      const obra = obras.find((o) => String(o.id) === String(obraId));
      const dados = dadosRelatorioRomaneio(romaneio, pecasById, obra?.nome || romaneio.destino);
      const logo = await carregarLogoMontex();
      let r;
      if (formato === 'pdf') {
        const blob = await pdfRelatorioRomaneio(dados, { logo });
        r = await entregarArquivo(blob, nomeArquivoRomaneio(dados, 'pdf'));
      } else {
        r = await mostrarHtmlRelatorio(janela, htmlRelatorioRomaneio(dados, { logo }), nomeArquivoRomaneio(dados, 'html'));
      }
      if (r !== 'cancelado') {
        success();
        toast.success(
          r === 'aberto' ? 'Relatório aberto no navegador'
            : r === 'compartilhado' ? 'Relatório pronto para enviar'
              : `Relatório ${formato.toUpperCase()} baixado`,
        );
        setRelatorio(false);
      }
    } catch (err) {
      fecharJanelaRelatorio(janela);
      console.error('[ExpedicaoMobile] relatório falhou:', err);
      toast.error(`Não foi possível gerar o relatório: ${err?.message || err}`);
    } finally {
      setGerando(null);
    }
  };

  const confirmarDespacho = async () => {
    if (!romaneio || !updateExpedicao) return;
    if (!podeDespacharExp) { toast.error('Sem permissão para despachar romaneio'); return; }
    if (!isOnline()) {
      // Offline: só enfileira. O SyncManager reenvia updateExpedicao ao reconectar,
      // que chama a RPC despachar_romaneio (status em_transito + peças → 'enviado'
      // na mesma transação). Sem estado otimista: nada de erro engolido.
      enqueue('updateExpedicao', [romaneio.id, { status: 'em_transito' }], `Despacho ${romaneio.numeroRomaneio || romaneio.id}`);
      tap('medium');
      toast.success('Despacho salvo offline — sincroniza ao reconectar');
      setDespachar(false); setSelId(null); setConf({});
      return;
    }
    setSaving(true);
    try {
      // Foto da carga (best-effort): anexa a URL às observações do romaneio.
      let observacoes = romaneio.observacoes || '';
      if (fotoCarga?.file) {
        const url = await uploadFoto(fotoCarga.file, 'expedicao');
        if (url) observacoes = (observacoes ? observacoes + ' ' : '') + '📷 ' + url;
        else toast('Foto não enviada (despacho segue)', { icon: '⚠️' });
      }
      await updateExpedicao(romaneio.id, { status: 'em_transito', ...(observacoes ? { observacoes } : {}) });
      await success();
      toast.success(`Romaneio ${romaneio.numeroRomaneio || romaneio.id} despachado`);
      setDespachar(false); setSelId(null); setConf({}); setFotoCarga(null);
    } catch (err) {
      toast.error(`Falha ao despachar romaneio: ${err?.message || err}`);
      console.error('[ExpedicaoMobile] updateExpedicao falhou:', err);
    } finally {
      setSaving(false);
    }
  };

  // ---------- NOVO ROMANEIO (fila de embarque) ----------
  if (montando) {
    return (
      <NovoRomaneioMobile
        onVoltar={() => setMontando(false)}
        onCriado={(id) => {
          setMontando(false);
          if (id) { setSelId(id); setConf(loadConf(id)); }
        }}
      />
    );
  }

  // ---------- DETALHE ----------
  if (romaneio) {
    const si = statusInfo(romaneio.status);
    const podeEnviar = podeDespachar(romaneio.status);
    return (
      <MobileLayout title={`Romaneio ${romaneio.numeroRomaneio || romaneio.id}`} back onBack={voltar}>
        {/* Cabeçalho do romaneio */}
        <div className="px-4 pt-4">
          <div className="bg-mx-s1 border border-mx-line rounded-2xl p-4">
            <div className="flex items-center justify-between">
              <span className={`text-[11px] font-bold px-2.5 py-1 rounded-full border ${si.cls}`}>{si.label}</span>
              <button onClick={voltar} className="text-[11px] text-mx-text2 flex items-center gap-1"><ChevronLeft className="w-3.5 h-3.5" /> Lista</button>
            </div>
            {romaneio.destino && (
              <div className="flex items-center gap-1.5 text-sm text-mx-text2 mt-3"><MapPin className="w-4 h-4 text-mx-tealhi" /> {romaneio.destino}</div>
            )}
            <div className="text-[11px] text-mx-text2 mt-1">
              {romaneio.transportadora || 'Transportadora —'} {romaneio.placa ? `· ${romaneio.placa}` : ''}
            </div>
            {total > 0 && (
              <button
                onClick={() => { tap('light'); setRelatorio(true); }}
                className="mt-3 w-full flex items-center justify-center gap-2 h-11 rounded-xl border border-mx-line bg-mx-s2 text-[14px] font-semibold text-mx-text active:scale-[.99] transition"
              >
                <FileText className="w-4 h-4 text-mx-tealhi" /> Relatório do envio (PDF ou HTML)
              </button>
            )}
          </div>
        </div>

        {/* Progresso de conferência */}
        <div className="px-4 mt-4">
          <div className="flex items-center justify-between mb-1.5">
            <div className="text-[11px] uppercase tracking-wider text-mx-text2 font-semibold">Conferência de carga</div>
            <div className="text-sm font-black text-mx-tealhi">{conferidas}/{total}</div>
          </div>
          <div className="h-2 bg-mx-s2 rounded-full overflow-hidden">
            <div className="h-full bg-mx-teal transition-all duration-300" style={{ width: pct + '%' }} />
          </div>
        </div>

        {/* Itens */}
        <div className="px-4 mt-3 space-y-2">
          {itens.length === 0 && <div className="text-center py-10 text-mx-text2 text-sm">Romaneio sem peças vinculadas.</div>}
          {itens.map(i => {
            const ok = !!conf[i.id];
            return (
              <button
                key={i.id}
                onClick={() => toggleConf(i.id)}
                className={`w-full text-left rounded-2xl border p-3 flex items-center gap-3 transition ${ok ? 'bg-emerald-500/10 border-emerald-500/30' : 'bg-mx-s1 border-mx-line'}`}
              >
                {ok ? <CheckCircle2 className="w-7 h-7 text-emerald-400 flex-shrink-0" /> : <Circle className="w-7 h-7 text-mx-text3 flex-shrink-0" />}
                <div className="flex-1 min-w-0">
                  <div className="font-bold text-sm">{i.marca}</div>
                  <div className="text-[11px] text-mx-text2 truncate">{i.tipo || '—'}{i.quantidade > 1 ? ` · ${i.quantidade} un` : ''} · {fmtPeso(i.peso)}</div>
                </div>
                {ok && <span className="text-[10px] font-bold text-emerald-400">CONFERIDA</span>}
              </button>
            );
          })}
        </div>

        {/* FAB Bipar — só p/ quem pode conferir/despachar */}
        {podeDespacharExp && total > 0 && (
          <button
            onClick={() => { tap('light'); setScanOpen(true); }}
            className="fixed right-4 z-30 flex items-center gap-2 px-5 py-3.5 rounded-full bg-mx-teal text-white font-black text-sm shadow-lg shadow-black/40 active:scale-95 transition"
            style={{ bottom: 'calc(env(safe-area-inset-bottom) + 80px)' }}
          >
            <ScanLine className="w-5 h-5" /> Bipar peça
          </button>
        )}

        {/* Confirmar despacho */}
        {podeDespacharExp && podeEnviar && total > 0 && (
          <div className="px-4 mt-5 mb-2">
            <button
              onClick={() => { tap('medium'); setDespachar(true); }}
              className="w-full flex items-center justify-center gap-2 py-3.5 rounded-2xl bg-blue-600 text-white font-black text-sm active:scale-[.99] transition"
            >
              <Send className="w-5 h-5" /> Confirmar despacho{conferidas < total ? ` (${conferidas}/${total} conferidas)` : ''}
            </button>
          </div>
        )}

        <Scanner open={scanOpen} onClose={() => setScanOpen(false)} onResult={onScan} title="Bipar peças do romaneio" continuous />

        <Folha
          open={relatorio}
          onClose={() => !gerando && setRelatorio(false)}
          title="Relatório do envio"
        >
          <div className="space-y-3 text-sm">
            <p className="text-mx-text2">
              Romaneio <b>{romaneio.numeroRomaneio || romaneio.id}</b> · {total} peça(s), com quantidades, pesos, conferência e assinaturas.
            </p>
            <button
              onClick={() => gerarRelatorio('pdf')}
              disabled={!!gerando}
              className="w-full flex items-center gap-3 rounded-2xl border border-mx-line bg-mx-s1 p-3.5 text-left active:scale-[.99] transition disabled:opacity-60"
            >
              {gerando === 'pdf' ? <Loader2 className="w-6 h-6 animate-spin text-mx-tealhi" /> : <FileText className="w-6 h-6 text-mx-tealhi" />}
              <span className="flex-1">
                <span className="block font-semibold text-[15px] text-mx-text">PDF</span>
                <span className="block text-[12px] text-mx-text2">Para enviar ao motorista, ao cliente ou imprimir</span>
              </span>
            </button>
            <button
              onClick={() => gerarRelatorio('html')}
              disabled={!!gerando}
              className="w-full flex items-center gap-3 rounded-2xl border border-mx-line bg-mx-s1 p-3.5 text-left active:scale-[.99] transition disabled:opacity-60"
            >
              {gerando === 'html' ? <Loader2 className="w-6 h-6 animate-spin text-mx-tealhi" /> : <FileCode2 className="w-6 h-6 text-mx-tealhi" />}
              <span className="flex-1">
                <span className="block font-semibold text-[15px] text-mx-text">HTML</span>
                <span className="block text-[12px] text-mx-text2">Abre direto no navegador, pronto para imprimir</span>
              </span>
            </button>
          </div>
        </Folha>

        <Sheet
          open={despachar}
          onClose={() => !saving && setDespachar(false)}
          title="Confirmar despacho"
          footer={
            <button
              onClick={confirmarDespacho}
              disabled={saving}
              className="w-full flex items-center justify-center gap-2 py-3.5 rounded-2xl bg-blue-600 text-white font-black text-sm active:scale-[.99] transition disabled:opacity-60"
            >
              {saving ? <Loader2 className="w-5 h-5 animate-spin" /> : <Truck className="w-5 h-5" />}
              {saving ? 'Despachando…' : 'Despachar para a obra'}
            </button>
          }
        >
          <div className="space-y-3 text-sm">
            <p className="text-mx-text2">
              O romaneio <b>{romaneio.numeroRomaneio || romaneio.id}</b> será marcado como
              <b className="text-blue-300"> Em trânsito</b> e suas <b>{total}</b> peças irão para
              <b className="text-mx-tealhi"> Aguardando Montagem</b> em campo.
            </p>
            {conferidas < total && (
              <div className="rounded-xl bg-mx-teal/10 border border-mx-teal/30 px-3 py-2.5 text-mx-tealhi text-[13px]">
                Atenção: {total - conferidas} peça(s) ainda não conferida(s).
              </div>
            )}
            <PhotoInput foto={fotoCarga} onChange={setFotoCarga} label="Foto da carga (opcional)" />
          </div>
        </Sheet>
      </MobileLayout>
    );
  }

  // ---------- LISTA ----------
  return (
    <MobileLayout title="Expedição" obraFilter>
      {/* Fila de embarque → montar romaneio (selecionar peças / remessa parcial) */}
      <div className="px-4 pt-3">
        <div className="rounded-2xl border border-mx-line bg-mx-s1 p-3.5">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-mx-teal/15 flex items-center justify-center"><Truck className="w-5 h-5 text-mx-tealhi" /></div>
            <div className="flex-1 min-w-0">
              <div className="font-semibold text-[15px]">Fila de embarque</div>
              <div className="text-[13px] text-mx-text2">
                {fila.marcas > 0 ? `${fila.marcas} peça(s) sem romaneio · ${fmtPeso(fila.kg)}` : 'Nenhuma peça aguardando romaneio'}
              </div>
            </div>
          </div>
          {podeDespacharExp && fila.marcas > 0 && (
            <button
              onClick={() => { tap('light'); setMontando(true); }}
              className="mt-3 w-full flex items-center justify-center gap-2 h-12 rounded-xl bg-mx-teal text-white font-semibold text-[15px] active:scale-[.99] transition"
            >
              <Package className="w-5 h-5" /> Montar romaneio
            </button>
          )}
        </div>
      </div>
      {/* Previsão de cargas de carreta (mesma lógica do desktop) */}
      <PrevisaoCargasMobile
        pecas={pecas}
        expedicoes={expedicoes}
        obras={obras}
        obraSelecionada={obraSelecionada}
        isTodas={isTodas}
        onSelectObra={(id) => { tap('light'); setObraFiltro(id); }}
      />
      <div className="px-4 pt-3 pb-2">
        <div className="text-[11px] text-mx-text2 uppercase tracking-wider font-semibold">
          {romaneios.length} romaneio(s)
        </div>
      </div>
      <div className="px-4 space-y-2">
        {romaneios.length === 0 && (
          <div className="text-center py-12 text-mx-text2">
            <Truck className="w-10 h-10 mx-auto mb-2 opacity-40" />
            <div className="text-sm">Nenhum romaneio para esta obra</div>
          </div>
        )}
        {romaneios.map(r => {
          const si = statusInfo(r.status);
          const nIds = idsDoRomaneio(r).length;
          const conf0 = loadConf(r.id);
          const nConf = Object.keys(conf0).length;
          return (
            <button
              key={r.id}
              onClick={() => abrirRomaneio(r)}
              className="w-full text-left rounded-2xl border border-mx-line bg-mx-s1 p-3.5 flex items-center gap-3 active:scale-[.99] transition"
            >
              <div className="w-11 h-11 rounded-xl bg-mx-s2 flex items-center justify-center"><Package className="w-5 h-5 text-mx-tealhi" /></div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-sm truncate">{r.numeroRomaneio || r.id}</span>
                  <span className={`text-[9px] font-bold px-2 py-0.5 rounded-full border ${si.cls}`}>{si.label}</span>
                </div>
                <div className="text-[11px] text-mx-text2 truncate mt-0.5">
                  {nIds} peça(s){nConf > 0 ? ` · ${nConf} conferida(s)` : ''}{r.destino ? ` · ${r.destino}` : ''}
                </div>
              </div>
              <ChevronRight className="w-5 h-5 text-mx-text3" />
            </button>
          );
        })}
      </div>
    </MobileLayout>
  );
}
