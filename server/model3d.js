/* Fotoğraftan 3D model üretimi: fal.ai üzerindeki Tripo v2.5 image-to-3d.
   FAL_KEY tanımlı değilse özellik kapalıdır. Bir üretim yaklaşık 0,30 $ tutar
   (dokulu, Aralık 2026 fiyatı) ve genelde 1–2 dakika sürer.
   İş kuyruğa verilir; istemci durumu yoklar. Sonuç GLB dosyası fal.ai'nin
   geçici adresinden indirilip kalıcı depoya (storage.js) kopyalanır. */

export const FAL_MODEL = "tripo3d/tripo/v2.5/image-to-3d";
const QUEUE = "https://queue.fal.run/";
export const MAX_GLB_BYTES = 10 * 1024 * 1024; // Cloudinary ücretsiz planda ham dosya sınırı

export const model3dEnabled = () => Boolean(process.env.FAL_KEY);

const headers = () => ({
  Authorization: "Key " + process.env.FAL_KEY,
  "Content-Type": "application/json",
});
// Kuyruğun döndürdüğü adreslere yalnızca fal.ai'nin kendi sunucusunda gidilir.
const queueUrl = (u) => typeof u === "string" && u.startsWith(QUEUE);

async function falJson(url, opts = {}) {
  const r = await fetch(url, { ...opts, headers: headers(), signal: AbortSignal.timeout(30000) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok && r.status !== 202) throw Error("3D servisi hatası: " + (data.detail?.[0]?.msg || data.detail || r.status));
  return data;
}

/* imageUrl: herkese açık HTTPS adresi ya da data:image/…;base64 adresi. */
export async function submitJob(imageUrl) {
  const data = await falJson(QUEUE + FAL_MODEL, {
    method: "POST",
    body: JSON.stringify({
      image_url: imageUrl,
      texture: "standard",
      pbr: true,
      // Tarayıcıda akıcı dönsün ve dosya 10 MB sınırını aşmasın.
      face_limit: 30000,
      orientation: "align_image",
    }),
  });
  if (!data.request_id || !queueUrl(data.status_url) || !queueUrl(data.response_url))
    throw Error("3D servisi beklenmeyen yanıt verdi");
  return { requestId: data.request_id, statusUrl: data.status_url, responseUrl: data.response_url };
}

/* "queued" | "running" | "done" | "failed" */
export async function jobStatus(statusUrl) {
  if (!queueUrl(statusUrl)) throw Error("Geçersiz iş adresi");
  const s = await falJson(statusUrl);
  if (s.status === "COMPLETED") return s.error ? "failed" : "done";
  if (s.status === "IN_PROGRESS") return "running";
  if (s.status === "IN_QUEUE") return "queued";
  return "failed";
}

/* Biten işin GLB dosyasını indirir. */
export async function fetchResult(responseUrl) {
  if (!queueUrl(responseUrl)) throw Error("Geçersiz iş adresi");
  const out = await falJson(responseUrl);
  const file = out.pbr_model?.url || out.model_mesh?.url || out.base_model?.url;
  if (typeof file !== "string" || !file.startsWith("https://")) throw Error("3D servisi model döndürmedi");
  const r = await fetch(file, { signal: AbortSignal.timeout(60000) });
  if (!r.ok) throw Error("Model dosyası indirilemedi");
  const len = Number(r.headers.get("content-length") || 0);
  if (len > MAX_GLB_BYTES) throw Error("Üretilen model 10 MB sınırını aşıyor");
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > MAX_GLB_BYTES) throw Error("Üretilen model 10 MB sınırını aşıyor");
  return { buf, preview: out.rendered_image?.url || null };
}
