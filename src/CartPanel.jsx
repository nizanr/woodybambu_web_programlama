import React, { useState } from "react";
import { VAL, api, money } from "./util.js";
import { infoHref } from "./Info.jsx";
import { AddressFields, addressErrorText } from "./Address.jsx";
import { ColorImage } from "./ProductImage.jsx";

/* Sepet ve ödeme adımı. Sepet satırı ürün + renktir. */

export const lineKey = (i) => i.productId + "|" + (i.color || "");
/** Bu satır için alınabilecek adet: stok, aynı ürünün diğer renkleriyle ortaktır. */
export const roomOf = (cart, line) =>
  line.stock -
  cart.items
    .filter((i) => i.productId === line.productId && lineKey(i) !== lineKey(line))
    .reduce((t, i) => t + i.quantity, 0);

function CartLine({ line: i, cart, products, onStep, onRemove }) {
  const p = products.find((x) => x._id === i.productId);
  const room = roomOf(cart, i);
  const label = i.colorName ? `${i.name} (${i.colorName})` : i.name;
  return (
    <div className="cart-item">
      <ColorImage p={p || { image: i.image }} hex={i.color} alt={label} className="cart-photo" />
      <div className="cart-line">
        <strong>{i.name}</strong>
        {i.colorName && (
          <span className="cart-color">
            <i style={{ background: i.color }} aria-hidden="true" /> Renk: {i.colorName}{i.pantoneName && ` · Pantone ${i.pantoneName}`}
          </span>
        )}
        <p>{money(i.price)} / adet</p>
        {i.available ? (
          <div className="quantity">
            <button
              aria-label={`${label} adedini azalt`}
              title={i.quantity <= 1 ? "Ürünü çıkarmak için Kaldır'a basın" : undefined}
              disabled={i.quantity <= 1}
              onClick={() => onStep(i, -1)}
            >
              −
            </button>
            <span aria-live="polite">{i.quantity}</span>
            <button aria-label={`${label} adedini artır`} disabled={i.quantity >= room} onClick={() => onStep(i, 1)}>
              +
            </button>
            <button aria-label={`${label} sepetten kaldır`} onClick={() => onRemove(i)}>
              Kaldır
            </button>
          </div>
        ) : (
          <div className="quantity">
            <span>{i.quantity} adet</span>
            <button aria-label={`${label} sepetten kaldır`} onClick={() => onRemove(i)}>
              Kaldır
            </button>
          </div>
        )}
        {!i.available && (
          <small className="warn">
            {i.isActive ? "Tükendi" : VAL.VAL004} Siparişe ve toplama dahil edilmez.
          </small>
        )}
        {i.available && i.quantity > room && (
          <small className="warn">
            Stokta {i.stock} adet kaldı. Siparişe devam etmek için adedi azaltın.
          </small>
        )}
        {i.available && i.quantity === room && (
          <small className="muted">Bu üründen en fazla {i.stock} adet alabilirsiniz.</small>
        )}
      </div>
      {i.available && (
        <strong className="line-total" aria-label={`Satır toplamı ${money(i.price * i.quantity)}`}>
          {money(i.price * i.quantity)}
        </strong>
      )}
    </div>
  );
}

/* Yazılan kod, "Uygula"ya basılana kadar toplamı etkilemez. */
function CouponForm({ text, setText, applied, error, onApply, onClear }) {
  return (
    <form
      className="coupon"
      onSubmit={(e) => {
        e.preventDefault();
        onApply(text.trim());
      }}
    >
      <label>
        İndirim kodu
        <input
          value={text}
          onChange={(e) => setText(e.target.value.toLocaleUpperCase("en"))}
          maxLength="20"
          aria-invalid={Boolean(error) || undefined}
          aria-describedby="coupon-note"
        />
      </label>
      <button className="secondary" disabled={!text.trim() || text.trim() === applied}>
        Uygula
      </button>
      <small id="coupon-note" role="status" className={error ? "warn" : ""}>
        {error}
        {!error && applied && (
          <>
            {applied} uygulandı.{" "}
            <button type="button" className="text-btn inline" onClick={onClear}>
              Kodu kaldır
            </button>
          </>
        )}
      </small>
    </form>
  );
}

function Summary({ cart, settings, stale }) {
  const s = cart.summary;
  const show = (v) => (stale ? "hesaplanıyor…" : v);
  const threshold = settings?.commerce.freeShipThreshold;
  return (
    <dl className="summary" aria-busy={stale}>
      <dt>Ara toplam</dt>
      <dd>{show(money(s?.subtotal))}</dd>
      {!stale && s?.discount > 0 && (
        <>
          <dt>İndirim ({s.couponCode})</dt>
          <dd>−{money(s.discount)}</dd>
        </>
      )}
      <dt>Kargo</dt>
      <dd>{show(s?.shipping ? money(s.shipping) : "Ücretsiz")}</dd>
      {!stale && s?.shipping > 0 && threshold > s.subtotal && (
        <dd className="ship-hint">{money(threshold - s.subtotal)} daha ekleyin, kargo ücretsiz olsun.</dd>
      )}
      <dt className="total">Genel toplam</dt>
      <dd className="total">{show(money(s?.total))}</dd>
    </dl>
  );
}

/* onOrder({ addressId }) siparişi verir; hatayı fırlatır. */
function Checkout({ cart, stale, payment, addresses, addressChoice, setAddressChoice, saveAddress, onOrder }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const lines = cart.items.filter((i) => i.available);
  const over = lines.some((i) => i.quantity > roomOf(cart, i));
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const f = Object.fromEntries(new FormData(e.target));
        setBusy(true);
        setError(null);
        try {
          let addressId = f.addressId;
          if (!addressId || addressId === "new") {
            // Yeni adres hesaba kaydedilir; sipariş bu adresle verilir.
            const { fullName, phone, city, district, line } = f;
            addressId = await saveAddress({ title: "Teslimat adresi", fullName, phone, city, district, line });
          }
          await onOrder({ addressId });
        } catch (err) {
          setError(err);
        } finally {
          setBusy(false);
        }
      }}
    >
      <label>
        Teslimat adresi
        <select name="addressId" value={addressChoice} onChange={(e) => setAddressChoice(e.target.value)}>
          {addresses.map((a) => (
            <option key={a._id} value={a._id} disabled={!a.phone}>
              {a.title} — {a.line}, {a.district}/{a.city}
              {a.phone ? "" : " (telefon eksik)"}
            </option>
          ))}
          <option value="new">Yeni adres ekle</option>
        </select>
      </label>
      {addressChoice === "new" && <AddressFields invalid={error?.data?.fields} />}
      <label className="check">
        <input type="checkbox" name="ch_distance_sales" required />
        <span>
          <a href={infoHref("on-bilgilendirme")} target="_blank" rel="noopener">
            Ön bilgilendirme formunu
          </a>{" "}
          ve{" "}
          <a href={infoHref("mesafeli-satis")} target="_blank" rel="noopener">
            mesafeli satış sözleşmesini
          </a>{" "}
          okudum, onaylıyorum.
        </span>
      </label>
      {error && <p className="form-error" role="alert">{addressErrorText(error)}</p>}
      <button className="primary" disabled={busy || stale || over || !lines.length}>
        {busy
          ? "İşleniyor…"
          : stale
            ? "Toplam hesaplanıyor…"
            : payment?.provider === "iyzico"
              ? "Güvenli ödemeye geç ↗"
              : "Demo ödemeyi tamamla"}
      </button>
    </form>
  );
}

export function CartPanel({
  user,
  cart,
  cartError,
  stale,
  settings,
  payment,
  products,
  coupon,
  checkout,
  onLogin,
  onReload,
  onStep,
  onRemove,
}) {
  const count = cart.items.reduce((s, i) => s + i.quantity, 0);
  let body;
  if (!user)
    body = (
      <>
        <p className="empty">Sepet oluşturmak için giriş yapın veya üye olun.</p>
        <button className="primary" onClick={onLogin}>
          Giriş yap
        </button>
      </>
    );
  else if (cartError)
    body = (
      <>
        <p className="form-error" role="alert">Sepetiniz yüklenemedi. {cartError}</p>
        <button className="primary" onClick={onReload}>
          Tekrar dene
        </button>
      </>
    );
  else if (!cart.summary) body = <p className="empty" role="status">Sepetiniz yükleniyor…</p>;
  else if (!cart.items.length)
    body = (
      <>
        <p className="empty">Sepetin henüz boş. Bahçen için güzel bir şey seç.</p>
        <button className="primary" disabled>
          Ödemeye geç
        </button>
      </>
    );
  else
    body = (
      <>
        {cart.items.map((i) => (
          <CartLine key={lineKey(i)} line={i} cart={cart} products={products} onStep={onStep} onRemove={onRemove} />
        ))}
        {settings?.commerce.couponEnabled && <CouponForm {...coupon} />}
        <Summary cart={cart} settings={settings} stale={stale} />
        <p className="muted">
          Tutar sunucuda hesaplanır; ödeme öncesinde stok ve fiyat yeniden doğrulanır.
        </p>
        <div className="payment-note">
          {payment?.label || "Ödeme bilgisi yükleniyor…"}
          {payment?.provider === "iyzico" &&
            " · Sandbox test bilgileri kullanılır. Gerçek kart veya kimlik bilgisi girmeyin."}
        </div>
        <Checkout cart={cart} stale={stale} payment={payment} {...checkout} />
      </>
    );
  return (
    <>
      <span className="eyebrow">SANA AİT BİR KÖŞE</span>
      <h2>
        Sepetin <small>({count})</small>
      </h2>
      {body}
    </>
  );
}
