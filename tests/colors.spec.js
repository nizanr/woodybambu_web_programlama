// Renk seçenekleri: Pantone adı ve seçilen rengin görseli.
import { test, expect } from "@playwright/test";
const BASE = process.env.APP_BASE_URL || "http://127.0.0.1:3000";

test("first color option is drawn in its own color and Pantone names are shown", async ({ page }) => {
  await page.request.post(BASE + "/api/consent", { data: { analytics: false } });
  const list = await (await page.request.get(BASE + "/api/products")).json();
  const terra = list.find((p) => p.name.includes("Terra"));
  // Ürün verisi değiştirilmeden, yalnızca bu sayfada ilk renk kırmızı yapılır.
  const colorOptions = [
    { name: "Kırmızı", hex: "#b3302d", pantone: "18-1550 TCX", pantoneName: "Aurora Red" },
    { name: "Karamel", hex: "#ae8358", pantone: "17-1045 TCX", pantoneName: "Apple Cinnamon" },
  ];
  await page.route("**/api/products*", async (r) => {
    const res = await r.fetch();
    const body = await res.json();
    if (!Array.isArray(body)) return r.fulfill({ response: res });
    await r.fulfill({ response: res, json: body.map((p) => (p._id === terra._id ? { ...p, colorOptions } : p)) });
  });
  await page.goto(BASE);
  const card = page.locator(".product", { hasText: "Terra" });
  const img = card.locator(".product-image img");
  // Hiçbir renge basılmadan: seçili görünen ilk renk çizilir, kapak değil.
  await expect(img).toHaveAttribute("src", /^data:image/);
  await expect(card.locator(".swatch-name")).toContainText("Pantone Aurora Red");
  const red = await img.getAttribute("src");
  await card.getByRole("button", { name: /^Karamel/ }).click();
  await expect(img).toHaveAttribute("src", "/images/product-chair.png");
  await expect(card.locator(".swatch-name")).toContainText("Pantone Apple Cinnamon");
  await card.getByRole("button", { name: /^Kırmızı/ }).click();
  await expect(img).toHaveAttribute("src", red);
  await card.getByRole("button", { name: "Terra Örgü Sandalye detayları" }).click();
  await expect(page.locator(".gallery-main img")).toHaveAttribute("src", red);
  await expect(page.locator(".swatches.large .swatch-name")).toContainText("Pantone Aurora Red (18-1550 TCX)");
});
