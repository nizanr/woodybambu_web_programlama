import { test } from "node:test";
import assert from "node:assert/strict";
import { checkoutRequest, buyerIp, iyzicoClient } from "../server/iyzico.js";

const order = { id: "o1", total: 3890, address: "Bağdat Cad. No 5 Kadıköy" };
const lines = [
  { id: "p1", name: "Bambu Sandalye", price: 1895.1, quantity: 2 },
  { id: "p2", name: "Sehpa", price: 0.1, quantity: 3 },
];

test("iyzico: price equals the sum of basket items to the kuruş", () => {
  const r = checkoutRequest({ order, lines, user: { id: "u1", name: "Nisa Ç", email: "n@x.dev" }, ip: "1.2.3.4", callbackUrl: "https://a/cb" });
  const sumK = r.basketItems.reduce((s, i) => s + Math.round(Number(i.price) * 100), 0);
  assert.equal(Math.round(Number(r.price) * 100), sumK);
  assert.equal(r.price, "3790.5");
  assert.equal(r.paidPrice, "3890");
  assert.equal(r.buyer.email, "n@x.dev");
  assert.equal(r.buyer.name, "Nisa");
  assert.equal(r.buyer.surname, "Ç");
});

test("iyzico: username-only demo accounts and odd names get valid buyer fields", () => {
  const r = checkoutRequest({ order, lines, user: { id: "u2", name: "  ", email: "admin" }, ip: "::ffff:10.0.0.7", callbackUrl: "https://a/cb" });
  assert.match(r.buyer.email, /^[^\s@]+@[^\s@]+\.[^\s@]+$/);
  assert.equal(r.buyer.name, "Müşteri");
  assert.equal(r.buyer.surname, "Test");
  assert.equal(r.buyer.ip, "10.0.0.7");
  assert.equal(r.shippingAddress.contactName, "Müşteri Test");
});

test("iyzico: loopback or missing IP falls back to a sandbox IP", () => {
  assert.equal(buyerIp(undefined), "85.34.78.112");
  assert.equal(buyerIp("::1"), "85.34.78.112");
});

test("iyzico: real SDK methods are wired (checkoutFormInitialize.create / checkoutForm.retrieve)", async () => {
  const { default: Iyzipay } = await import("iyzipay");
  const sdk = new Iyzipay({ apiKey: "k", secretKey: "s", uri: "https://sandbox-api.iyzipay.com" });
  assert.equal(typeof sdk.checkoutFormInitialize.create, "function");
  assert.equal(typeof sdk.checkoutForm.retrieve, "function");
  const calls = [];
  const c = iyzicoClient({
    checkoutFormInitialize: { create: (b, cb) => (calls.push("create"), cb(null, { status: "success" })) },
    checkoutForm: { retrieve: (b, cb) => (calls.push("retrieve"), cb(null, { status: "success" })) },
  });
  c.checkoutForm.initialize({}, () => {});
  c.checkoutForm.retrieve({}, () => {});
  assert.deepEqual(calls, ["create", "retrieve"]);
});
