/* Katalog araması: istemci ve sunucu aynı kuralı kullanır. */

/** Türkçe harf esnek karşılaştırma: "sezlong" → "Şezlong", "SANDALYE" → "sandalye". */
export const fold = (v) =>
  String(v || "")
    .toLocaleLowerCase("tr")
    .replace(/[ıi̇]/g, "i")
    .replace(/ş/g, "s")
    .replace(/ğ/g, "g")
    .replace(/ü/g, "u")
    .replace(/ö/g, "o")
    .replace(/ç/g, "c")
    .replace(/â/g, "a")
    .replace(/î/g, "i")
    .replace(/û/g, "u");

/* Malzemesi girilmemiş üründe türe göre gösterilen metin. */
const KIND_MATERIAL = {
  chair: "Bambu iskelet, dış mekâna dayanıklı kumaş minder",
  sofa: "Bambu iskelet, çıkarılabilir kılıflı dış mekân minderleri",
  table: "Bambu iskelet, çıtalı masif ahşap tabla",
  lounger: "Bambu iskelet, ayarlanabilir sırt, dış mekân minderi",
};
export const builtinKind = (p) => p?.model3dUrl?.match(/^builtin:(chair|sofa|table|lounger)$/)?.[1];
export const materialOf = (p) =>
  p?.material?.trim() || KIND_MATERIAL[builtinKind(p)] || "Bambu ve doğal ahşap";

/** Aramadaki her kelime ürünün adında, kategorisinde, açıklamasında,
    malzemesinde ya da renklerinde geçmelidir: "terra sandalye", "ahşap masa". */
export function matchesSearch(p, query) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = fold(
    [p.name, p.category, p.description, materialOf(p), ...(p.colorOptions || []).map((c) => c.name)].join(" "),
  );
  return words.every((w) => text.includes(w));
}
