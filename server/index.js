import { connectDB } from "./db.js";
import { createApp, migrate, seed } from "./app.js";
import express from "express";
import { bootstrapAdmin } from "./bootstrap-admin.js";
import { seedDemoStaff } from "./demo-staff.js";
const uri = await connectDB();
await migrate();
await seed();
await bootstrapAdmin({
  email: process.env.ADMIN_EMAIL,
  password: process.env.ADMIN_PASSWORD,
});
await seedDemoStaff();
const app = createApp(uri);
if (process.env.NODE_ENV === "production") {
  app.use(express.static("dist"));
  // Uygulamanın tek adresi "/"dir (sayfalar ?sayfa= ile açılır). Diğer adresler
  // 404 döner: dosyalarda düz metin, sayfalarda sitenin "bulunamadı" ekranı.
  app.get("/{*path}", (req, res) => {
    if (/\.\w+$/.test(req.path)) return res.status(404).type("text").send("Bulunamadı");
    res.status(404).sendFile(process.cwd() + "/dist/index.html");
  });
} else {
  const { createServer } = await import("vite");
  const vite = await createServer({
    server: { middlewareMode: true },
    appType: "spa",
  });
  app.use(vite.middlewares);
}
app.listen(process.env.PORT || 3000, "0.0.0.0", (error) => {
  if (error) throw error;
  console.log("Woody Bambu hazır, port " + (process.env.PORT || 3000));
});
