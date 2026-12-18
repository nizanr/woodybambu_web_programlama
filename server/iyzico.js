import { toKurus } from "./rules.js";

/* iyzico Checkout Form "initialize" isteğini hazırlar (FR-011).
 * iyzico alan kurallarına uymayan hesap verisi (ör. e-posta yerine kullanıcı
 * adıyla giren demo hesaplar, boş ad, IPv6 eşlemeli IP) isteği reddettirir;
 * bu yüzden alıcı bilgileri burada güvenli değerlere indirgenir. */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SANDBOX_IP = "85.34.78.112";
const money = (k) => String(k / 100);

export function buyerIp(ip) {
  const v = String(ip || "").replace(/^::ffff:/, "").trim();
  return v && v !== "::1" && v !== "127.0.0.1" ? v : SANDBOX_IP;
}

export function checkoutRequest({ order, lines, user, ip, callbackUrl }) {
  const id = String(order.id || order._id);
  const parts = String(user.name || "").trim().split(/\s+/).filter(Boolean);
  const name = parts[0] || "Müşteri";
  const surname = parts.slice(1).join(" ") || "Test";
  const contactName = `${name} ${surname}`;
  const email = EMAIL.test(user.email || "")
    ? user.email
    : `musteri-${user.id || user._id}@woodybambu.test`;
  const basketItems = lines.map((i) => ({
    id: String(i.id),
    name: String(i.name || "Ürün").slice(0, 100),
    category1: "Bahçe Mobilyası",
    itemType: "PHYSICAL",
    price: money(toKurus(i.price) * i.quantity),
  }));
  // iyzico: price, sepet kalemlerinin toplamına kuruşu kuruşuna eşit olmalı.
  const priceK = lines.reduce((s, i) => s + toKurus(i.price) * i.quantity, 0);
  const city = order.city || "Istanbul";
  const address = { contactName, city, country: "Turkey", address: order.address };
  return {
    locale: "tr",
    conversationId: id,
    price: money(priceK),
    paidPrice: money(toKurus(order.total)),
    currency: "TRY",
    basketId: id,
    paymentGroup: "PRODUCT",
    callbackUrl,
    buyer: {
      id: String(user.id || user._id),
      name,
      surname,
      gsmNumber: order.phone ? "+90" + order.phone.replace(/^\+?90|^0/, "") : "+905350000000",
      email,
      identityNumber: "74300864791",
      registrationAddress: order.address,
      ip: buyerIp(ip),
      city,
      country: "Turkey",
    },
    shippingAddress: address,
    billingAddress: address,
    basketItems,
  };
}

/* iyzipay SDK'sında başlatma `checkoutFormInitialize.create`, sorgulama
 * `checkoutForm.retrieve` ile yapılır. Uygulama ve testler tek bir
 * `checkoutForm.{initialize,retrieve}` arayüzü kullanır; bu sarmalayıcı onu sağlar. */
export function iyzicoClient(sdk) {
  return {
    checkoutForm: {
      initialize: (body, cb) => sdk.checkoutFormInitialize.create(body, cb),
      retrieve: (body, cb) => sdk.checkoutForm.retrieve(body, cb),
    },
  };
}
