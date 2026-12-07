import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

/* Ürün fotoğrafları ve 3D model dosyaları için dosya deposu.
   MongoDB Atlas'ın ücretsiz kotası (512 MB) dolmasın diye dosyalar
   veritabanına yazılmaz:
   - CLOUDINARY_URL tanımlıysa (cloudinary://<api_key>:<api_secret>@<cloud_name>)
     dosyalar Cloudinary'ye yüklenir ve kalıcı HTTPS adresi döner.
   - Tanımlı değilse, geliştirme ve testlerde dosyalar yerel diske
     (UPLOAD_DIR, varsayılan ./uploads) yazılır ve /uploads/… adresinden sunulur.
     Üretimde (Render) disk kalıcı olmadığı için bu durumda yükleme kapalıdır. */

export const UPLOAD_PATH = /^\/uploads\/[a-zA-Z0-9_-]+\.(png|jpg|webp|glb)$/;
export const uploadDir = () => path.resolve(process.env.UPLOAD_DIR || "uploads");

const cloudinary = () => {
  const m = /^cloudinary:\/\/([^:]+):([^@]+)@([^/?#]+)/.exec(process.env.CLOUDINARY_URL || "");
  return m ? { key: m[1], secret: m[2], cloud: m[3] } : null;
};

export const storageMode = () =>
  cloudinary() ? "cloudinary" : process.env.NODE_ENV === "production" ? null : "local";

const EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "model/gltf-binary": "glb" };

/* İçerikten dosya türü: uzantıya ya da istemcinin bildirdiği türe güvenilmez. */
export function sniffFile(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return "image/png";
  if (buf.length > 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP")
    return "image/webp";
  if (buf.length > 12 && buf.toString("ascii", 0, 4) === "glTF" && buf.readUInt32LE(4) === 2) return "model/gltf-binary";
  return null;
}

/* Dosyayı depoya yazar, herkese açık adresini döner. */
export async function saveFile(buf, type) {
  const ext = EXT[type];
  if (!ext) throw Error("Desteklenmeyen dosya türü");
  const name = crypto.randomUUID().replace(/-/g, "");
  const c = cloudinary();
  if (c) {
    const raw = ext === "glb";
    const params = {
      folder: "woodybambu/products",
      // Ham dosyalarda (GLB) uzantı adresin parçası olsun: 3D yükleyici .glb bekler.
      public_id: raw ? name + ".glb" : name,
      timestamp: String(Math.floor(Date.now() / 1000)),
    };
    const toSign = Object.keys(params)
      .sort()
      .map((k) => `${k}=${params[k]}`)
      .join("&");
    const form = new FormData();
    for (const [k, v] of Object.entries(params)) form.append(k, v);
    form.append("api_key", c.key);
    form.append("signature", crypto.createHash("sha1").update(toSign + c.secret).digest("hex"));
    form.append("file", new Blob([buf], { type }), `${name}.${ext}`);
    const r = await fetch(
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(c.cloud)}/${raw ? "raw" : "image"}/upload`,
      { method: "POST", body: form, signal: AbortSignal.timeout(60000) },
    );
    const data = await r.json().catch(() => ({}));
    if (!r.ok || typeof data.secure_url !== "string")
      throw Error("Dosya deposu hatası: " + (data.error?.message || r.status));
    return data.secure_url;
  }
  if (storageMode() !== "local") throw Error("Dosya deposu ayarlı değil (CLOUDINARY_URL)");
  await fs.mkdir(uploadDir(), { recursive: true });
  await fs.writeFile(path.join(uploadDir(), `${name}.${ext}`), buf);
  return `/uploads/${name}.${ext}`;
}

/* Yerel depodaki bir dosyayı okur (fotoğraftan 3D için data: adresine çevrilir). */
export async function readLocal(url) {
  if (!UPLOAD_PATH.test(url)) return null;
  return fs.readFile(path.join(uploadDir(), path.basename(url))).catch(() => null);
}
