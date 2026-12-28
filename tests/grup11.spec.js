// Grup 11 test raporundaki (WB-xx) arayüz bulgularının gerileme testleri.
import { test, expect } from "@playwright/test";
const BASE = process.env.APP_BASE_URL || "http://127.0.0.1:3000";
const PASS = "BrowserPass123!";
let no = 0;
const newMail = () => `g11-${Date.now()}-${++no}@test.example`;
const register = async (page, email = newMail()) => {
  const r = await page.request.post(BASE + "/api/auth/register", {
    data: { name: "Deneme Üye", email, password: PASS, kvkk: true },
  });
  expect(r.ok()).toBeTruthy();
  return email;
};
const products = async (page) => (await page.request.get(BASE + "/api/products")).json();
const byName = async (page, part) => (await products(page)).find((p) => p.name.includes(part));
const add = async (page, part, quantity = 1) => {
  const p = await byName(page, part);
  const r = await page.request.post(BASE + "/api/cart/items", {
    data: { productId: p._id, quantity, color: p.colorOptions[0].hex },
  });
  expect(r.ok()).toBeTruthy();
};
const open = async (page, path = "/") => {
  await page.goto(BASE + path);
  await expect(page.locator(".product").first()).toBeVisible();
};
const openCart = async (page) => {
  await expect(page.locator(".account")).toContainText("Deneme");
  await page.locator(".cart-btn").click();
};
test.beforeEach(async ({ page }) => {
  await page.request.post(BASE + "/api/consent", { data: { analytics: false } });
});

test("WB-01: total is marked as stale, then refreshed after quantity changes", async ({ page }) => {
  await register(page);
  await add(page, "Terra");
  await open(page);
  await openCart(page);
  const total = page.locator(".summary dd.total");
  await expect(total).toHaveText("₺3.790");
  await page.route("**/api/cart/items/**", async (r) => {
    await new Promise((ok) => setTimeout(ok, 400));
    await r.continue();
  });
  const plus = page.getByRole("button", { name: /adedini artır/ });
  await plus.click();
  await plus.click();
  await expect(total).toHaveText("hesaplanıyor…");
  await expect(page.getByRole("button", { name: "Toplam hesaplanıyor…" })).toBeDisabled();
  await expect(total).toHaveText("₺10.470");
  await page.getByRole("button", { name: /adedini azalt/ }).click();
  await expect(total).toHaveText("₺7.280");
});
test("WB-39/27/37: guest's product is added after login; login error stays in the form", async ({ page }) => {
  const email = await register(page);
  await page.request.post(BASE + "/api/logout");
  await open(page);
  await page.getByRole("button", { name: "Terra Örgü Sandalye sepete ekle" }).click();
  await page.getByLabel("E-posta").fill(email);
  await page.getByLabel("Şifre", { exact: true }).fill("yanlis-sifre");
  await page.getByRole("button", { name: "Giriş yap", exact: true }).last().click();
  await expect(page.locator("#auth-error")).toHaveText("E-posta veya şifre hatalı");
  await expect(page.getByLabel("E-posta")).toHaveAttribute("aria-invalid", "true");
  await page.getByRole("button", { name: /Üye ol/ }).click();
  await expect(page.getByLabel("Şifre", { exact: true })).toHaveValue("");
  await page.getByRole("button", { name: /Giriş yap/ }).last().click();
  await page.getByLabel("E-posta").fill(email);
  await page.getByLabel("Şifre", { exact: true }).fill(PASS);
  await page.getByRole("button", { name: "Giriş yap", exact: true }).last().click();
  await expect(page.locator(".cart-btn span")).toHaveText("1");
});
test("WB-48/50: cart load failure is not shown as an empty cart", async ({ page }) => {
  await register(page);
  await add(page, "Terra");
  await open(page);
  await expect(page.locator(".cart-btn span")).toHaveText("1");
  await page.route("**/api/cart", (r) => r.abort());
  await openCart(page);
  await expect(page.getByText(/Sepetiniz yüklenemedi. Bağlantı kurulamadı/)).toBeVisible();
  await page.unroute("**/api/cart");
  await page.getByRole("button", { name: "Tekrar dene" }).click();
  await expect(page.locator(".cart-item")).toHaveCount(1);
});
test("WB-49: double click adds one item", async ({ page }) => {
  await register(page);
  await open(page);
  await expect(page.locator(".account")).toContainText("Deneme");
  await page.getByRole("button", { name: "Terra Örgü Sandalye sepete ekle" }).dblclick();
  await expect(page.getByText("Ürün sepetinize eklendi")).toBeVisible();
  await expect(page.locator(".cart-btn span")).toHaveText("1");
});
test("WB-34: expired session opens login instead of pretending", async ({ page, context }) => {
  await register(page);
  await open(page);
  await expect(page.locator(".account")).toContainText("Deneme");
  await context.clearCookies();
  await page.locator(".cart-btn").click();
  await expect(page.getByText("Oturumunuz sona erdi. Devam etmek için yeniden giriş yapın.")).toBeVisible();
  await expect(page.locator(".account")).toContainText("Giriş yap");
});
test("WB-56/57: payment return without a session asks for login, then shows the result", async ({ page }) => {
  const email = await register(page);
  const p = await byName(page, "Terra");
  const address = { fullName: "Deneme Üye", phone: "05321234567", city: "İzmir", district: "Bornova", line: "Örnek sokak No: 1" };
  const r = await page.request.post(BASE + "/api/orders", {
    data: { items: [{ id: p._id, quantity: 1 }], address, acceptTerms: true },
  });
  const { order } = await r.json();
  await page.request.post(BASE + "/api/logout");
  await open(page, "/?payment=" + order._id);
  await expect(page.getByText(/Ödemenizin sonucunu görmek için/)).toBeVisible();
  expect(page.url()).not.toContain("payment");
  await page.getByLabel("E-posta").fill(email);
  await page.getByLabel("Şifre", { exact: true }).fill(PASS);
  await page.getByRole("button", { name: "Giriş yap", exact: true }).last().click();
  await expect(page.getByRole("heading", { name: "Ödemeniz alındı" })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Siparişlerim" }).click();
  await expect(page.locator(".order-address")).toContainText("Örnek sokak No: 1, Bornova/İzmir");
  await expect(page.locator(".order-address")).toContainText("05321234567");
});
test("WB-60/68: filters live in the URL; logo leaves the info page address", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Masalar", exact: true }).click();
  await page.locator("#search").fill("ahşap masa");
  await expect(page).toHaveURL(/kategori=Masalar&ara=/);
  await page.reload();
  await expect(page.locator(".product h3")).toHaveText(["Olive Ahşap Bahçe Masası"]);
  await expect(page.getByRole("button", { name: "Masalar", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("link", { name: "İletişim" }).click();
  await expect(page).toHaveURL(/sayfa=iletisim/);
  await expect(page.locator("main h1")).toBeFocused();
  await page.locator(".navbar .brand").click();
  await expect(page).not.toHaveURL(/sayfa=/);
  await expect(page.locator(".product")).toHaveCount(1);
});
test("WB-67/38: back button and overlay close the product window, text selection does not", async ({ page }) => {
  await open(page);
  await page.locator(".product .image-open").first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const box = await dialog.getByRole("heading").first().boundingBox();
  await page.mouse.move(box.x + 20, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(5, 5);
  await page.mouse.up();
  await expect(dialog).toBeVisible();
  await page.goBack();
  await expect(dialog).toBeHidden();
  await expect(page.locator(".product").first()).toBeVisible();
  await page.locator(".product .image-open").first().click();
  await page.mouse.click(5, 300);
  await expect(dialog).toBeHidden();
});
test("WB-64: catalog opens even if the consent request fails", async ({ page }) => {
  await page.route("**/api/consent", (r) => r.fulfill({ status: 500, body: "{}" }));
  await open(page);
  await expect(page.locator(".error-banner")).toHaveCount(0);
});
test("WB-65: studio opens by itself once products arrive", async ({ page }) => {
  await page.route("**/api/products", async (r) => {
    await new Promise((ok) => setTimeout(ok, 4000));
    await r.continue();
  });
  await page.goto(BASE);
  await page.getByRole("button", { name: "◈ Bahçemde dene" }).click();
  await expect(page.getByText(/Ürünler yükleniyor, stüdyo/)).toBeVisible();
  await expect(page.locator(".studio canvas")).toBeVisible();
});
test("WB-66: no 3D links when preview is switched off", async ({ page }) => {
  await page.route("**/api/settings/public", async (r) => {
    const res = await r.fetch();
    const s = await res.json();
    s.preview.enabled = false;
    await r.fulfill({ response: res, json: s });
  });
  await open(page);
  await expect(page.getByRole("button", { name: /Bahçeni Tasarla|Bahçemde dene|tasarım stüdyosu|tasarlamaya|Bahçede Gör/ })).toHaveCount(0);
});
test("WB-70: unknown page address shows not found", async ({ page }) => {
  await page.goto(BASE + "/?sayfa=yok");
  await expect(page.getByRole("heading", { name: "Bu sayfa bulunamadı." })).toBeVisible();
});
test("WB-18: gallery keeps its area when the image fails", async ({ page }) => {
  await page.route("**/images/product-*", (r) => r.abort());
  await open(page);
  await page.locator(".product .image-open").first().click();
  const failed = page.locator(".gallery .detail-image.img-failed");
  await expect(failed).toContainText("Görsel yüklenemedi");
  expect((await failed.boundingBox()).height).toBeGreaterThan(200);
});
test("WB-03/17/74: phone layout: close button reachable, touch targets and text size", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const small = await page.evaluate(() =>
    [".benefits small", ".product-meta small", ".footer-bottom", ".stock-label"].map((s) =>
      parseFloat(getComputedStyle(document.querySelector(s)).fontSize),
    ),
  );
  expect(Math.min(...small)).toBeGreaterThanOrEqual(12);
  const swatch = await page.locator(".product .swatch").first().boundingBox();
  expect(Math.min(swatch.width, swatch.height)).toBeGreaterThanOrEqual(24);
  await page.locator(".product .image-open").first().click();
  await page.waitForTimeout(500);
  const hit = await page.evaluate(() => {
    const r = document.querySelector(".modal .close").getBoundingClientRect();
    return Boolean(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2).closest(".close"));
  });
  expect(hit).toBe(true);
  const w = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  expect(w[0]).toBeLessThanOrEqual(w[1]);
});
test("WB-10/14/98/99: layout survives login, is updated in place and drops the old photo", async ({ page }) => {
  page.on("dialog", (d) => d.accept());
  await open(page);
  await page.locator(".product").first().hover();
  await page.locator(".product").first().getByRole("button", { name: "Bahçede Gör" }).click();
  await page.getByLabel("Sahneye eklenecek ürün").selectOption({ index: 2 });
  await page.getByRole("button", { name: "+ Sahneye ekle" }).click();
  await expect(page.getByText("Sahnedeki ürünler (2)")).toBeVisible();
  await page.locator(".studio input[type=range]").nth(1).fill("45");
  await page.getByRole("button", { name: /kaydetmek için giriş yap/ }).click();
  await page.getByRole("button", { name: "Kapat", exact: true }).click();
  await expect(page.getByText("Sahnedeki ürünler (2)")).toBeVisible();
  await expect(page.getByText("Döndürme · 45°")).toBeVisible();
  await page.getByRole("button", { name: /kaydetmek için giriş yap/ }).click();
  await page.getByRole("button", { name: /Üye ol/ }).click();
  await page.getByLabel("Ad soyad").fill("Deneme Üye");
  await page.getByLabel("E-posta").fill(newMail());
  await page.getByLabel("Şifre", { exact: true }).fill(PASS);
  await page.getByLabel(/KVKK/).check();
  await page.getByRole("button", { name: "Hesap oluştur" }).click();
  await expect(page.getByText("Sahnedeki ürünler (2)")).toBeVisible();
  await page.getByRole("button", { name: "Yerleşimi kaydet", exact: true }).click();
  await expect(page.locator(".saved-row")).toHaveCount(1);
  await page.getByLabel("Tasarım adı").fill("Teras");
  await page.getByRole("button", { name: "Değişiklikleri kaydet" }).click();
  await expect(page.locator(".saved-row")).toHaveCount(1);
  await expect(page.locator(".saved")).toContainText("Teras");
  await page.locator(".studio input[type=file]").setInputFiles("public/images/product-chair.png");
  await expect(page.locator(".scene-bg")).toHaveAttribute("src", /blob:/);
  await page.locator(".saved").click();
  await expect(page.locator(".scene-bg")).toHaveAttribute("src", /studio-garden/);
  await page.getByRole("button", { name: "Teras yerleşimini sil" }).click();
  await expect(page.locator(".saved-row")).toHaveCount(0);
});
test("WB-19/20/22: balcony set contents, stale notice and shared preview requests", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: /Geniş teras/ }).click();
  const set = page.locator(".balcony-option").filter({ hasText: "Masa ve 6 sandalye" });
  await set.getByRole("button", { name: "Takımın içindekiler" }).click();
  await expect(set.locator(".balcony-set li")).toHaveCount(3);
  await expect(set.locator(".balcony-set")).toContainText("6 × ₺3.490 = ₺20.940");
  let asked = 0;
  page.on("request", (r) => r.url().includes("/api/preview/") && asked++);
  await set.getByRole("button", { name: "Takımı 3D gör" }).click();
  await expect(page.getByText(/Model yükleme süresi/)).toBeVisible();
  expect(asked).toBe(2);
  await page.getByRole("button", { name: "Kapat", exact: true }).click();
  await page.getByLabel(/^En \(/).fill("200");
  await expect(page.getByText(/Ölçüyü değiştirdiniz/)).toBeVisible();
  await expect(set.getByRole("button", { name: "Takımı 3D gör" })).toBeDisabled();
});
