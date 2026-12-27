/* Renk adları: HEX kodunu müşteriye gösterilecek Türkçe bir ada eşler.
   Liste bambu, ahşap, kumaş ve bahçe mobilyasında sık görülen tonlardan
   oluşur; en yakın ton CIELAB uzayında (ΔE76) seçilir. Hem sunucu hem
   yönetim paneli kullanır. */

export const TR_COLORS = [
  ["Kırık beyaz", "#f4f1e8"],
  ["Krem", "#efe6d2"],
  ["Fildişi", "#e8dcc2"],
  ["Kum beji", "#d8c6a4"],
  ["Doğal bambu", "#d0bc95"],
  ["Açık meşe", "#c8a97e"],
  ["Hasır", "#c9a96b"],
  ["Bal", "#c8924a"],
  ["Doğal ahşap", "#b79b77"],
  ["Tik", "#a97c50"],
  ["Karamel", "#ae8358"],
  ["Meşe", "#98734e"],
  ["Ceviz", "#7a5636"],
  ["Koyu ceviz", "#5a3e2b"],
  ["Çikolata", "#4a3226"],
  ["Kiremit", "#b5563b"],
  ["Terrakota", "#c46a4a"],
  ["Hardal", "#c9a227"],
  ["Zeytin yeşili", "#7d7f4a"],
  ["Adaçayı", "#a3b18a"],
  ["Orman yeşili", "#3f5a3c"],
  ["Koyu yeşil", "#46544a"],
  ["Petrol mavisi", "#2f5d62"],
  ["Gök mavisi", "#8fb3c9"],
  ["Lacivert", "#283a5b"],
  ["Lacivert", "#1b2a6b"],
  ["Lacivert", "#000080"],
  ["Lavanta", "#a99cc4"],
  ["Mor", "#6f4a94"],
  ["Koyu mor", "#3a2450"],
  ["Mürdüm", "#5b2c4a"],
  ["Gül kurusu", "#c3998f"],
  ["Pudra", "#e5c4bd"],
  ["Bordo", "#6d2a32"],
  ["Kırmızı", "#b3302d"],
  ["Taş grisi", "#a7a39a"],
  ["Gri", "#8a8a86"],
  ["Antrasit", "#3f4144"],
  ["Siyah", "#1f1f1f"],
  ["Beyaz", "#ffffff"],
];

const HEX = /^#[0-9a-f]{6}$/;
const lab = (hex) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) =>
    v > 0.04045 ? ((v + 0.055) / 1.055) ** 2.4 : v / 12.92,
  );
  const xyz = [
    (c[0] * 0.4124 + c[1] * 0.3576 + c[2] * 0.1805) / 0.95047,
    c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722,
    (c[0] * 0.0193 + c[1] * 0.1192 + c[2] * 0.9505) / 1.08883,
  ].map((v) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116));
  return [116 * xyz[1] - 16, 500 * (xyz[0] - xyz[1]), 200 * (xyz[1] - xyz[2])];
};
const PALETTE = TR_COLORS.map(([name, hex]) => ({ name, lab: lab(hex) }));
const cache = new Map();

/** Listede mor yokken koyu mor renklere otomatik "Lacivert" yazılmıştı. Kırmızısı
    yeşilinden belirgin fazla olan ton lacivert değil mordur; adı yeniden bulunur. */
export function misnamed(name, hex) {
  if (name !== "Lacivert" || !HEX.test(hex)) return false;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return r > g * 1.15 && r > b * 0.5;
}

/** Aynı üründe aynı adı alan farklı tonları ayırır: "Zeytin yeşili" iki kez
    geçiyorsa açık olan "Açık zeytin yeşili", koyu olan "Koyu zeytin yeşili" olur. */
export function distinctColorNames(list) {
  const key = (c) => c.name.toLocaleLowerCase("tr");
  const groups = new Map();
  for (const c of list) groups.set(key(c), [...(groups.get(key(c)) || []), c]);
  const taken = new Set([...groups].filter(([, g]) => g.length === 1).map(([k]) => k));
  const names = new Map();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const sorted = [...group].sort((a, b) => lab(b.hex)[0] - lab(a.hex)[0]);
    sorted.forEach((c, i) => {
      const lower = c.name.charAt(0).toLocaleLowerCase("tr") + c.name.slice(1);
      const plain = !/^(açık|koyu) /i.test(c.name);
      let name =
        plain && i === 0 ? "Açık " + lower : plain && i === sorted.length - 1 ? "Koyu " + lower : `${c.name} ${i + 1}`;
      for (let n = i + 1; taken.has(name.toLocaleLowerCase("tr")); n++) name = `${c.name} ${n}`;
      taken.add(name.toLocaleLowerCase("tr"));
      names.set(c, name);
    });
  }
  return list.map((c) => (names.has(c) ? { ...c, name: names.get(c) } : c));
}

/** "#b79b77" → "Doğal ahşap" */
export function turkishColorName(hex) {
  const h = typeof hex === "string" ? hex.trim().toLowerCase() : "";
  if (!HEX.test(h)) return "";
  if (!cache.has(h)) {
    const l = lab(h);
    let best = PALETTE[0],
      bestD = Infinity;
    for (const p of PALETTE) {
      const d = (p.lab[0] - l[0]) ** 2 + (p.lab[1] - l[1]) ** 2 + (p.lab[2] - l[2]) ** 2;
      if (d < bestD) [best, bestD] = [p, d];
    }
    cache.set(h, best.name);
  }
  return cache.get(h);
}
