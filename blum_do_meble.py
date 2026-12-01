# -*- coding: utf-8 -*-
# Blum Services (e-services.blum.com, konfigurator szafek) -> CSV dla meble.pl (formatki + nawierty)
#
# Uzycie (Python 3, pliki w jednym folderze: blum_do_meble.py, bxf_czytnik.py, rozpis_do_csv_nawierty.py):
#   python blum_do_meble.py zapis_sieci.har [folder_wyjsciowy]
#   python blum_do_meble.py --json loadPlanningResult.json loadCadViewerData.json [folder_wyjsciowy]
#   python blum_do_meble.py blum_projekt_NAZWA.json [folder_wyjsciowy]     (plik z blum_pobierz_projekt.js)
# Wynik: osobne pliki dla grup FRONTY / KORPUSY / SZUFLADY i dla kazdej grubosci plyty:
#   blum_fronty_18.csv + blum_fronty_18_nawierty.csv, blum_korpusy_18.csv ..., blum_szuflady_16.csv ...
# (ten sam format co z Rhino - kazda para to jedna plyta w meble.pl)
#
# Zrodlo danych: odpowiedzi serwisu Blum: loadPlanningResult (lista formatek: wymiary, grubosc, ilosc)
# oraz loadCadViewerData (BXF: polozenie, srednica i glebokosc kazdego otworu, strona przednia formatki).
import base64, json, os, re, sys, collections
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bxf_czytnik as bxf
import rozpis_do_csv_nawierty as R
R.DEBUG = False

GRUBOSCI_PLYT = (16.0, 18.0)          # 3 mm (tyl korpusu - HDF) pomijane
NAZWY = {"KSL": "Bok_L", "KSR": "Bok_P", "KOB": "Wieniec_G", "KUB": "Wieniec_D", "H-FRON-BSys": "Front",
         "H-RUEW-BSys": "Szuflada_tyl", "ZUSCHN-BSys": "Szuflada_dno"}
SLOJE_DOMYSLNE = 1

def grupa(kod):
    """fronty / szuflady (elementy skrzynek szufladowych) / korpusy (cala reszta)."""
    if 'FRON' in kod.upper(): return 'fronty'
    if kod.upper().endswith('-BSYS'): return 'szuflady'
    return 'korpusy'

def dot(a, b): return sum(x * y for x, y in zip(a, b))
def cross(a, b): return (a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0])
def neg(a): return tuple(-x for x in a)

def part_world(p):
    """Uklad 'swiata': Z = gora, przod (A) = -Y. Zwraca (pmin, pmax, otwory)."""
    ex = p['ext']; f = tuple(p['front']); fl = tuple(p['floor'])
    if abs(f[2]) > 0.5:                                 # front lezy na osi grubosci = strona A
        n = f
    else:                                               # korpus: A = strona, na ktorej sa otwory
        zs = [h['pos'][2] for h in p['holes']]
        n = (0, 0, 1) if (not zs or max(zs) > abs(ex[2]) / 2) else (0, 0, -1)
    up = neg(fl)
    if abs(dot(up, n)) > 0.5:                           # plyta lezaca: 'gora' = kierunek frontu korpusu
        up = f if abs(f[2]) < 0.5 else (0, 1, 0)
    r = cross(up, n)
    base = (r, neg(n), up)
    W = lambda v: tuple(dot(v, b) for b in base)
    wc = [W((x, y, z)) for x in (0, ex[0]) for y in (0, ex[1]) for z in (0, ex[2])]
    pmin = tuple(min(c[i] for c in wc) for i in range(3)); pmax = tuple(max(c[i] for c in wc) for i in range(3))
    raw, walls = [], []
    for h in p['holes']:
        c = W(h['pos']); d = W(h['dir']); k = max(range(3), key=lambda i: abs(d[i]))
        if abs(d[k]) < 0.99: continue
        a = c[k]; b = a + d[k] * h['depth']
        if h.get('type') == 'Groove':                    # rowek (wreg): dwie sciany po bokach osi rowka
            l = W(h['ldir']); m = max(range(3), key=lambda i: abs(l[i]))
            if abs(l[m]) < 0.99 or m == k: continue
            kk = [i for i in range(3) if i not in (k, m)][0]          # os szerokosci rowka
            m0, m1 = c[m], c[m] + l[m] * h['length']
            lo = [0.0, 0.0, 0.0]; hi = [0.0, 0.0, 0.0]
            lo[k], hi[k] = min(a, b), max(a, b); lo[m], hi[m] = min(m0, m1), max(m0, m1)
            for sgn, cc in ((1, c[kk] - h['r']), (-1, c[kk] + h['r'])):
                l2, h2 = list(lo), list(hi); l2[kk] = h2[kk] = cc
                walls.append({'axis': kk, 'coord': cc, 'sign': sgn, 'lo': tuple(l2), 'hi': tuple(h2)})
            continue
        raw.append({'axis': k, 'c': c, 'r': h['r'], 'lo': min(a, b), 'hi': max(a, b)})
    return pmin, pmax, raw, walls

def grain(p, M):
    """sloje 1 = wzdluz dluzszego wymiaru (wys), 2 = wzdluz krotszego (szer). Piony: sloje pionowo; poziome: wzdluz szerokosci szafki."""
    if M is None: return SLOJE_DOMYSLNE
    ax = []
    for i in (0, 1):
        e = [0, 0, 0]; e[i] = 1
        v = bxf.applyv(M, e); ax.append(max(range(3), key=lambda k: abs(v[k])))
    want = 1 if 1 in ax else 0
    if want not in ax: return SLOJE_DOMYSLNE
    i = ax.index(want); j = 1 - i
    di, dj = abs(p['ext'][i]), abs(p['ext'][j])
    return 1 if di >= dj else 2          # wymiar wzdluz slojow jest dluzszy -> wys

def cabinet_poses(scene_path):
    root = bxf.ET.parse(scene_path).getroot()
    poses = {}
    for pl in root.iter(bxf.q('partLink')):
        if pl.get('referenceId') and pl.find(bxf.q('transformations')) is not None:
            M = bxf.chain(pl.find(bxf.q('transformations')))
            poses.setdefault(pl.get('referenceId'), M)
    return poses

def convert(plan, scene_path, qty=1):
    parts = {p['id']: p for p in bxf.load(scene_path)}
    poses = cabinet_poses(scene_path)
    title = re.sub(r'[^\w\-]+', '_', plan.get('title') or 'szafka')
    rows = []
    for c in plan['cuttingList']:
        if c['strength'] not in GRUBOSCI_PLYT: continue
        pid = 'ID%05d' % c['partUID']; p = parts[pid]
        try: pmin, pmax, raw, walls = part_world(p)
        except Exception as e:
            print('BLAD czesci %s (%s): %s' % (c['description'], c['part'], e)); continue
        short = NAZWY.get(c['part'], c['part'])
        if c['part'] == 'H-FRON-BSys': short += '_%s' % c.get('position', '')
        name = '%s_%s' % (title, short)
        info = R.analyze_data(name, pmin, pmax, raw, walls, '-Y')
        L, Wd = sorted((c['length'], c['width']))        # szer = krotszy, wys = dluzszy (jak dotychczas)
        rows.append(dict(name=name, w=L, h=Wd, t=int(c['strength']), n=c['configurationQuantity'] * qty, grupa=grupa(c['part']),
                         sloje=grain(p, poses.get(pid)), holes=info['holes'], warnings=info['warnings']))
    return rows

def fnum(v): return ('%.1f' % v).rstrip('0').rstrip('.')

def write(rows, out_dir, base):
    groups = collections.OrderedDict()
    for r in rows:
        k = (r['grupa'], r['t'], r['name'], r['w'], r['h'], r['sloje'], r['holes'])
        if k in groups: groups[k]['n'] += r['n']
        else: groups[k] = dict(r)
    by_t = collections.defaultdict(list)
    for k, g in groups.items(): by_t[(k[0], k[1])].append(g)
    files = []
    for (gr, t), lst in sorted(by_t.items(), key=lambda kv: (kv[0][0], -kv[0][1])):
        lst.sort(key=lambda g: (g['name'], g['w'], g['h'], g['holes']))
        f1 = os.path.join(out_dir, '%s_%s_%d.csv' % (base, gr, t)); f2 = os.path.join(out_dir, '%s_%s_%d_nawierty.csv' % (base, gr, t))
        with open(f1, 'w', encoding='utf-8') as f:
            f.write(R.HEADER_FORMATKI)
            for g in lst: f.write('%s;%s;=;%s;=;%d;%d;%d\n' % (g['name'], fnum(g['w']), fnum(g['h']), t, g['n'], g['sloje']))
        with open(f2, 'w', encoding='utf-8') as f:
            f.write(R.HEADER_NAWIERTY)
            for nr, g in enumerate(lst, 1):
                for h in g['holes']: f.write('%d;%s;%s;%s;%s\n' % (nr, g['name'], fnum(g['w']), fnum(g['h']), ';'.join(h)))
        files += [f1, f2]
    return files

def from_har(path):
    har = json.load(open(path, encoding='utf-8'))
    plans, scenes = {}, {}
    for e in har['log']['entries']:
        u = e['request']['url']
        m = re.search(r'/cabinets/(\d+)/(loadPlanningResult|loadCadViewerData)', u)
        if not m: continue
        txt = e['response']['content'].get('text')
        if not txt: continue
        if e['response']['content'].get('encoding') == 'base64': txt = base64.b64decode(txt).decode('utf-8')
        res = json.loads(txt)['result'][0]
        (plans if m.group(2) == 'loadPlanningResult' else scenes)[m.group(1)] = res
    return plans, scenes

def from_bundle(path):
    b = json.load(open(path, encoding='utf-8'))
    plans, scenes, qty = {}, {}, {}
    for c in b['cabinets']:
        cid = str(c['id'])
        if c.get('plan'): plans[cid] = c['plan']
        if c.get('scene'): scenes[cid] = {'scene': c['scene']}
        qty[cid] = c.get('quantity') or 1
    return plans, scenes, qty

def main(argv):
    qty = {}
    bez = '--mnoznik1' in argv                      # nie mnoz przez ilosc szafek z projektu
    argv = [a for a in argv if a != '--mnoznik1']
    if argv and argv[0].lower().endswith('.json') and not argv[0] == '--json':
        plans, scenes, qty = from_bundle(argv[0]); out = argv[1] if len(argv) > 1 else '.'
    elif len(argv) >= 3 and argv[0] == '--json':
        plans = {'1': json.load(open(argv[1], encoding='utf-8'))['result'][0]}
        scenes = {'1': json.load(open(argv[2], encoding='utf-8'))['result'][0]}
        out = argv[3] if len(argv) > 3 else '.'
    elif argv:
        plans, scenes = from_har(argv[0]); out = argv[1] if len(argv) > 1 else '.'
    else:
        print(__doc__ or 'uzycie: python blum_do_meble.py zapis.har [folder]'); return
    if bez: qty = {}
    os.makedirs(out, exist_ok=True)
    allrows, seen = [], set()
    for cid, plan in plans.items():
        if cid not in scenes: print('Pominieto szafke %s - brak loadCadViewerData (otworz jej podglad 3D)' % cid); continue
        tmp = os.path.join(out, '_scena_%s.xml' % cid); open(tmp, 'w', encoding='utf-8').write(scenes[cid]['scene'])
        rows = convert(plan, tmp, qty.get(cid, 1)); os.remove(tmp)
        for r in rows:
            for w in r['warnings']:
                if (r['name'], w) not in seen: seen.add((r['name'], w)); print('UWAGA %s: %s' % (r['name'], w))
        allrows += rows
        print('szafka %s (%s) x%s (max ilosc czesci %s): %d pozycji' % (cid, plan.get('title'), qty.get(cid, 1), max(c['configurationQuantity'] for c in plan['cuttingList']), len(rows)))
    base = 'blum'
    if not allrows: print('Brak danych do zapisu.'); return
    for f in write(allrows, out, base): print('zapisano', f)

if __name__ == '__main__':
    main(sys.argv[1:])
