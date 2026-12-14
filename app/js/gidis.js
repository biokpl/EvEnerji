// Akıllı gidiş: saate göre işe ya da eve navigasyon. Adresler YALNIZ bu telefonda durur (veritabanına yazılmaz).
import { closeSheet, esc, icon, openSheet, toast } from './ui.js';

const ANAHTAR = 'evEnerji.yerler';
const AD = { is: 'İşe git', ev: 'Eve git' };
const dk = (s, d) => s * 60 + d;
const SABAH = [dk(7, 40), dk(8, 20)], AKSAM = [dk(16, 45), dk(18, 30)];      // yola çıkış saatleri: düğme öne geçer

export const yerler = () => { try { return JSON.parse(localStorage.getItem(ANAHTAR)) || {}; } catch { return {}; } };

// {yer: 'is'|'ev', simdi: yola çıkış saati mi}
export function gidis(t = new Date()) {
  const m = t.getHours() * 60 + t.getMinutes(), hafici = t.getDay() >= 1 && t.getDay() <= 5;
  const icinde = ([a, b]) => hafici && m >= a && m <= b;
  return { yer: hafici && m >= dk(5, 0) && m < dk(12, 0) ? 'is' : 'ev', simdi: icinde(SABAH) || icinde(AKSAM) };
}

export const yolUrl = (q) => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(q)}&travelmode=driving&dir_action=navigate`;

export function gidisDugme(t) {
  const g = gidis(t), q = yerler()[g.yer], ic = `${icon(g.yer === 'is' ? 'nav' : 'home')}<span>${AD[g.yer]}</span>`;
  return q ? `<a data-hizli="git" class="${g.simdi ? 'one' : ''}" href="${esc(yolUrl(q))}" target="_blank" rel="noopener">${ic}</a>`
    : `<button data-hizli="git" data-kur class="${g.simdi ? 'one' : ''}">${ic}</button>`;
}

export function openYerler(bitti) {
  const Y = yerler();
  const alan = (id, ad) => `
    <div class="gd-alan"><label for="gd-${id}">${ad}</label>
      <div><input class="input" id="gd-${id}" value="${esc(Y[id] || '')}" placeholder="Adres ya da yer adı" autocomplete="off">
      <button class="btn ghost" data-burasi="${id}">Buradayım</button></div></div>`;
  openSheet(`
    <h3>Ev ve iş adresi</h3>
    <div class="sh-sub">Hafta içi öğlene kadar “İşe git”, sonra “Eve git” düğmesi çıkar. Adresler yalnız bu telefonda saklanır.</div>
    ${alan('is', 'İş')}${alan('ev', 'Ev')}
    <button class="btn primary" id="gd-kaydet" style="margin-top:14px">Kaydet</button>`, (sh) => {
    sh.querySelectorAll('[data-burasi]').forEach((b) => b.addEventListener('click', () => {
      if (!navigator.geolocation) { toast('Bu cihazda konum yok, adresi yaz'); return; }
      b.textContent = 'Bekle…';
      navigator.geolocation.getCurrentPosition(
        ({ coords: c }) => { sh.querySelector(`#gd-${b.dataset.burasi}`).value = `${c.latitude.toFixed(5)}, ${c.longitude.toFixed(5)}`; b.textContent = 'Alındı'; },
        () => { b.textContent = 'Buradayım'; toast('Konum alınamadı, adresi yaz'); },
        { enableHighAccuracy: true, timeout: 12000 });
    }));
    sh.querySelector('#gd-kaydet').addEventListener('click', () => {
      const v = {};
      for (const id of ['is', 'ev']) { const q = sh.querySelector(`#gd-${id}`).value.trim(); if (q) v[id] = q; }
      localStorage.setItem(ANAHTAR, JSON.stringify(v));
      toast('Adresler bu telefona kaydedildi'); closeSheet(); bitti?.();
    });
  });
}
