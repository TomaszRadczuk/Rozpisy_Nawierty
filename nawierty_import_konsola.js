// meble.pl - wczytanie nawiertow/wregow z CSV (z rozpis_do_csv_nawierty.py) - WIELE PLYT
// Uzycie: 1) na stronie rozkroju dodaj plyty i zaimportuj ich CSV z formatkami (jak dotychczas)
//         2) wklej caly skrypt do konsoli (F12 > Console) -> pojawi sie panel w prawym gornym rogu
//         3) przy kazdej plycie wskaz jej plik *_nawierty.csv, kliknij "Sprawdz" (nic nie wysyla), potem "Wyslij i przelicz"
// Skrypt NIGDY nie dodaje do koszyka. Po przeliczeniu otwórz link podgladu i sprawdz wizualnie.

(function () {
'use strict';
const POLA_PL = ['powierzchnia', 'wsp_x', 'wsp_y', 'srednica', 'glebokosc', 'typ_nawiertu', 'ilosc_nawiertow', 'odleglosc', 'kierunek'];
const POLA_CZ = ['krawedz', 'odleglosc_x', 'odleglosc_y', 'srednica', 'glebokosc', 'typ_nawiertu'];
const POLA_WR = ['powierzchnia', 'wregowanie_bok', 'wregowanie_glebokosc', 'wregowanie_szerokosc', 'wregowanie_odleglosc',
                 'wregowanie_rodzaj', 'wregowanie_x1', 'wregowanie_x2'];
const MIN_ODL_CZOLO = 20;          // regula strony: nawiert w czole min. 20 mm od obu konców krawedzi
const ZEZWOL_NPRZELOT = false;    // wreg nieprzelotowy: semantyka x1/x2 niepotwierdzona
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => String(a + i));
const DOZ = {
  pl: { powierzchnia: ['A', 'B'], srednica: ['3', '5', '8', '10', '15', '20', '35'], glebokosc: range(2, 15).concat('przelot'), typ_nawiertu: ['pojedynczy', 'wielowiert'] },
  cz: { krawedz: ['top', 'right', 'bottom', 'left'], srednica: ['4', '8'], glebokosc: range(2, 35), typ_nawiertu: ['pojedynczy'] },
  wr: { powierzchnia: ['A', 'B'], wregowanie_bok: ['top', 'right', 'bottom', 'left'], wregowanie_szerokosc: ['3.2', '4.2', '10.2'],
        wregowanie_glebokosc: range(2, 13), wregowanie_odleglosc: range(0, 50), wregowanie_rodzaj: ['przelot', 'nprzelot'] },
};

// ---------- CSV ----------
function parseCsv(text) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim());
  const head = lines[0].split(';').map(s => s.trim());
  return lines.slice(1).map(l => { const c = l.split(';'); const o = {}; head.forEach((h, i) => o[h] = (c[i] || '').trim()); return o; });
}
const num = s => String(parseFloat(s));        // "42.0" -> "42"; zachowuje 198.5

// ---------- PHP serialize (same stringi) ----------
function phpSer(v) {
  if (v !== null && typeof v === 'object') {
    const ks = Object.keys(v);
    return `a:${ks.length}:{` + ks.map(k => (/^\d+$/.test(k) ? `i:${k};` : phpSer(k)) + phpSer(v[k])).join('') + '}';
  }
  const s = String(v);
  return `s:${new TextEncoder().encode(s).length}:"${s}";`;
}
const pick = (o, pola) => { const r = {}; for (const p of pola) if (o[p] !== undefined) r[p] = String(o[p]); return r; };
const idx = (lista, pola) => Object.fromEntries(lista.map((x, i) => [String(i + 1), pick(x, pola)]));

// ---------- wiersze CSV -> struktura nawiertow formatki ----------
function wierszeNaDane(rows) {
  const d = { pl: [], cz: [], wr: [], bledy: [] };
  for (const r of rows) {
    const gdzie = `formatka ${r.nr_formatki} (${r.nazwa})`;
    if ((r.uwagi || '').includes('BLAD')) { d.bledy.push(`${gdzie}: ${r.uwagi}`); continue; }
    if (r.rodzaj === 'plaszczyzna') {
      const o = { powierzchnia: r.powierzchnia, wsp_x: num(r.x), wsp_y: num(r.y), srednica: num(r.srednica), glebokosc: r.glebokosc === 'przelot' ? 'przelot' : num(r.glebokosc), typ_nawiertu: r.typ };
      if (r.typ === 'wielowiert') Object.assign(o, { ilosc_nawiertow: num(r.ilosc), odleglosc: num(r.rozstaw), kierunek: r.kierunek });
      d.pl.push(o);
    } else if (r.rodzaj === 'czolo') {
      const o = { krawedz: r.krawedz, srednica: num(r.srednica), glebokosc: num(r.glebokosc), typ_nawiertu: 'pojedynczy' };
      o[(r.krawedz === 'top' || r.krawedz === 'bottom') ? 'odleglosc_x' : 'odleglosc_y'] = num(r.odleglosc);   // nazwa pola dla left/right NIEPOTWIERDZONA
      const dl = (r.krawedz === 'top' || r.krawedz === 'bottom') ? +r.szer : +r.wys;   // dlugosc krawedzi
      if (+r.odleglosc < MIN_ODL_CZOLO - 1e-6 || +r.odleglosc > dl - MIN_ODL_CZOLO + 1e-6)
        d.bledy.push(`${gdzie}: nawiert w czole ${r.odleglosc} mm przy krawedzi ${r.krawedz} (dlugosc ${dl}) - strona wymaga min. ${MIN_ODL_CZOLO} mm od obu koncow`);
      d.cz.push(o);
    } else if (r.rodzaj === 'wreg') {
      if (r.wreg_rodzaj !== 'przelot' && !ZEZWOL_NPRZELOT) { d.bledy.push(`${gdzie}: wreg nieprzelotowy - wylaczony (ZEZWOL_NPRZELOT)`); continue; }
      d.wr.push({ powierzchnia: r.powierzchnia, wregowanie_bok: r.krawedz, wregowanie_glebokosc: num(r.glebokosc), wregowanie_szerokosc: num(r.szerokosc),
                  wregowanie_odleglosc: num(r.odleglosc), wregowanie_rodzaj: r.wreg_rodzaj, wregowanie_x1: r.x1 === '' ? '0' : num(r.x1), wregowanie_x2: r.x2 === '' ? '0' : num(r.x2) });
    } else d.bledy.push(`${gdzie}: nieznany rodzaj "${r.rodzaj}"`);
  }
  const chk = (lista, typ, nazwa) => lista.forEach((x, i) => {
    for (const [p, ok] of Object.entries(DOZ[typ])) if (!ok.includes(String(x[p]))) d.bledy.push(`formatka ${rows[0].nr_formatki} ${nazwa} #${i + 1}: ${p}="${x[p]}" poza lista`);
    if (typ === 'pl' && x.typ_nawiertu === 'wielowiert' && !(+x.ilosc_nawiertow >= 2 && +x.odleglosc > 0 && ['X', 'Y'].includes(x.kierunek))) d.bledy.push(`formatka ${rows[0].nr_formatki}: zly wielowiert #${i + 1}`);
  });
  chk(d.pl, 'pl', 'plaszczyzna'); chk(d.cz, 'cz', 'czolo'); chk(d.wr, 'wr', 'wreg');
  return d;
}

// ---------- ustawienie pol formularza (czysta funkcja na URLSearchParams) ----------
function ustawFormatke(params, P, n, d) {
  for (const k of [...params.keys()]) {
    if (/^(wiercenia_w_plaszczyznie|wiercenia_w_czole|wregowania)\[/.test(k) && k.startsWith(k.split('[')[0] + `[${P}][${n}]`)) params.delete(k);
  }
  for (const pre of ['wiercenie_w_plaszczyznie', 'wiercenie_w_czole', 'wregowanie', 'kopiuj_wiercenia_w_plaszczyznie', 'dodaj_wiercenia_w_plaszczyznie', 'usun_wiercenia_w_plaszczyznie',
                     'kopiuj_wiercenia_w_czole', 'dodaj_wiercenia_w_czole', 'usun_wiercenia_w_czole', 'kopiuj_wregowania', 'dodaj_wregowania', 'usun_wregowania']) params.delete(`${pre}[${P}][${n}]`);
  const cache = {};
  const prost = (flag, lista, pola, nazwaLista, pref) => {
    params.set(`${flag}[${P}][${n}]`, '1');
    lista.forEach((x, i) => { for (const [p, w] of Object.entries(pick(x, pola))) params.set(`${nazwaLista}[${P}][${n}][${i + 1}][${p}]`, w); });
    params.set(`kopiuj_${nazwaLista}[${P}][${n}]`, ''); params.set(`dodaj_${nazwaLista}[${P}][${n}]`, '0'); params.set(`usun_${nazwaLista}[${P}][${n}]`, '0');
  };
  const maWreg = d.wr.length > 0;
  if (maWreg) cache.wregowanie = '1';
  if (d.pl.length) { cache.wiercenie_w_plaszczyznie = '1'; cache.wiercenia_w_plaszczyznie = idx(d.pl, POLA_PL); }
  if (d.cz.length) { cache.wiercenie_w_czole = '1'; cache.wiercenia_w_czole = idx(d.cz, POLA_CZ); }
  params.set(`typ_frontu[${P}][${n}]`, 'nawierty_dowolne'); params.set(`typ_frontu_old[${P}][${n}]`, 'nawierty_dowolne');
  if (maWreg) prost('wregowanie', d.wr, POLA_WR, 'wregowania');
  if (d.pl.length) prost('wiercenie_w_plaszczyznie', d.pl, POLA_PL, 'wiercenia_w_plaszczyznie');
  if (d.cz.length) prost('wiercenie_w_czole', d.cz, POLA_CZ, 'wiercenia_w_czole');
  params.set(`nawierty_cache[${P}][${n}]`, btoa(phpSer(cache)));
}
function oczekiwanePola(P, n, d) {        // [nazwa, wartosc] do weryfikacji echa serwera
  const out = [];
  [[d.pl, POLA_PL, 'wiercenia_w_plaszczyznie'], [d.cz, POLA_CZ, 'wiercenia_w_czole'], [d.wr, POLA_WR, 'wregowania']].forEach(([l, pola, nm]) =>
    l.forEach((x, i) => { for (const [p, w] of Object.entries(pick(x, pola))) out.push([`${nm}[${P}][${n}][${i + 1}][${p}]`, w]); }));
  return out;
}
const mmss = s => String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');

// ---------- plan: pliki -> formatki na stronie ----------
function zbudujPlan(params, wybor) {            // wybor: {P: wiersze CSV}
  const plan = [], bledy = [];
  for (const [P, rows] of Object.entries(wybor)) {
    const grupy = {};
    rows.forEach(r => (grupy[r.nr_formatki] = grupy[r.nr_formatki] || []).push(r));
    for (const [n, rr] of Object.entries(grupy)) {
      const strona = { nazwa: params.get(`nazwa_formatki[${P}][${n}]`), szer: params.get(`szer[${P}][${n}]`), wys: params.get(`wys[${P}][${n}]`), ilosc: +params.get(`ilosc[${P}][${n}]`) || 0 };
      if (strona.szer === null) { bledy.push(`plyta ${P}: na stronie nie ma formatki nr ${n}`); continue; }
      const c = rr[0];
      if ((strona.nazwa || '') !== c.nazwa || +strona.szer !== +c.szer || +strona.wys !== +c.wys)
        bledy.push(`plyta ${P}, formatka ${n}: strona=${strona.nazwa} ${strona.szer}x${strona.wys}, CSV=${c.nazwa} ${c.szer}x${c.wys} (zly plik dla tej plyty albo inna kolejnosc?)`);
      const d = wierszeNaDane(rr);
      bledy.push(...d.bledy.map(b => `plyta ${P}: ${b}`));
      plan.push({ P, n, d, ilosc: strona.ilosc });
    }
  }
  return { plan, bledy };
}
function zastosuj(params, plan) { for (const p of plan) ustawFormatke(params, p.P, p.n, p.d); }

if (typeof module !== 'undefined') { module.exports = { parseCsv, wierszeNaDane, ustawFormatke, zbudujPlan, zastosuj, oczekiwanePola, phpSer }; }
if (typeof window === 'undefined' || typeof $ === 'undefined') return;

// ---------- wysylka i weryfikacja ----------
const BASE = '/rozkroj/go/ajaxRequest,';
const POST = (nazwa, body, json) => fetch(BASE + nazwa, { method: 'POST', credentials: 'include',
  headers: { 'content-type': json ? 'application/json' : 'application/x-www-form-urlencoded; charset=UTF-8', 'x-requested-with': 'XMLHttpRequest' }, body }).then(r => r.text());

async function przelicz(params, plan, log) {
  const poprzedni = params.get('id_rozkroju');
  const odp = (await POST('pobierzNumer', params.toString())).trim();
  const [id, lic] = odp.split('####');
  if (!/^\d{5,}$/.test(id)) throw new Error('pobierzNumer: nieoczekiwana odpowiedz: ' + odp.slice(0, 80));
  log(`numer rozkroju ${poprzedni} -> ${id}`);
  params.set('id_rozkroju', id); params.set('aktualny_stan_licznika', mmss(parseInt(lic, 10) || 0)); params.set('id_rozkroju_przed_zmiana', poprzedni);
  const st = (await POST('startOptymalizacji', params.toString())).trim();
  let est = parseInt(st, 10) || 0, t0 = Date.now(); const tStart = Math.floor(Date.now() / 1000);
  const licznik = () => mmss(Math.max(0, est - Math.round((Date.now() - t0) / 1000)));
  let html = null;
  for (let i = 1; i <= 60 && !html; i++) {
    const txt = await POST('pobierzWynik', new URLSearchParams({ id_rozkroju: id, typ_rozkroju: '0', timeStartPobierzWynik: String(tStart), aktualny_stan_licznika: licznik(), id_rozkroju_przed_zmiana: poprzedni }).toString());
    const m = txt.match(/^czas###(\d+)/);
    if (m) { est = +m[1]; t0 = Date.now(); log(`liczy... (${i})`); } else html = txt;
  }
  if (!html) throw new Error('brak wyniku po 60 probach');
  await POST('zakonczeniePrzeliczania', JSON.stringify({ id_rozkroju: id, aktualny_stan_licznika: licznik() }), true);
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const suma = doc.querySelector('.r.rozkroj_suma');
  log('Do zaplaty: ' + (suma ? suma.textContent.replace(/\s+/g, ' ').trim() : '(brak)'));
  const usl = [...doc.querySelectorAll('.rozkroj_zestawienie_prod')].map(e => e.textContent.replace(/\s+/g, ' ').trim()).filter(t => /wiercenia|wręgowania|wregowania/i.test(t));
  const ocz = (f) => plan.filter(p => f(p.d)).reduce((s, p) => s + p.ilosc, 0);
  log(`Uslugi wg serwera: ${usl.join(' | ') || '(brak)'}`);
  log(`Oczekiwane sztuki: wiercenie ${ocz(d => d.pl.length || d.cz.length)}, wregowanie ${ocz(d => d.wr.length)}`);
  let bl = 0, nieSprawdz = 0, brakWHtml = 0; const get = n => { const el = doc.querySelector(`[name="${n}"]`); return el ? el.value : null; };
  const sumaUsl = re => usl.filter(t => re.test(t)).reduce((s, t) => s + (+((t.match(/(\d+)\s*szt/) || [])[1]) || 0), 0);
  const srv = { wiercenie: sumaUsl(/wiercenia/i), wregowanie: sumaUsl(/wr[eę]gowania/i) };
  const exp = { wiercenie: ocz(d => d.pl.length || d.cz.length), wregowanie: ocz(d => d.wr.length) };
  const liczbaOk = srv.wiercenie === exp.wiercenie && srv.wregowanie === exp.wregowanie;
  for (const p of plan) {
    const pola = oczekiwanePola(p.P, p.n, p.d).filter(([k]) => !/\[odleglosc_y\]$/.test(k));
    nieSprawdz += oczekiwanePola(p.P, p.n, p.d).length - pola.length;
    const zle = pola.filter(([k, w]) => get(k) !== w);
    if (!zle.length) continue;
    if (zle.length === pola.length && liczbaOk) { brakWHtml++; log(`UWAGA plyta ${p.P} formatka ${p.n}: serwer nie zwrocil jej nawiertow w HTML, ale licznik uslug sie zgadza - sprawdz na podgladzie`); continue; }
    for (const [k, w] of zle) { bl++; log(`NIEZGODNOSC ${k}: wyslano ${w}, serwer ${get(k)}`); }
  }
  log(`Licznik uslug: wiercenie ${srv.wiercenie}/${exp.wiercenie}, wregowanie ${srv.wregowanie}/${exp.wregowanie} ${liczbaOk ? '✓' : '✗ NIE ZGADZA SIE'}`);
  log(bl ? `✗ ${bl} niezgodnosci - serwer pominal lub zmienil pola!` : (liczbaOk ? `✓ liczba nawiertow zgodna${brakWHtml ? ` (${brakWHtml} formatek do obejrzenia na podgladzie)` : ', pola zgodne'}` : '✗ liczba nawiertow nie zgadza sie z oczekiwana'));
  if (nieSprawdz) log(`(${nieSprawdz} odleglosci w czole lewym/prawym - serwer ich nie odsyla; zweryfikuj na podgladzie.)`);
  log('Podglad: https://www.meble.pl/rozkroj,r' + id + ',1');
}

// ---------- panel ----------
const plyty = [...document.querySelectorAll('[name^="plyta_id["]')].map(e => e.name.match(/\[(\d+)\]/)[1]);
const box = document.createElement('div');
box.style.cssText = 'position:fixed;top:10px;right:10px;z-index:99999;background:#fff;border:2px solid #333;padding:10px;width:420px;max-height:90vh;overflow:auto;font:12px sans-serif;box-shadow:0 2px 10px #0006';
box.innerHTML = '<b>Nawierty z CSV</b> <button id="nw_x" style="float:right">×</button><div id="nw_pl"></div><button id="nw_chk">Sprawdz (nic nie wysyla)</button> <button id="nw_go">Wyslij i przelicz</button><pre id="nw_log" style="white-space:pre-wrap;margin:6px 0 0"></pre>';
document.body.appendChild(box);
const pre = box.querySelector('#nw_log'); const log = s => { pre.textContent += s + '\n'; console.log(s); };
const wybor = {}, grubPliku = {};
for (const P of plyty) {
  const w = document.createElement('div');
  const nazwa = (document.querySelector(`[name="plyta_kod_produktu[${P}]"]`) || {}).value || '';
  w.innerHTML = `<div style="margin-top:6px">Plyta ${P} <small>${nazwa}</small>: <input type="file" accept=".csv"></div>`;
  w.querySelector('input').onchange = async ev => { const f = ev.target.files[0]; if (f) { grubPliku[P] = (f.name.match(/_(16|18)(?:_nawierty)?\.csv$/i) || [])[1]; wybor[P] = parseCsv(await f.text()); log(`plyta ${P}: wczytano ${wybor[P].length} pozycji z ${f.name}`); } else delete wybor[P]; };
  box.querySelector('#nw_pl').appendChild(w);
}
box.querySelector('#nw_x').onclick = () => box.remove();
async function akcja(wyslij) {
  pre.textContent = '';
  if (!Object.keys(wybor).length) return log('Wskaz przynajmniej jeden plik.');
  try {
    const params = new URLSearchParams($('#formularz').serialize());
    const zleGr = [];
    for (const P of Object.keys(wybor)) {                          // grubosc z nazwy pliku vs grubosc plyty z jej kodu (np. P18...)
      const kod = (params.get(`plyta_kod_produktu[${P}]`) || '').match(/^P(\d+(?:\.\d+)?)/), g = +grubPliku[P];
      if (kod && g && Math.abs(parseFloat(kod[1]) - g) > 1) zleGr.push(`plyta ${P} ma grubosc ${kod[1]} mm (${params.get(`plyta_kod_produktu[${P}]`)}), a plik to ${g} mm - zmien plyte na ${g} mm i zaimportuj CSV formatek ponownie`);
    }
    if (zleGr.length) { zleGr.forEach(b => log('BLAD: ' + b)); return log('Zatrzymano - grubosc plyty nie pasuje do pliku.'); }
    const { plan, bledy } = zbudujPlan(params, wybor);
    if (bledy.length) { bledy.forEach(b => log('BLAD: ' + b)); return log('Zatrzymano - popraw powyzsze.'); }
    zastosuj(params, plan);
    log(`OK: ${plan.length} formatek z nawiertami (plyty: ${[...new Set(plan.map(p => p.P))].join(', ')}), pol: ${[...params.keys()].filter(k => /wiercen|wregow|cache/.test(k)).length}`);
    if (wyslij) await przelicz(params, plan, log); else log('Tryb sprawdzenia - nic nie wyslano.');
  } catch (e) { log('BLAD: ' + e.message); console.error(e); }
}
box.querySelector('#nw_chk').onclick = () => akcja(false);
box.querySelector('#nw_go').onclick = () => akcja(true);
})();
