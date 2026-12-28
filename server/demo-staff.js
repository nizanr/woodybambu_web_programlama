import bcrypt from "bcryptjs";
import { User } from "./db.js";
// Ders demosu için e-posta yerine kullanıcı adıyla girilen personel hesapları.
// "0" şifresi yalnızca geliştirme/test içindir. Yayında (NODE_ENV=production)
// hesaplar DEMO_STAFF_PASSWORD (12–128 karakter) verilirse açılır ve "0"
// şifresiyle giriş her zaman reddedilir.
export const DEMO_STAFF = [
  { username: "admin", name: "Admin", role: "admin" },
  { username: "woodybambu", name: "Woody Bambu Yöneticisi", role: "manager" },
];
export const DEMO_PASSWORD = "0";
export const isStaffAlias = (v) =>
  typeof v === "string" &&
  DEMO_STAFF.some((s) => s.username === v.trim().toLowerCase());
export const demoPasswordBlocked = (password, env = process.env) =>
  env.NODE_ENV === "production" && password === DEMO_PASSWORD;
export async function seedDemoStaff(env = process.env) {
  if (String(env.DEMO_STAFF || "").toLowerCase() === "off") return;
  const production = env.NODE_ENV === "production";
  const strong = env.DEMO_STAFF_PASSWORD || "";
  if (production && (strong.length < 12 || strong.length > 128)) {
    console.warn(
      "Demo personel hesapları açılmadı: DEMO_STAFF_PASSWORD 12–128 karakter olmalı.",
    );
    return;
  }
  const password = production ? strong : DEMO_PASSWORD;
  for (const s of DEMO_STAFF) {
    const existing = await User.findOne({ email: s.username });
    if (existing) {
      // Mevcut hesabın rolü ve değiştirilmiş şifresi asla ezilmez. Yalnızca
      // yayında hâlâ "0" kalmışsa güçlü şifreye geçirilir, oturumları kapanır.
      if (production && (await bcrypt.compare(DEMO_PASSWORD, existing.password))) {
        existing.password = await bcrypt.hash(password, 12);
        existing.sessionVersion = (existing.sessionVersion || 0) + 1;
        await existing.save();
      }
      continue;
    }
    await User.create({
      name: s.name,
      email: s.username,
      password: await bcrypt.hash(password, 12),
      role: s.role,
    });
  }
}
