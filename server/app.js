import express from "express";
import session from "express-session";
import MongoStore from "connect-mongo";
import bcrypt from "bcryptjs";
import Iyzipay from "iyzipay";
import crypto from "node:crypto";
import fsp from "node:fs/promises";
import { notifyDiscord, orderEmbed } from "./discord.js";
import { isStaffAlias } from "./demo-staff.js";
import { checkoutRequest, iyzicoClient } from "./iyzico.js";
import mongoose from "mongoose";
import { colorOptions, withPantone } from "../src/pantone.js";
import {
  User,
  Product,
  Category,
  Cart,
  Order,
  Payment,
  Event,
  Design,
  DesignPhoto,
  ModelJob,
  Setting,
  Coupon,
  AuditLog,
  Notification,
  ConsentLog,
  ROLES,
  ORDER_STATUSES,
  PRODUCT_STATUSES,
} from "./db.js";
import {
  MSG,
  DEFAULT_SETTINGS,
  validateSettings,
  priceSummary,
  canTransition,
  zonedDayStart,
  toKurus,
  validEmail,
  passwordError,
  validPrice,
} from "./rules.js";
import { matchesSearch } from "../src/search.js";
import {
  recommend,
  validBalcony,
  validProductSize,
  DEFAULT_SIZES,
  SIZE_RANGES,
  kindOf,
  unrealisticSize,
} from "./balcony.js";
import { UPLOAD_PATH, uploadDir, storageMode, sniffFile, saveFile, readLocal } from "./storage.js";
import { model3dEnabled, submitJob, jobStatus, fetchResult, MAX_GLB_BYTES } from "./model3d.js";

const isId = (v) => typeof v === "string" && /^[a-f\d]{24}$/.test(v);
const STAFF = ["manager", "admin"];
const BUYERS = ["customer", "admin"];
const fail = (res, status, error, extra = {}) =>
  res.status(status).json({ error, ...extra });

/* ─── Ayarlar (SRS 5) ─── */
export async function getSettings() {
  let doc = await Setting.findOne({ key: "global" }).lean();
  if (!doc) {
    try {
      doc = (await Setting.create({ key: "global", ...DEFAULT_SETTINGS })).toObject();
    } catch {
      doc = await Setting.findOne({ key: "global" }).lean();
    }
  }
  const merged = { version: doc.version, updatedAt: doc.updatedAt };
  for (const g of Object.keys(DEFAULT_SETTINGS))
    merged[g] = { ...DEFAULT_SETTINGS[g], ...(doc[g] || {}) };
  return merged;
}

export function createApp(uri, { paymentClient } = {}) {
  const app = express();
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": "frame-ancestors 'none'",
      "Referrer-Policy": "strict-origin-when-cross-origin",
    });
    if (process.env.NODE_ENV === "production")
      res.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    next();
  });
  const appUrl = process.env.APP_URL || process.env.RENDER_EXTERNAL_URL;
  if (process.env.NODE_ENV === "production") app.set("trust proxy", 1);
  app.get("/api/health", (req, res) =>
    res
      .status(mongoose.connection.readyState === 1 ? 200 : 503)
      .json({ ok: mongoose.connection.readyState === 1 }),
  );
  const iyzico =
    paymentClient ||
    (process.env.IYZICO_API_KEY && process.env.IYZICO_SECRET_KEY
      ? iyzicoClient(
          new Iyzipay({
            apiKey: process.env.IYZICO_API_KEY,
            secretKey: process.env.IYZICO_SECRET_KEY,
            uri: "https://sandbox-api.iyzipay.com",
          }),
        )
      : null);
  const gateway = (method, body) =>
    new Promise((resolve, reject) =>
      iyzico.checkoutForm[method](body, (e, r) =>
        e
          ? reject(e)
          : r.status === "success"
            ? resolve(r)
            : reject(
                Object.assign(Error(r.errorMessage || "Ödeme sağlayıcısı hatası"), {
                  code: r.errorCode,
                }),
              ),
      ),
    );
  if (
    process.env.NODE_ENV === "production" &&
    (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32)
  )
    throw Error(
      "SESSION_SECRET must contain at least 32 characters in production",
    );
  app.locals.sessionStore = MongoStore.create({ mongoUrl: uri });
  // Yerel dosya deposu (yalnızca CLOUDINARY_URL yokken, geliştirme/test).
  app.use(
    "/uploads",
    express.static(uploadDir(), {
      fallthrough: false,
      setHeaders: (res) =>
        res.set({ "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'" }),
    }),
  );
  app.use(express.json({ limit: "100kb" }));
  app.use(
    session({
      secret:
        process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex"),
      resave: false,
      saveUninitialized: false,
      store: app.locals.sessionStore,
      cookie: {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        maxAge: 86400000,
      },
    }),
  );
  app.use("/api", (req, res, next) => {
    req.correlationId = crypto.randomUUID();
    if (
      req.path !== "/payment/callback" &&
      !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
      req.headers.origin &&
      ![`${req.protocol}://${req.get("host")}`, appUrl].includes(
        req.headers.origin,
      )
    )
      return fail(res, 403, "Geçersiz kaynak");
    next();
  });

  /* ─── Denetim kaydı (SRS 8.1) — parola, kart ve fotoğraf yazılmaz ─── */
  const audit = (req, eventType, targetId, before, after, result = "ok") =>
    AuditLog.create({
      actorId: req?.currentUser?._id || null,
      role: req?.currentUser?.role || "system",
      eventType,
      targetId: targetId ? String(targetId) : undefined,
      before,
      after,
      result,
      correlationId: req?.correlationId,
    }).catch((e) => console.error("audit:", e.message));
  /* ─── Bildirimler (SRS 7) ─── */
  const notifyUser = (recipientId, type, message) =>
    Notification.create({ recipientId, audience: "user", type, message }).catch(
      () => {},
    );
  const notifyStaff = (type, message, audience = "staff") =>
    Notification.create({ audience, type, message }).catch(() => {});
  const orderNo = (o) => "#" + String(o._id).slice(-8).toUpperCase();

  /* ─── Davranış olayları (FR-019, BR-012, BR-015) ─── */
  let lastRetentionSweep = 0;
  const trackEvent = async (req, eventType, extra = {}) => {
    try {
      const s = await getSettings();
      if (!s.analytics.optionalAnalytics) return false;
      // VAL-015: izin yoksa olay kaydedilmez. extra.sessionId yalnızca ödeme
      // başlatılırken izin verilmiş oturumun satın alma olayı için kullanılır.
      const sessionId =
        extra.sessionId ||
        (req.session?.analyticsConsent && req.session.analyticsSid);
      if (!sessionId) return false;
      await Event.create({
        eventId: extra.eventId || crypto.randomUUID(),
        eventType,
        sessionId,
        productId: extra.productId || null,
        page: extra.page,
        durationSec: extra.durationSec,
        consentState: "granted",
        occurredAt: new Date(),
      });
      if (Date.now() - lastRetentionSweep > 3600000) {
        lastRetentionSweep = Date.now();
        await Event.deleteMany({
          occurredAt: {
            $lt: new Date(
              Date.now() - s.analytics.eventRetentionDays * 86400000,
            ),
          },
        });
      }
      return true;
    } catch (e) {
      if (e.code === 11000) return false; // aynı eventId: mükerrer olay yok sayılır
      console.error("event:", e.message);
      return false;
    }
  };

  /* ─── Kimlik ve yetki (FR-018, BR-010, VAL-010) ─── */
  // Oturumdaki üye; şifresi başka yerde değiştiyse oturum geçersizdir.
  const sessionUser = async (req) => {
    if (!req.session.user) return null;
    const u = await User.findById(req.session.user.id);
    return u && (u.sessionVersion || 0) === (req.session.sessionVersion || 0) ? u : null;
  };
  const auth = async (req, res, next) => {
    const u = await sessionUser(req);
    if (!u)
      return fail(
        res,
        401,
        req.path.startsWith("/api/designs") ? MSG.VAL019 : "Önce giriş yapın",
        { code: "auth" },
      );
    req.currentUser = u;
    next();
  };
  const roles =
    (...allowed) =>
    async (req, res, next) => {
      if (!allowed.includes(req.currentUser?.role)) {
        await audit(req, "unauthorized_access", req.originalUrl, undefined, {
          method: req.method,
        }, "denied");
        return fail(res, 403, MSG.VAL010);
      }
      next();
    };
  const view = (u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
  });
  const keepAcrossLogin = (req) => ({
    analyticsConsent: req.session.analyticsConsent,
    analyticsSid: req.session.analyticsSid,
  });

  /* Deneme sınırı: 10 dakikalık pencerede anahtar başına sayaç. Girişte yalnızca
     başarısız denemeler sayılır; hem adres hem hesap için ayrı sınır vardır. */
  const attempts = new Map();
  const ATTEMPT_WINDOW = 600000;
  const attemptOf = (key) => {
    const a = attempts.get(key);
    return a && Date.now() - a.time <= ATTEMPT_WINDOW ? a : null;
  };
  const blocked = (key, limit) => (attemptOf(key)?.count || 0) >= limit;
  const hit = (key) => {
    if (attempts.size > 5000)
      for (const [k, a] of attempts) if (Date.now() - a.time > ATTEMPT_WINDOW) attempts.delete(k);
    const a = attemptOf(key);
    if (a) a.count++;
    else attempts.set(key, { count: 1, time: Date.now() });
  };
  const tooMany = (req, limit = 30) => {
    const key = `${req.path}|${req.ip}`;
    if (blocked(key, limit)) return true;
    hit(key);
    return false;
  };
  const TOO_MANY = "Çok fazla deneme. 10 dakika sonra tekrar deneyin.";
  const sha = (v) => crypto.createHash("sha256").update(v).digest("hex");
  const FORGOT_OK = "Bu e-posta adresiyle bir hesap varsa şifre sıfırlama bağlantısı gönderildi.";
  const FORGOT_OFF =
    "Şifre sıfırlama e-postası şu anda gönderilemiyor. Lütfen daha sonra tekrar deneyin.";
  app.post("/api/auth/forgot", async (req, res) => {
    if (tooMany(req)) return fail(res, 429, TOO_MANY);
    const { email } = req.body;
    if (!validEmail(email)) return fail(res, 400, MSG.VAL001);
    const dev = process.env.NODE_ENV !== "production";
    const canMail = Boolean(process.env.RESEND_API_KEY && (appUrl || dev));
    const message = canMail ? FORGOT_OK : FORGOT_OFF;
    const u = await User.findOne({ email: email.trim().toLowerCase() });
    if (!u) return res.json({ message });
    await audit(req, "password_reset_request", u.id, undefined, undefined, canMail ? "ok" : "failed");
    if (!canMail) {
      await notifyStaff(
        "password_reset",
        `${u.email} şifre sıfırlama istedi ancak e-posta servisi tanımlı olmadığı için bağlantı gönderilemedi. Sunucuda RESEND_API_KEY ayarlanmalı.`,
        "admin",
      );
      if (!dev) return res.json({ message });
    }
    const token = crypto.randomBytes(32).toString("hex");
    u.resetTokenHash = sha(token);
    u.resetTokenExpires = new Date(Date.now() + 3600000);
    await u.save();
    // Bağlantı yalnızca yapılandırılmış adresle kurulur: istekteki Host
    // başlığına güvenilmez (sahte alan adına belirteç gönderilmesin).
    const base = appUrl || `${req.protocol}://${req.get("host")}`;
    const link = `${base}/?reset=${token}`;
    if (canMail) {
      try {
        const r = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: "Bearer " + process.env.RESEND_API_KEY,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from: process.env.MAIL_FROM || "Woody Bambu <onboarding@resend.dev>",
            to: u.email,
            subject: "Woody Bambu şifre sıfırlama",
            text: `Merhaba ${u.name},\n\nŞifrenizi yenilemek için bu bağlantıyı 1 saat içinde açın:\n${link}\n\nBu isteği siz yapmadıysanız bu e-postayı yok sayabilirsiniz.`,
          }),
        });
        if (!r.ok) throw Error("HTTP " + r.status);
      } catch (e) {
        console.error("reset mail:", e.message);
      }
    }
    res.json({
      message,
      // Geliştirme/test ortamında bağlantı doğrudan döner.
      ...(dev ? { devLink: link } : {}),
    });
  });
  app.post("/api/auth/reset", async (req, res) => {
    if (tooMany(req)) return fail(res, 429, TOO_MANY);
    const { token, password } = req.body;
    if (typeof token !== "string" || !/^[a-f\d]{64}$/.test(token))
      return fail(res, 400, "Bağlantı geçersiz veya süresi dolmuş.");
    const weak = passwordError(password);
    if (weak) return fail(res, 400, weak);
    const u = await User.findOne({ resetTokenHash: sha(token), resetTokenExpires: { $gt: new Date() } });
    if (!u) return fail(res, 400, "Bağlantı geçersiz veya süresi dolmuş.");
    u.password = await bcrypt.hash(password, 12);
    u.sessionVersion = (u.sessionVersion || 0) + 1; // açık oturumlar kapanır
    u.resetTokenHash = undefined;
    u.resetTokenExpires = undefined;
    await u.save();
    await audit(req, "password_reset", u.id);
    res.json({ message: "Şifreniz güncellendi. Yeni şifrenizle giriş yapabilirsiniz." });
  });
  /* Hesabım: ad, e-posta ve şifre değiştirme. E-posta ve şifre için mevcut
     şifre istenir. Personel takma adlı demo hesaplar da aynı kurala uyar. */
  app.patch("/api/me", auth, async (req, res) => {
    const u = req.currentUser;
    const { name, email, currentPassword } = req.body;
    const changes = {};
    if (name !== undefined) {
      if (typeof name !== "string" || !name.trim()) return fail(res, 400, "Adınızı girin");
      changes.name = name.trim().slice(0, 80);
    }
    if (email !== undefined && String(email).trim().toLowerCase() !== u.email) {
      if (!validEmail(email)) return fail(res, 400, MSG.VAL001);
      if (typeof currentPassword !== "string" || !(await bcrypt.compare(currentPassword, u.password)))
        return fail(res, 401, "Mevcut şifreniz hatalı");
      const normalized = email.trim().toLowerCase();
      if (await User.exists({ email: normalized, _id: { $ne: u._id } }))
        return fail(res, 409, MSG.VAL002);
      changes.email = normalized;
    }
    const oldEmail = u.email;
    Object.assign(u, changes);
    try {
      await u.save();
    } catch (e) {
      if (e.code === 11000) return fail(res, 409, MSG.VAL002);
      throw e;
    }
    if (changes.email) await audit(req, "email_change", u.id, { email: oldEmail }, { email: u.email });
    req.session.user = view(u);
    res.json(view(u));
  });
  app.post("/api/me/password", auth, async (req, res) => {
    const u = req.currentUser;
    const { currentPassword, newPassword } = req.body;
    if (typeof currentPassword !== "string" || !(await bcrypt.compare(currentPassword, u.password)))
      return fail(res, 401, "Mevcut şifreniz hatalı");
    const weak = passwordError(newPassword);
    if (weak) return fail(res, 400, weak);
    u.password = await bcrypt.hash(newPassword, 12);
    u.sessionVersion = (u.sessionVersion || 0) + 1; // diğer cihazlardaki oturumlar kapanır
    u.resetTokenHash = undefined;
    u.resetTokenExpires = undefined;
    await u.save();
    req.session.sessionVersion = u.sessionVersion;
    await audit(req, "password_change", u.id);
    res.json({ ok: true });
  });
  app.post("/api/auth/:action", async (req, res) => {
    const { action } = req.params;
    if (!["login", "register"].includes(action)) return fail(res, 404, "Bulunamadı");
    const { name, email, password, kvkk } = req.body;
    if (typeof email !== "string" || !email.trim() || email.length > 254)
      return fail(res, 400, MSG.VAL001);
    const normalized = email.trim().toLowerCase();
    const keys = [
      ["ip|" + req.ip, 30],
      [`ip-hesap|${req.ip}|${normalized}`, 10],
      ["hesap|" + normalized, 50],
    ];
    if (action === "register" ? tooMany(req) : keys.some(([k, limit]) => blocked(k, limit)))
      return fail(res, 429, TOO_MANY);
    // Yalnızca giriş için ayrılmış personel kullanıcı adları ("admin",
    // "woodybambu") istisnadır; üyelikte e-posta ve şifre kuralları aynen geçerlidir.
    if (action === "register") {
      if (!validEmail(email)) return fail(res, 400, MSG.VAL001);
      const weak = passwordError(password);
      if (weak) return fail(res, 400, weak);
    } else {
      if (!isStaffAlias(email) && !/^\S+@\S+\.\S+$/.test(normalized)) return fail(res, 400, MSG.VAL001);
      if (typeof password !== "string" || !password || password.length > 128)
        return fail(res, 400, "Şifre girin.");
    }
    let u;
    if (action === "register") {
      if (typeof name !== "string" || !name.trim())
        return fail(res, 400, "Adınızı girin");
      if (kvkk !== true && kvkk !== "on")
        return fail(res, 400, "Üyelik için KVKK aydınlatma metnini onaylayınız.");
      if (await User.exists({ email: normalized }))
        return fail(res, 409, MSG.VAL002);
      try {
        u = await User.create({
          name: name.trim().slice(0, 80),
          email: normalized,
          password: await bcrypt.hash(password, 12),
          kvkkAcceptedAt: new Date(),
        });
      } catch (e) {
        if (e.code === 11000) return fail(res, 409, MSG.VAL002);
        throw e;
      }
    } else {
      u = await User.findOne({ email: normalized });
      if (!u || !(await bcrypt.compare(password, u.password))) {
        for (const [k] of keys) hit(k);
        // Bilinmeyen hesapta yazılan metin kaydedilmez (yanlışlıkla şifre olabilir).
        await audit(req, "login_failed", u?.id, undefined, undefined, "failed");
        return fail(res, 401, "E-posta veya şifre hatalı");
      }
    }
    const kept = keepAcrossLogin(req);
    await new Promise((resolve, reject) =>
      req.session.regenerate((e) => (e ? reject(e) : resolve())),
    );
    Object.assign(req.session, kept);
    req.session.user = view(u);
    req.session.sessionVersion = u.sessionVersion || 0;
    res.json(view(u));
  });
  app.get("/api/me", async (req, res) => {
    const u = await sessionUser(req);
    res.json(u ? view(u) : null);
  });
  app.post("/api/logout", (req, res) => {
    const kept = keepAcrossLogin(req);
    req.session.regenerate((e) => {
      if (e) return fail(res, 500, "Çıkış yapılamadı. Tekrar deneyin.");
      if (kept.analyticsConsent !== undefined) Object.assign(req.session, kept);
      res.json({ ok: true });
    });
  });

  /* ─── Analitik izin tercihi (BR-015) ─── */
  app.get("/api/consent", (req, res) =>
    res.json({
      analytics:
        req.session.analyticsConsent === undefined
          ? null
          : req.session.analyticsConsent,
    }),
  );
  app.post("/api/consent", (req, res) => {
    if (typeof req.body.analytics !== "boolean")
      return fail(res, 400, "Tercih belirtilmeli");
    ConsentLog.create({ analytics: req.body.analytics }).catch(() => {});
    req.session.analyticsConsent = req.body.analytics;
    req.session.analyticsSid = req.body.analytics
      ? req.session.analyticsSid || crypto.randomUUID()
      : undefined;
    res.json({ analytics: req.body.analytics });
  });

  /* ─── Genel ayarlar ─── */
  app.get("/api/settings/public", async (req, res) => {
    const s = await getSettings();
    res.json({
      commerce: {
        couponEnabled: s.commerce.couponEnabled,
        pageSize: s.commerce.pageSize,
        shippingFee: s.commerce.shippingFee,
        freeShipThreshold: s.commerce.freeShipThreshold,
      },
      analytics: { optionalAnalytics: s.analytics.optionalAnalytics },
      preview: s.preview,
    });
  });

  /* ─── Katalog (FR-001/002/003, BR-001) ─── */
  // Pasif kategorinin ürünleri de satışta sayılmaz.
  const hiddenCategories = async () =>
    (await Category.find({ isActive: false }, "_id").lean()).map((c) => c._id);
  const onSaleFilter = async () => ({
    status: "published",
    categoryId: { $nin: await hiddenCategories() },
  });
  const isOnSale = (p, hidden) =>
    Boolean(p) && p.status === "published" && !hidden.some((id) => id.equals(p.categoryId));
  app.get("/api/categories", async (req, res) =>
    res.json(await Category.find({ isActive: true }).sort({ name: 1 })),
  );
  app.get("/api/products", async (req, res) => {
    const filter = await onSaleFilter();
    if (typeof req.query.category === "string" && req.query.category)
      filter.category = req.query.category;
    let list = (await Product.find(filter).sort({ createdAt: 1 })).map((p) => p.toJSON());
    if (typeof req.query.q === "string") list = list.filter((p) => matchesSearch(p, req.query.q.slice(0, 200)));
    // "Çok sevilen" rozeti ürüne bağlıdır: en çok satılan ürün (ödenmiş
    // siparişlerdeki adet). Satış yoksa rozet gösterilmez (madde 4).
    const top = await Order.aggregate([
      { $match: { status: { $in: ["paid", "demo_paid", "preparing", "shipped", "delivered"] } } },
      { $unwind: "$items" },
      { $group: { _id: "$items.id", qty: { $sum: "$items.quantity" } } },
      { $sort: { qty: -1 } },
      { $limit: 1 },
    ]);
    const popular = top[0]?.qty > 0 ? String(top[0]._id) : null;
    res.json(list.map((p) => (String(p._id) === popular ? { ...p, popular: true } : p)));
  });
  app.get("/api/products/:id", async (req, res) => {
    if (!isId(req.params.id)) return res.sendStatus(404);
    const p = await Product.findById(req.params.id);
    // Taslak ürün dışarıya açılmaz; pasif ürün görünür ama satın alınamaz.
    if (!p || p.status === "draft") return res.sendStatus(404);
    res.json({ ...p.toJSON(), isActive: isOnSale(p, await hiddenCategories()) });
  });

  /* ─── 3D önizleme (FR-027/028, VAL-018): ziyaretçi dahil herkese açık.
     Yerleşim kaydı ve sepet oturum ister (BR-024, VAL-019). ─── */
  app.get("/api/preview/:productId", async (req, res) => {
    const s = await getSettings();
    if (!s.preview.enabled) return fail(res, 404, MSG.VAL018);
    if (!isId(req.params.productId)) return fail(res, 404, MSG.VAL018);
    const p = await Product.findOne({
      _id: req.params.productId,
      ...(await onSaleFilter()),
    });
    if (!p || !p.model3dUrl) return fail(res, 404, MSG.VAL018);
    res.json({
      productId: p.id,
      name: p.name,
      color: p.color,
      colors: p.colors,
      colorOptions: colorOptions(p),
      model3dUrl: p.model3dUrl,
      price: p.price,
      stock: p.stock,
    });
  });

  /* ─── Balkon ölçüsüne göre öneri (FR-034, BR-025, VAL-021): herkese açık.
     Yalnızca yayında ve stokta olan ürünler; fiyatlar sunucudan gelir. ─── */
  app.get("/api/recommend", async (req, res) => {
    const width = Number(req.query.width),
      depth = Number(req.query.depth);
    if (!validBalcony(width, depth)) return fail(res, 400, MSG.VAL021);
    const products = await Product.find({ ...(await onSaleFilter()), stock: { $gt: 0 } }).sort({
      createdAt: 1,
    });
    res.json(recommend(products.map((p) => p.toJSON()), width, depth));
  });

  /* ─── İstemci kaynaklı analitik olayı: product_view ve dwell ─── */
  const DWELL_PAGES = ["home", "catalog", "product", "studio", "balcony", "cart", "other"];
  app.post("/api/events", async (req, res) => {
    const { eventType, productId, eventId } = req.body;
    if (eventType === "dwell") {
      // Sitede geçirilen süre: yalnızca izinli oturumlar için kaydedilir.
      const { page, durationSec } = req.body;
      if (
        !DWELL_PAGES.includes(page) ||
        !Number.isFinite(durationSec) ||
        durationSec < 1 ||
        (productId !== undefined && productId !== null && !isId(productId))
      )
        return fail(res, 400, "Geçersiz olay");
      const recorded = await trackEvent(req, "dwell", {
        page,
        durationSec: Math.min(Math.round(durationSec), 1800),
        productId: productId || null,
      });
      return res.status(recorded ? 201 : 202).json({ recorded });
    }
    if (eventType !== "product_view" || !isId(productId))
      return fail(res, 400, "Geçersiz olay");
    if (eventId !== undefined && (typeof eventId !== "string" || eventId.length > 64))
      return fail(res, 400, "Geçersiz olay");
    if (!(await Product.exists({ _id: productId, status: { $ne: "draft" } })))
      return res.sendStatus(404);
    const recorded = await trackEvent(req, "product_view", { productId, eventId });
    res.status(recorded ? 201 : 202).json({
      recorded,
      ...(recorded ? {} : { reason: MSG.VAL015 }),
    });
  });

  /* ─── Sepet (FR-005/006/007, BR-004, VAL-003/004) ─── */
  // Renk: ürünün tanımlı seçeneklerinden biri olmalı. undefined → seçim yok,
  // false → geçersiz.
  // Model rengi tek seçenek olarak da seçilebilir (colorOptions).
  const colorFor = (p, hex) => {
    if (hex === undefined || hex === null || hex === "") return undefined;
    if (typeof hex !== "string") return false;
    return colorOptions(p).some((c) => c.hex === hex.toLowerCase())
      ? hex.toLowerCase()
      : false;
  };
  const colorNameFor = (p, hex) => {
    const c = colorOptions(p).find((x) => x.hex === hex);
    return c ? c.name : undefined;
  };
  const loadCart = async (userId) =>
    (await Cart.findOne({ userId })) ||
    new Cart({ userId, items: [] });
  const findCoupon = async (code, commerce) =>
    commerce.couponEnabled && typeof code === "string" && code.trim()
      ? Coupon.findOne({ code: code.trim().toUpperCase(), isActive: true })
      : null;
  const cartView = async (cart, couponCode) => {
    const s = await getSettings();
    const ids = cart.items.map((i) => i.productId);
    const products = await Product.find({ _id: { $in: ids } });
    const hidden = await hiddenCategories();
    const items = cart.items
      .map((i) => {
        const p = products.find((x) => x._id.equals(i.productId));
        if (!p) return null;
        const option = colorOptions(p).find((c) => c.hex === i.color);
        const isActive = isOnSale(p, hidden);
        return {
          productId: p.id,
          quantity: i.quantity,
          name: p.name,
          price: p.price,
          stock: p.stock,
          image: option?.image || p.image || p.images?.[0] || "",
          color: i.color,
          colorName: option?.name, pantoneName: option?.pantoneName,
          isActive,
          // Satılamayan satır sepette görünür ama toplama ve siparişe girmez.
          available: isActive && p.stock > 0,
        };
      })
      .filter(Boolean);
    const coupon = await findCoupon(couponCode, s.commerce);
    const valid = items.filter((i) => i.available);
    const summary = priceSummary(valid, s.commerce, coupon);
    return {
      items,
      summary: {
        ...summary,
        couponValid: couponCode ? Boolean(summary.couponCode) : undefined,
      },
      signature: cartSignature(valid, summary.total),
    };
  };
  /* Üyenin ekranda gördüğü içerik ve tutarın özeti. Siparişte geri gelir;
     fiyat ya da başka sekmede sepet değiştiyse yeniden onay istenir. */
  const cartSignature = (lines, total) =>
    sha(
      JSON.stringify([
        lines.map((l) => [String(l.productId || l.id), l.color || "", l.quantity, l.price]).sort(),
        total,
      ]),
    ).slice(0, 32);
  /* others: aynı ürünün diğer renk satırlarındaki adet; stok ortaktır. */
  const checkLine = (p, quantity, hidden, others = 0) => {
    if (!isOnSale(p, hidden) || p.stock < 1) return MSG.VAL004;
    if (!Number.isInteger(quantity) || quantity < 1) return MSG.VAL003;
    // VAL-003: müşteriye kaç adet alabileceği açıkça söylenir.
    if (quantity + others > p.stock) return MSG.stockLimit(p.stock);
    return null;
  };
  const sameColor = (a, b) => (a || "") === (b || "");
  /* Sepet satırı ürün + renktir. Renk belirtilmezse ürünün ilk satırı alınır. */
  const lineOf = (cart, productId, color) =>
    cart.items.find(
      (i) => String(i.productId) === productId && (color === undefined || sameColor(i.color, color)),
    );
  const otherQuantity = (cart, line, productId) =>
    cart.items
      .filter((i) => i !== line && String(i.productId) === productId)
      .reduce((t, i) => t + i.quantity, 0);
  const queryColor = (req) =>
    typeof req.query.color === "string" ? req.query.color.toLowerCase() : undefined;
  const isStockError = (err) => err === MSG.VAL003 || err.startsWith("Bu üründen en fazla");
  /* Aynı üyenin sepet istekleri sırayla işlenir: art arda hızlı "+"
     tıklamaları birbirinin üzerine yazıp kaybolmaz (oku-değiştir-yaz yarışı). */
  const cartQueues = new Map();
  const cartLock = (req, res, next) => {
    const key = String(req.currentUser._id);
    const prev = cartQueues.get(key) || Promise.resolve();
    let release;
    const mine = new Promise((r) => (release = r));
    const chain = prev.then(() => mine);
    cartQueues.set(key, chain);
    const done = () => {
      release();
      if (cartQueues.get(key) === chain) cartQueues.delete(key);
    };
    res.once("finish", done);
    res.once("close", done);
    prev.then(() => next());
  };
  app.get("/api/cart", auth, roles(...BUYERS), async (req, res) =>
    res.json(await cartView(await loadCart(req.currentUser._id), req.query.coupon)),
  );
  app.post("/api/cart/items", auth, roles(...BUYERS), cartLock, async (req, res) => {
    const { productId } = req.body;
    const add = req.body.quantity === undefined ? 1 : req.body.quantity;
    if (!isId(productId)) return fail(res, 400, MSG.VAL004);
    if (!Number.isInteger(add) || add < 1) return fail(res, 400, MSG.VAL003);
    const p = await Product.findById(productId);
    const cart = await loadCart(req.currentUser._id);
    const color = p ? colorFor(p, req.body.color) : undefined;
    if (color === false) return fail(res, 400, "Geçersiz renk seçimi");
    const line = lineOf(cart, productId, color || "");
    const next = (line?.quantity || 0) + add;
    const others = otherQuantity(cart, line, productId);
    const err = checkLine(p, next, await hiddenCategories(), others);
    if (err)
      return fail(
        res,
        409,
        err,
        isStockError(err) ? { stock: p.stock, inCart: (line?.quantity || 0) + others } : {},
      );
    if (line) line.quantity = next;
    else cart.items.push({ productId, quantity: next, color: color || undefined });
    await cart.save();
    await trackEvent(req, "add_to_cart", { productId });
    res.json(await cartView(cart, req.query.coupon));
  });
  app.patch(
    "/api/cart/items/:productId",
    auth,
    roles(...BUYERS),
    cartLock,
    async (req, res) => {
      const cart = await loadCart(req.currentUser._id);
      const { productId } = req.params;
      const line = lineOf(cart, productId, queryColor(req));
      if (!line) return fail(res, 404, "Ürün sepetinizde bulunamadı");
      const p = await Product.findById(productId);
      const others = otherQuantity(cart, line, productId);
      let { quantity } = req.body;
      // Stok sepetteki adedin altına indiyse azaltma isteği alınabilecek adede iner.
      const room = (p?.stock || 0) - others;
      if (Number.isInteger(quantity) && quantity < line.quantity && quantity > room && room > 0)
        quantity = room;
      const err = checkLine(p, quantity, await hiddenCategories(), others);
      if (err) return fail(res, isStockError(err) ? 400 : 409, err);
      line.quantity = quantity;
      await cart.save();
      res.json(await cartView(cart, req.query.coupon));
    },
  );
  app.delete(
    "/api/cart/items/:productId",
    auth,
    roles(...BUYERS),
    cartLock,
    async (req, res) => {
      const cart = await loadCart(req.currentUser._id);
      const before = cart.items.length;
      const color = queryColor(req);
      cart.items = cart.items.filter(
        (i) =>
          String(i.productId) !== req.params.productId ||
          (color !== undefined && !sameColor(i.color, color)),
      );
      if (cart.items.length !== before) {
        await cart.save();
        await trackEvent(req, "remove_from_cart", {
          productId: req.params.productId,
        });
      }
      res.json(await cartView(cart, req.query.coupon));
    },
  );

  /* ─── Adresler (FR-008, BR-010) ─── */
  const cleanAddress = (b) => {
    if (!b || typeof b !== "object") b = {};
    const pick = (k, max) =>
      typeof b[k] === "string" ? b[k].trim().slice(0, max) : "";
    const a = {
      title: pick("title", 40) || "Adresim",
      fullName: pick("fullName", 80),
      city: pick("city", 40),
      district: pick("district", 40),
      line: pick("line", 300),
      phone: pick("phone", 20).replace(/[^\d+]/g, ""),
    };
    const fields = [
      ["fullName", /\p{L}/u.test(a.fullName)],
      ["phone", validPhone(a.phone)],
      ["city", hasWord(a.city)],
      ["district", hasWord(a.district)],
      ["line", a.line.length >= 10 && /\p{L}/u.test(a.line)],
    ]
      .filter(([, ok]) => !ok)
      .map(([k]) => k);
    return { address: a, fields };
  };
  // İl ve ilçe adı en az iki harf içermeli ("99999" kabul edilmez).
  const hasWord = (v) => /\p{L}{2,}/u.test(v);
  // Türkiye cep/sabit hat: 10 hane (başında 0 veya +90 olabilir).
  const validPhone = (v) => /^(\+90|0)?[2-5]\d{9}$/.test(v || "");
  const addressText = (a) =>
    `${a.fullName} (${a.phone}), ${a.line}, ${a.district}/${a.city}`;
  app.get("/api/addresses", auth, (req, res) =>
    res.json(req.currentUser.addresses),
  );
  app.post("/api/addresses", auth, async (req, res) => {
    const { address: a, fields } = cleanAddress(req.body);
    if (fields.length) return fail(res, 400, MSG.VAL005, { fields });
    if (req.currentUser.addresses.length >= 10)
      return fail(res, 400, "En fazla 10 adres kaydedebilirsiniz");
    req.currentUser.addresses.push(a);
    await req.currentUser.save();
    res.json(req.currentUser.addresses.at(-1));
  });
  app.patch("/api/addresses/:id", auth, async (req, res) => {
    const existing = req.currentUser.addresses.id(req.params.id);
    if (!existing) return res.sendStatus(404);
    const { address: a, fields } = cleanAddress({ ...existing.toObject(), ...req.body });
    if (fields.length) return fail(res, 400, MSG.VAL005, { fields });
    existing.set(a);
    await req.currentUser.save();
    res.json(existing);
  });
  app.delete("/api/addresses/:id", auth, async (req, res) => {
    const existing = req.currentUser.addresses.id(req.params.id);
    if (!existing) return res.sendStatus(404);
    existing.deleteOne();
    await req.currentUser.save();
    res.json({ ok: true });
  });

  /* ─── Sipariş ve ödeme (FR-010…FR-013, FR-017, BR-002…BR-008) ─── */
  app.get("/api/payment-config", (req, res) =>
    res.json({
      provider: iyzico ? "iyzico" : "demo",
      label: iyzico
        ? "iyzico test ödemesi"
        : "Demo ödeme — gerçek para çekilmez",
    }),
  );
  app.post("/api/orders", auth, roles(...BUYERS), async (req, res) => {
    const { addressId, acceptTerms, couponCode, cartSignature: seenCart } = req.body;
    let { items } = req.body;
    const fromCart = items === undefined;
    const hidden = await hiddenCategories();
    if (fromCart) {
      const cart = await loadCart(req.currentUser._id);
      if (!cart.items.length) return fail(res, 400, "Sepetiniz boş");
      const stocked = await Product.find({
        _id: { $in: cart.items.map((i) => i.productId) },
        stock: { $gt: 0 },
      });
      // Satıştan kalkan satır sepette kalır, siparişin geri kalanını engellemez.
      items = cart.items
        .filter((i) => isOnSale(stocked.find((p) => p._id.equals(i.productId)), hidden))
        .map((i) => ({ id: String(i.productId), quantity: i.quantity, color: i.color }));
      if (!items.length)
        return fail(res, 409, "Sepetinizdeki ürünlerin hiçbiri şu anda satın alınamıyor.");
    }
    if (!Array.isArray(items) || !items.length || items.length > 30)
      return fail(res, 400, "Sepetiniz boş");
    // Teslimat bilgisi kayıtlı adresten ya da aynı alanları taşıyan nesneden alınır.
    const { address: to, fields } = cleanAddress(
      addressId !== undefined ? req.currentUser.addresses.id(addressId)?.toObject() : req.body.address,
    );
    if (fields.length) return fail(res, 400, MSG.VAL005, { fields });
    if (acceptTerms !== true) return fail(res, 400, MSG.VAL006);
    const lines = [];
    const seen = new Set();
    const wanted = new Map(); // ürün → tüm renklerin toplam adedi
    for (const i of items) {
      if (!isId(i?.id) || !Number.isInteger(i.quantity) || i.quantity < 1 || i.quantity > 99)
        return fail(res, 400, MSG.VAL003);
      const p = await Product.findById(i.id);
      // FR-017: yetersiz stokta ödeme başlatma engellenir.
      if (!isOnSale(p, hidden) || p.stock < 1)
        return fail(res, 409, p ? `${p.name}: ${MSG.VAL004}` : MSG.VAL004, { productId: i.id });
      const color = colorFor(p, i.color);
      if (color === false) return fail(res, 400, `${p.name}: seçilen renk artık yok. Ürünü yeniden ekleyin.`);
      const key = `${i.id}|${color || ""}`;
      if (seen.has(key)) return fail(res, 400, MSG.VAL003);
      seen.add(key);
      wanted.set(i.id, (wanted.get(i.id) || 0) + i.quantity);
      if (p.stock < wanted.get(i.id))
        return fail(res, 409, `${p.name}: ${MSG.stockLimit(p.stock)}`, { productId: i.id });
      lines.push({
        id: p.id,
        name: p.name,
        price: p.price,
        quantity: i.quantity,
        ...(color
          ? { color, colorName: colorNameFor(p, color) }
          : {}),
      });
    }
    if (iyzico && !appUrl)
      return fail(res, 503, "Ödeme için APP_URL ayarlanmalı");
    const s = await getSettings();
    const coupon = await findCoupon(couponCode, s.commerce);
    if (couponCode && !coupon && s.commerce.couponEnabled)
      return fail(res, 400, "İndirim kodu geçersiz");
    // BR-002: tutar sunucuda hesaplanır, istemcinin toplamı yok sayılır.
    const summary = priceSummary(lines, s.commerce, coupon);
    if (fromCart && seenCart !== undefined && seenCart !== cartSignature(lines, summary.total))
      return fail(res, 409, MSG.cartChanged, {
        code: "cart_changed",
        cart: await cartView(await loadCart(req.currentUser._id), couponCode),
      });
    const o = await Order.create({
      user: req.currentUser._id,
      items: lines,
      ...summary,
      address: addressText(to).slice(0, 500),
      phone: to.phone,
      city: to.city,
      paymentMode: iyzico ? "iyzico" : "demo",
      settingsVersion: s.version,
      analyticsSid:
        (req.session.analyticsConsent && req.session.analyticsSid) || undefined,
    });
    await Payment.create({
      orderId: o._id,
      provider: o.paymentMode,
      amount: o.total,
    });
    await trackEvent(req, "checkout_start");
    if (iyzico) {
      const r = await startPayment(req, o);
      if (r.error) {
        await Order.updateOne({ _id: o.id }, { $set: { status: "cancelled" } });
        await Payment.updateOne({ orderId: o._id }, { $set: { status: "failed" } });
        return fail(res, 503, r.error);
      }
      return res.json({ order: o, url: r.url });
    }
    res.json({ order: o });
  });
  /* iyzico ödeme formunu açar; sipariş yeni form belirtecini taşır. */
  const startPayment = async (req, o) => {
    try {
      const r = await gateway(
        "initialize",
        checkoutRequest({
          order: o,
          lines: o.items,
          user: req.currentUser,
          ip: req.ip,
          callbackUrl: appUrl + "/api/payment/callback",
        }),
      );
      if (o.paymentToken && o.paymentToken !== r.token) o.previousTokens.push(o.paymentToken);
      o.paymentToken = r.token;
      o.paymentStatus = undefined;
      await o.save();
      return { url: r.paymentPageUrl };
    } catch (e) {
      console.error("iyzico initialize hatası:", e.code || "-", e.message);
      // FR-026: sağlayıcı kesintisinde anlaşılır durum gösterilir. Yalnızca
      // sandbox kullanıldığı için iyzico'nun gerekçesi de gösterilir.
      return {
        error:
          "Ödeme servisi başlatılamadı; ödeme alınmadı. Yeniden deneyin." +
          (e.message ? ` (iyzico: ${e.message})` : ""),
      };
    }
  };

  /* Ödemeyi doğrular ve siparişi bir kez tamamlar (FR-012/013, BR-005/007/008). */
  const finalizeOrder = async (req, o, token = o.paymentToken) => {
    if (o.status === "cancelled") {
      await reportLatePayment(req, o, token);
      return { status: 409, error: "İptal edilen sipariş ödenemez" };
    }
    if (o.status === "stock_conflict")
      return { status: 409, error: MSG.payConflict, code: "stock_conflict" };
    if (o.status !== "pending") return { order: o };
    let providerRef;
    if (o.paymentMode === "iyzico") {
      let r;
      try {
        r = await gateway("retrieve", {
          locale: "tr",
          conversationId: o.id,
          token,
        });
      } catch (e) {
        // FR-026: belirsiz sonuç başarılı sayılmaz. Hata kodu varsa iyzico yanıt
        // vermiştir (form tamamlanmamış); yoksa bağlantı kurulamamıştır.
        return { status: 409, error: MSG.VAL008, ...(e.code ? {} : { code: "unverified" }) };
      }
      if (r.paymentStatus === "FAILURE") {
        await Payment.updateOne({ orderId: o._id }, { $set: { status: "failed" } });
        await Order.updateOne({ _id: o._id, status: "pending" }, { $set: { paymentStatus: "failed" } });
        await audit(req, "payment_verification", o.id, "pending", "failed", "failed");
        return { status: 409, error: MSG.VAL007, code: "payment_failed" };
      }
      if (r.paymentStatus !== "SUCCESS") return { status: 409, error: MSG.VAL008 };
      if (Number(r.paidPrice) !== o.total)
        return { status: 409, error: MSG.VAL008, code: "unverified" };
      providerRef = "iyzico:" + (r.paymentId || token);
    } else providerRef = "demo:" + o.id;
    // Siparişi tek bir işlemcinin sahiplenmesi: tekrar eden callback'ler beklemeye düşer.
    const claimed = await Order.findOneAndUpdate(
      { _id: o._id, status: "pending" },
      { $set: { status: "processing" }, $unset: { paymentStatus: 1 } },
      { new: true },
    );
    if (!claimed) return { order: await Order.findById(o._id) };
    try {
      await Payment.updateOne(
        { orderId: o._id },
        { $set: { providerRef, status: "success" } },
      );
    } catch (e) {
      if (e.code !== 11000) throw e;
      // Aynı sağlayıcı referansı başka siparişte kullanılmış (BR-007).
      await Order.updateOne({ _id: o._id }, { $set: { status: "pending" } });
      return { status: 409, error: MSG.VAL008 };
    }
    // BR-005: stok yalnızca doğrulanmış ödemeden sonra ve koşullu atomik güncellemeyle düşer.
    const applied = [];
    for (const line of claimed.items) {
      const p = await Product.findOneAndUpdate(
        { _id: line.id, stock: { $gte: line.quantity } },
        { $inc: { stock: -line.quantity } },
        { new: true },
      );
      if (!p) break;
      applied.push([line, p]);
    }
    if (applied.length !== claimed.items.length) {
      for (const [line] of applied)
        await Product.updateOne({ _id: line.id }, { $inc: { stock: line.quantity } });
      const status = o.paymentMode === "iyzico" ? "stock_conflict" : "cancelled";
      await Order.updateOne({ _id: o._id }, { $set: { status } });
      await audit(req, "payment_verification", o.id, "pending", status, "stock_conflict");
      if (status === "stock_conflict")
        await notifyStaff(
          "stock_conflict",
          `${orderNo(o)} ödemesi alındı fakat stok yetersiz; iade/mutabakat gerekiyor.`,
        );
      return status === "stock_conflict"
        ? { status: 409, error: MSG.payConflict, code: "stock_conflict" }
        : { status: 409, error: MSG.VAL004 };
    }
    const finalStatus = o.paymentMode === "iyzico" ? "paid" : "demo_paid";
    const done = await Order.findOneAndUpdate(
      { _id: o._id, status: "processing" },
      // Satın alma olayı kaydedildikten sonra ölçüm oturumu siparişte tutulmaz.
      { $set: { status: finalStatus, stockApplied: true }, $unset: { analyticsSid: 1 } },
      { new: true },
    );
    await audit(req, "payment_verification", o.id, "pending", finalStatus);
    for (const [line, p] of applied)
      await audit(req, "stock_change", line.id, { stock: p.stock + line.quantity }, { stock: p.stock }, "order:" + o.id);
    await Cart.updateOne(
      { userId: o.user },
      {
        $pull: {
          items: {
            $or: claimed.items.map((i) => ({
              productId: new mongoose.Types.ObjectId(String(i.id)),
              color: i.color || null,
            })),
          },
        },
      },
    );
    if (o.analyticsSid)
      await trackEvent(req, "purchase", {
        sessionId: o.analyticsSid,
        // Mükerrer olayı önler; özet olduğu için sipariş numarasını göstermez.
        eventId: "purchase:" + sha(o.id + o.analyticsSid),
      });
    await notifyUser(
      o.user,
      "payment_success",
      `${orderNo(o)} siparişiniz alındı. Sipariş detayları hesabınızda.`,
    );
    await notifyStaff("order_created", `${orderNo(o)} numaralı yeni sipariş oluşturuldu.`);
    notifyDiscord(orderEmbed(done || o, orderNo(o), appUrl));
    const s = await getSettings();
    for (const [, p] of applied)
      if (p.stock <= s.commerce.lowStockThreshold)
        await notifyStaff("low_stock", `${p.name} stok miktarı eşik altında (${p.stock}).`);
    return { order: done };
  };
  /* Üye iptal ettikten sonra açık kalan ödeme formundan para çekilirse
     yönetici uyarılır; sipariş canlandırılmaz. */
  const reportLatePayment = async (req, o, token) => {
    if (o.paymentMode !== "iyzico" || !token) return;
    const r = await gateway("retrieve", { locale: "tr", conversationId: o.id, token }).catch(() => null);
    if (r?.paymentStatus !== "SUCCESS") return;
    const first = await Order.findOneAndUpdate(
      { _id: o._id, status: "cancelled", paymentStatus: { $ne: "success" } },
      { $set: { paymentStatus: "success" } },
    );
    if (!first) return;
    await Payment.updateOne({ orderId: o._id }, { $set: { status: "success" } });
    await audit(req, "payment_verification", o.id, "cancelled", "success", "failed");
    await notifyStaff("late_payment", `${orderNo(o)} iptal edildikten sonra ödendi; ödeme iade edilmeli.`);
  };
  app.post("/api/orders/:id/pay", auth, async (req, res) => {
    if (!isId(req.params.id)) return res.sendStatus(404);
    const o = await Order.findOne({ _id: req.params.id, user: req.currentUser._id });
    if (!o) return res.sendStatus(404);
    const r = await finalizeOrder(req, o);
    if (r.error) return fail(res, r.status, r.error, r.code ? { code: r.code } : {});
    res.json(r.order);
  });
  /* Başarısız ya da yarım kalan iyzico ödemesini aynı siparişle yeniden açar. */
  app.post("/api/orders/:id/retry", auth, async (req, res) => {
    if (!isId(req.params.id)) return fail(res, 404, "Sipariş bulunamadı");
    const o = await Order.findOne({ _id: req.params.id, user: req.currentUser._id });
    if (!o) return fail(res, 404, "Sipariş bulunamadı");
    if (o.status !== "pending" || o.paymentMode !== "iyzico" || !iyzico)
      return fail(res, 409, "Bu sipariş için ödeme yeniden başlatılamaz.");
    // Önceki form bu arada ödendiyse ikinci kez ödeme alınmaz.
    const paid = await finalizeOrder(req, o);
    if (paid.order) return res.json({ order: paid.order });
    if (["stock_conflict", "unverified"].includes(paid.code)) return fail(res, 409, paid.error, { code: paid.code });
    const hidden = await hiddenCategories();
    const wanted = new Map();
    for (const l of o.items) wanted.set(l.id, (wanted.get(l.id) || 0) + l.quantity);
    for (const [id, quantity] of wanted) {
      const p = await Product.findById(id);
      const err = checkLine(p, quantity, hidden);
      if (err) return fail(res, 409, p ? `${p.name}: ${err}` : err);
    }
    const fresh = await Order.findById(o._id);
    const r = await startPayment(req, fresh);
    if (r.error) return fail(res, 503, r.error);
    res.json({ order: fresh, url: r.url });
  });
  /* Teslim edilen siparişte iade talebi: 14 gün içinde, bir kez. */
  const RETURN_DAYS = 14;
  app.post("/api/orders/:id/return-request", auth, async (req, res) => {
    if (!isId(req.params.id)) return fail(res, 404, "Sipariş bulunamadı");
    const o = await Order.findOne({ _id: req.params.id, user: req.currentUser._id });
    if (!o) return fail(res, 404, "Sipariş bulunamadı");
    if (o.status !== "delivered")
      return fail(res, 409, "Yalnızca teslim edilen sipariş için iade talebi açılabilir.");
    if (Date.now() - (o.deliveredAt || o.updatedAt) > RETURN_DAYS * 86400000)
      return fail(res, 409, `${RETURN_DAYS} günlük iade süresi doldu.`);
    const updated = await Order.findOneAndUpdate(
      { _id: o._id, status: "delivered", returnRequestedAt: null },
      { $set: { returnRequestedAt: new Date() } },
      { new: true },
    );
    if (!updated) return fail(res, 409, "Bu sipariş için iade talebiniz zaten alındı.");
    await notifyStaff("return_request", `${orderNo(o)} için iade talebi geldi.`);
    await notifyUser(o.user, "return_request", `${orderNo(o)} siparişiniz için iade talebiniz alındı.`);
    res.json(updated);
  });
  app.post(
    "/api/payment/callback",
    express.urlencoded({ extended: false }),
    async (req, res) => {
      if (!iyzico || typeof req.body.token !== "string")
        return res.sendStatus(400);
      const { token } = req.body;
      const o = await Order.findOne({ $or: [{ paymentToken: token }, { previousTokens: token }] });
      if (!o) return res.sendStatus(404);
      // Dönüş tek başına kanıt değildir; sonuç sağlayıcıdan sorgulanır.
      await finalizeOrder(req, o, token).catch((e) => console.error(e.message));
      res.redirect("/?payment=" + o.id);
    },
  );
  app.post("/api/orders/:id/cancel", auth, async (req, res) => {
    if (!isId(req.params.id)) return res.sendStatus(404);
    const own = await Order.findOne({ _id: req.params.id, user: req.currentUser._id });
    if (!own) return fail(res, 404, "Sipariş bulunamadı");
    if (own.status === "pending" && own.paymentMode === "iyzico" && iyzico && own.paymentToken) {
      // Para çekilmişse sipariş iptal edilmez, tamamlanır.
      const r = await finalizeOrder(req, own);
      if (r.order || ["stock_conflict", "unverified"].includes(r.code))
        return fail(res, 409, r.error || "Ödemeniz alınmış; sipariş iptal edilemez.");
    }
    const o = await Order.findOneAndUpdate(
      { _id: own._id, status: "pending" },
      { $set: { status: "cancelled" } },
      { new: true },
    );
    if (!o) return fail(res, 409, "Yalnızca ödeme bekleyen sipariş iptal edilebilir.");
    await Payment.updateOne({ orderId: o._id }, { $set: { status: "failed" } });
    await notifyUser(o.user, "order_status", `${orderNo(o)} siparişinizin durumu: İptal edildi.`);
    res.json(o);
  });
  app.get("/api/orders", auth, async (req, res) =>
    res.json(
      await Order.find({ user: req.currentUser._id }).sort({ createdAt: -1 }),
    ),
  );
  app.get("/api/orders/:id", auth, async (req, res) => {
    if (!isId(req.params.id)) return res.sendStatus(404);
    const query = { _id: req.params.id };
    if (!STAFF.includes(req.currentUser.role)) query.user = req.currentUser._id;
    const o = await Order.findOne(query);
    if (!o) return res.sendStatus(404);
    res.json(o);
  });

  /* ─── Kayıtlı yerleşimler (FR-032, BR-022, VAL-020) ─── */
  const ownDesign = (req) =>
    isId(req.params.id)
      ? Design.findOne({ _id: req.params.id, user: req.currentUser._id })
      : null;
  app.get("/api/designs", auth, async (req, res) =>
    res.json(await Design.find({ user: req.currentUser._id }).sort({ createdAt: -1 })),
  );
  app.get("/api/designs/:id", auth, async (req, res) => {
    const d = await ownDesign(req);
    if (!d) return fail(res, 404, MSG.VAL020);
    res.json(d);
  });
  /* Yeni kayıt (POST) ve var olanı güncelleme (PUT) aynı doğrulamadan geçer. */
  const saveDesign = async (req, res, existing) => {
    const s = await getSettings();
    if (!s.preview.enabled || !s.preview.saveLayoutEnabled)
      return fail(res, 403, "Yerleşim kaydetme şu anda kapalı");
    const { name, x, y, scale, rotation } = req.body;
    let { productId } = req.body;
    const onSale = await onSaleFilter();
    // Çok ürünlü sahne (takım ya da kullanıcının eklediği ürünler).
    let pieces;
    if (req.body.pieces !== undefined) {
      const raw = req.body.pieces;
      if (!Array.isArray(raw) || !raw.length || raw.length > 12)
        return fail(res, 400, "Geçersiz tasarım");
      pieces = [];
      for (const pc of raw) {
        const ok =
          pc &&
          isId(pc.productId) &&
          [pc.x, pc.z, pc.scale, pc.rotation].every(Number.isFinite) &&
          Math.abs(pc.x) <= 20 &&
          Math.abs(pc.z) <= 20 &&
          pc.scale >= 0.2 &&
          pc.scale <= 3 &&
          pc.rotation >= 0 &&
          pc.rotation <= 360;
        if (!ok) return fail(res, 400, "Geçersiz tasarım");
        const p = await Product.findOne({ _id: pc.productId, ...onSale });
        if (!p) return fail(res, 400, "Geçersiz tasarım");
        const color = colorFor(p, pc.color);
        if (color === false) return fail(res, 400, "Geçersiz renk seçimi");
        pieces.push({
          productId: pc.productId,
          x: pc.x,
          z: pc.z,
          scale: pc.scale,
          rotation: pc.rotation,
          ...(color ? { color } : {}),
        });
      }
      productId = pieces[0].productId;
    }
    if (
      typeof name !== "string" ||
      !name.trim() ||
      !isId(productId) ||
      !(await Product.exists({ _id: productId, ...onSale })) ||
      ![x, y, scale, rotation].every(Number.isFinite) ||
      Math.abs(x) > 10 ||
      Math.abs(y) > 10 ||
      scale < 0.2 ||
      scale > 3 ||
      rotation < 0 ||
      rotation > 360
    )
      return fail(res, 400, "Geçersiz tasarım");
    const data = {
      name: name.trim().slice(0, 80),
      productId,
      x,
      y,
      scale,
      rotation,
      ...(pieces ? { pieces } : {}),
    };
    if (existing) {
      existing.set(data);
      // Sahnede artık o fotoğraf yoksa eski fotoğraf da silinir.
      if (req.body.dropPhoto === true && existing.photoRef) {
        await DesignPhoto.deleteMany({ designId: existing._id });
        existing.photoRef = null;
      }
      return res.json(await existing.save());
    }
    if ((await Design.countDocuments({ user: req.currentUser._id })) >= 50)
      return fail(res, 400, "En fazla 50 yerleşim kaydedebilirsiniz");
    res.json(await Design.create({ user: req.currentUser._id, ...data }));
  };
  app.post("/api/designs", auth, roles(...BUYERS), (req, res) => saveDesign(req, res));
  app.put("/api/designs/:id", auth, roles(...BUYERS), async (req, res) => {
    const d = await ownDesign(req);
    if (!d) return fail(res, 404, MSG.VAL020);
    await saveDesign(req, res, d);
  });
  app.delete("/api/designs/:id", auth, async (req, res) => {
    const d = await ownDesign(req);
    if (!d) return fail(res, 404, MSG.VAL020);
    await DesignPhoto.deleteMany({ designId: d._id });
    await d.deleteOne();
    res.json({ ok: true });
  });
  /* Bahçe fotoğrafı: yalnızca üye kaydetmeyi seçerse; tür/boyut sunucuda
     doğrulanır, dosya yalnızca görüntü olarak geri verilir (BR-020/021, NFR-13). */
  const sniffImage = (buf) => {
    if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)
      return "image/jpeg";
    if (
      buf.length > 8 &&
      buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    )
      return "image/png";
    return null;
  };
  app.put(
    "/api/designs/:id/photo",
    auth,
    express.raw({ type: () => true, limit: "16mb" }),
    async (req, res) => {
      const d = await ownDesign(req);
      if (!d) return fail(res, 404, MSG.VAL020);
      const s = await getSettings();
      const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const declared = (req.get("content-type") || "").split(";")[0];
      const type = sniffImage(buf);
      if (!["image/jpeg", "image/png"].includes(declared) || !type || type !== declared)
        return fail(res, 415, MSG.VAL016);
      if (buf.length > s.preview.maxPhotoMb * 1024 * 1024)
        return fail(res, 413, MSG.VAL017);
      await DesignPhoto.deleteMany({ designId: d._id });
      const photo = await DesignPhoto.create({
        user: req.currentUser._id,
        designId: d._id,
        contentType: type,
        data: buf,
        size: buf.length,
      });
      d.photoRef = String(photo._id);
      await d.save();
      res.json(d);
    },
  );
  app.get("/api/designs/:id/photo", auth, async (req, res) => {
    const d = await ownDesign(req);
    if (!d || !d.photoRef) return fail(res, 404, MSG.VAL020);
    const photo = await DesignPhoto.findOne({ _id: d.photoRef, user: req.currentUser._id });
    if (!photo) return fail(res, 404, MSG.VAL020);
    res.set({
      "Content-Type": photo.contentType,
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": "inline",
      "Cache-Control": "private, no-store",
      "Content-Security-Policy": "default-src 'none'",
    });
    res.send(photo.data);
  });

  /* ─── Bildirimler ─── */
  const notificationQuery = (u) => ({
    $or: [
      { recipientId: u._id },
      ...(STAFF.includes(u.role) ? [{ audience: "staff" }] : []),
      ...(u.role === "admin" ? [{ audience: "admin" }] : []),
    ],
  });
  const notificationView = (n, u) => {
    const { readBy = [], ...rest } = n;
    return { ...rest, read: n.read || readBy.some((id) => id.equals(u._id)) };
  };
  // Kişiye özel bildirimde "read", ortak personel bildiriminde kişinin kendi işareti.
  const markRead = async (u, ids) => {
    const mine = { ...notificationQuery(u), ...(ids ? { _id: { $in: ids } } : {}) };
    await Notification.updateMany({ $and: [mine, { recipientId: u._id }] }, { $set: { read: true } });
    await Notification.updateMany(
      { $and: [mine, { recipientId: null }] },
      { $addToSet: { readBy: u._id } },
    );
  };
  app.get("/api/notifications", auth, async (req, res) => {
    const list = await Notification.find(notificationQuery(req.currentUser))
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();
    res.json(list.map((n) => notificationView(n, req.currentUser)));
  });
  app.post("/api/notifications/read-all", auth, async (req, res) => {
    await markRead(req.currentUser);
    res.json({ ok: true });
  });
  app.post("/api/notifications/:id/read", auth, async (req, res) => {
    if (!isId(req.params.id)) return res.sendStatus(404);
    await markRead(req.currentUser, [req.params.id]);
    const n = await Notification.findOne({
      _id: req.params.id,
      ...notificationQuery(req.currentUser),
    }).lean();
    if (!n) return res.sendStatus(404);
    res.json(notificationView(n, req.currentUser));
  });

  /* ─── Yönetim (FR-015/016/018, BR-009/011) ─── */
  app.get("/api/admin", auth, roles(...STAFF), async (req, res) =>
    res.json({
      products: await Product.find().sort({ createdAt: 1 }),
      categories: await Category.find().sort({ name: 1 }),
      orderCount: await Order.countDocuments(),
      lowStockThreshold: (await getSettings()).commerce.lowStockThreshold,
      users:
        req.currentUser.role === "admin"
          ? await User.find().select("name email role createdAt")
          : [],
    }),
  );
  /* Sipariş listesi: durum süzgeci, arama (sipariş no, ad, telefon, ürün) ve sayfalama. */
  const ORDERS_PER_PAGE = 25;
  app.get("/api/admin/orders", auth, roles(...STAFF), async (req, res) => {
    const filter = {};
    if (ORDER_STATUSES.includes(req.query.status)) filter.status = req.query.status;
    if (req.query.returns === "1") Object.assign(filter, { status: "delivered", returnRequestedAt: { $ne: null } });
    const q = typeof req.query.q === "string" ? req.query.q.trim().replace(/^#/, "").slice(0, 80) : "";
    if (q) {
      const rx = { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };
      filter.$or = [{ address: rx }, { phone: rx }, { "items.name": rx }];
      if (/^[a-f\d]{4,24}$/i.test(q))
        filter.$or.push({
          $expr: { $regexMatch: { input: { $toString: "$_id" }, regex: q.toLowerCase() + "$" } },
        });
    }
    const total = await Order.countDocuments(filter);
    const pages = Math.max(1, Math.ceil(total / ORDERS_PER_PAGE));
    const page = Math.min(pages, Math.max(1, Math.floor(Number(req.query.page)) || 1));
    const orders = await Order.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * ORDERS_PER_PAGE)
      .limit(ORDERS_PER_PAGE);
    res.json({ orders, total, page, pages });
  });
  const MODEL_URL =
    /^(|builtin:(chair|sofa|table|lounger)|https:\/\/[^\s"'<>]+\.(glb|gltf)(\?[^\s"'<>]*)?|\/uploads\/[a-zA-Z0-9_-]+\.glb)$/;
  // Ürün fotoğrafı: HTTPS adresi, hazır /images/… görseli ya da yüklenen /uploads/… dosyası.
  const MAX_IMAGES = 8;
  const validImageRef = (v) =>
    typeof v === "string" &&
    v.length <= 500 &&
    (/^https:\/\/[^\s"'<>]+$/.test(v) ||
      /^\/images\/[a-zA-Z0-9_-]+\.(png|jpg|webp)$/.test(v) ||
      (UPLOAD_PATH.test(v) && !v.endsWith(".glb")));
  // Kapak = images[0]. Eski istemci yalnızca image gönderirse kapak değişir,
  // diğer fotoğraflar korunur. Galerisi olmayan eski ürünlerde images = [image].
  const normalizeImages = (data, body, before = {}) => {
    const old = Array.isArray(before.images) ? before.images : [];
    if (Array.isArray(body.images)) {
      if (body.images.length) data.image = body.images[0];
    } else if (body.image !== undefined) {
      data.images = [body.image, ...old.filter((x) => x !== before.image && x !== body.image)];
    } else if (!old.length) {
      data.images = typeof data.image === "string" ? [data.image] : [];
    }
    return data;
  };
  const validColors = (c) =>
    c === undefined ||
    (Array.isArray(c) &&
      c.length <= 8 &&
      c.every(
        (x) =>
          x &&
          (x.name === undefined || (typeof x.name === "string" && x.name.length <= 30)) &&
          (x.image === undefined || x.image === "" || validImageRef(x.image)) &&
          typeof x.hex === "string" &&
          /^#[0-9a-fA-F]{6}$/.test(x.hex),
      ) &&
      new Set(c.map((x) => x.hex.toLowerCase())).size === c.length);
  /* Hatalı alanın adı ("field") formda işaretlenir. */
  const productError = (p) => {
    const text = (v, max) => v === undefined || v === null || (typeof v === "string" && v.length <= max);
    if (!validPrice(p.price)) return { error: MSG.VAL009, field: "price" };
    if (!Number.isInteger(p.stock) || p.stock < 0) return { error: MSG.VAL009, field: "stock" };
    const checks = {
      name: typeof p.name === "string" && p.name.trim() && p.name.length <= 120,
      status: PRODUCT_STATUSES.includes(p.status),
      images:
        validImageRef(p.image) &&
        Array.isArray(p.images) &&
        p.images.length >= 1 &&
        p.images.length <= MAX_IMAGES &&
        p.images.every(validImageRef) &&
        new Set(p.images).size === p.images.length,
      model3dUrl: typeof (p.model3dUrl ?? "") === "string" && MODEL_URL.test(p.model3dUrl ?? ""),
      color: p.color === undefined || p.color === null || /^#[0-9a-fA-F]{6}$/.test(p.color),
      description: text(p.description, 1000),
      material: text(p.material, 200),
      widthCm: validProductSize(p.widthCm),
      depthCm: validProductSize(p.depthCm),
      heightCm: validProductSize(p.heightCm),
      colors: validColors(p.colors),
    };
    const field = Object.keys(checks).find((k) => !checks[k]);
    if (field) return { error: MSG.VAL013, field };
    const size = unrealisticSize(p);
    return size ? { error: size, field: "widthCm" } : null;
  };
  /* Sitedeki dosyaya işaret eden yeni fotoğraf gerçekten var mı? (HTTPS
     adresleri yönetici formunda, tarayıcıda yüklenerek denetlenir.) */
  const missingImage = async (images, known = []) => {
    for (const url of images)
      if (!known.includes(url) && !url.startsWith("https://") && !(await localImage(url))) return url;
    return null;
  };
  const resolveCategory = async (body) => {
    if (isId(body.categoryId)) return Category.findById(body.categoryId);
    if (typeof body.category === "string")
      return Category.findOne({ name: body.category });
    return null;
  };
  const PRODUCT_FIELDS = [
    "name",
    "price",
    "stock",
    "status",
    "image",
    "images",
    "description",
    "material",
    "color",
    "colors",
    "model3dUrl",
    "widthCm",
    "depthCm",
    "heightCm",
  ];
  const pickProduct = (b) =>
    Object.fromEntries(
      PRODUCT_FIELDS.filter((k) => b[k] !== undefined).map((k) => [k, b[k]]),
    );
  // Adı boş bırakılan renk Pantone adını alır; Pantone kodu HEX'ten hesaplanır.
  const normalizeColors = (data) => {
    if (Array.isArray(data.colors)) data.colors = data.colors.map(withPantone);
    return data;
  };
  const duplicateName = (name, exceptId) =>
    Product.exists({
      name: { $regex: "^" + name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$", $options: "i" },
      ...(exceptId ? { _id: { $ne: exceptId } } : {}),
    });
  /* ─── Ürün dosyaları: fotoğraf ve GLB yükleme, fotoğraftan 3D ─── */
  app.get("/api/admin/media/config", auth, roles(...STAFF), (req, res) =>
    res.json({ storage: storageMode(), model3d: model3dEnabled() && Boolean(storageMode()), maxImages: MAX_IMAGES }),
  );
  const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
  app.post(
    "/api/admin/uploads",
    auth,
    roles(...STAFF),
    express.raw({ type: () => true, limit: MAX_GLB_BYTES + 1024 }),
    async (req, res) => {
      if (!storageMode()) return fail(res, 503, "Dosya deposu ayarlı değil (CLOUDINARY_URL)");
      const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const type = sniffFile(buf);
      if (!type) return fail(res, 415, "Yalnızca JPEG, PNG, WebP fotoğraf ya da GLB model yüklenebilir.");
      if (type !== "model/gltf-binary" && buf.length > MAX_IMAGE_BYTES)
        return fail(res, 413, "Fotoğraf 5 MB sınırını aşıyor.");
      try {
        const url = await saveFile(buf, type);
        await audit(req, "file_upload", undefined, undefined, { url, type, size: buf.length });
        res.json({ url, type });
      } catch (e) {
        fail(res, 502, e.message);
      }
    },
  );
  const MODEL_JOBS_PER_DAY = 20; // maliyeti sınırlar (~0,30 $/üretim)
  const localImage = async (url) => {
    let buf = await readLocal(url);
    if (!buf && /^\/images\/[a-zA-Z0-9_-]+\.(png|jpg|webp)$/.test(url))
      for (const dir of ["dist", "public"]) {
        buf = await fsp.readFile(dir + url).catch(() => null);
        if (buf) break;
      }
    const type = buf && sniffFile(buf);
    return type && type.startsWith("image/") ? `data:${type};base64,${buf.toString("base64")}` : null;
  };
  app.post("/api/admin/model3d/jobs", auth, roles(...STAFF), async (req, res) => {
    if (!model3dEnabled() || !storageMode())
      return fail(res, 503, "Fotoğraftan 3D üretim ayarlı değil (FAL_KEY ve CLOUDINARY_URL)");
    const imageUrl = req.body?.imageUrl;
    if (!validImageRef(imageUrl)) return fail(res, 400, MSG.VAL013, { field: "imageUrl" });
    const input = imageUrl.startsWith("https://") ? imageUrl : await localImage(imageUrl);
    if (!input) return fail(res, 400, "Fotoğraf okunamadı");
    // Kota önce ayrılır: aynı anda gelen istekler sınırı aşamaz. Ayrılan kayıt
    // kendinden önceki kayıtlarla sayılır; sınır aşıldıysa ya da gönderim
    // başarısızsa kayıt silinir.
    const since = new Date(Date.now() - 86400000);
    const job = await ModelJob.create({ user: req.currentUser._id, imageUrl });
    const rank = await ModelJob.countDocuments({
      createdAt: { $gte: since },
      $or: [{ createdAt: { $lt: job.createdAt } }, { createdAt: job.createdAt, _id: { $lte: job._id } }],
    });
    if (rank > MODEL_JOBS_PER_DAY) {
      await job.deleteOne();
      return fail(res, 429, `Günlük 3D üretim sınırına (${MODEL_JOBS_PER_DAY}) ulaşıldı.`);
    }
    try {
      Object.assign(job, await submitJob(input));
      await job.save();
      await audit(req, "model3d_generate", job.id, undefined, { imageUrl });
      res.json({ _id: job.id, status: job.status });
    } catch (e) {
      await job.deleteOne();
      fail(res, 502, e.message);
    }
  });
  const jobView = (j) => ({
    _id: j.id,
    status: j.status === "saving" ? "running" : j.status,
    resultUrl: j.resultUrl || null,
    previewUrl: j.previewUrl || null,
    error: j.error || null,
  });
  app.get("/api/admin/model3d/jobs/:id", auth, roles(...STAFF), async (req, res) => {
    if (!isId(req.params.id)) return res.sendStatus(404);
    let job = await ModelJob.findById(req.params.id);
    if (!job) return res.sendStatus(404);
    if (["done", "failed"].includes(job.status) || !model3dEnabled()) return res.json(jobView(job));
    // "saving" 3 dakikadan uzun sürdüyse (sunucu yeniden başladıysa) iş yeniden alınabilir.
    const stale = new Date(Date.now() - 180000);
    if (job.status === "saving" && job.updatedAt > stale) return res.json(jobView(job));
    try {
      const status = await jobStatus(job.statusUrl);
      if (status !== "done") {
        job.status = status;
        if (status === "failed") job.error = "3D üretimi başarısız oldu. Başka bir fotoğrafla deneyin.";
        await job.save();
        return res.json(jobView(job));
      }
      // Aynı anda gelen iki yoklamadan yalnızca biri dosyayı kopyalar.
      const claimed = await ModelJob.findOneAndUpdate(
        { _id: job._id, $or: [{ status: { $in: ["queued", "running"] } }, { status: "saving", updatedAt: { $lte: stale } }] },
        { $set: { status: "saving" } },
        { new: true },
      );
      if (!claimed) return res.json(jobView(await ModelJob.findById(job._id)));
      job = claimed;
      try {
        const { buf, preview } = await fetchResult(job.responseUrl);
        if (sniffFile(buf) !== "model/gltf-binary") throw Error("3D servisi GLB döndürmedi");
        job.resultUrl = await saveFile(buf, "model/gltf-binary");
        job.previewUrl = preview;
        job.status = "done";
      } catch (e) {
        job.status = "failed";
        job.error = e.message;
      }
      await job.save();
      res.json(jobView(job));
    } catch (e) {
      // Geçici ağ hatası: iş bozulmaz, istemci tekrar yoklar.
      res.json({ ...jobView(job), warning: e.message });
    }
  });
  app.post("/api/admin/products", auth, roles(...STAFF), async (req, res) => {
    const data = normalizeImages(
      { status: "published", model3dUrl: "", ...pickProduct(req.body) },
      req.body,
    );
    const c = await resolveCategory(req.body);
    const err = productError({ ...data, category: c?.name });
    if (err) return fail(res, 400, err.error, { field: err.field });
    if (!c) return fail(res, 400, MSG.VAL013, { field: "categoryId" });
    const missing = await missingImage(data.images);
    if (missing) return fail(res, 400, "Fotoğraf bulunamadı: " + missing, { field: "images" });
    normalizeColors(data);
    if (await duplicateName(data.name))
      return fail(res, 400, "Bu adda bir ürün zaten var.", { field: "name" });
    const p = await Product.create({
      ...data,
      name: data.name.trim(),
      categoryId: c._id,
      category: c.name,
    });
    await audit(req, "product_create", p.id, undefined, pickProduct(p.toObject()));
    res.json(p);
  });
  app.patch("/api/admin/products/:id", auth, roles(...STAFF), async (req, res) => {
    if (!isId(req.params.id)) return res.sendStatus(404);
    const p = await Product.findById(req.params.id);
    if (!p) return res.sendStatus(404);
    const before = pickProduct(p.toObject());
    const data = normalizeImages({ ...before, ...pickProduct(req.body) }, req.body, before);
    const err = productError({ ...data, category: p.category });
    if (err) return fail(res, 400, err.error, { field: err.field });
    const missing = await missingImage(data.images, before.images);
    if (missing) return fail(res, 400, "Fotoğraf bulunamadı: " + missing, { field: "images" });
    if (req.body.colors !== undefined) normalizeColors(data);
    let c = null;
    if (req.body.categoryId !== undefined || req.body.category !== undefined) {
      c = await resolveCategory(req.body);
      if (!c) return fail(res, 400, MSG.VAL013, { field: "categoryId" });
    }
    if (await duplicateName(data.name, p._id))
      return fail(res, 400, "Bu adda bir ürün zaten var.", { field: "name" });
    // Yalnızca değişen alanlar yazılır: açıklama düzenlenirken satılan ürünün
    // stoğu eski sayıya dönmez.
    data.name = data.name.trim();
    const update = Object.fromEntries(
      Object.entries(data).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(before[k])),
    );
    if (c) Object.assign(update, { categoryId: c._id, category: c.name });
    // expectedStock: yöneticinin formda gördüğü stok. Bu arada değiştiyse uyarılır.
    const seenStock = req.body.expectedStock;
    const stockGiven = req.body.stock !== undefined;
    const saved =
      stockGiven && Number.isInteger(seenStock) && seenStock !== before.stock
        ? null
        : await Product.findOneAndUpdate(
            { _id: p._id, ...("stock" in update ? { stock: before.stock } : {}) },
            { $set: update },
            { new: true },
          );
    if (!saved) {
      const now = await Product.findById(p._id).select("stock").lean();
      return fail(
        res,
        409,
        `Siz düzenlerken stok ${now?.stock ?? "?"} olarak değişti. Stok alanını kontrol edip yeniden kaydedin.`,
        { field: "stock", stock: now?.stock },
      );
    }
    // BR-011: stok/fiyat/durum değişimi denetim kaydına yazılır.
    const after = pickProduct(saved.toObject());
    const changed = Object.keys(after).filter(
      (k) => JSON.stringify(after[k]) !== JSON.stringify(before[k]),
    );
    if (changed.length)
      await audit(
        req,
        changed.some((k) => ["stock", "price"].includes(k))
          ? "stock_price_change"
          : "product_update",
        p.id,
        Object.fromEntries(changed.map((k) => [k, before[k]])),
        Object.fromEntries(changed.map((k) => [k, after[k]])),
      );
    res.json(saved);
  });
  // "Masalar", "masalar" ve "MASALAR" aynı ad sayılır (Türkçe harf kuralıyla).
  const categoryTaken = async (name, exceptId) => {
    const key = name.toLocaleLowerCase("tr");
    return (await Category.find({}, "name").lean()).some(
      (c) => !c._id.equals(exceptId) && c.name.toLocaleLowerCase("tr") === key,
    );
  };
  const CATEGORY_TAKEN = "Bu adda bir kategori zaten var.";
  app.post("/api/admin/categories", auth, roles(...STAFF), async (req, res) => {
    const name = typeof req.body.name === "string" ? req.body.name.trim() : "";
    if (!name || name.length > 40) return fail(res, 400, MSG.VAL013, { field: "name" });
    if (await categoryTaken(name)) return fail(res, 400, CATEGORY_TAKEN, { field: "name" });
    const c = await Category.create({ name });
    await audit(req, "category_create", c.id, undefined, { name });
    res.json(c);
  });
  app.delete("/api/admin/categories/:id", auth, roles(...STAFF), async (req, res) => {
    if (!isId(req.params.id)) return res.sendStatus(404);
    const c = await Category.findById(req.params.id);
    if (!c) return res.sendStatus(404);
    const used = await Product.countDocuments({ categoryId: c._id });
    if (used)
      return fail(res, 409, `Bu kategoride ${used} ürün var. Önce ürünleri başka kategoriye taşıyın.`);
    await c.deleteOne();
    await audit(req, "category_delete", c.id, { name: c.name }, undefined);
    res.json({ ok: true });
  });
  app.patch("/api/admin/categories/:id", auth, roles(...STAFF), async (req, res) => {
    if (!isId(req.params.id)) return res.sendStatus(404);
    const c = await Category.findById(req.params.id);
    if (!c) return res.sendStatus(404);
    const before = { name: c.name, isActive: c.isActive };
    if (req.body.name !== undefined) {
      const name = typeof req.body.name === "string" ? req.body.name.trim() : "";
      if (!name || name.length > 40) return fail(res, 400, MSG.VAL013, { field: "name" });
      if (await categoryTaken(name, c._id)) return fail(res, 400, CATEGORY_TAKEN, { field: "name" });
      c.name = name;
    }
    if (req.body.isActive !== undefined) {
      if (typeof req.body.isActive !== "boolean") return fail(res, 400, MSG.VAL013);
      c.isActive = req.body.isActive;
    }
    await c.save();
    await Product.updateMany({ categoryId: c._id }, { $set: { category: c.name } });
    await audit(req, "category_update", c.id, before, { name: c.name, isActive: c.isActive });
    res.json(c);
  });
  const STATUS_TEXT = {
    preparing: "Hazırlanıyor",
    shipped: "Kargolandı",
    delivered: "Teslim edildi",
    returned: "İade edildi",
  };
  app.patch("/api/admin/orders/:id", auth, roles(...STAFF), async (req, res) => {
    if (!isId(req.params.id)) return res.sendStatus(404);
    const o = await Order.findById(req.params.id);
    if (!o) return res.sendStatus(404);
    const from = o.status;
    if (!canTransition(from, req.body.status)) {
      await audit(req, "order_status", o.id, from, req.body.status, "rejected");
      return fail(res, 400, MSG.VAL014);
    }
    const updated = await Order.findOneAndUpdate(
      { _id: o._id, status: from },
      {
        $set: {
          status: req.body.status,
          ...(req.body.status === "delivered" ? { deliveredAt: new Date() } : {}),
          ...(req.body.status === "returned" ? { restocked: req.body.restock === true } : {}),
        },
      },
      { new: true },
    );
    if (!updated) return fail(res, 409, MSG.VAL014);
    await audit(req, "order_status", o.id, from, updated.status);
    // İade edilen ürün yeniden satılabilir durumdaysa yönetici stoğa ekletir.
    if (updated.restocked)
      for (const l of updated.items) {
        const p = await Product.findByIdAndUpdate(l.id, { $inc: { stock: l.quantity } }, { new: true });
        if (p)
          await audit(req, "stock_change", l.id, { stock: p.stock - l.quantity }, { stock: p.stock }, "return:" + o.id);
      }
    notifyDiscord({
      content: `${orderNo(o)} siparişi: ${STATUS_TEXT[updated.status] || updated.status} (${req.currentUser.name})`,
    });
    await notifyUser(
      o.user,
      "order_status",
      `${orderNo(o)} siparişinizin durumu: ${STATUS_TEXT[updated.status]}.`,
    );
    res.json(updated);
  });
  app.patch("/api/admin/users/:id", auth, roles("admin"), async (req, res) => {
    if (
      req.params.id === String(req.currentUser._id) ||
      !ROLES.includes(req.body.role)
    )
      return fail(res, 400, "Kendi rolünüzü değiştiremezsiniz veya rol geçersiz");
    if (!isId(req.params.id)) return res.sendStatus(404);
    const before = await User.findById(req.params.id);
    if (!before) return res.sendStatus(404);
    const u = await User.findByIdAndUpdate(
      req.params.id,
      { role: req.body.role },
      { new: true },
    );
    await audit(req, "role_update", u.id, { role: before.role }, { role: u.role });
    res.json(view(u));
  });

  /* ─── Parametrik ayarlar (FR-024, BR-017, BR-T01/T02) ─── */
  app.get("/api/admin/settings", auth, roles("admin"), async (req, res) =>
    res.json(await getSettings()),
  );
  app.put("/api/admin/settings", auth, roles("admin"), async (req, res) => {
    const { errors, values } = validateSettings(req.body || {});
    if (errors.length)
      return fail(res, 400, "Parametre değerlerini kontrol ediniz.", { fields: errors });
    const before = await getSettings();
    // base: formun açıldığı andaki değerler. Aynı alanı bu arada başka bir
    // yönetici değiştirdiyse üzerine yazılmaz.
    const base = req.body.base || {};
    const stale = Object.entries(values).flatMap(([g, obj]) =>
      Object.keys(obj)
        .filter((k) => base[g]?.[k] !== undefined && base[g][k] !== before[g][k])
        .map((k) => `${g}.${k}`),
    );
    if (stale.length)
      return fail(res, 409, "Bu ayarı siz düzenlerken başka bir yönetici değiştirdi. Güncel değeri kontrol edin.", {
        fields: stale,
        settings: before,
      });
    const $set = { updatedBy: req.currentUser._id };
    for (const [g, obj] of Object.entries(values))
      for (const [k, v] of Object.entries(obj)) $set[`${g}.${k}`] = v;
    await Setting.updateOne({ key: "global" }, { $set, $inc: { version: 1 } });
    const after = await getSettings();
    await audit(
      req,
      "settings_update",
      "settings",
      { version: before.version, commerce: before.commerce, analytics: before.analytics, preview: before.preview },
      { version: after.version, commerce: after.commerce, analytics: after.analytics, preview: after.preview },
    );
    res.json(after);
  });
  // Aktif bir indirim kodu varken ödeme ekranında kod alanı gizli kalmasın:
  // chk_coupon_enabled kapalıysa açılır (FR-009) ve denetim kaydına yazılır (BR-T02).
  const enableCouponField = async (req) => {
    const before = await getSettings();
    if (before.commerce.couponEnabled) return true;
    await Setting.updateOne(
      { key: "global" },
      { $set: { "commerce.couponEnabled": true }, $inc: { version: 1 } },
    );
    const after = await getSettings();
    await audit(
      req,
      "settings_update",
      "settings",
      { version: before.version, commerce: { couponEnabled: false } },
      { version: after.version, commerce: { couponEnabled: true } },
    );
    return true;
  };
  app.get("/api/admin/coupons", auth, roles("admin"), async (req, res) =>
    res.json(await Coupon.find().sort({ createdAt: -1 })),
  );
  app.post("/api/admin/coupons", auth, roles("admin"), async (req, res) => {
    const code = typeof req.body.code === "string" ? req.body.code.trim().toUpperCase() : "";
    const { type, value } = req.body;
    if (
      !/^[A-Z0-9_-]{3,20}$/.test(code) ||
      !["fixed", "percent"].includes(type) ||
      !Number.isFinite(value) ||
      value <= 0 ||
      (type === "percent" && value > 100) ||
      (await Coupon.exists({ code }))
    )
      return fail(res, 400, MSG.VAL013);
    const c = await Coupon.create({ code, type, value });
    await audit(req, "coupon_create", c.id, undefined, { code, type, value });
    const couponEnabled = await enableCouponField(req);
    res.json({ ...c.toJSON(), couponEnabled });
  });
  app.patch("/api/admin/coupons/:id", auth, roles("admin"), async (req, res) => {
    if (!isId(req.params.id) || typeof req.body.isActive !== "boolean")
      return fail(res, 400, MSG.VAL013);
    const c = await Coupon.findByIdAndUpdate(
      req.params.id,
      { isActive: req.body.isActive },
      { new: true },
    );
    if (!c) return res.sendStatus(404);
    await audit(req, "coupon_update", c.id, undefined, { isActive: c.isActive });
    const couponEnabled = c.isActive ? await enableCouponField(req) : undefined;
    res.json({ ...c.toJSON(), couponEnabled });
  });
  const USER_EVENTS = [
    "role_update",
    "password_change",
    "password_reset_request",
    "password_reset",
    "email_change",
    "login_failed",
  ];
  app.get("/api/admin/audit", auth, roles("admin"), async (req, res) => {
    const filter = {};
    if (typeof req.query.eventType === "string" && req.query.eventType)
      filter.eventType = req.query.eventType;
    const rows = await AuditLog.find(filter).sort({ occurredAt: -1 }).limit(200).lean();
    // Kayıt kimliklerini okunur adlara çevir: ürün/kategori adı, indirim kodu,
    // kullanıcı, sipariş numarası. İşlemi yapanın adı da eklenir.
    const idsOf = (types) => [
      ...new Set(
        rows.filter((r) => types.includes(r.eventType) && isId(r.targetId)).map((r) => r.targetId),
      ),
    ];
    const [products, categories, coupons, users, actors] = await Promise.all([
      Product.find(
        { _id: { $in: idsOf(["product_create", "product_update", "stock_price_change", "stock_change"]) } },
        "name",
      ).lean(),
      Category.find({ _id: { $in: idsOf(["category_create", "category_update", "category_delete"]) } }, "name").lean(),
      Coupon.find({ _id: { $in: idsOf(["coupon_create", "coupon_update"]) } }, "code").lean(),
      User.find({ _id: { $in: idsOf(USER_EVENTS) } }, "name email").lean(),
      User.find({ _id: { $in: [...new Set(rows.map((r) => r.actorId).filter(Boolean))] } }, "name").lean(),
    ]);
    const names = new Map([
      ...products.map((x) => [String(x._id), x.name]),
      ...categories.map((x) => [String(x._id), x.name]),
      ...coupons.map((x) => [String(x._id), x.code]),
      ...users.map((x) => [String(x._id), `${x.name} (${x.email})`]),
    ]);
    const actorNames = new Map(actors.map((x) => [String(x._id), x.name]));
    res.json(
      rows.map((r) => ({
        ...r,
        actorName: r.actorId ? actorNames.get(String(r.actorId)) || null : null,
        targetLabel:
          r.eventType === "settings_update"
            ? "Parametrik ayarlar"
            : ["order_status", "payment_verification"].includes(r.eventType) && r.targetId
              ? "Sipariş " + orderNo({ _id: r.targetId })
              : names.get(r.targetId) || r.targetId || null,
      })),
    );
  });

  /* ─── Raporlar (FR-020/021/022/025, BR-013/014/016, VAL-011/012) ─── */
  const reportData = async (req) => {
    const s = await getSettings();
    const tz = s.analytics.reportTimezone;
    const { from, to } = req.query;
    if (!from || !to) return { error: MSG.VAL012 };
    const start = zonedDayStart(from, tz);
    const endDay = zonedDayStart(to, tz);
    if (!start || !endDay) return { error: MSG.VAL012 };
    if (start > endDay) return { error: MSG.VAL011 };
    const end = new Date(endDay.getTime() + 86400000);
    const windowMs = s.analytics.abandonmentHours * 3600000;
    const events = await Event.find({
      occurredAt: { $gte: start, $lt: new Date(end.getTime() + windowMs) },
    }).lean();
    const inRange = events.filter((e) => e.occurredAt < end);
    const sessionsWith = (type) =>
      new Set(inRange.filter((e) => e.eventType === type).map((e) => e.sessionId));
    // BR-013: checkout_start yapan tekil oturumun ilk başlatma anı + pencere içinde purchase var mı?
    const firstCheckout = new Map();
    for (const e of inRange)
      if (e.eventType === "checkout_start") {
        const t = firstCheckout.get(e.sessionId);
        if (!t || e.occurredAt < t) firstCheckout.set(e.sessionId, e.occurredAt);
      }
    let purchasedAfterCheckout = 0;
    for (const [sid, t] of firstCheckout)
      if (
        events.some(
          (e) =>
            e.eventType === "purchase" &&
            e.sessionId === sid &&
            e.occurredAt >= t &&
            e.occurredAt - t <= windowMs,
        )
      )
        purchasedAfterCheckout++;
    const viewSessions = sessionsWith("product_view");
    const purchaseSessions = sessionsWith("purchase");
    const cartSessions = sessionsWith("add_to_cart");
    const cartNoBuy = [...cartSessions].filter((sid) => !purchaseSessions.has(sid)).length;
    const pct = (num, den) => (den ? Math.round((num / den) * 10000) / 100 : null);
    // Satın alma KPI'ı: başarılı ödeme ile eşleşen siparişler (olay değil).
    const paidStatuses = ["paid", "demo_paid", "preparing", "shipped", "delivered"];
    const orders = await Order.find({
      status: { $in: paidStatuses },
      createdAt: { $gte: start, $lt: end },
    }).lean();
    const byProduct = new Map();
    const row = (id) => {
      const key = String(id);
      if (!byProduct.has(key))
        byProduct.set(key, { productId: key, views: 0, addToCart: 0, purchasedQty: 0, orders: 0 });
      return byProduct.get(key);
    };
    for (const e of inRange) {
      if (!e.productId) continue;
      if (e.eventType === "product_view") row(e.productId).views++;
      if (e.eventType === "add_to_cart") row(e.productId).addToCart++;
    }
    for (const o of orders)
      for (const i of o.items) {
        const r = row(i.id);
        r.purchasedQty += i.quantity;
        r.orders++;
      }
    const names = await Product.find({ _id: { $in: [...byProduct.keys()] } }).select("name").lean();
    const products = [...byProduct.values()]
      .map((r) => ({
        ...r,
        name: names.find((n) => String(n._id) === r.productId)?.name || "Silinmiş ürün",
      }))
      .sort((a, b) => b.views - a.views);
    return {
      range: { from, to, timezone: tz, abandonmentHours: s.analytics.abandonmentHours },
      lastUpdated: new Date(),
      kpis: {
        productViews: inRange.filter((e) => e.eventType === "product_view").length,
        addToCart: inRange.filter((e) => e.eventType === "add_to_cart").length,
        checkoutSessions: firstCheckout.size,
        purchases: orders.length,
        abandonmentRate: pct(firstCheckout.size - purchasedAfterCheckout, firstCheckout.size),
        cartAddNoPurchaseRate: pct(cartNoBuy, cartSessions.size),
        conversionRate: pct(
          [...purchaseSessions].filter((sid) => viewSessions.has(sid)).length,
          viewSessions.size,
        ),
      },
      labels: {
        productViews: "olay sayısı",
        addToCart: "olay sayısı",
        checkoutSessions: "tekil oturum",
        purchases: "başarılı ödemeli sipariş",
        abandonmentRate: "tekil oturum oranı (%)",
        cartAddNoPurchaseRate: "tekil oturum oranı (%)",
        conversionRate: "tekil oturum oranı (%)",
      },
      products,
    };
  };
  /* ─── Panel özeti: aylık sipariş/ciro, en çok satan, iade ve (admin) site davranışı ─── */
  app.get("/api/admin/dashboard", auth, roles(...STAFF), async (req, res) => {
    const s = await getSettings();
    const tz = s.analytics.reportTimezone;
    const nowYm = new Date().toLocaleDateString("sv-SE", { timeZone: tz }).slice(0, 7);
    const ym = /^\d{4}-(0[1-9]|1[0-2])$/.test(req.query.month || "") ? req.query.month : nowYm;
    const [y, m] = ym.split("-").map(Number);
    const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
    const start = zonedDayStart(ym + "-01", tz);
    const end = zonedDayStart(next + "-01", tz);
    const sold = ["paid", "demo_paid", "preparing", "shipped", "delivered"];
    const orders = await Order.find({
      status: { $in: [...sold, "returned"] },
      createdAt: { $gte: start, $lt: end },
    }).lean();
    const tally = (list) => {
      const map = new Map();
      for (const o of list)
        for (const i of o.items) {
          const r = map.get(i.id) || { productId: i.id, name: i.name, quantity: 0 };
          r.quantity += i.quantity;
          map.set(i.id, r);
        }
      return [...map.values()].sort((a, b) => b.quantity - a.quantity);
    };
    const kept = orders.filter((o) => sold.includes(o.status));
    const out = {
      month: ym,
      timezone: tz,
      orderCount: kept.length,
      // Seçilen aydan bağımsızdır: önceki aydan kalan sipariş de kargo bekler.
      awaitingShipment: await Order.countDocuments({ status: { $in: ["paid", "demo_paid", "preparing"] } }),
      topProducts: tally(kept).slice(0, 5),
      returnedCount: orders.filter((o) => o.status === "returned").length,
      returnedProducts: tally(orders.filter((o) => o.status === "returned")).slice(0, 5),
    };
    if (req.currentUser.role === "admin") {
      const revenue = (list) => Math.round(list.reduce((a, o) => a + toKurus(o.total), 0)) / 100;
      out.revenue = revenue(kept);
      out.returnedAmount = revenue(orders.filter((o) => o.status === "returned"));
      const [accepted, rejected] = await Promise.all([
        ConsentLog.countDocuments({ analytics: true, at: { $gte: start, $lt: end } }),
        ConsentLog.countDocuments({ analytics: false, at: { $gte: start, $lt: end } }),
      ]);
      const dwell = await Event.find({
        eventType: "dwell",
        occurredAt: { $gte: start, $lt: end },
      }).lean();
      const group = (keyFn) => {
        const map = new Map();
        for (const e of dwell) {
          const k = keyFn(e);
          if (!k) continue;
          const r = map.get(k) || { key: k, totalSec: 0, visits: 0 };
          r.totalSec += e.durationSec || 0;
          r.visits++;
          map.set(k, r);
        }
        return [...map.values()]
          .map((r) => ({ ...r, avgSec: Math.round(r.totalSec / r.visits) }))
          .sort((a, b) => b.totalSec - a.totalSec);
      };
      const byProduct = group((e) => e.productId && String(e.productId)).slice(0, 10);
      const names = await Product.find({ _id: { $in: byProduct.map((r) => r.key) } })
        .select("name")
        .lean();
      out.consent = { accepted, rejected };
      out.dwellByPage = group((e) => e.page);
      out.dwellByProduct = byProduct.map((r) => ({
        ...r,
        name: names.find((n) => String(n._id) === r.key)?.name || "Silinmiş ürün",
      }));
    }
    res.json(out);
  });
  app.get("/api/reports/summary", auth, roles(...STAFF), async (req, res) => {
    const r = await reportData(req);
    if (r.error) return fail(res, 400, r.error);
    res.json(r);
  });
  app.get("/api/reports/summary.csv", auth, roles(...STAFF), async (req, res) => {
    const r = await reportData(req);
    if (r.error) return fail(res, 400, r.error);
    const esc = (v) => {
      let s = String(v ?? "");
      if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // CSV formül enjeksiyonunu önle
      return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [
      ["Dönem", `${r.range.from} – ${r.range.to} (${r.range.timezone})`],
      ["Ürün görüntüleme (olay)", r.kpis.productViews],
      ["Sepete ekleme (olay)", r.kpis.addToCart],
      ["Ödeme başlatan tekil oturum", r.kpis.checkoutSessions],
      ["Satın alma (başarılı sipariş)", r.kpis.purchases],
      ["Sepet terk oranı %", r.kpis.abandonmentRate ?? "Veri yok"],
      ["Sepete ekleyip almayan oturum %", r.kpis.cartAddNoPurchaseRate ?? "Veri yok"],
      ["Dönüşüm oranı % (oturum)", r.kpis.conversionRate ?? "Veri yok"],
      [],
      ["Ürün", "Görüntüleme", "Sepete ekleme", "Satılan adet", "Sipariş"],
      ...r.products.map((p) => [p.name, p.views, p.addToCart, p.purchasedQty, p.orders]),
    ];
    res.set({
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="rapor-${r.range.from}-${r.range.to}.csv"`,
    });
    res.send("﻿" + lines.map((l) => l.map(esc).join(";")).join("\n"));
  });

  /*  Canlı ziyaretçi sayacı (SSE) */
  const visitors = new Set();
  const broadcast = () => {
    const data = `data: ${JSON.stringify({ count: visitors.size })}\n\n`;
    for (const res of visitors) res.write(data);
  };
  
  app.get("/api/visitors/stream", (req, res) => {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.flushHeaders?.();
    res.write(`retry: 5000\n`);
    visitors.add(res);
    res.write(`data: ${JSON.stringify({ count: visitors.size })}\n\n`);
    broadcast();
    const beat = setInterval(() => res.write(`: canlı\n\n`), 20000);
    beat.unref?.();
    req.on("close", () => {
      clearInterval(beat);
      visitors.delete(res);
      broadcast();
    });
  });
  // Anahtar "ziyaretçi|sekme": aynı tarayıcının iki sekmesi tek kişi sayılır.
  const seen = new Map();
  const part = (v) => String(v || "").slice(0, 40);
  const visitKey = (q) => part(q.id) + "|" + part(q.tab);
  app.get("/api/visitors/count", (req, res) => {
    const now = Date.now();
    if (req.query.id) seen.set(visitKey(req.query), now);
    for (const [k, t] of seen) if (now - t > 25000) seen.delete(k);
    res.json({ count: new Set([...seen.keys()].map((k) => k.split("|")[0])).size });
  });
  // Sekme kapanınca tarayıcı buraya haber verir; haber gelmezse 25 sn kuralı işler.
  app.post("/api/visitors/leave", (req, res) => {
    seen.delete(visitKey(req.query));
    res.status(204).end();
  });

  app.use("/api", (req, res) => fail(res, 404, "Bulunamadı"));
  app.use((e, req, res, next) => {
    if (e.type === "entity.too.large") return fail(res, 413, MSG.VAL017);
    console.error(e.message);
    res
      .status(e.name === "CastError" ? 400 : 500)
      .json({ error: "İşlem tamamlanamadı. Bilgileri kontrol edin." });
  });
  return app;
}

/* ─── Şema geçişleri: eski veriyi SRS modeline taşır (idempotent) ─── */
const CATEGORY_MODELS = {
  "Oturma Grupları": "builtin:sofa",
  Sandalyeler: "builtin:chair",
  Masalar: "builtin:table",
  Şezlonglar: "builtin:lounger",
};
export async function migrate() {
  await getSettings();
  const s = await Setting.findOne({ key: "global" });
  if (!s.schemaVersion) {
    // Rol adları SRS 2.1'e göre: user→customer, admin→manager, superadmin→admin
    const users = User.collection;
    await users.updateMany({ role: "admin" }, { $set: { role: "manager" } });
    await users.updateMany({ role: "superadmin" }, { $set: { role: "admin" } });
    await users.updateMany({ role: "user" }, { $set: { role: "customer" } });
    await Setting.updateOne({ key: "global" }, { $set: { schemaVersion: 2 } });
  }
  // Anonim ölçüm kayıtlarından üye ve sipariş bağlantısı temizlenir.
  await Event.collection.updateMany(
    { $or: [{ userId: { $exists: true } }, { orderId: { $exists: true } }] },
    { $unset: { userId: "", orderId: "" } },
  );
  const products = Product.collection;
  for (const name of await products.distinct("category"))
    if (name && !(await Category.exists({ name })))
      await Category.create({ name }).catch(() => {});
  for (const c of await Category.find())
    await products.updateMany(
      { category: c.name, categoryId: { $exists: false } },
      { $set: { categoryId: c._id } },
    );
  await products.updateMany({ status: { $exists: false } }, { $set: { status: "published" } });
  for (const [name, model] of Object.entries(CATEGORY_MODELS))
    await products.updateMany(
      { category: name, model3dUrl: { $exists: false } },
      { $set: { model3dUrl: model } },
    );
  await products.updateMany({ model3dUrl: { $exists: false } }, { $set: { model3dUrl: "builtin:chair" } });
  // Çoklu fotoğraf: galerisi olmayan ürünlerde kapak tek fotoğraftır.
  await products.updateMany(
    { image: { $type: "string" }, $or: [{ images: { $exists: false } }, { images: { $size: 0 } }] },
    [{ $set: { images: ["$image"] } }],
  );
  // Kullanıcı testi (madde 6): tek kanepe "4 kişilik takım" olarak anlatılıyordu.
  await products.updateMany(
    { name: "Luna Bahçe Oturma Grubu", description: { $regex: "4 kişilik takım" } },
    {
      $set: {
        name: "Luna Üç Kişilik Bahçe Kanepesi",
        description: LUNA_DESCRIPTION,
      },
    },
  );
  // Kullanıcı testi (madde 7): türüne göre gerçekçi olmayan ölçüler türün
  // varsayılanına çekilir; yönetici panelden düzeltebilir.
  for (const doc of await products.find({}).toArray()) {
    const msg = unrealisticSize(doc);
    const k = kindOf(doc);
    if (!msg || !k) continue;
    const r = SIZE_RANGES[k],
      d = DEFAULT_SIZES[k];
    const fix = {};
    for (const [field, key] of [["widthCm", "w"], ["depthCm", "d"], ["heightCm", "h"]]) {
      const v = doc[field];
      if (Number.isFinite(v) && (v < r[key][0] || v > r[key][1])) fix[field] = d[key];
    }
    await products.updateOne({ _id: doc._id }, { $set: fix });
    console.log(`Ölçü düzeltildi: ${doc.name}`, fix);
  }
  // FR-034: ölçüsü olmayan temsili modelli ürünlere türün varsayılan ölçüsü.
  for (const [kind, s] of Object.entries(DEFAULT_SIZES))
    await products.updateMany(
      { model3dUrl: "builtin:" + kind, widthCm: { $exists: false } },
      { $set: { widthCm: s.w, depthCm: s.d, heightCm: s.h } },
    );
}
const LUNA_DESCRIPTION =
  "Bambu iskeletli, üç kişilik bahçe kanepesi. Yumuşak oturma ve sırt minderleri, iki dekoratif kırlentle gelir; açık havada uzun sohbetler için.";
export async function seed() {
  for (const name of Object.keys(CATEGORY_MODELS))
    if (!(await Category.exists({ name }))) await Category.create({ name }).catch(() => {});
  if (await Product.countDocuments()) return;
  const cat = async (name) => (await Category.findOne({ name }))._id;
  await Product.insertMany([
    {
      name: "Luna Üç Kişilik Bahçe Kanepesi",
      category: "Oturma Grupları",
      categoryId: await cat("Oturma Grupları"),
      price: 24990,
      stock: 12,
      image: "/images/product-sofa.png",
      description: LUNA_DESCRIPTION,
      color: "#b79b77",
      model3dUrl: "builtin:sofa",
      widthCm: 200,
      depthCm: 85,
      heightCm: 80,
    },
    {
      name: "Terra Örgü Sandalye",
      category: "Sandalyeler",
      categoryId: await cat("Sandalyeler"),
      price: 3490,
      stock: 28,
      image: "/images/product-chair.png",
      description:
        "Hafif, dayanıklı ve zamansız. El örgüsü dokusuyla bahçenizin yeni favorisi.",
      color: "#ae8358",
      model3dUrl: "builtin:chair",
      widthCm: 58,
      depthCm: 60,
      heightCm: 85,
    },
    {
      name: "Olive Ahşap Bahçe Masası",
      category: "Masalar",
      categoryId: await cat("Masalar"),
      price: 8990,
      stock: 8,
      image: "/images/product-table.png",
      description:
        "Altı kişilik geniş yüzey ve masif ahşap tasarım. Güneşli kahvaltılara davet.",
      color: "#98734e",
      model3dUrl: "builtin:table",
      widthCm: 180,
      depthCm: 90,
      heightCm: 75,
    },
    {
      name: "Soleil Şezlong",
      category: "Şezlonglar",
      categoryId: await cat("Şezlonglar"),
      price: 6490,
      stock: 16,
      image: "/images/product-lounger.png",
      description:
        "Ayarlanabilir sırt desteği ve rahat minder. Kendinize ayırdığınız anlar için.",
      color: "#d0bc95",
      model3dUrl: "builtin:lounger",
      widthCm: 70,
      depthCm: 195,
      heightCm: 85,
    },
  ]);
}