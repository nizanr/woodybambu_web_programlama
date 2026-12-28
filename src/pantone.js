/* Renk adlandırma: HEX kodunu en yakın Pantone TCX (Fashion, Home +
   Interiors) rengine eşler. Hem sunucu hem yönetim paneli kullanır.
   Eşleme CIELAB uzayında en küçük ΔE ile yapılır; sonuç temsilidir,
   ekran rengi fiziksel Pantone kartelasıyla birebir aynı olmayabilir. */
import { getNearestPantone } from "pantone-tcx";
import { distinctColorNames, misnamed, turkishColorName } from "./colorNames.js";

const HEX = /^#[0-9a-f]{6}$/;
const cache = new Map();

/** "#b79b77" → { name: "Lark", code: "16-1324 TCX", hex: "#b89b72" } */
export function pantoneOf(hex) {
  const h = typeof hex === "string" ? hex.trim().toLowerCase() : "";
  if (!HEX.test(h)) return null;
  if (!cache.has(h)) {
    try {
      const p = getNearestPantone(h);
      cache.set(h, { name: p.name, code: p.tcx + " TCX", hex: p.hex.toLowerCase() });
    } catch {
      cache.set(h, null);
    }
  }
  return cache.get(h);
}

/** Müşteriye gösterilecek ad: yöneticinin verdiği ad; boşsa ya da eskiden
    otomatik yazılan İngilizce Pantone adıysa Türkçe renk adı. */
export function displayColorName(c) {
  const hex = String(c?.hex || "").toLowerCase();
  const name = typeof c?.name === "string" ? c.name.trim() : "";
  const pt = pantoneOf(hex);
  if (name && name !== pt?.name && name.toLowerCase() !== hex && !misnamed(name, hex)) return name;
  return turkishColorName(hex) || name || hex;
}

/** Tek bir renk seçeneğini tamamlar: ad Türkçe, Pantone kodu her zaman HEX'ten. */
export function withPantone(c) {
  const hex = String(c.hex).toLowerCase();
  const pt = pantoneOf(hex);
  return {
    name: displayColorName(c),
    hex,
    pantone: pt?.code || "",
    ...(typeof c.image === "string" && c.image ? { image: c.image } : {}),
  };
}

/** Müşteriye gösterilecek renk seçenekleri: Türkçe ad ve yanında Pantone adı.
    Seçenek tanımlı değilse ürünün model rengi tek seçenek olarak kullanılır. */
export function colorOptions(p) {
  const list = p?.colors?.length ? p.colors : p?.color ? [{ hex: p.color }] : [];
  return distinctColorNames(list.filter((c) => c && typeof c.hex === "string").map(withPantone)).map((c) => ({
    ...c,
    pantoneName: pantoneOf(c.hex)?.name || "",
  }));
}
