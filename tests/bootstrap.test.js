import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import { User } from "../server/db.js";
import { bootstrapAdmin } from "../server/bootstrap-admin.js";
import { seedDemoStaff, demoPasswordBlocked } from "../server/demo-staff.js";
import { testUri, stopMemory } from "./helpers/mongo.js";
before(async () => {
  await mongoose.connect(await testUri("bahceni_bootstrap_test"));
});
after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  await stopMemory();
});
test("missing optional bootstrap does not create an account", async () => {
  await bootstrapAdmin();
  assert.equal(await User.countDocuments(), 0);
});
test("invalid bootstrap password is rejected", async () => {
  await assert.rejects(
    bootstrapAdmin({ email: "owner@test.example", password: "short" }),
  );
  assert.equal(await User.countDocuments(), 0);
});
test("'admin' username still requires a 12+ character password", async () => {
  for (const password of ["1", "admin", "12345678901"])
    await assert.rejects(bootstrapAdmin({ email: "admin", password }));
  assert.equal(await User.countDocuments(), 0);
});
test("existing customer cannot be promoted by bootstrap", async () => {
  await User.create({
    name: "Customer",
    email: "customer@test.example",
    password: "existing-hash",
    role: "customer",
  });
  await assert.rejects(
    bootstrapAdmin({
      email: "customer@test.example",
      password: "ExamplePass123!",
    }),
  );
  assert.equal(
    (await User.findOne({ email: "customer@test.example" })).role,
    "customer",
  );
});
test("first admin gets hashed password and admin role", async () => {
  await bootstrapAdmin({
    email: "OWNER@test.example",
    password: "ExamplePass123!",
  });
  const u = await User.findOne({ email: "owner@test.example" });
  assert.equal(u.role, "admin");
  assert.notEqual(u.password, "ExamplePass123!");
  assert.ok(await bcrypt.compare("ExamplePass123!", u.password));
});
test("restart never resets existing admin password", async () => {
  const before = await User.findOne({ email: "owner@test.example" });
  await bootstrapAdmin({
    email: "owner@test.example",
    password: "DifferentPass123!",
  });
  assert.equal((await User.findById(before.id)).password, before.password);
});
test("bootstrap cannot create a second admin", async () => {
  await assert.rejects(
    bootstrapAdmin({
      email: "other@test.example",
      password: "ExamplePass123!",
    }),
  );
  assert.equal(await User.countDocuments({ role: "admin" }), 1);
});

test("demo staff accounts: admin and woodybambu with their own roles", async () => {
  await User.deleteMany({});
  await seedDemoStaff({});
  const a = await User.findOne({ email: "admin" });
  const m = await User.findOne({ email: "woodybambu" });
  assert.equal(a.role, "admin");
  assert.equal(m.role, "manager");
  assert.ok(await bcrypt.compare("0", a.password));
  assert.ok(await bcrypt.compare("0", m.password));
});
test("demo staff seeding never overwrites and can be turned off", async () => {
  const before = await User.findOne({ email: "woodybambu" });
  await seedDemoStaff({});
  assert.equal((await User.findOne({ email: "woodybambu" })).password, before.password);
  await User.deleteMany({});
  await seedDemoStaff({ DEMO_STAFF: "off" });
  assert.equal(await User.countDocuments(), 0);
});
test("production: no '0' password; strong password required and replaces a leftover '0'", async () => {
  const strong = "GucluDemoSifre1";
  await User.deleteMany({});
  for (const DEMO_STAFF_PASSWORD of [undefined, "0", "kisa"])
    await seedDemoStaff({ NODE_ENV: "production", DEMO_STAFF_PASSWORD });
  assert.equal(await User.countDocuments(), 0);
  await seedDemoStaff({});
  // Şifresi değiştirilmiş hesaba dokunulmaz.
  await User.updateOne({ email: "admin" }, { password: await bcrypt.hash("KendiSifrem123", 4) });
  await seedDemoStaff({ NODE_ENV: "production", DEMO_STAFF_PASSWORD: strong });
  const a = await User.findOne({ email: "admin" });
  const m = await User.findOne({ email: "woodybambu" });
  assert.ok(await bcrypt.compare("KendiSifrem123", a.password));
  assert.ok(await bcrypt.compare(strong, m.password));
  assert.equal(m.sessionVersion, 1);
  assert.equal(demoPasswordBlocked("0", { NODE_ENV: "production" }), true);
  assert.equal(demoPasswordBlocked("0", {}), false);
});
