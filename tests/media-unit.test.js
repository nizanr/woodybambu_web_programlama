// Dosya deposu ve fotoğraftan 3D istemcisi: veritabanı gerektirmeyen birim testleri.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const dir = await fs.mkdtemp(path.join(os.tmpdir(), "wb-uploads-"));
process.env.UPLOAD_DIR = dir;
const { sniffFile, saveFile, readLocal, storageMode, UPLOAD_PATH } = await import("../server/storage.js");
const { submitJob, jobStatus, fetchResult } = await import("../server/model3d.js");

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBPVP8 ")]);
const glb = () => {
  const b = Buffer.alloc(20);
  b.write("glTF", 0, "ascii");
  b.writeUInt32LE(2, 4);
  b.writeUInt32LE(20, 8);
  return b;
};
after(() => fs.rm(dir, { recursive: true, force: true }));

test("sniffFile trusts content, not the declared type", () => {
  assert.equal(sniffFile(PNG), "image/png");
  assert.equal(sniffFile(JPG), "image/jpeg");
  assert.equal(sniffFile(WEBP), "image/webp");
  assert.equal(sniffFile(glb()), "model/gltf-binary");
  assert.equal(sniffFile(Buffer.from("<svg onload=alert(1)>")), null);
  assert.equal(sniffFile(Buffer.alloc(0)), null);
});

test("local storage: saves outside MongoDB and returns a /uploads path", async () => {
  delete process.env.CLOUDINARY_URL;
  assert.equal(storageMode(), "local");
  const url = await saveFile(PNG, "image/png");
  assert.match(url, UPLOAD_PATH);
  assert.ok(url.endsWith(".png"));
  assert.deepEqual(await readLocal(url), PNG);
  assert.equal(await readLocal("/uploads/../../etc/passwd"), null);
  const m = await saveFile(glb(), "model/gltf-binary");
  assert.ok(m.endsWith(".glb"));
});

test("production without CLOUDINARY_URL refuses uploads (Render disk is not persistent)", async () => {
  const env = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    assert.equal(storageMode(), null);
    await assert.rejects(saveFile(PNG, "image/png"), /CLOUDINARY_URL/);
  } finally {
    process.env.NODE_ENV = env;
  }
});

test("cloudinary: signed upload, GLB keeps its extension", async () => {
  process.env.CLOUDINARY_URL = "cloudinary://key123:secret456@demo-cloud";
  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, opts) => {
    calls.push({ url, form: Object.fromEntries([...opts.body.entries()].filter(([k]) => k !== "file")) });
    const f = calls.at(-1).form;
    return Response.json({ secure_url: `https://res.cloudinary.com/demo-cloud/raw/upload/v1/${f.folder}/${f.public_id}` });
  };
  try {
    const url = await saveFile(glb(), "model/gltf-binary");
    assert.equal(calls[0].url, "https://api.cloudinary.com/v1_1/demo-cloud/raw/upload");
    assert.ok(url.endsWith(".glb"));
    const { form } = calls[0];
    assert.equal(form.api_key, "key123");
    const crypto = await import("node:crypto");
    const expected = crypto
      .createHash("sha1")
      .update(`folder=${form.folder}&public_id=${form.public_id}&timestamp=${form.timestamp}secret456`)
      .digest("hex");
    assert.equal(form.signature, expected);
    await saveFile(JPG, "image/jpeg");
    assert.equal(calls[1].url, "https://api.cloudinary.com/v1_1/demo-cloud/image/upload");
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.CLOUDINARY_URL;
  }
});

test("fal.ai client: submit, status and result; foreign URLs are refused", async () => {
  process.env.FAL_KEY = "test-key";
  const realFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, opts = {}) => {
    seen.push({ url, auth: opts.headers?.Authorization, body: opts.body && JSON.parse(opts.body) });
    if (url === "https://queue.fal.run/tripo3d/tripo/v2.5/image-to-3d")
      return Response.json({
        request_id: "r1",
        status_url: "https://queue.fal.run/tripo3d/tripo/requests/r1/status",
        response_url: "https://queue.fal.run/tripo3d/tripo/requests/r1",
      });
    if (url.endsWith("/status")) return Response.json({ status: "COMPLETED" });
    if (url === "https://queue.fal.run/tripo3d/tripo/requests/r1")
      return Response.json({ model_mesh: { url: "https://v3.fal.media/files/x/model.glb" } });
    if (url === "https://v3.fal.media/files/x/model.glb") return new Response(glb());
    return new Response("nope", { status: 404 });
  };
  try {
    const job = await submitJob("https://example.com/chair.jpg");
    assert.equal(job.requestId, "r1");
    assert.equal(seen[0].auth, "Key test-key");
    assert.equal(seen[0].body.image_url, "https://example.com/chair.jpg");
    assert.equal(await jobStatus(job.statusUrl), "done");
    const { buf } = await fetchResult(job.responseUrl);
    assert.equal(sniffFile(buf), "model/gltf-binary");
    await assert.rejects(jobStatus("https://evil.example/status"), /Geçersiz/);
    await assert.rejects(fetchResult("http://169.254.169.254/latest"), /Geçersiz/);
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.FAL_KEY;
  }
});
