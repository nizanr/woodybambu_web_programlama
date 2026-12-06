// Ürün fotoğrafları (çoklu galeri), dosya yükleme ve fotoğraftan 3D üretim API'si.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import { testUri, stopMemory } from "./helpers/mongo.js";

const dir = await fs.mkdtemp(path.join(os.tmpdir(), "wb-media-"));
process.env.UPLOAD_DIR = dir;
delete process.env.CLOUDINARY_URL;
const { createApp, seed, migrate } = await import("../server/app.js");
const { User, Product, Category, ModelJob, AuditLog } = await import("../server/db.js");

let app, manager, member, chairs;
const PASS = "TestPass123!";
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const glb = () => {
  const b = Buffer.alloc(20);
  b.write("glTF", 0, "ascii");
  b.writeUInt32LE(2, 4);
  b.writeUInt32LE(20, 8);
  return b;
};
const product = (extra) => ({ name: "Galeri " + Math.random(), categoryId: chairs.id, price: 10, stock: 1, ...extra });

before(async () => {
  const uri = await testUri("woody_media_test");
  await mongoose.connect(uri);
  await seed();
  await migrate();
  app = createApp(uri);
  chairs = await Category.findOne({ name: "Sandalyeler" });
  [manager, member] = [request.agent(app), request.agent(app)];
  for (const [email, role, agent] of [
    ["m@test.dev", "manager", manager],
    ["u@test.dev", "customer", member],
  ]) {
    await User.create({ name: role, email, password: await bcrypt.hash(PASS, 4), role });
    await agent.post("/api/auth/login").send({ email, password: PASS }).expect(200);
  }
});
after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  await app.locals.sessionStore.close();
  await stopMemory();
  await fs.rm(dir, { recursive: true, force: true });
});

test("staff upload photos and GLB files; files go to storage, not MongoDB", async () => {
  const cfg = await manager.get("/api/admin/media/config").expect(200);
  assert.equal(cfg.body.storage, "local");
  const r = await manager.post("/api/admin/uploads").set("Content-Type", "image/png").send(PNG).expect(200);
  assert.match(r.body.url, /^\/uploads\/[a-f0-9]+\.png$/);
  const served = await request(app).get(r.body.url).expect(200);
  assert.equal(served.headers["x-content-type-options"], "nosniff");
  const m = await manager.post("/api/admin/uploads").set("Content-Type", "model/gltf-binary").send(glb()).expect(200);
  assert.ok(m.body.url.endsWith(".glb"));
  // İçerik türü içerikten anlaşılır; SVG/HTML reddedilir.
  await manager.post("/api/admin/uploads").set("Content-Type", "image/png").send(Buffer.from("<svg/>")).expect(415);
  await member.post("/api/admin/uploads").set("Content-Type", "image/png").send(PNG).expect(403);
  assert.ok(await AuditLog.exists({ eventType: "file_upload" }));
});

test("product keeps several photos in order; the first is the cover", async () => {
  const up = await manager.post("/api/admin/uploads").set("Content-Type", "image/png").send(PNG).expect(200);
  const images = [up.body.url, "/images/product-chair.png", "https://cdn.example.com/side.jpg"];
  const r = await manager.post("/api/admin/products").send(product({ images, model3dUrl: "/uploads/abc123.glb" })).expect(200);
  assert.deepEqual(r.body.images, images);
  assert.equal(r.body.image, images[0]);
  // Sıralama değişince kapak da değişir.
  const re = await manager
    .patch("/api/admin/products/" + r.body._id)
    .send({ images: [images[2], images[0]] })
    .expect(200);
  assert.equal(re.body.image, images[2]);
  // Eski istemci yalnızca image gönderirse kapak değişir, diğerleri korunur.
  const old = await manager.patch("/api/admin/products/" + r.body._id).send({ image: "/images/product-sofa.png" }).expect(200);
  assert.deepEqual(old.body.images, ["/images/product-sofa.png", images[0]]);
  // Sınırlar: en az 1, en fazla 8, tekrar yok, geçersiz adres yok.
  await manager.post("/api/admin/products").send(product({ images: [] })).expect(400);
  await manager.post("/api/admin/products").send(product({ images: Array.from({ length: 9 }, (_, i) => `https://x.dev/${i}.jpg`) })).expect(400);
  await manager.post("/api/admin/products").send(product({ images: [images[1], images[1]] })).expect(400);
  await manager.post("/api/admin/products").send(product({ images: ["javascript:alert(1)"] })).expect(400);
  await manager.post("/api/admin/products").send(product({ images: ["/uploads/abc.glb"] })).expect(400);
  // Yalnızca image gönderen eski istemci için galeri tek fotoğraftır.
  const single = await manager.post("/api/admin/products").send(product({ image: "/images/product-table.png" })).expect(200);
  assert.deepEqual(single.body.images, ["/images/product-table.png"]);
});

test("photo-to-3D: queued at fal.ai, GLB copied to storage, daily cap", async () => {
  await manager.post("/api/admin/model3d/jobs").send({ imageUrl: "/images/product-chair.png" }).expect(503);
  process.env.FAL_KEY = "test-key";
  const realFetch = globalThis.fetch;
  let state = "IN_QUEUE";
  let submitted;
  globalThis.fetch = async (url, opts = {}) => {
    url = String(url);
    if (url === "https://queue.fal.run/tripo3d/tripo/v2.5/image-to-3d") {
      submitted = JSON.parse(opts.body);
      return Response.json({
        request_id: "r1",
        status_url: "https://queue.fal.run/tripo3d/tripo/requests/r1/status",
        response_url: "https://queue.fal.run/tripo3d/tripo/requests/r1",
      });
    }
    if (url.endsWith("/r1/status")) return Response.json({ status: state });
    if (url.endsWith("/r1")) return Response.json({ model_mesh: { url: "https://v3.fal.media/m.glb" }, rendered_image: { url: "https://v3.fal.media/p.webp" } });
    if (url === "https://v3.fal.media/m.glb") return new Response(glb());
    return realFetch(url, opts);
  };
  try {
    await member.post("/api/admin/model3d/jobs").send({ imageUrl: "/images/product-chair.png" }).expect(403);
    const up = await manager.post("/api/admin/uploads").set("Content-Type", "image/png").send(PNG).expect(200);
    const j = await manager.post("/api/admin/model3d/jobs").send({ imageUrl: up.body.url }).expect(200);
    // Yerel dosya fal.ai'ye data: adresi olarak gider.
    assert.match(submitted.image_url, /^data:image\/png;base64,/);
    assert.equal((await manager.get("/api/admin/model3d/jobs/" + j.body._id).expect(200)).body.status, "queued");
    state = "COMPLETED";
    const done = await manager.get("/api/admin/model3d/jobs/" + j.body._id).expect(200);
    assert.equal(done.body.status, "done");
    assert.match(done.body.resultUrl, /^\/uploads\/[a-f0-9]+\.glb$/);
    await request(app).get(done.body.resultUrl).expect(200);
    // Ürün bu modelle kaydedilebilir.
    await manager.post("/api/admin/products").send(product({ image: up.body.url, model3dUrl: done.body.resultUrl })).expect(200);
    await manager.post("/api/admin/model3d/jobs").send({ imageUrl: "file:///etc/passwd" }).expect(400);
    // Günlük üretim sınırı maliyeti korur.
    await ModelJob.insertMany(Array.from({ length: 20 }, () => ({ status: "done" })));
    await manager.post("/api/admin/model3d/jobs").send({ imageUrl: up.body.url }).expect(429);
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.FAL_KEY;
  }
});
