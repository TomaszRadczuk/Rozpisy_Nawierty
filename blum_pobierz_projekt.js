// Blum Services (e-services.blum.com) - pobranie danych CALEGO PROJEKTU do jednego pliku JSON
// (lista formatek + obrobka BXF kazdej szafki). Plik potem: python blum_do_meble.py blum_projekt_NAZWA.json
// Wklej do konsoli (F12) albo zainstaluj jako skrypt Tampermonkey (@match https://e-services.blum.com/*).
// Skrypt tylko ODCZYTUJE dane (te same zapytania, ktore wysyla aplikacja przy podgladzie szafki). Niczego nie zmienia.
(function () {
'use strict';
const API = '/PAI036/api/';
const state = { uid: null };

// --- uid: aplikacja wysyla go w naglowku kazdego zapytania; podsluchujemy ---
try {
  const osr = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.setRequestHeader = function (k, v) { if (String(k).toLowerCase() === 'uid') state.uid = v; return osr.apply(this, arguments); };
  const of = window.fetch;
  window.fetch = function (u, o) { try { const h = o && o.headers; const v = h && (h.uid || (h.get && h.get('uid'))); if (v) state.uid = v; } catch (e) {} return of.apply(this, arguments); };
} catch (e) {}

function core(fetchFn) {
  const post = async (path, uid) => {
    const r = await fetchFn(API + path, { method: 'POST', credentials: 'include',
      headers: { accept: 'application/json, text/javascript, */*; q=0.01', 'content-type': 'application/json', device: 'desktop', uid: String(uid), 'x-requested-with': 'XMLHttpRequest' } });
    if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
    const j = await r.json();
    return j.result && j.result[0];
  };
  const flat = (items, prefix = '') => (items || []).flatMap(i => [{ id: i.id, title: prefix + i.title }, ...flat(i.items, prefix + i.title + ' / ')]);
  return {
    async projekty(uid) { const t = await post('projects/loadCartAdminTree?displayMode=projectsOnly', uid); return flat(t.items); },
    async pobierz(projectId, uid, log) {
      const list = await post(`projects/${projectId}/loadCartAdminList`, uid);
      const out = { project: projectId, pobrano: new Date().toISOString(), cabinets: [] };
      log(`Szafek w projekcie: ${list.cabinets.length}`);
      for (const c of list.cabinets) {
        log(`- ${c.name} (x${c.quantity}) ...`);
        const item = { id: c.id, name: c.name, quantity: c.quantity };
        try { item.plan = await post(`cabinets/${c.id}/loadPlanningResult`, uid); } catch (e) { log('  BLAD planu: ' + e.message); }
        try { const v = await post(`cabinets/${c.id}/loadCadViewerData`, uid); item.scene = v && v.scene; } catch (e) { log('  BLAD sceny: ' + e.message); }
        if (!item.plan || !item.scene) log('  UWAGA: brak kompletu danych - ta szafka bedzie pominieta');
        out.cabinets.push(item);
        await new Promise(r => setTimeout(r, 300));
      }
      return out;
    },
  };
}
if (typeof module !== 'undefined') { module.exports = { core }; }
if (typeof window === 'undefined' || typeof document === 'undefined') return;

const box = document.createElement('div');
box.style.cssText = 'position:fixed;top:10px;right:10px;z-index:99999;background:#fff;border:2px solid #333;padding:10px;width:380px;max-height:90vh;overflow:auto;font:12px sans-serif;box-shadow:0 2px 10px #0006';
box.innerHTML = '<b>Blum → meble.pl</b> <button id="bl_x" style="float:right">×</button>' +
  '<div style="margin-top:6px">Projekt: <select id="bl_p" style="max-width:260px"></select> <button id="bl_r">odśwież</button></div>' +
  '<div style="margin-top:4px">uid: <input id="bl_u" size="14"> <small id="bl_us"></small></div>' +
  '<div style="margin-top:6px"><button id="bl_go">Pobierz projekt (plik JSON)</button></div><pre id="bl_log" style="white-space:pre-wrap;margin:6px 0 0"></pre>';
document.body.appendChild(box);
const $b = id => box.querySelector('#' + id); const log = s => { $b('bl_log').textContent += s + '\n'; console.log(s); };
const api = core((u, o) => fetch(u, o));
const uid = () => $b('bl_u').value.trim() || state.uid;
async function odswiez() {
  if (state.uid && !$b('bl_u').value) $b('bl_u').value = state.uid;
  $b('bl_us').textContent = uid() ? '' : '(brak - kliknij cokolwiek w aplikacji, np. otwórz projekt, i odśwież)';
  if (!uid()) return;
  try { const ps = await api.projekty(uid()); $b('bl_p').innerHTML = ps.map(p => `<option value="${p.id}">${p.title}</option>`).join(''); }
  catch (e) { log('BLAD listy projektow: ' + e.message); }
}
$b('bl_x').onclick = () => box.remove(); $b('bl_r').onclick = odswiez;
$b('bl_go').onclick = async () => {
  $b('bl_log').textContent = '';
  if (!uid()) return log('Brak uid - kliknij cokolwiek w aplikacji i spróbuj ponownie, albo wpisz uid ręcznie.');
  const pid = $b('bl_p').value; if (!pid) return log('Wybierz projekt.');
  try {
    const out = await api.pobierz(pid, uid(), log);
    const nazwa = $b('bl_p').selectedOptions[0].textContent.replace(/[^\w\-]+/g, '_');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(out)], { type: 'application/json' }));
    a.download = `blum_projekt_${nazwa}.json`; document.body.appendChild(a); a.click(); a.remove();
    log(`Gotowe: blum_projekt_${nazwa}.json (${out.cabinets.length} szafek)`);
  } catch (e) { log('BLAD: ' + e.message); console.error(e); }
};
setTimeout(odswiez, 500);
})();
