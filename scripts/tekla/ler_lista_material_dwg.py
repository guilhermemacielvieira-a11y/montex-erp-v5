#!/usr/bin/env python3
# ============================================================
# Composição REAL das marcas a partir dos desenhos de conjunto (EM) do Tekla
# ============================================================
# Lê a "LISTA DE MATERIAL" de cada desenho EM (.dwg, AutoCAD 2010+):
#   linhas de posição (POS | QT | DENOMINAÇÃO) seguidas da linha do conjunto
#   ("COLUNA C1Ax9309" = tipo, marca e comprimento em mm; QT = nº de conjuntos).
# QT das posições é o TOTAL da linha → qtd por unidade = QT ÷ QT do conjunto.
# Peças únicas (linha com o código da marca, sem conjunto) são ignoradas.
# Uso:
#   1) converter os .dwg em JSON com o LibreDWG (dwgread -O JSON -o x.json x.dwg)
#      — compilado a partir de https://ftp.gnu.org/gnu/libredwg/ (0.13.3);
#   2) python3 ler_lista_material_dwg.py <pasta_dos_json>  → composicao.json
#   3) conferir contra a lista de corte e gravar em composicao_marcas
#      (origem 'detalhamento') + comprimento do conjunto em pecas_producao.
# Usado em 07/12/2026 no Bloco Q1 da Vila Galé 2026-41 (41 conjuntos, 180
# ligações, 100% das 75 POS do bloco A conferidas).
# ============================================================
import json, re, sys, glob, os
def textos(fn):
    d=json.loads(open(fn,'rb').read().decode('latin-1'))
    out=[]
    for o in d.get('OBJECTS',[]):
        if o.get('entity') in ('TEXT','MTEXT','ATTRIB'):
            s=(o.get('text_value') or o.get('text') or '').strip()
            p=o.get('ins_pt') or o.get('insertion_pt') or [0,0]
            out.append((p[0],p[1],s))
    return out
def tabela(fn):
    T=textos(fn)
    heads=[t for t in T if t[2]=='POS.']
    rows_all=[]
    for hx,hy,_ in heads:
        cols={}
        for x,y,s in T:
            if abs(y-hy)<1.5 and s in ('QT.','DENOMINAÇÃO','MATERIAL','OBS.','PESO','POS.'): cols[s]=x
        if 'QT.' not in cols: continue
        top=[y for x,y,s in T if s.startswith('PESO TOTAL') and abs(x-hx)<60 and y>hy]
        ytop=min(top) if top else hy+400
        cand=[(x,y,s) for x,y,s in T if hy+1<y<ytop and hx-8<x<cols.get('PESO',hx+200)+20]
        ys=sorted(set(round(y*2)/2 for _,y,_ in cand),reverse=True)
        rows=[]
        for yy in ys:
            r=[(x,s) for x,y,s in cand if abs(y-yy)<0.8]
            pos=' '.join(s for x,s in r if x<cols['QT.']-1)
            qt=' '.join(s for x,s in r if cols['QT.']-1<=x<cols['QT.']+5)
            den=' '.join(s for x,s in r if cols['QT.']+5<=x<cols.get('MATERIAL',1e9)-8)
            obs=' '.join(s for x,s in r if cols.get('OBS.',1e9)-12<=x<cols.get('PESO',1e9)-5)
            peso=' '.join(s for x,s in r if x>=cols.get('PESO',1e9)-5)
            rows.append(dict(y=yy,pos=pos,qt=qt,den=den,obs=obs,peso=peso))
        rows_all.append(rows)
    return rows_all
if __name__=='__main__' and False:
    for fn in sys.argv[1:]:
        print('==',os.path.basename(fn))
        for rows in tabela(fn):
            for r in rows: print(r)

# ---- composição ----
import sys
POS=re.compile(r'^([a-z]-\d+|\d+)$')
CONJ=re.compile(r'^(.*?)\s+([A-Z]{1,3}\d+[A-Z]?)\s*[xX]\s*(\d+)$')
num=lambda s: float(re.sub(r'[^\d.]','',s.replace(',','.')) or 0)
comp={}; conj={}; avisos=[]
for fn in sorted(glob.glob(os.path.join(sys.argv[1] if len(sys.argv)>1 else '.','*.json'))):
    for rows in tabela(fn):
        pend=[]
        for r in rows:
            m=CONJ.match(r['den'].strip())
            if not r['pos'] and m:
                marca=m.group(2).upper(); q=num(r['qt']) or 1
                if marca in conj: avisos.append(f'{marca} repetida em {os.path.basename(fn)}')
                conj[marca]=dict(tipo=m.group(1).strip(),qtd=q,comp=int(m.group(3)),peso=num(r['peso']),principal=r['obs'].replace('POS.','').strip(),arq=os.path.basename(fn))
                comp[marca]=[(p,qp/q) for p,qp in pend]
                pend=[]
            elif POS.match(r['pos'].strip()):
                pend.append((r['pos'].strip(),num(r['qt'])))
            # linhas de peça única (código de marca) são ignoradas
        if pend: avisos.append(f'{os.path.basename(fn)}: {len(pend)} posição(ões) sem conjunto abaixo: {pend[:5]}')
json.dump(dict(comp=comp,conj=conj),open('composicao.json','w'))
print('conjuntos',len(conj),'ligacoes',sum(len(v) for v in comp.values()))
for a in avisos: print('AVISO',a)
for k in ['C1A','C32A','V16D','TS14A','ES20A','CB26A','DG25B','TR24A']:
    if k in conj: print(k,conj[k]['qtd'],conj[k]['comp'],conj[k]['peso'],comp[k])
print(sorted(conj))
