export const money = (n) =>
  new Intl.NumberFormat("tr-TR", {
    style: "currency",
    currency: "TRY",
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(n || 0);
/* Oturum süresi dolunca sayfaya haber verir (App dinler). */
export const SESSION_ENDED = "wb:session-ended";
export async function api(url, opts) {
  let r;
  try {
    r = await fetch(url, {
      headers: { "Content-Type": "application/json" },
      ...opts,
    });
  } catch {
    throw Object.assign(
      Error("Bağlantı kurulamadı. İnternet bağlantınızı kontrol edip tekrar deneyin."),
      { code: "network" },
    );
  }
  const data = await r
    .json()
    .catch(() => ({ error: "Sunucu yanıtı alınamadı. Birazdan tekrar deneyin." }));
  if (!r.ok) {
    if (r.status === 401 && data.code === "auth") window.dispatchEvent(new Event(SESSION_ENDED));
    throw Object.assign(Error(data.error || "İşlem başarısız"), { status: r.status, code: data.code, data });
  }
  return data;
}
export const ROLE_LABELS = {
  customer: "Üye",
  manager: "Yönetici",
  admin: "Admin",
};
export const STATUS_LABELS = {
  pending: "Ödeme bekliyor",
  processing: "Ödeme doğrulanıyor",
  paid: "Ödendi",
  demo_paid: "Ödendi (demo)",
  preparing: "Hazırlanıyor",
  shipped: "Kargolandı",
  delivered: "Teslim edildi",
  returned: "İade edildi",
  cancelled: "İptal edildi",
  stock_conflict: "Stok sorunu — iade gerekli",
};
/* Ödemesi başarısız olan sipariş "bekliyor" görünmez. */
export const orderStatusLabel = (o) =>
  o.status === "pending" && o.paymentStatus === "failed"
    ? "Ödeme başarısız"
    : STATUS_LABELS[o.status] || o.status;
/* Ürün kartı ve ürün penceresi aynı stok yazısını gösterir. */
const FEW_LEFT = 3;
export const stockText = (stock) =>
  !stock ? "Tükendi" : stock <= FEW_LEFT ? `Son ${stock} ürün` : "Stokta";
export const NEXT_STATUS = {
  paid: "preparing",
  demo_paid: "preparing",
  preparing: "shipped",
  shipped: "delivered",
};
export const MODEL_TYPES = {
  "builtin:chair": "Temsili sandalye",
  "builtin:sofa": "Temsili oturma grubu",
  "builtin:table": "Temsili masa",
  "builtin:lounger": "Temsili şezlong",
};
// SRS 3.3 — istemci tarafında da kullanılan mesajlar
export const VAL = {
  VAL004: "Bu ürün şu anda satın alınamıyor.",
  VAL016: "Lütfen JPEG veya PNG biçiminde bir fotoğraf yükleyiniz.",
  VAL017:
    "Fotoğraf yüklenemedi; dosya boyutu sınırı aşıldı veya dosya okunamadı.",
  VAL018: "Bu ürün için 3D önizleme şu anda kullanılamıyor.",
  VAL019: "Yerleşimi kaydetmek veya satın almak için hesap oluşturup giriş yapınız.",
};
export const istanbulDate = (d) =>
  new Date(d).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" });
