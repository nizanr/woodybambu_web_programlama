import React, { useEffect, useState } from "react";
import { pantoneOf } from "./pantone.js";
import { turkishColorName } from "./colorNames.js";
import {
  money,
  ROLE_LABELS,
  STATUS_LABELS,
  NEXT_STATUS,
  MODEL_TYPES,
  istanbulDate,
} from "./util.js";
import { ImagesField, ModelField, useMediaConfig } from "./ProductMedia.jsx";

const STAFF_TABS = [
  ["overview", "Özet"],
  ["products", "Ürünler"],
  ["categories", "Kategoriler"],
  ["orders", "Siparişler"],
  ["reports", "Raporlar"],
];
const ADMIN_TABS = [
  ["users", "Kullanıcılar"],
  ["settings", "Ayarlar"],
  ["audit", "Denetim kaydı"],
];
const PRODUCT_STATUS = {
  published: "Yayında",
  draft: "Taslak",
  inactive: "Pasif",
};
const isoDay = (offset = 0) =>
  new Date(Date.now() + offset * 86400000).toLocaleDateString("sv-SE", {
    timeZone: "Europe/Istanbul",
  });

export default function Admin({ user, api, notify, refresh, editRequest, tabRequest }) {
  const [data, setData] = useState(null),
    [tab, setTab] = useState(editRequest ? "products" : tabRequest?.tab || "overview"),
    [editing, setEditing] = useState(null);
  useEffect(() => {
    if (tabRequest?.tab) setTab(tabRequest.tab);
  }, [tabRequest?.n]);
  // Katalogdaki "Düzenle" düğmesinden gelen ürünü forma yükler.
  useEffect(() => {
    if (!editRequest || !data) return;
    const p = data.products.find((x) => x._id === editRequest.id);
    if (p) {
      setTab("products");
      setEditing(p);
    }
  }, [editRequest?.n, data]);
  const load = () =>
    api("/api/admin")
      .then(setData)
      .catch((e) => notify(e.message));
  useEffect(() => {
    load();
  }, []);
  if (!["manager", "admin"].includes(user?.role))
    return <main className="about">Yetkiniz yok.</main>;
  const isAdmin = user.role === "admin";
  const send = async (url, method, body, message = "Güncellendi") => {
    try {
      const r = await api(url, { method, body: JSON.stringify(body) });
      load();
      refresh();
      notify(message);
      return r;
    } catch (e) {
      notify(e.message);
    }
  };
  const tabs = isAdmin ? [...STAFF_TABS, ...ADMIN_TABS] : STAFF_TABS;
  return (
    <main className="admin">
      <span className="eyebrow">YÖNETİM PANELİ · {ROLE_LABELS[user.role]}</span>
      <h1>Her şey kontrolünde.</h1>
      <div className="tabs" role="tablist">
        {tabs.map(([t, label]) => (
          <button
            className={tab === t ? "selected" : ""}
            onClick={() => setTab(t)}
            key={t}
            role="tab"
            aria-selected={tab === t}
          >
            {label}
          </button>
        ))}
      </div>
      {!data ? (
        <p>Yükleniyor…</p>
      ) : (
        <>
          <div className="stats">
            <div>
              <small>ÜRÜNLER</small>
              <h2>{data.products.length}</h2>
            </div>
            <div>
              <small>SİPARİŞLER</small>
              <h2>{data.orders.length}</h2>
            </div>
            <div>
              <small>DÜŞÜK STOK (≤3)</small>
              <h2>{data.products.filter((p) => p.stock <= 3).length}</h2>
            </div>
          </div>
          {tab === "overview" && <Overview api={api} isAdmin={isAdmin} notify={notify} />}
          {tab === "products" && (
            <Products
              data={data}
              editing={editing}
              setEditing={setEditing}
              send={send}
              notify={notify}
            />
          )}
          {tab === "categories" && <Categories data={data} send={send} />}
          {tab === "orders" && <Orders data={data} send={send} />}
          {tab === "reports" && <Reports api={api} notify={notify} />}
          {tab === "users" && isAdmin && (
            <Users data={data} user={user} send={send} />
          )}
          {tab === "settings" && isAdmin && (
            <Settings api={api} notify={notify} refresh={refresh} />
          )}
          {tab === "audit" && isAdmin && <Audit api={api} notify={notify} />}
        </>
      )}
    </main>
  );
}

function Products({ data, editing, setEditing, send, notify }) {
  const media = useMediaConfig();
  const gallery = (p) => (p?.images?.length ? p.images : p?.image ? [p.image] : []);
  const [images, setImages] = useState(gallery(editing));
  useEffect(() => setImages(gallery(editing)), [editing]);
  const isFile = (v) => v.startsWith("https://") || v.startsWith("/uploads/");
  const [modelUrl, setModelUrl] = useState("");
  // Renk seçenekleri: ad boş bırakılırsa ya da otomatik ise HEX'e en yakın
  // Türkçe renk adı kullanılır; yönetici adı elle değiştirebilir.
  const toRows = (list) =>
    (list || []).map((c) => ({
      hex: c.hex,
      name: c.name || "",
      image: c.image || "",
      auto: !c.name || c.name === pantoneOf(c.hex)?.name || c.name === turkishColorName(c.hex),
    }));
  const [colors, setColors] = useState(toRows(editing?.colors));
  useEffect(() => setColors(toRows(editing?.colors)), [editing]);
  const [modelColor, setModelColor] = useState(editing?.color || "#b79b77");
  useEffect(() => setModelColor(editing?.color || "#b79b77"), [editing]);
  const setRow = (i, patch) => setColors(colors.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const dupHex = new Set(
    colors.map((c) => c.hex.toLowerCase()).filter((h, i, a) => a.indexOf(h) !== i),
  );
  const modelValue = editing?.model3dUrl ?? "builtin:chair";
  const [modelKind, setModelKind] = useState(isFile(modelValue) ? "url" : modelValue);
  useEffect(() => {
    const v = editing?.model3dUrl ?? "builtin:chair";
    setModelKind(isFile(v) ? "url" : v);
    setModelUrl(isFile(v) ? v : "");
  }, [editing]);
  return (
    <>
      <h2>{editing ? "Ürünü düzenle" : "Yeni ürün ekle"}</h2>
      <form
        key={editing?._id || "new"}
        className="admin-form"
        onSubmit={async (e) => {
          e.preventDefault();
          const f = Object.fromEntries(new FormData(e.target));
          f.price = +f.price;
          f.stock = +f.stock;
          // Boş ölçü: türe göre varsayılan kullanılır (FR-034).
          for (const k of ["widthCm", "depthCm", "heightCm"]) f[k] = f[k] === "" ? null : +f[k];
          if (dupHex.size) return; // uyarı formda gösteriliyor
          if (!images.length) return notify("En az bir ürün fotoğrafı ekleyin.");
          f.images = images;
          f.image = images[0];
          f.colors = colors.map((c) => ({
            hex: c.hex,
            ...(c.image && images.includes(c.image) ? { image: c.image } : {}),
            name: (c.auto ? turkishColorName(c.hex) : c.name.trim()) || turkishColorName(c.hex) || c.hex,
          }));
          f.model3dUrl = modelKind === "url" ? modelUrl.trim() : modelKind;
          delete f.modelUrl;
          const r = await send(
            "/api/admin/products" + (editing ? "/" + editing._id : ""),
            editing ? "PATCH" : "POST",
            f,
            "Ürün kaydedildi",
          );
          if (r) {
            setEditing(null);
            e.target.reset();
          }
        }}
      >
        <label>
          Ürün adı
          <input name="name" required maxLength="120" defaultValue={editing?.name} />
        </label>
        <label>
          Kategori
          <select name="categoryId" defaultValue={editing?.categoryId} required>
            {data.categories
              .filter((c) => c.isActive || c._id === editing?.categoryId)
              .map((c) => (
                <option key={c._id} value={c._id}>
                  {c.name}
                </option>
              ))}
          </select>
        </label>
        <label>
          Fiyat (TL)
          <input
            name="price"
            type="number"
            min="0.01"
            step="0.01"
            required
            defaultValue={editing?.price}
          />
        </label>
        <label>
          Stok
          <input
            name="stock"
            type="number"
            min="0"
            step="1"
            required
            defaultValue={editing?.stock}
          />
        </label>
        <label>
          Yayın durumu
          <select name="status" defaultValue={editing?.status || "published"}>
            {Object.entries(PRODUCT_STATUS).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <ImagesField images={images} setImages={setImages} config={media} notify={notify} />
        <label>
          3D model
          <select value={modelKind} onChange={(e) => setModelKind(e.target.value)}>
            {Object.entries(MODEL_TYPES).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
            <option value="url">Ürünün kendi 3D modeli (GLB yükle / fotoğraftan üret)</option>
            <option value="">3D model yok (Bahçede Gör kapalı)</option>
          </select>
        </label>
        {modelKind === "url" && (
          <ModelField
            modelUrl={modelUrl}
            setModelUrl={setModelUrl}
            images={images}
            config={media}
            notify={notify}
          />
        )}
        <label>
          Model rengi (renk seçeneği eklenmezse müşteriye tek seçenek olarak gösterilir)
          <span className="color-row">
            <input
              name="color"
              type="color"
              value={modelColor}
              onChange={(e) => setModelColor(e.target.value)}
            />
            <PantoneTag hex={modelColor} />
          </span>
        </label>
        <div className="color-editor">
          <strong>Renk seçenekleri ({colors.length}/8)</strong>
          <small className="muted">
            Müşteri bu renkler arasından seçim yapar. Ad boş bırakılırsa en yakın
            Türkçe renk adı otomatik yazılır (Pantone kodu yalnızca burada görünür).
          </small>
          {colors.map((c, i) => {
            const pt = pantoneOf(c.hex);
            return (
              <span className={"chip" + (dupHex.has(c.hex.toLowerCase()) ? " dup" : "")} key={i}>
                <input
                  type="color"
                  value={c.hex}
                  aria-label={`${i + 1}. renk kodu`}
                  onChange={(e) => setRow(i, { hex: e.target.value })}
                />
                <input
                  value={c.auto ? turkishColorName(c.hex) : c.name}
                  maxLength="30"
                  placeholder={turkishColorName(c.hex) || "Renk adı"}
                  aria-label={`${i + 1}. renk adı`}
                  onChange={(e) => setRow(i, { name: e.target.value, auto: !e.target.value.trim() })}
                />
                <PantoneTag hex={c.hex} />
                {images.length > 1 && (
                  <select
                    value={images.includes(c.image) ? c.image : ""}
                    aria-label={`${i + 1}. rengin fotoğrafı`}
                    title="Müşteri bu rengi seçince gösterilecek fotoğraf"
                    onChange={(e) => setRow(i, { image: e.target.value })}
                  >
                    <option value="">Fotoğraf: otomatik</option>
                    {images.map((src, j) => (
                      <option key={src} value={src}>
                        {j + 1}. fotoğraf
                      </option>
                    ))}
                  </select>
                )}
                <button type="button" onClick={() => setColors(colors.filter((_, j) => j !== i))} aria-label={`${i + 1}. rengi sil`}>
                  ×
                </button>
              </span>
            );
          })}
          {dupHex.size > 0 && <small className="warn">Aynı renk kodu iki kez eklenmiş.</small>}
          {colors.length < 8 && (
            <button
              type="button"
              onClick={() =>
                setColors([
                  ...colors,
                  { name: "", auto: true, hex: colors.length ? "#7d8461" : modelColor },
                ])
              }
            >
              + Renk ekle
            </button>
          )}
        </div>
        {[
          ["widthCm", "En (cm)"],
          ["depthCm", "Derinlik (cm)"],
          ["heightCm", "Yükseklik (cm)"],
        ].map(([n, l]) => (
          <label key={n}>
            {l} · ürün detayı ve balkon önerisi
            <input
              name={n}
              type="number"
              min="10"
              max="1000"
              step="1"
              placeholder="Boşsa türe göre"
              defaultValue={editing?.[n] ?? ""}
            />
          </label>
        ))}
        <label>
          Açıklama
          <input name="description" maxLength="1000" defaultValue={editing?.description} />
        </label>
        <label>
          Malzeme (ürün detayında gösterilir; boşsa türe göre)
          <input name="material" maxLength="200" defaultValue={editing?.material} placeholder="ör. Bambu iskelet, dış mekân kumaşı minder" />
        </label>
        <button className="primary">Kaydet</button>
        {editing && (
          <button type="button" onClick={() => setEditing(null)}>
            Vazgeç
          </button>
        )}
      </form>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Ürün</th>
              <th>Kategori</th>
              <th>Fiyat</th>
              <th>Stok</th>
              <th>Durum</th>
              <th>3D</th>
              <th>İşlem</th>
            </tr>
          </thead>
          <tbody>
            {data.products.map((p) => (
              <tr key={p._id}>
                <td>{p.name}</td>
                <td>{p.category}</td>
                <td>{money(p.price)}</td>
                <td className={p.stock <= 3 ? "warn" : ""}>{p.stock}</td>
                <td>{PRODUCT_STATUS[p.status]}</td>
                <td>{p.model3dUrl ? "✓" : "—"}</td>
                <td>
                  <button onClick={() => setEditing(p)}>Düzenle</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Categories({ data, send }) {
  return (
    <>
      <h2>Kategoriler</h2>
      <form
        className="admin-form"
        onSubmit={async (e) => {
          e.preventDefault();
          const name = new FormData(e.target).get("name");
          if (await send("/api/admin/categories", "POST", { name }, "Kategori eklendi"))
            e.target.reset();
        }}
      >
        <label>
          Yeni kategori adı
          <input name="name" required maxLength="40" />
        </label>
        <button className="primary">Ekle</button>
      </form>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Kategori</th>
              <th>Ürün</th>
              <th>Durum</th>
              <th>İşlem</th>
            </tr>
          </thead>
          <tbody>
            {data.categories.map((c) => (
              <tr key={c._id}>
                <td>{c.name}</td>
                <td>{data.products.filter((p) => p.categoryId === c._id).length}</td>
                <td>{c.isActive ? "Aktif" : "Pasif"}</td>
                <td>
                  <button
                    onClick={() =>
                      send("/api/admin/categories/" + c._id, "PATCH", {
                        isActive: !c.isActive,
                      })
                    }
                  >
                    {c.isActive ? "Pasif yap" : "Aktif yap"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Orders({ data, send }) {
  if (!data.orders.length) return <p>Henüz sipariş yok.</p>;
  return data.orders.map((o) => (
    <div className="order" key={o._id}>
      <div>
        <strong>
          #{o._id.slice(-8).toUpperCase()} · {money(o.total)}
        </strong>
        <span className="badge">{STATUS_LABELS[o.status] || o.status}</span>
      </div>
      <p>{o.items.map((i) => i.name + " × " + i.quantity).join(", ")}</p>
      <p>{o.address}</p>
      <small>
        {istanbulDate(o.createdAt)} ·{" "}
        {o.paymentMode === "iyzico" ? "iyzico" : "Demo ödeme"}
      </small>
      {o.status === "delivered" && (
        <button
          className="secondary"
          onClick={() =>
            confirm("Bu sipariş iade edildi olarak işaretlensin mi? Ürünler stoğa geri eklenecek.") &&
            send("/api/admin/orders/" + o._id, "PATCH", { status: "returned" })
          }
        >
          İade alındı olarak işaretle
        </button>
      )}
      {NEXT_STATUS[o.status] && (
        <button
          className="secondary"
          onClick={() =>
            send("/api/admin/orders/" + o._id, "PATCH", {
              status: NEXT_STATUS[o.status],
            })
          }
        >
          Durumu “{STATUS_LABELS[NEXT_STATUS[o.status]]}” yap
        </button>
      )}
    </div>
  ));
}

function Reports({ api, notify }) {
  const [range, setRange] = useState({ from: isoDay(-29), to: isoDay() }),
    [report, setReport] = useState(null),
    [error, setError] = useState("");
  const query = `from=${range.from}&to=${range.to}`;
  const run = async () => {
    setError("");
    try {
      setReport(await api("/api/reports/summary?" + query));
    } catch (e) {
      setReport(null);
      setError(e.message);
    }
  };
  useEffect(() => {
    run();
  }, []);
  const pct = (v) => (v === null || v === undefined ? "Veri yok" : "%" + v);
  return (
    <>
      <h2>Ürün etkileşim raporu</h2>
      <form
        className="admin-form"
        onSubmit={(e) => {
          e.preventDefault();
          run();
        }}
      >
        <label>
          Başlangıç
          <input
            type="date"
            value={range.from}
            onChange={(e) => setRange({ ...range, from: e.target.value })}
          />
        </label>
        <label>
          Bitiş
          <input
            type="date"
            value={range.to}
            onChange={(e) => setRange({ ...range, to: e.target.value })}
          />
        </label>
        <button className="primary">Raporu getir</button>
        <a
          className="secondary button-link"
          href={"/api/reports/summary.csv?" + query}
          onClick={(e) => {
            if (!range.from || !range.to || range.from > range.to) {
              e.preventDefault();
              notify(
                !range.from || !range.to
                  ? "Rapor için tarih aralığı seçiniz."
                  : "Başlangıç tarihi bitiş tarihinden sonra olamaz.",
              );
            }
          }}
        >
          CSV dışa aktar
        </a>
      </form>
      {error && <p className="form-error" role="alert">{error}</p>}
      {report && (
        <>
          <p className="muted">
            Dönem: {report.range.from} – {report.range.to} ({report.range.timezone}) ·
            Son güncelleme: {istanbulDate(report.lastUpdated)} · Rapor geçmiş
            olayları gösterir, anlık kesin sonuç garantisi vermez.
          </p>
          <div className="stats kpis">
            <div>
              <small>ÜRÜN GÖRÜNTÜLEME · olay</small>
              <h2>{report.kpis.productViews}</h2>
            </div>
            <div>
              <small>SEPETE EKLEME · olay</small>
              <h2>{report.kpis.addToCart}</h2>
            </div>
            <div>
              <small>ÖDEME BAŞLATAN · tekil oturum</small>
              <h2>{report.kpis.checkoutSessions}</h2>
            </div>
            <div>
              <small>SATIN ALMA · başarılı sipariş</small>
              <h2>{report.kpis.purchases}</h2>
            </div>
            <div>
              <small>SEPET TERK ({report.range.abandonmentHours} sa) · oturum</small>
              <h2>{pct(report.kpis.abandonmentRate)}</h2>
            </div>
            <div>
              <small>SEPETE EKLEYİP ALMAYAN · oturum</small>
              <h2>{pct(report.kpis.cartAddNoPurchaseRate)}</h2>
            </div>
            <div>
              <small>DÖNÜŞÜM · oturum</small>
              <h2>{pct(report.kpis.conversionRate)}</h2>
            </div>
          </div>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Ürün (en çok ilgi görene göre)</th>
                  <th>Görüntüleme</th>
                  <th>Sepete ekleme</th>
                  <th>Satılan adet</th>
                  <th>Sipariş</th>
                </tr>
              </thead>
              <tbody>
                {report.products.map((p) => (
                  <tr key={p.productId}>
                    <td>{p.name}</td>
                    <td>{p.views}</td>
                    <td>{p.addToCart}</td>
                    <td>{p.purchasedQty}</td>
                    <td>{p.orders}</td>
                  </tr>
                ))}
                {!report.products.length && (
                  <tr>
                    <td colSpan="5">Seçili dönemde veri yok.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}

function Users({ data, user, send }) {
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>Ad</th>
            <th>E-posta</th>
            <th>Rol</th>
          </tr>
        </thead>
        <tbody>
          {data.users.map((u) => (
            <tr key={u._id}>
              <td>{u.name}</td>
              <td>{u.email}</td>
              <td>
                {u._id !== user.id ? (
                  <select
                    value={u.role}
                    aria-label={u.name + " rolü"}
                    onChange={(e) =>
                      send("/api/admin/users/" + u._id, "PATCH", {
                        role: e.target.value,
                      })
                    }
                  >
                    {Object.entries(ROLE_LABELS).map(([r, l]) => (
                      <option key={r} value={r}>
                        {l}
                      </option>
                    ))}
                  </select>
                ) : (
                  ROLE_LABELS[u.role]
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* Parametrik ayarlar: [grup, alan, etiket, tür, adım, açıklama]
   SRS'teki teknik kimlik (ör. num_shipping_fee) yalnızca ipucu (title) olarak tutulur. */
const FIELDS = [
  ["commerce", "shippingFee", "Kargo bedeli (TL)", "number", 0.01, "Ödeme ekranında eklenen standart kargo ücreti.", "num_shipping_fee"],
  ["commerce", "freeShipThreshold", "Ücretsiz kargo alt limiti (TL)", "number", 0.01, "Sepet bu tutarı geçince kargo ücretsiz olur. 0 yazarsanız kural kapanır.", "num_free_ship_threshold"],
  ["commerce", "couponEnabled", "İndirim kodu alanı", "checkbox", null, "Açıkken müşteriler ödeme ekranında indirim kodu girebilir.", "chk_coupon_enabled"],
  ["commerce", "pageSize", "Katalogda sayfa başına ürün", "number", 1, "Katalog sayfasında bir seferde listelenen ürün sayısı.", "num_page_size"],
  ["commerce", "inventoryGate", "Stok kontrolü", "checkbox", null, "Güvenlik gereği her zaman açıktır; stokta olmayan ürün satılamaz.", "chk_inventory_gate"],
  ["commerce", "lowStockThreshold", "Kritik stok eşiği (adet)", "number", 1, "Stok bu sayıya inince yöneticilere bildirim gider.", ""],
  ["analytics", "abandonmentHours", "Sepet terk süresi (saat)", "number", 1, "Ödemeye başlayıp bu süre içinde satın almayan oturum terk edilmiş sayılır.", "num_abandonment_hours"],
  ["analytics", "eventRetentionDays", "Ziyaretçi verisi saklama süresi (gün)", "number", 1, "Ham davranış kayıtları bu süreden sonra silinir.", "num_event_retention_days"],
  ["analytics", "optionalAnalytics", "İsteğe bağlı analitik", "checkbox", null, "Ziyaretçi izin verirse ürün görüntüleme gibi davranışlar ölçülür.", "chk_optional_analytics"],
  ["analytics", "reportTimezone", "Rapor saat dilimi", "select", null, "Raporlardaki tarih aralıkları bu saat dilimine göre hesaplanır.", "cmb_report_timezone"],
  ["preview", "enabled", "“Bahçede Gör” 3D önizleme", "checkbox", null, "Kapatılırsa 3D önizleme düğmesi gizlenir; satın alma etkilenmez.", "chk_preview_enabled"],
  ["preview", "maxPhotoMb", "Bahçe fotoğrafı üst sınırı (MB)", "number", 1, "Müşterinin yükleyebileceği en büyük fotoğraf boyutu.", "num_max_photo_mb"],
  ["preview", "loadTargetSec", "3D yükleme hedef süresi (sn)", "number", 1, "Fotoğraf ve 3D modelin yüklenmesi için hedeflenen süre.", "num_preview_load_sec"],
  ["preview", "saveLayoutEnabled", "Yerleşimi hesaba kaydetme", "checkbox", null, "Üyeler 3D yerleşimlerini hesaplarına kaydedebilir.", "chk_save_layout_enabled"],
];
const GROUP_LABELS = { commerce: "Ürün ve sipariş", analytics: "Analitik", preview: "3D önizleme" };
const TIMEZONES = { "Europe/Istanbul": "Türkiye saati (Europe/Istanbul)", UTC: "Evrensel saat (UTC)" };

function Settings({ api, notify, refresh }) {
  const [s, setS] = useState(null),
    [coupons, setCoupons] = useState([]);
  const load = () =>
    Promise.all([api("/api/admin/settings"), api("/api/admin/coupons")])
      .then(([a, b]) => {
        setS(a);
        setCoupons(b);
      })
      .catch((e) => notify(e.message));
  useEffect(() => {
    load();
  }, []);
  if (!s) return <p>Yükleniyor…</p>;
  return (
    <>
      <h2>Parametrik ayarlar</h2>
      <p className="muted">
        Sürüm {s.version} · Değişiklikler yalnızca yeni işlemlere uygulanır;
        ödenmiş siparişler değişmez. Her değişiklik önce/sonra değerleriyle
        denetim kaydına yazılır.
      </p>
      <form
        key={s.version}
        className="admin-form settings-form"
        onSubmit={async (e) => {
          e.preventDefault();
          const body = { commerce: {}, analytics: {}, preview: {} };
          const form = e.target;
          for (const [g, k, , type] of FIELDS) {
            const el = form.elements[`${g}.${k}`];
            body[g][k] =
              type === "checkbox" ? el.checked : type === "number" ? Number(el.value) : el.value;
          }
          try {
            setS(await api("/api/admin/settings", { method: "PUT", body: JSON.stringify(body) }));
            refresh();
            notify("Ayarlar kaydedildi");
          } catch (err) {
            notify(err.message);
          }
        }}
      >
        {["commerce", "analytics", "preview"].map((g) => (
          <fieldset key={g}>
            <legend>{GROUP_LABELS[g]}</legend>
            {FIELDS.filter((f) => f[0] === g).map(([, k, label, type, step, hint, code]) => (
              <label key={k} className={"setting" + (type === "checkbox" ? " check" : "")} title={code || undefined}>
                {type === "checkbox" && (
                  <input
                    type="checkbox"
                    name={`${g}.${k}`}
                    defaultChecked={s[g][k]}
                    disabled={k === "inventoryGate"}
                  />
                )}
                <span className="setting-text">
                  <span className="setting-label">{label}</span>
                  {hint && <small className="setting-hint">{hint}</small>}
                </span>
                {type === "number" && (
                  <input type="number" name={`${g}.${k}`} min="0" step={step} defaultValue={s[g][k]} required />
                )}
                {type === "select" && (
                  <select name={`${g}.${k}`} defaultValue={s[g][k]}>
                    {Object.entries(TIMEZONES).map(([v, t]) => (
                      <option key={v} value={v}>
                        {t}
                      </option>
                    ))}
                  </select>
                )}
              </label>
            ))}
          </fieldset>
        ))}
        <button className="primary">Ayarları kaydet</button>
      </form>
      <h2>İndirim kodları</h2>
      {!s.commerce.couponEnabled && (
        <p className="warn">
          “İndirim kodu alanı” kapalı: müşteriler ödeme ekranında indirim kodu
          girecek yeri görmez. Yeni bir kod eklediğinizde veya bir kodu aktif
          yaptığınızda alan otomatik açılır.
        </p>
      )}
      <form
        className="admin-form"
        onSubmit={async (e) => {
          e.preventDefault();
          const f = Object.fromEntries(new FormData(e.target));
          try {
            await api("/api/admin/coupons", {
              method: "POST",
              body: JSON.stringify({ ...f, value: Number(f.value) }),
            });
            e.target.reset();
            load();
            refresh();
            notify(
              s.commerce.couponEnabled
                ? "İndirim kodu eklendi"
                : "İndirim kodu eklendi; ödeme ekranındaki kod alanı açıldı",
            );
          } catch (err) {
            notify(err.message);
          }
        }}
      >
        <label>
          Kod
          <input name="code" required pattern="[A-Za-z0-9_\-]{3,20}" />
        </label>
        <label>
          Tür
          <select name="type">
            <option value="fixed">Sabit tutar (TL)</option>
            <option value="percent">Yüzde (%)</option>
          </select>
        </label>
        <label>
          Değer
          <input name="value" type="number" min="0.01" step="0.01" required />
        </label>
        <button className="primary">Kod ekle</button>
      </form>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Kod</th>
              <th>İndirim</th>
              <th>Durum</th>
              <th>İşlem</th>
            </tr>
          </thead>
          <tbody>
            {coupons.map((c) => (
              <tr key={c._id}>
                <td>{c.code}</td>
                <td>{c.type === "percent" ? "%" + c.value : money(c.value)}</td>
                <td>{c.isActive ? "Aktif" : "Pasif"}</td>
                <td>
                  <button
                    onClick={async () => {
                      try {
                        await api("/api/admin/coupons/" + c._id, {
                          method: "PATCH",
                          body: JSON.stringify({ isActive: !c.isActive }),
                        });
                        load();
                        refresh();
                      } catch (err) {
                        notify(err.message);
                      }
                    }}
                  >
                    {c.isActive ? "Pasif yap" : "Aktif yap"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/* ─── Denetim kayıtları: okunur olay adları, kayıt adları ve değişiklik listesi ─── */
const EVENT_LABELS = {
  settings_update: "Ayar değişikliği",
  product_create: "Ürün eklendi",
  product_update: "Ürün güncellendi",
  file_upload: "Dosya yüklendi",
  model3d_generate: "Fotoğraftan 3D üretildi",
  stock_price_change: "Fiyat / stok değişti",
  stock_change: "Satışla stok düştü",
  category_create: "Kategori eklendi",
  category_update: "Kategori güncellendi",
  coupon_create: "İndirim kodu eklendi",
  coupon_update: "İndirim kodu güncellendi",
  order_status: "Sipariş durumu değişti",
  payment_verification: "Ödeme doğrulama",
  role_update: "Rol değişikliği",
  unauthorized_access: "Yetkisiz erişim denemesi",
};
const RESULT_LABELS = {
  ok: "Başarılı",
  denied: "Engellendi",
  rejected: "Reddedildi",
  failed: "Başarısız",
  stock_conflict: "Stok çakışması",
};
const KEY_LABELS = {
  ...Object.fromEntries(FIELDS.map(([g, k, label]) => [`${g}.${k}`, label])),
  name: "Ad",
  price: "Fiyat",
  stock: "Stok",
  status: "Yayın durumu",
  image: "Görsel",
  images: "Fotoğraflar",
  url: "Dosya",
  imageUrl: "Kaynak fotoğraf",
  description: "Açıklama",
  color: "Model rengi",
  colors: "Renk seçenekleri",
  model3dUrl: "3D model",
  widthCm: "En (cm)",
  depthCm: "Derinlik (cm)",
  heightCm: "Yükseklik (cm)",
  role: "Rol",
  isActive: "Durum",
  code: "Kod",
  type: "İndirim türü",
  value: "İndirim değeri",
  method: "İstek türü",
};
const MONEY_KEYS = ["price", "commerce.shippingFee", "commerce.freeShipThreshold"];
const PAYMENT_STATUS = { pending: "Bekliyor", success: "Başarılı", failed: "Başarısız" };

/* {commerce: {shippingFee: 300}} → {"commerce.shippingFee": 300} */
const flatten = (v, pre = "", out = {}) => {
  for (const [k, x] of Object.entries(v || {}))
    if (x && typeof x === "object" && !Array.isArray(x)) flatten(x, pre + k + ".", out);
    else out[pre + k] = x;
  return out;
};
const fmtValue = (key, v, r) => {
  if (v === undefined || v === null || v === "") return "—";
  if (typeof v === "boolean")
    return key === "isActive" ? (v ? "Aktif" : "Pasif") : v ? "Açık" : "Kapalı";
  if (MONEY_KEYS.includes(key)) return money(v);
  if (key === "role") return ROLE_LABELS[v] || v;
  if (key === "type") return { percent: "Yüzde (%)", fixed: "Sabit tutar (TL)" }[v] || v;
  if (key === "value" && r?.after?.type === "percent") return "%" + v;
  if (key === "value") return money(v);
  if (key === "status") return PRODUCT_STATUS[v] || v;
  if (key === "analytics.reportTimezone") return TIMEZONES[v] || v;
  if (key === "colors" && Array.isArray(v)) return v.map((c) => c.name || c.hex).join(", ") || "—";
  if (key === "model3dUrl" && String(v).startsWith("builtin:"))
    return MODEL_TYPES[v] || "Hazır model";
  if (key === "images" && Array.isArray(v)) return `${v.length} fotoğraf`;
  if (["image", "model3dUrl", "url", "imageUrl"].includes(key)) return String(v).split("/").pop();
  if (Array.isArray(v) || typeof v === "object") return JSON.stringify(v);
  const t = String(v);
  return t.length > 60 ? t.slice(0, 57) + "…" : t;
};
/* Önce/sonra değerlerinden yalnızca değişen alanları çıkarır. */
const changesOf = (r) => {
  const scalar = (v) => v === undefined || v === null || typeof v !== "object";
  if (scalar(r.before) && scalar(r.after)) {
    if (r.before === undefined && r.after === undefined) return [];
    const map = (v) =>
      v === undefined || v === null
        ? undefined
        : STATUS_LABELS[v] || PAYMENT_STATUS[v] || String(v);
    return [{ label: r.eventType === "payment_verification" ? "Ödeme" : "Durum", from: map(r.before), to: map(r.after) }];
  }
  const b = scalar(r.before) ? {} : flatten(r.before),
    a = scalar(r.after) ? {} : flatten(r.after);
  return [...new Set([...Object.keys(b), ...Object.keys(a)])]
    .filter((k) => k !== "version" && JSON.stringify(b[k]) !== JSON.stringify(a[k]))
    .map((k) => ({
      label: KEY_LABELS[k] || KEY_LABELS[k.split(".").pop()] || k,
      from: k in b ? fmtValue(k, b[k], r) : undefined,
      to: k in a ? fmtValue(k, a[k], r) : undefined,
    }));
};
const resultLabel = (v) =>
  String(v).startsWith("order:") ? "Satış (sipariş ödemesi)" : RESULT_LABELS[v] || v;

function Audit({ api, notify }) {
  const [rows, setRows] = useState(null),
    [type, setType] = useState("");
  useEffect(() => {
    setRows(null);
    api("/api/admin/audit" + (type ? "?eventType=" + encodeURIComponent(type) : ""))
      .then(setRows)
      .catch((e) => notify(e.message));
  }, [type]);
  return (
    <>
      <div className="audit-filter">
        <label>
          İşlem türü
          <select value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">Tümü</option>
            {Object.entries(EVENT_LABELS).map(([v, t]) => (
              <option key={v} value={v}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <small className="muted">Son 200 kayıt gösterilir.</small>
      </div>
      {!rows ? (
        <p>Yükleniyor…</p>
      ) : !rows.length ? (
        <p className="muted">Bu türde kayıt yok.</p>
      ) : (
        <div className="table-scroll">
          <table className="audit">
            <thead>
              <tr>
                <th>Zaman</th>
                <th>Kim</th>
                <th>İşlem</th>
                <th>Kayıt</th>
                <th>Değişiklik</th>
                <th>Sonuç</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const changes = changesOf(r);
                return (
                  <tr key={r._id}>
                    <td className="nowrap">{istanbulDate(r.occurredAt)}</td>
                    <td>
                      {r.actorName || (r.role === "system" ? "Sistem" : "—")}
                      <small className="muted"> · {ROLE_LABELS[r.role] || (r.role === "system" ? "Otomatik" : r.role)}</small>
                    </td>
                    <td>{EVENT_LABELS[r.eventType] || r.eventType}</td>
                    <td className="audit-target">{r.targetLabel || r.targetId || "—"}</td>
                    <td>
                      {changes.length ? (
                        <ul className="audit-diff">
                          {changes.map((c, i) => (
                            <li key={i}>
                              <b>{c.label}:</b>{" "}
                              {c.from !== undefined && (
                                <>
                                  <span className="from">{c.from}</span> →{" "}
                                </>
                              )}
                              <span className="to">{c.to ?? "—"}</span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td>
                      <span className={"badge result-" + (r.result === "ok" || String(r.result).startsWith("order:") ? "ok" : "warn")}>
                        {resultLabel(r.result)}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

const fmtSec = (s) => (s >= 60 ? `${Math.floor(s / 60)} dk ${s % 60} sn` : `${s} sn`);
const PAGE_LABELS = {
  home: "Ana sayfa",
  product: "Ürün detayı",
  studio: "3D stüdyo",
  cart: "Sepet",
  balcony: "Balkon önerisi",
  catalog: "Katalog",
  other: "Diğer sayfalar",
};
function Overview({ api, isAdmin, notify }) {
  const [month, setMonth] = useState("");
  const [d, setD] = useState(null);
  useEffect(() => {
    api("/api/admin/dashboard" + (month ? "?month=" + month : ""))
      .then(setD)
      .catch((e) => notify(e.message));
  }, [month]);
  if (!d) return <p>Yükleniyor…</p>;
  const List = ({ rows, unit = "adet" }) =>
    rows.length ? (
      <ol>
        {rows.map((r) => (
          <li key={r.productId || r.key}>
            {r.name || PAGE_LABELS[r.key] || r.key} — {r.quantity ?? fmtSec(r.totalSec)} {r.quantity != null ? unit : ""}
            {r.avgSec != null && ` · ort. ${fmtSec(r.avgSec)} (${r.visits} ziyaret)`}
          </li>
        ))}
      </ol>
    ) : (
      <p>Veri yok.</p>
    );
  return (
    <>
      <label>
        Ay
        <input type="month" value={month || d.month} onChange={(e) => setMonth(e.target.value)} />
      </label>
      <div className="dash-grid">
        <div>
          <small>BU AYKİ SİPARİŞ</small>
          <h2>{d.orderCount}</h2>
        </div>
        <div>
          <small>KARGO BEKLEYEN</small>
          <h2>{d.awaitingShipment}</h2>
        </div>
        <div>
          <small>İADE EDİLEN SİPARİŞ</small>
          <h2>{d.returnedCount}</h2>
        </div>
        {isAdmin && (
          <>
            <div>
              <small>AYLIK TOPLAM CİRO</small>
              <h2>{money(d.revenue)}</h2>
              {d.returnedAmount > 0 && <small>İade: {money(d.returnedAmount)}</small>}
            </div>
            <div>
              <small>ÇEREZ İZNİ (KABUL / RED)</small>
              <h2>
                {d.consent.accepted} / {d.consent.rejected}
              </h2>
            </div>
          </>
        )}
      </div>
      <div className="dash-grid">
        <div className="dash-card">
          <strong>En çok satın alınan ürünler</strong>
          <List rows={d.topProducts} />
        </div>
        <div className="dash-card">
          <strong>İade edilen ürünler</strong>
          <List rows={d.returnedProducts} />
        </div>
        {isAdmin && (
          <>
            <div className="dash-card">
              <strong>Sitede en çok vakit geçirilen yerler</strong>
              <List rows={d.dwellByPage} />
              <small>Yalnızca çerez izni veren ziyaretçiler; toplam süreye göre.</small>
            </div>
            <div className="dash-card">
              <strong>En çok vakit geçirilen ürünler</strong>
              <List rows={d.dwellByProduct} />
            </div>
          </>
        )}
      </div>
    </>
  );
}

/* HEX → en yakın Pantone TCX etiketi (ör. "Pantone 16-1324 TCX · Lark"). */
function PantoneTag({ hex }) {
  const pt = pantoneOf(hex);
  if (!pt) return null;
  return (
    <small className="pantone-tag" title={`En yakın Pantone karşılığı (${pt.hex})`}>
      <i style={{ background: pt.hex }} aria-hidden="true" />
      Pantone {pt.code} · {pt.name}
    </small>
  );
}