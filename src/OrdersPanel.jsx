import React, { useState } from "react";
import { api, istanbulDate, money, orderStatusLabel } from "./util.js";

/* Siparişlerim: durum, teslimat bilgisi, ödeme ve iade işlemleri. */

const RETURN_DAYS = 14;
const canReturn = (o) =>
  o.status === "delivered" &&
  !o.returnRequestedAt &&
  Date.now() - new Date(o.deliveredAt || o.updatedAt) <= RETURN_DAYS * 86400000;

export function OrdersPanel({ orders, notify, reload, onShop }) {
  const [busy, setBusy] = useState("");
  const act = async (o, path, message) => {
    setBusy(o._id);
    try {
      const r = await api(`/api/orders/${o._id}/${path}`, { method: "POST" });
      if (r.url) {
        location.href = r.url;
        return;
      }
      notify(message);
    } catch (e) {
      notify(e.message);
    } finally {
      setBusy("");
    }
    await reload();
  };
  if (!orders.length)
    return (
      <>
        <h2>Siparişlerim</h2>
        <p>Henüz siparişin yok.</p>
        <button className="primary" onClick={onShop}>
          Alışverişe başla ↗
        </button>
      </>
    );
  return (
    <>
      <h2>Siparişlerim</h2>
      {orders.map((o) => {
        const pending = o.status === "pending";
        const iyzico = o.paymentMode === "iyzico";
        return (
          <div className="order" key={o._id}>
            <div>
              <strong>#{o._id.slice(-8).toUpperCase()}</strong>
              <span className="badge">{orderStatusLabel(o)}</span>
            </div>
            <p>
              {o.items
                .map((i) => `${i.name}${i.colorName ? ` (${i.colorName})` : ""} × ${i.quantity}`)
                .join(", ")}
            </p>
            <p className="muted">
              Ara toplam {money(o.subtotal ?? o.total)}
              {o.discount > 0 && ` · İndirim −${money(o.discount)}`}
              {` · Kargo ${o.shipping ? money(o.shipping) : "ücretsiz"}`}
            </p>
            <strong>{money(o.total)}</strong>
            {o.address && <p className="order-address">Teslimat: {o.address}</p>}
            <small>{istanbulDate(o.createdAt)}</small>
            {pending && o.paymentStatus === "failed" && (
              <p className="warn">Ödeme alınamadı. Yeniden deneyebilir ya da siparişi iptal edebilirsiniz.</p>
            )}
            {o.status === "stock_conflict" && (
              <p className="warn">
                Ödemeniz alındı ancak ürün stokta kalmadı. Sipariş gönderilmeyecek, ödemeniz iade edilecek.
              </p>
            )}
            {pending && (
              <div className="order-actions">
                <button
                  className="secondary"
                  disabled={busy === o._id}
                  onClick={() =>
                    iyzico ? act(o, "retry", "Ödeme doğrulandı") : act(o, "pay", "Ödeme doğrulandı")
                  }
                >
                  {iyzico ? (o.paymentStatus === "failed" ? "Ödemeyi yeniden dene" : "Ödemeye devam et") : "Demo ödemeyi tamamla"}
                </button>
                <button
                  className="secondary"
                  disabled={busy === o._id}
                  onClick={() =>
                    confirm("Bu sipariş iptal edilsin mi?") && act(o, "cancel", "Sipariş iptal edildi")
                  }
                >
                  Siparişi iptal et
                </button>
              </div>
            )}
            {canReturn(o) && (
              <button
                className="secondary"
                disabled={busy === o._id}
                onClick={() =>
                  confirm("Bu sipariş için iade talebi oluşturulsun mu?") &&
                  act(o, "return-request", "İade talebiniz alındı")
                }
              >
                İade talebi oluştur
              </button>
            )}
            {o.status === "delivered" && o.returnRequestedAt && (
              <p className="muted">İade talebiniz alındı ({istanbulDate(o.returnRequestedAt)}).</p>
            )}
          </div>
        );
      })}
    </>
  );
}
