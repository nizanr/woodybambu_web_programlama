/* Fotoğrafı yüklemeden önce tarayıcıda küçültür: uzun kenar en fazla
   maxEdge piksel, JPEG kalitesi quality. Telefon fotoğrafları (5–12 MB)
   böylece birkaç yüz KB'a iner. Bağımlılık yoktur. */
export async function shrinkImage(file, { maxEdge = 1600, quality = 0.85, type = "image/jpeg" } = {}) {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => null);
  if (!bitmap) throw Error("Fotoğraf okunamadı");
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d");
  if (type === "image/jpeg") {
    // Saydam PNG'ler JPEG'de siyaha dönmesin.
    g.fillStyle = "#fff";
    g.fillRect(0, 0, w, h);
  }
  g.drawImage(bitmap, 0, 0, w, h);
  bitmap.close?.();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, quality));
  if (!blob) throw Error("Fotoğraf küçültülemedi");
  return blob;
}

/* Yönetim paneli: dosyayı sunucuya ham gövde olarak yükler, adresini döner. */
export async function uploadFile(blob) {
  const r = await fetch("/api/admin/uploads", {
    method: "POST",
    headers: { "Content-Type": blob.type || "application/octet-stream" },
    body: blob,
  });
  const data = await r.json().catch(() => ({ error: "Sunucu yanıtı alınamadı" }));
  if (!r.ok) throw Error(data.error || "Yükleme başarısız");
  return data.url;
}
