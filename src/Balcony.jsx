import React, { useState } from "react";
import { money } from "./util.js";
import { kindOf, sizeOf } from "../server/balcony.js";

/* FR-034 — Balkon ölçüsüne göre mobilya önerisi.
   Kullanıcı balkonun enini ve derinliğini (cm) girer; sunucu yürüme payı
   bırakarak sığan ürünleri ve takımları döndürür (BR-025). Seçilen öneri
   kuşbakışı plan üzerinde gösterilir. */

const PRESETS = [
  { label: "Küçük balkon", w: 300, d: 120 },
  { label: "Orta balkon", w: 400, d: 180 },
  { label: "Geniş teras", w: 600, d: 350 },
];
const VAL021 = "Balkon eni ve derinliği 50–2000 cm arasında tam sayı olmalıdır.";
const valid = (v) => Number.isInteger(v) && v >= 50 && v <= 2000;
const cm = (v) => `${Math.round(v)} cm`;

/* Yüzde ile belirtme hâli eki: %60'ı, %47'si, %10'u, %4'ü (madde 16).
   Ek, sayının okunuşundaki son kelimeye göre seçilir. */
const UNITS = ["", "i", "si", "ü", "ü", "i", "sı", "si", "i", "u"];
const TENS = ["", "u", "si", "u", "ı", "si", "ı", "i", "i", "ı"];
export function percentOf(n) {
  const v = Math.round(Math.abs(n));
  let suffix;
  if (v === 0) suffix = "ı";
  else if (v % 10) suffix = UNITS[v % 10];
  else if (v % 100) suffix = TENS[(v % 100) / 10];
  else if (v % 1000) suffix = "ü"; // yüz
  else suffix = "i"; // bin
  return `%${v}'${suffix}`;
}

function Plan({ balcony, option }) {
  const { width: W, depth: D } = balcony;
  const pad = Math.max(W, D) * 0.06;
  const fit = option?.fit;
  // Yazı boyu planın büyüklüğüyle orantılı: küçük balkonda dev yazı olmaz (madde 18).
  const font = Math.max(W, D) * 0.045;
  return (
    <svg
      className="balcony-plan"
      viewBox={`${-pad} ${-pad - font * 1.6} ${W + pad * 2} ${D + pad * 2 + font * 3.2}`}
      role="img"
      aria-label={
        option
          ? `Kuşbakışı plan: ${W}×${D} cm balkona ${option.title || option.product.name} yerleştirildi`
          : `Kuşbakışı plan: ${W}×${D} cm balkon`
      }
    >
      <defs>
        <pattern id="walk" width="16" height="16" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="16" stroke="#c9cdbf" strokeWidth="5" />
        </pattern>
      </defs>
      <text className="plan-edge" x={W / 2} y={-font * 0.6} fontSize={font} textAnchor="middle">
        Duvar / kapı tarafı
      </text>
      <rect x="0" y="0" width={W} height={D} className="plan-floor" />
      {fit && <rect x="0" y="0" width={W} height={fit.y} fill="url(#walk)" />}
      {fit && fit.y >= font * 1.4 && (
        <text className="plan-walk" x={W / 2} y={fit.y / 2} fontSize={font * 0.8} textAnchor="middle" dominantBaseline="central">
          Geçiş · {Math.round(fit.y)} cm
        </text>
      )}
      {fit &&
        option.rects.map((r, i) => (
          <g key={i}>
            <rect
              x={fit.x + r.x}
              y={fit.y + r.y}
              width={r.w}
              height={r.d}
              rx={Math.min(r.w, r.d) * 0.08}
              className={"plan-piece kind-" + r.label}
            />
            <text
              x={fit.x + r.x + r.w / 2}
              y={fit.y + r.y + r.d / 2}
              fontSize={Math.min(font, Math.min(r.w, r.d) * 0.45)}
              textAnchor="middle"
              dominantBaseline="central"
              className="plan-label"
            >
              {r.label}
            </text>
          </g>
        ))}
      <rect x="0" y="0" width={W} height={D} className="plan-outline" />
      <text className="plan-edge" x={W / 2} y={D + font * 1.4} fontSize={font} textAnchor="middle">
        Korkuluk · {W} × {D} cm
      </text>
    </svg>
  );
}

export default function Balcony({ api, products, previewOn, onPreview, onDetail }) {
  const [width, setWidth] = useState("");
  const [depth, setDepth] = useState("");
  const [result, setResult] = useState(null);
  const [selected, setSelected] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [openSet, setOpenSet] = useState(null);

  const full = (lean) => products.find((p) => p._id === lean._id) || lean;
  const LETTER = { table: "M", chair: "S", sofa: "K", lounger: "Ş" };
  /* Takımı 3D sahneye aktarır: plandaki her parça kendi ürünüyle ve plan
     konumuyla (merkeze göre cm) gelir; yan çevrilmiş parça 90° döner. */
  const setPieces = (o) => {
    const minX = Math.min(...o.rects.map((r) => r.x)),
      maxX = Math.max(...o.rects.map((r) => r.x + r.w)),
      minY = Math.min(...o.rects.map((r) => r.y)),
      maxY = Math.max(...o.rects.map((r) => r.y + r.d));
    const used = new Map();
    const table = o.rects.find((r) => r.label === "M");
    const mid = (r) => [r.x + r.w / 2, r.y + r.d / 2];
    return o.rects
      .map((r) => {
        const it = o.items.find((i) => LETTER[kindOf(full(i.product))] === r.label);
        const p = it && full(it.product);
        if (!p?.model3dUrl) return null;
        const n = used.get(p._id) || 0;
        if (n >= it.qty) return null;
        used.set(p._id, n + 1);
        const size = sizeOf(p);
        const turned = size && Math.abs(r.w - size.w) > Math.abs(r.w - size.d);
        // Masalı takımda sandalyeler masaya döner (model önü +z yönündedir).
        let rotation = turned ? 90 : 0;
        if (table && r.label === "S") {
          const [tx, ty] = mid(table),
            [cx, cy] = mid(r);
          rotation = Math.round(((Math.atan2(tx - cx, ty - cy) * 180) / Math.PI + 360) % 360);
        }
        return {
          product: p,
          xCm: r.x + r.w / 2 - (minX + maxX) / 2,
          // Plan: üst = duvar; sahnede kameraya yakın taraf korkuluk.
          zCm: r.y + r.d / 2 - (minY + maxY) / 2,
          rotation,
        };
      })
      .filter(Boolean);
  };
  const run = async (w, d) => {
    if (!valid(w) || !valid(d)) {
      // Geçersiz ölçüde eski plan ekranda kalmaz (madde 17).
      setResult(null);
      setSelected(null);
      return setError(VAL021);
    }
    setError("");
    setBusy(true);
    try {
      const r = await api(`/api/recommend?width=${w}&depth=${d}`);
      setResult(r);
      setSelected(r.sets[0] || r.items[0] || null);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const submit = (e) => {
    e.preventDefault();
    run(Number(width), Number(depth));
  };
  const preset = (p) => {
    setWidth(String(p.w));
    setDepth(String(p.d));
    run(p.w, p.d);
  };
  // Ölçü değiştiyse ekrandaki öneriler eski ölçüye aittir.
  const stale =
    Boolean(result) && (Number(width) !== result.balcony.width || Number(depth) !== result.balcony.depth);
  const options = result ? [...result.sets, ...result.items] : [];

  const card = (o, key) => {
    const isSet = !!o.items;
    const lead = full(isSet ? o.items[0].product : o.product);
    return (
      <li key={key} className={"balcony-option" + (o === selected ? " selected" : "")}>
        <button
          className="balcony-pick"
          aria-pressed={o === selected}
          disabled={stale}
          onClick={() => setSelected(o)}
        >
          <strong>{isSet ? o.title : o.product.name}</strong>
          <span>
            {isSet
              ? o.items.map((i) => `${i.qty} × ${i.product.name}`).join(" · ")
              : `${cm(o.size.w)} × ${cm(o.size.d)}${o.size.h ? ` × ${cm(o.size.h)}` : ""}`}
          </span>
          <span className="balcony-meta">
            {money(isSet ? o.total : o.product.price)} · alanın {percentOf(o.usage)}
            {o.fit.rotated ? " · yan çevrilmiş" : ""}
          </span>
        </button>
        <div className="balcony-actions">
          {previewOn && lead.model3dUrl && (
            <button
              className="text-btn"
              disabled={stale}
              onClick={() => onPreview(lead, isSet ? setPieces(o) : null)}
            >
              {isSet ? "Takımı 3D gör" : "Bahçede Gör"}
            </button>
          )}
          <button
            className="text-btn"
            disabled={stale}
            aria-expanded={isSet ? openSet === o : undefined}
            onClick={() => (isSet ? setOpenSet(openSet === o ? null : o) : onDetail(lead))}
          >
            {isSet ? "Takımın içindekiler" : "İncele"}
          </button>
        </div>
        {isSet && openSet === o && !stale && (
          <ul className="balcony-set">
            {o.items.map((i) => (
              <li key={i.product._id}>
                <button className="text-btn" onClick={() => onDetail(full(i.product))}>
                  {i.product.name}
                </button>
                <span>
                  {i.qty} × {money(i.product.price)} = {money(i.qty * i.product.price)}
                </span>
              </li>
            ))}
            <li>
              <strong>Takım toplamı</strong>
              <strong>{money(o.total)}</strong>
            </li>
          </ul>
        )}
      </li>
    );
  };

  return (
    <section className="balcony" id="balcony" aria-labelledby="balcony-title">
      <div className="section-heading reveal">
        <div>
          <span className="eyebrow">BALKONUNA NE SIĞAR?</span>
          <h2 id="balcony-title">Ölçünü gir, sığanı görelim.</h2>
        </div>
        <p>
          Yürüme payı bırakarak sığan ürünleri ve takımları önerelim.
          <br />
          Ölçüler santimetre cinsindendir.
        </p>
      </div>
      <form className="balcony-form" onSubmit={submit} noValidate>
        <label>
          En (duvar boyunca)
          <span className="unit-input">
            <input
              inputMode="numeric"
              type="number"
              min="50"
              max="2000"
              step="1"
              value={width}
              onChange={(e) => {
                setWidth(e.target.value);
                setError("");
              }}
              placeholder="örn. 300"
              aria-describedby="balcony-error"
            />
            <span>cm</span>
          </span>
        </label>
        <label>
          Derinlik (duvardan korkuluğa)
          <span className="unit-input">
            <input
              inputMode="numeric"
              type="number"
              min="50"
              max="2000"
              step="1"
              value={depth}
              onChange={(e) => {
                setDepth(e.target.value);
                setError("");
              }}
              placeholder="örn. 150"
              aria-describedby="balcony-error"
            />
            <span>cm</span>
          </span>
        </label>
        <button className="primary" disabled={busy}>
          {busy ? "Hesaplanıyor…" : "Önerileri göster"}
        </button>
        <div className="balcony-presets" aria-label="Hazır ölçüler">
          {PRESETS.map((p) => (
            <button type="button" key={p.label} onClick={() => preset(p)}>
              {p.label} · {p.w}×{p.d}
            </button>
          ))}
        </div>
        <p id="balcony-error" className="balcony-error" role="alert">
          {error}
        </p>
      </form>
      {result && (
        <div className={"balcony-result" + (stale ? " stale" : "")}>
          {stale && (
            <p className="balcony-stale" role="status">
              Ölçüyü değiştirdiniz. Bu öneriler {result.balcony.width}×{result.balcony.depth} cm içindir; yenilemek
              için “Önerileri göster”e basın.
            </p>
          )}
          <Plan balcony={result.balcony} option={selected} />
          <div className="balcony-list">
            {!options.length ? (
              <p className="balcony-empty">
                Bu ölçüye kapı tarafında {result.walkwayCm} cm geçiş ve yanlarda {result.sideClearanceCm} cm
                pay bırakarak sığan bir ürünümüz yok. Ölçüleri kontrol edip yeniden deneyin.
              </p>
            ) : (
              <>
                {result.sets.length > 0 && (
                  <>
                    <h3>Takım önerileri</h3>
                    <ul>
                      {result.sets.map((o) => card(o, "s" + o.title))}
                    </ul>
                  </>
                )}
                {result.items.length > 0 && (
                  <>
                    <h3>Tek tek sığan ürünler</h3>
                    <ul>
                      {result.items.map((o) => card(o, "i" + o.product._id))}
                    </ul>
                  </>
                )}
              </>
            )}
            <small>
              Planda M masa, S sandalye, K kanepe, Ş şezlong; taralı alan geçiş payıdır.
              <br />
              Öneriler yaklaşıktır: mobilya korkuluk tarafına yerleştirilir; kapı tarafında
              balkonun tüm eni boyunca en az {result.walkwayCm} cm geçiş, mobilyanın iki yanında
              en az {result.sideClearanceCm} cm boşluk bırakılır. Kapı ve pencere açılımını ayrıca
              kontrol edin. Yalnızca stokta olan ürünler önerilir.
            </small>
          </div>
        </div>
      )}
    </section>
  );
}
