// Grup 11 test raporundaki (WB-xx) sunucu bulgularının gerileme testleri.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import { createApp, seed, migrate } from "../server/app.js";
import { AuditLog, Category, Event, Notification, Order, Product, User } from "../server/db.js";
import { MSG, validEmail, passwordError, validPrice } from "../server/rules.js";
import { colorOptions } from "../src/pantone.js";
import { matchesSearch } from "../src/search.js";
import { testUri, stopMemory } from "./helpers/mongo.js";

let uri, app, manager, admin, chairs;
const PASS = "TestPass123!";
const ADDRESS = {
  fullName: "Test Kullanıcı",
  phone: "0532 123 45 67",
  city: "İstanbul",
  district: "Kadıköy",
  line: "Test sokak No: 12 D: 3",
};
const RED = "#b3302d",
  GREY = "#8a8a86";
let no = 0;
const product = (extra = {}) =>
  Product.create({
    name: "Ürün " + ++no,
    category: chairs.name,
    categoryId: chairs._id,
    price: 100,
    stock: 10,
    image: "/images/product-chair.png",
    images: ["/images/product-chair.png"],
    model3dUrl: "builtin:chair",
    colors: [{ name: "Kırmızı", hex: RED }, { name: "Gri", hex: GREY }],
    ...extra,
  });
const member = async (on = app) => {
  const a = request.agent(on);
  a.email = `uye${++no}@test.dev`;
  await a.post("/api/auth/register").send({ name: "Üye", email: a.email, password: PASS, kvkk: true }).expect(200);
  return a;
};
const put = (a, p, color, quantity = 1) =>
  a.post("/api/cart/items").send({ productId: p.id, color, quantity }).expect(200);
const order = (a, extra = {}) => a.post("/api/orders").send({ address: ADDRESS, acceptTerms: true, ...extra });

before(async () => {
  uri = await testUri("grup11_test");
  await mongoose.connect(uri);
  await seed();
  await migrate();
  app = createApp(uri);
  chairs = await Category.findOne({ name: "Sandalyeler" });
  [manager, admin] = [request.agent(app), request.agent(app)];
  for (const [role, agent] of [["manager", manager], ["admin", admin]]) {
    await User.create({ name: role, email: role + "@test.dev", password: await bcrypt.hash(PASS, 4), role });
    await agent.post("/api/auth/login").send({ email: role + "@test.dev", password: PASS }).expect(200);
  }
});
after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  await app.locals.sessionStore.close();
  await stopMemory();
});

/* ─── Sepet ve fiyat ─── */
test("WB-05: two colors of a product are separate lines sharing one stock", async () => {
  const p = await product({ stock: 3 });
  const a = await member();
  await put(a, p, RED);
  const r = await put(a, p, GREY);
  assert.deepEqual(r.body.items.map((i) => [i.color, i.quantity]), [[RED, 1], [GREY, 1]]);
  await a.patch(`/api/cart/items/${p.id}?color=${encodeURIComponent(GREY)}`).send({ quantity: 3 }).expect(400);
  await a.patch(`/api/cart/items/${p.id}?color=${encodeURIComponent(GREY)}`).send({ quantity: 2 }).expect(200);
  const o = await order(a).expect(200);
  assert.deepEqual(o.body.order.items.map((i) => [i.colorName, i.quantity]), [["Kırmızı", 1], ["Gri", 2]]);
  // Ödenen satırlar sepetten çıkar, sonradan eklenen renk kalmaz.
  await a.post(`/api/orders/${o.body.order._id}/pay`).expect(200);
  assert.equal((await a.get("/api/cart")).body.items.length, 0);
  assert.equal((await Product.findById(p.id)).stock, 0);
});
test("WB-05: removing one color keeps the other", async () => {
  const p = await product();
  const a = await member();
  await put(a, p, RED);
  await put(a, p, GREY);
  const r = await a.delete(`/api/cart/items/${p.id}?color=${encodeURIComponent(RED)}`).expect(200);
  assert.deepEqual(r.body.items.map((i) => i.color), [GREY]);
});
test("WB-40/41: order is refused when price or content changed since the member saw it", async () => {
  const p = await product();
  const a = await member();
  const seen = (await put(a, p, RED)).body.signature;
  await Product.updateOne({ _id: p._id }, { price: 150 });
  const price = await order(a, { cartSignature: seen }).expect(409);
  assert.equal(price.body.code, "cart_changed");
  assert.equal(price.body.cart.items[0].price, 150);
  await put(a, await product(), RED);
  await order(a, { cartSignature: price.body.cart.signature }).expect(409);
  assert.equal(await Order.countDocuments({ "items.id": p.id }), 0);
  const now = (await a.get("/api/cart")).body.signature;
  await order(a, { cartSignature: now }).expect(200);
});
test("WB-42: decreasing goes down to what is left in stock", async () => {
  const p = await product({ stock: 6 });
  const a = await member();
  await put(a, p, RED, 6);
  await Product.updateOne({ _id: p._id }, { stock: 2 });
  const r = await a.patch("/api/cart/items/" + p.id).send({ quantity: 5 }).expect(200);
  assert.equal(r.body.items[0].quantity, 2);
});
test("WB-43: an inactive product does not block the rest of the order", async () => {
  const [ok, off] = [await product(), await product()];
  const a = await member();
  await put(a, ok, RED);
  await put(a, off, RED);
  await Product.updateOne({ _id: off._id }, { status: "inactive" });
  const cart = (await a.get("/api/cart")).body;
  assert.equal(cart.items.find((i) => i.productId === off.id).available, false);
  assert.equal(cart.summary.subtotal, 100);
  const o = await order(a, { cartSignature: cart.signature }).expect(200);
  assert.deepEqual(o.body.order.items.map((i) => i.id), [ok.id]);
  const named = await order(a, { items: [{ id: off.id, quantity: 1 }] }).expect(409);
  assert.ok(named.body.error.startsWith(off.name));
});
test("WB-47: cart line uses the photo of the chosen color", async () => {
  const p = await product({
    images: ["/images/product-chair.png", "/images/product-sofa.png"],
    colors: [{ name: "Kırmızı", hex: RED }, { name: "Gri", hex: GREY, image: "/images/product-sofa.png" }],
  });
  const r = await put(await member(), p, GREY);
  assert.equal(r.body.items[0].image, "/images/product-sofa.png");
});

/* ─── Sipariş ve ödeme ─── */
test("WB-32/13: order needs a complete delivery address", async () => {
  const a = await member();
  await put(a, await product(), RED);
  const text = await order(a, { address: "aaaaaaaaaa" }).expect(400);
  assert.equal(text.body.error, MSG.VAL005);
  const noPhone = await order(a, { address: { ...ADDRESS, phone: "" } }).expect(400);
  assert.deepEqual(noPhone.body.fields, ["phone"]);
  const digits = await a.post("/api/addresses").send({ ...ADDRESS, district: "99999" }).expect(400);
  assert.deepEqual(digits.body.fields, ["district"]);
});
const gatewayApp = (state) =>
  createApp(uri, {
    paymentClient: {
      checkoutForm: {
        initialize: (body, cb) =>
          cb(null, { status: "success", token: `t${++state.n}-${body.basketId}`, paymentPageUrl: "https://sandbox-api.iyzipay.com/x" }),
        retrieve: (body, cb) => {
          state.asked.push(body.token);
          cb(null, { status: "success", paymentStatus: state.result, paidPrice: state.price, paymentId: "p-" + body.token });
        },
      },
    },
  });
const withGateway = async (fn) => {
  process.env.APP_URL = "https://test.example";
  const state = { n: 0, result: "FAILURE", price: 0, asked: [] };
  const b = gatewayApp(state);
  try {
    await fn(b, state);
  } finally {
    await b.locals.sessionStore.close();
    delete process.env.APP_URL;
  }
};
test("WB-55: a failed payment can be retried or cancelled", () =>
  withGateway(async (b, state) => {
    const p = await product();
    const a = await member(b);
    const make = async () => (await order(a, { items: [{ id: p.id, quantity: 1 }] }).expect(200)).body.order;
    const o = await make();
    state.price = o.total;
    await a.post(`/api/orders/${o._id}/pay`).expect(409);
    assert.equal((await a.get("/api/orders/" + o._id)).body.paymentStatus, "failed");
    const again = await a.post(`/api/orders/${o._id}/retry`).expect(200);
    assert.ok(again.body.url);
    // Eski formdan geç gelen dönüş de siparişi bulur.
    state.result = "SUCCESS";
    await request(b).post("/api/payment/callback").type("form").send({ token: `t1-${o._id}` }).expect(302);
    assert.equal((await Order.findById(o._id)).status, "paid");
    await a.post(`/api/orders/${o._id}/retry`).expect(409);
    // İptal: para çekilmişse iptal edilmez, çekilmemişse edilir.
    const paid = await make();
    await a.post(`/api/orders/${paid._id}/cancel`).expect(409);
    assert.equal((await Order.findById(paid._id)).status, "paid");
    state.result = "FAILURE";
    const dropped = await make();
    await a.post(`/api/orders/${dropped._id}/cancel`).expect(200);
    // İptalden sonra ödeme gelirse yönetici uyarılır.
    state.result = "SUCCESS";
    await request(b).post("/api/payment/callback").type("form").send({ token: (await Order.findById(dropped._id)).paymentToken });
    assert.equal((await Order.findById(dropped._id)).status, "cancelled");
    assert.equal(await Notification.countDocuments({ type: "late_payment" }), 1);
  }));
test("WB-54: paid but out of stock is reported as such, every time it is asked", () =>
  withGateway(async (b, state) => {
    const p = await product({ stock: 1 });
    const a = await member(b);
    const o = (await order(a, { items: [{ id: p.id, quantity: 1 }] }).expect(200)).body.order;
    await Product.updateOne({ _id: p._id }, { stock: 0 });
    Object.assign(state, { result: "SUCCESS", price: o.total });
    for (let i = 0; i < 2; i++) {
      const r = await a.post(`/api/orders/${o._id}/pay`).expect(409);
      assert.equal(r.body.code, "stock_conflict");
      assert.equal(r.body.error, MSG.payConflict);
    }
  }));
const delivered = async (a, p, quantity = 1) => {
  const o = (await order(a, { items: [{ id: p.id, quantity }] }).expect(200)).body.order;
  await a.post(`/api/orders/${o._id}/pay`).expect(200);
  for (const status of ["preparing", "shipped", "delivered"])
    await manager.patch("/api/admin/orders/" + o._id).send({ status }).expect(200);
  return o;
};
test("WB-08/93: return can be requested by the member and put back in stock by staff", async () => {
  const p = await product({ stock: 5 });
  const [a, other] = [await member(), await member()];
  const o = await delivered(a, p, 2);
  await other.post(`/api/orders/${o._id}/return-request`).expect(404);
  await a.post(`/api/orders/${o._id}/return-request`).expect(200);
  await a.post(`/api/orders/${o._id}/return-request`).expect(409);
  const waiting = await manager.get("/api/admin/orders?returns=1").expect(200);
  assert.deepEqual(waiting.body.orders.map((x) => x._id), [o._id]);
  await manager.patch("/api/admin/orders/" + o._id).send({ status: "returned", restock: true }).expect(200);
  assert.equal((await Product.findById(p.id)).stock, 5);
  const second = await delivered(a, p, 1);
  await manager.patch("/api/admin/orders/" + second._id).send({ status: "returned" }).expect(200);
  assert.equal((await Product.findById(p.id)).stock, 4);
});
test("WB-08: return request closes 14 days after delivery", async () => {
  const a = await member();
  const o = await delivered(a, await product());
  await Order.updateOne({ _id: o._id }, { deliveredAt: new Date(Date.now() - 15 * 86400000) });
  await a.post(`/api/orders/${o._id}/return-request`).expect(409);
});
test("WB-89/97: awaiting shipment ignores the month; orders are searched and paged on the server", async () => {
  await Order.deleteMany({});
  await Order.insertMany(
    Array.from({ length: 30 }, (_, i) => ({
      items: [{ id: "x", name: i === 7 ? "Özel şezlong" : "Sandalye", quantity: 1, price: 1 }],
      total: 1,
      status: i < 4 ? "paid" : "delivered",
      address: i === 9 ? "Ayşe Yılmaz (05320000009), Moda" : "Başka biri",
    })),
  );
  await Order.collection.updateMany({ status: "paid" }, { $set: { createdAt: new Date("2026-01-15") } });
  assert.equal((await manager.get("/api/admin/dashboard").expect(200)).body.awaitingShipment, 4);
  const list = async (q) => (await manager.get("/api/admin/orders?" + q).expect(200)).body;
  const second = await list("page=2");
  assert.deepEqual([second.total, second.pages, second.orders.length], [30, 2, 5]);
  assert.equal((await list("status=paid")).total, 4);
  assert.equal((await list("q=" + encodeURIComponent("özel"))).total, 1);
  const found = await list("q=Ay%C5%9Fe");
  assert.equal(found.total, 1);
  assert.equal((await list("q=%23" + found.orders[0]._id.slice(-8).toUpperCase())).total, 1);
  assert.equal((await list("q=(")).total, 1);
  assert.equal((await manager.get("/api/admin")).body.orderCount, 30);
});

/* ─── Giriş, hesap ve güvenlik ─── */
test("WB-24: password change and reset end the other sessions", async () => {
  const a = await member();
  const b = request.agent(app);
  await b.post("/api/auth/login").send({ email: a.email, password: PASS }).expect(200);
  await a.post("/api/me/password").send({ currentPassword: PASS, newPassword: "YeniSifre123" }).expect(200);
  assert.equal((await a.get("/api/me")).body.email, a.email);
  assert.equal((await b.get("/api/me")).body, null);
  await b.get("/api/orders").expect(401);
  const link = (await request(app).post("/api/auth/forgot").send({ email: a.email })).body.devLink;
  const token = new URL(link).searchParams.get("reset");
  await request(app).post("/api/auth/reset").send({ token, password: "BaskaSifre123" }).expect(200);
  await a.get("/api/orders").expect(401);
});
test("WB-25: reset link never reaches a notification; missing mail service is said openly", async () => {
  const a = await member();
  const known = await request(app).post("/api/auth/forgot").send({ email: a.email }).expect(200);
  const unknown = await request(app).post("/api/auth/forgot").send({ email: "yok@test.dev" }).expect(200);
  assert.equal(known.body.message, unknown.body.message);
  assert.match(known.body.message, /gönderilemiyor/);
  const list = (await admin.get("/api/notifications").expect(200)).body.filter((n) => n.type === "password_reset");
  assert.ok(list.length);
  assert.doesNotMatch(JSON.stringify(list), /reset=|https?:/);
});
test("WB-26/33/95: password, e-mail and price rules", () => {
  assert.equal(passwordError("a".repeat(72)), null);
  assert.ok(passwordError("a".repeat(73)));
  assert.ok(passwordError("ş".repeat(37)));
  for (const bad of ["deneme@@.....com", "a@b", "a..b@test.dev", ".a@test.dev", "a@-b.com", "a b@test.dev"])
    assert.equal(validEmail(bad), false, bad);
  for (const ok of ["a@test.dev", "ad.soyad+1@alt.ornek.com.tr"]) assert.equal(validEmail(ok), true, ok);
  for (const [v, ok] of [[0.004, false], [0, false], [1.005, false], [0.01, true], [19.99, true], [24990, true]])
    assert.equal(validPrice(v), ok, String(v));
});
test("WB-28/31: only failed logins count; they are written to the audit log", async () => {
  const b = createApp(uri);
  try {
    const a = await member(b);
    const login = (password) => request(b).post("/api/auth/login").send({ email: a.email, password });
    for (let i = 0; i < 12; i++) await login(PASS).expect(200);
    for (let i = 0; i < 10; i++) await login("yanlis-sifre").expect(401);
    await login(PASS).expect(429);
    const u = await User.findOne({ email: a.email });
    assert.equal(await AuditLog.countDocuments({ eventType: "login_failed", targetId: u.id }), 10);
  } finally {
    await b.locals.sessionStore.close();
  }
});
test("WB-30/70: security headers and JSON 404 for unknown API paths", async () => {
  const r = await request(app).get("/api/unknown").expect(404);
  assert.equal(r.body.error, "Bulunamadı");
  assert.equal(r.headers["x-frame-options"], "DENY");
  assert.equal(r.headers["x-content-type-options"], "nosniff");
  assert.match(r.headers["content-security-policy"], /frame-ancestors 'none'/);
  assert.equal(r.headers["x-powered-by"], undefined);
});
test("WB-31/91: e-mail change is audited with the member's name", async () => {
  const a = await member();
  const next = `yeni${++no}@test.dev`;
  await a.patch("/api/me").send({ email: next, currentPassword: PASS }).expect(200);
  const log = (await admin.get("/api/admin/audit?eventType=email_change").expect(200)).body[0];
  assert.deepEqual([log.before.email, log.after.email], [a.email, next]);
  assert.match(log.targetLabel, /Üye/);
});
test("WB-73: analytics events carry neither member nor order", async () => {
  const p = await product();
  const a = await member();
  await a.post("/api/consent").send({ analytics: true }).expect(200);
  await put(a, p, RED);
  const o = (await order(a).expect(200)).body.order;
  await a.post(`/api/orders/${o._id}/pay`).expect(200);
  const events = await Event.collection.find({}).toArray();
  assert.ok(events.some((e) => e.eventType === "purchase"));
  assert.ok(events.every((e) => !("userId" in e) && !("orderId" in e) && !JSON.stringify(e).includes(o._id)));
  assert.equal((await Order.findById(o._id)).analyticsSid, undefined);
});

/* ─── Katalog ─── */
test("WB-06/12: colors of one product have distinct names; purple is not navy", () => {
  const names = (colors) => colorOptions({ colors }).map((c) => c.name);
  assert.deepEqual(names([{ hex: "#7d8461" }, { hex: "#627614" }]), ["Açık zeytin yeşili", "Koyu zeytin yeşili"]);
  assert.equal(new Set(names(["#7d8461", "#7a805c", "#627614"].map((hex) => ({ hex })))).size, 3);
  assert.deepEqual(names([{ hex: "#30244f", name: "Lacivert" }]), ["Koyu mor"]);
  assert.deepEqual(names([{ hex: "#283a5b", name: "Lacivert" }]), ["Lacivert"]);
});
test("WB-58/59: search matches every word and the material", async () => {
  const terra = { name: "Terra Örgü Sandalye", category: "Sandalyeler", model3dUrl: "builtin:chair" };
  for (const q of ["terra sandalye", "sandalye TERRA", "bambu", "orgu"]) assert.ok(matchesSearch(terra, q), q);
  assert.ok(!matchesSearch(terra, "terra masa"));
  const r = await request(app).get("/api/products?q=" + encodeURIComponent("ahşap masa")).expect(200);
  assert.ok(r.body.some((p) => p.name === "Olive Ahşap Bahçe Masası"));
});
test("WB-61: products of an inactive category cannot be seen or bought", async () => {
  const c = await Category.create({ name: "Geçici" });
  const p = await product({ category: c.name, categoryId: c._id });
  const a = await member();
  await put(a, p, RED);
  await manager.patch("/api/admin/categories/" + c.id).send({ isActive: false }).expect(200);
  assert.ok(!(await a.get("/api/products")).body.some((x) => x._id === p.id));
  assert.equal((await a.get("/api/products/" + p.id)).body.isActive, false);
  await a.get("/api/preview/" + p.id).expect(404);
  await a.post("/api/cart/items").send({ productId: p.id }).expect(409);
  await order(a).expect(409);
});
test("WB-96: a site image that does not exist is refused", async () => {
  const p = await product();
  const r = await manager.patch("/api/admin/products/" + p.id).send({ images: ["/images/yok.png"] }).expect(400);
  assert.equal(r.body.field, "images");
});

/* ─── Stüdyo ve yönetim ─── */
test("WB-99: a saved layout can be updated by its owner only", async () => {
  const p = await product();
  const [a, other] = [await member(), await member()];
  const body = { name: "Bahçem", productId: p.id, x: 0, y: 0, scale: 1, rotation: 0 };
  const d = (await a.post("/api/designs").send(body).expect(200)).body;
  await other.put("/api/designs/" + d._id).send(body).expect(404);
  const r = await a.put("/api/designs/" + d._id).send({ ...body, name: "Teras", rotation: 45 }).expect(200);
  assert.deepEqual([r.body._id, r.body.name, r.body.rotation], [d._id, "Teras", 45]);
  await a.put("/api/designs/" + d._id).send({ ...body, scale: 20 }).expect(400);
  assert.equal((await a.get("/api/designs")).body.length, 1);
});
test("WB-80: read marks of staff notifications are personal", async () => {
  const n = await Notification.create({ audience: "staff", type: "low_stock", message: "x" });
  const readBy = async (agent) => (await agent.get("/api/notifications")).body.find((x) => x._id === n.id).read;
  await manager.post(`/api/notifications/${n.id}/read`).expect(200);
  assert.deepEqual([await readBy(manager), await readBy(admin)], [true, false]);
  await admin.post("/api/notifications/read-all").expect(200);
  assert.ok((await admin.get("/api/notifications")).body.every((x) => x.read));
});
test("WB-82: editing the description never restores an old stock", async () => {
  const p = await product({ stock: 10 });
  await Product.updateOne({ _id: p._id }, { stock: 4 });
  const r = await manager.patch("/api/admin/products/" + p.id).send({ description: "Yeni" }).expect(200);
  assert.equal(r.body.stock, 4);
  const stale = await manager.patch("/api/admin/products/" + p.id).send({ stock: 12, expectedStock: 10 }).expect(409);
  assert.equal(stale.body.stock, 4);
  await manager.patch("/api/admin/products/" + p.id).send({ stock: 12, expectedStock: 4 }).expect(200);
});
test("WB-87: the rejected product field is named", async () => {
  const p = await product();
  for (const [body, field] of [[{ price: 0.004 }, "price"], [{ widthCm: -5 }, "widthCm"], [{ name: " " }, "name"]])
    assert.equal((await manager.patch("/api/admin/products/" + p.id).send(body).expect(400)).body.field, field);
});
test("WB-88: a stale settings form cannot overwrite another admin's change", async () => {
  const s = (await admin.get("/api/admin/settings")).body;
  const base = { commerce: { shippingFee: s.commerce.shippingFee } };
  await admin.put("/api/admin/settings").send({ commerce: { shippingFee: 77 }, base }).expect(200);
  const r = await admin.put("/api/admin/settings").send({ commerce: { shippingFee: 88 }, base }).expect(409);
  assert.deepEqual(r.body.fields, ["commerce.shippingFee"]);
  assert.equal(r.body.settings.commerce.shippingFee, 77);
  await admin.put("/api/admin/settings").send({ commerce: { pageSize: 9 }, base: { commerce: { pageSize: 8 } } }).expect(200);
  assert.equal((await admin.get("/api/admin/settings")).body.commerce.shippingFee, 77);
});
test("WB-90: category names are unique ignoring case; only empty categories are deleted", async () => {
  await manager.post("/api/admin/categories").send({ name: "MASALAR" }).expect(400);
  await manager.post("/api/admin/categories").send({ name: "şezlonglar" }).expect(400);
  const c = (await manager.post("/api/admin/categories").send({ name: "Işıklar" }).expect(200)).body;
  await manager.post("/api/admin/categories").send({ name: "IŞIKLAR" }).expect(400);
  await manager.patch("/api/admin/categories/" + c._id).send({ name: "masalar" }).expect(400);
  await manager.delete("/api/admin/categories/" + c._id).expect(200);
  await manager.delete("/api/admin/categories/" + chairs.id).expect(409);
});
