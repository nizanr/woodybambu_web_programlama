import React, { useEffect, useState } from "react";
import { builtinKind } from "./search.js";

/* Ürün görselleri: renge göre görsel seçimi, yüklenemeyen fotoğraf, galeri. */

/* Hazır kapak görsellerinin çekildiği model renkleri. Bu renk dışındaki
   her seçimde, ilk seçenek de olsa, model seçilen renkte çizilir. */
const COVER_COLORS = {
  "/images/product-sofa.png": "#b79b77",
  "/images/product-chair.png": "#ae8358",
  "/images/product-table.png": "#98734e",
  "/images/product-lounger.png": "#d0bc95",
};

/* Seçilen renge ait görsel (madde 3): yöneticinin o renge bağladığı
   fotoğraf; yoksa temsili 3D modelli ürünlerde modelin o renkteki görüntüsü;
   ikisi de yoksa ürünün kapak fotoğrafı. */
export function useColorImage(p, hex) {
  const opts = p?.colorOptions || [];
  const opt = hex ? opts.find((c) => c.hex === hex) : null;
  const kind = builtinKind(p);
  const ownPhoto = p?.image || p?.images?.[0];
  const coverColor = COVER_COLORS[p?.image];
  const [render, setRender] = useState(null);
  const want = opt && !opt.image && kind && coverColor && opt.hex !== coverColor ? opt.hex : null;
  useEffect(() => {
    let live = true;
    setRender(null);
    if (!want) return;
    import("./snapshot.js")
      .then((m) => live && setRender(m.snapshot(kind, want, 640)))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [want, kind]);
  if (opt?.image) return opt.image;
  if (want && render) return render;
  return ownPhoto || "";
}

/* Yüklenemeyen fotoğraf yerini korur ve durumu yazıyla söyler. */
export function SafeImage({ src, alt, className = "", ...rest }) {
  const [failed, setFailed] = useState("");
  if (!src || failed === src)
    return (
      <span className={"img-failed " + className} role="img" aria-label={`${alt || "Fotoğraf"}: görsel yüklenemedi`}>
        <span aria-hidden="true">Görsel yüklenemedi</span>
      </span>
    );
  return <img src={src} alt={alt} className={className} onError={() => setFailed(src)} {...rest} />;
}
export function ColorImage({ p, hex, ...rest }) {
  return <SafeImage src={useColorImage(p, hex)} {...rest} />;
}

/* Ürün detayı: kapak fotoğrafı ve diğer fotoğrafların küçük resimleri.
   İlk görsel seçilen renge göre değişir. */
export function Gallery({ p, hex }) {
  const colorSrc = useColorImage(p, hex);
  const base = p.images?.length ? p.images : [p.image];
  const photos = [colorSrc, ...base.filter((x) => x !== colorSrc && x !== p.image && x !== base[0])];
  const [i, setI] = useState(0);
  useEffect(() => setI(0), [colorSrc]);
  const go = (d) => setI((i + d + photos.length) % photos.length);
  return (
    <div className="gallery">
      <div className="gallery-main">
        <SafeImage className="detail-image" src={photos[i]} alt={`${p.name} – ${i + 1}. fotoğraf`} />
        {photos.length > 1 && (
          <>
            <button className="gallery-nav prev" onClick={() => go(-1)} aria-label="Önceki fotoğraf">
              ‹
            </button>
            <button className="gallery-nav next" onClick={() => go(1)} aria-label="Sonraki fotoğraf">
              ›
            </button>
          </>
        )}
      </div>
      {photos.length > 1 && (
        <div className="gallery-thumbs">
          {photos.map((src, j) => (
            <button
              key={j + src.slice(-40)}
              className={j === i ? "active" : ""}
              onClick={() => setI(j)}
              aria-label={`${j + 1}. fotoğraf`}
              aria-current={j === i}
            >
              <SafeImage src={src} alt="" loading="lazy" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
