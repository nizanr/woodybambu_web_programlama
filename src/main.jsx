import React, { useEffect, useState, useRef, useCallback, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import {
  api,
  money,
  ROLE_LABELS,
  SESSION_ENDED,
  VAL,
  istanbulDate,
  stockText,
} from "./util.js";
const Studio = lazy(() => import("./Studio"));
const Admin = lazy(() => import("./Admin"));
import Balcony from "./Balcony.jsx";
import { InfoPage, NotFound, INFO_PAGES, infoHref } from "./Info.jsx";
import { AuthForm, ForgotForm, ResetForm } from "./Auth.jsx";
import { AddressForm } from "./Address.jsx";
import { CartPanel, lineKey, roomOf } from "./CartPanel.jsx";
import { OrdersPanel } from "./OrdersPanel.jsx";
import { ColorImage, Gallery } from "./ProductImage.jsx";
import { matchesSearch, materialOf } from "./search.js";
import "@fontsource-variable/dm-sans";
import "@fontsource-variable/manrope";
import "./style.css";

/* ─── Scroll Reveal Hook ─── */
function useScrollReveal() {
  useEffect(() => {
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      document.querySelectorAll('.reveal, .reveal-left, .reveal-right').forEach(el => el.classList.add('visible'));
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.add('visible');
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
    const targets = document.querySelectorAll('.reveal, .reveal-left, .reveal-right');
    targets.forEach(el => observer.observe(el));
    return () => observer.disconnect();
  });
}

/* ─── Parallax Hook ─── */
function useParallax() {
  useEffect(() => {
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;
    const hero = document.querySelector('.hero-image');
    if (!hero) return;
    let ticking = false;
    const onScroll = () => {
      if (!ticking) {
        ticking = true;
        requestAnimationFrame(() => {
          const scrollY = window.scrollY;
          hero.style.transform = `scale(1.03) translateY(${scrollY * 0.25}px)`;
          ticking = false;
        });
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  });
}

/* ─── Navbar Scroll Hook ─── */
function useNavbarScroll() {
  useEffect(() => {
    const navbar = document.querySelector('.navbar');
    if (!navbar) return;
    let ticking = false;
    const onScroll = () => {
      if (!ticking) {
        ticking = true;
        requestAnimationFrame(() => {
          if (window.scrollY > 60) {
            navbar.classList.add('scrolled');
          } else {
            navbar.classList.remove('scrolled');
          }
          ticking = false;
        });
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  });
}

/* Canlı Ziyaretçi Sayacı (SSE) ─── */
function useVisitorCount() {
  const [count, setCount] = useState(0);
  useEffect(() => {
    let id = localStorage.getItem("ziyaretci");
    if (!id) {
      id = Math.random().toString(36).slice(2) + Date.now();
      localStorage.setItem("ziyaretci", id);
    }
    const ask = () =>
      api("/api/visitors/count?id=" + id)
        .then((d) => setCount(d.count))
        .catch(() => {});
    ask();
    const timer = setInterval(ask, 10000);
    return () => clearInterval(timer);
  }, []);
  return count;
}

  const [count, setCount] = useState(0);
  useEffect(() => {
    let es;
    try {
      es = new EventSource('/api/visitors/stream');
      es.onmessage = (e) => {
        try {
          const data = JSON.parse(e.data);
          if (Number.isInteger(data.count)) setCount(data.count);
        } catch {}
      };
      // Bağlantı koparsa EventSource kendisi yeniden bağlanır; sayı donmaz
      // Bu arada son sayı sunucudan bir kez okunur.
      es.onerror = () => {
        fetch('/api/visitors/count').then(r => r.json()).then(d => {
          if (Number.isInteger(d.count)) setCount(d.count);
        }).catch(() => {});
      };
    } catch {
      fetch('/api/visitors/count').then(r => r.json()).then(d => {
        if (Number.isInteger(d.count)) setCount(d.count);
      }).catch(() => {});
    }
    return () => es?.close();
  }, []);
  return count;
}

/* Adres çubuğu ↔ ekran: bilgi sayfaları ?sayfa=, katalog süzgeçleri
   ?kategori= &ara= &sirala=. Böylece yenileme, geri tuşu ve paylaşım çalışır. */
const ABOUT = "hikayemiz";
const SORTS = ["featured", "low", "high"];
const readUrl = () => {
  const q = new URLSearchParams(location.search);
  const k = q.get("sayfa");
  const page =
    location.pathname !== "/"
      ? "notfound"
      : k === null
        ? "home"
        : k === ABOUT
          ? "about"
          : INFO_PAGES[k]
            ? "info:" + k
            : "notfound";
  return {
    page,
    category: q.get("kategori") || "Tümü",
    search: q.get("ara") || "",
    sort: SORTS.includes(q.get("sirala")) ? q.get("sirala") : "featured",
  };
};
const catalogUrl = ({ category, search, sort }) => {
  const q = new URLSearchParams();
  if (category !== "Tümü") q.set("kategori", category);
  if (search.trim()) q.set("ara", search.trim());
  if (sort !== "featured") q.set("sirala", sort);
  return q.size ? "/?" + q : "/";
};
/* Açık pencere tarayıcı geçmişinde bir adımdır: telefonda geri tuşu sayfadan
   çıkmak yerine pencereyi kapatır. */
const inModalEntry = () => Boolean(history.state?.wbModal);
const navigate = (url) =>
  inModalEntry() ? history.replaceState({}, "", url) : history.pushState({}, "", url);
const PAYMENT_KEY = "wb.payment";
const EMPTY_CART = { items: [], summary: null };

function App() {
  const start = useRef(null);
  start.current ??= readUrl();
  const [products, setProducts] = useState([]),
    // undefined: oturum henüz sorgulanıyor (çıkış yapılmış gibi görünmesin).
    [user, setUser] = useState(undefined),
    [page, setPage] = useState(start.current.page),
    [category, setCategory] = useState(start.current.category),
    [search, setSearch] = useState(start.current.search),
    [sort, setSort] = useState(start.current.sort),
    [modal, setModal] = useState(null),
    [selected, setSelected] = useState(null),
    [studioSet, setStudioSet] = useState(null),
    [toast, setToast] = useState(""),
    [toastHiding, setToastHiding] = useState(false),
    [orders, setOrders] = useState([]),
    [payment, setPayment] = useState(null),
    [paymentResult, setPaymentResult] = useState(null),
    [loadError, setLoadError] = useState(""),
    [productsReady, setProductsReady] = useState(false),
    [resetToken, setResetToken] = useState(""),
    [pageKey, setPageKey] = useState(0);
  const visitorCount = useVisitorCount();
  useEffect(() => {
    if (!modal) return;
    const previous = document.activeElement;
    const focusTimer = setTimeout(
      () => document.querySelector(".modal button, .modal input")?.focus(),
      150,
    );
    const keydown = (e) => {
      if (e.key === "Escape") {
        closeRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      const controls = [
        ...document.querySelectorAll(
          ".modal button:not(:disabled), .modal input, .modal select, .modal textarea, .modal a[href]",
        ),
      ].filter((el) => el.getClientRects().length);
      if (!controls.length) return;
      const first = controls[0],
        last = controls.at(-1);
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", keydown);
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      clearTimeout(focusTimer);
      document.removeEventListener("keydown", keydown);
      document.body.style.overflow = oldOverflow;
      previous?.focus();
    };
  }, [modal]);
  /* Pencere açılınca geçmişe bir adım eklenir, kapanınca geri alınır. */
  const skipPop = useRef(false);
  const modalOpen = Boolean(modal);
  useEffect(() => {
    if (modalOpen) {
      if (!inModalEntry()) history.pushState({ wbModal: true }, "", location.href);
    } else if (inModalEntry()) {
      skipPop.current = true;
      history.back();
    }
  }, [modalOpen]);
  const closeRef = useRef(() => {});
  const [cart, setCart] = useState(EMPTY_CART),
    [cartError, setCartError] = useState(""),
    [cartStale, setCartStale] = useState(false),
    [adding, setAdding] = useState([]),
    [couponText, setCouponText] = useState(""),
    [couponError, setCouponError] = useState(""),
    [loginNotice, setLoginNotice] = useState(""),
    [allNotifications, setAllNotifications] = useState(false),
    [settings, setSettings] = useState(null),
    [categories, setCategories] = useState([]),
    [consent, setConsent] = useState(undefined),
    [addresses, setAddresses] = useState([]),
    [addressChoice, setAddressChoice] = useState("new"),
    [notifications, setNotifications] = useState([]),
    [coupon, setCoupon] = useState(""),
    [visible, setVisible] = useState(8),
    [afterLogin, setAfterLogin] = useState(null),
    [picked, setPicked] = useState({}),
    [editRequest, setEditRequest] = useState(null),
    [tabRequest, setTabRequest] = useState(null);
  const staffModalShown = useRef(false);
  const overlayPress = useRef(false);
  const notify = (s) => { setToastHiding(false); setToast(s); };
  const isBuyer = user?.role === "customer";
  const isStaff = ["manager", "admin"].includes(user?.role);
  // Admin sitenin müşteri yüzünü görmez; yalnızca yönetim paneli açılır.
  const adminOnly = user?.role === "admin";
  const shownPage = adminOnly ? "admin" : page;
  const panelView = shownPage === "admin";
  const openPanel = (tab) => {
    setTabRequest({ tab, n: Date.now() });
    setModal(null);
    setPage("admin");
    window.scrollTo(0, 0);
  };
  // Yönetici personel: giriş yapınca ve sayfa yenilenince müşteri sitesi yerine
  // doğrudan gelen siparişler ekranı açılır. Marka simgesi müşteri sitesini açar.
  useEffect(() => {
    if (user?.role === "manager" && !staffModalShown.current) {
      staffModalShown.current = true;
      openPanel("orders");
    }
    if (!user) staffModalShown.current = false;
  }, [user?.role]);
  const previewOn = settings?.preview.enabled !== false;
  const refreshProducts = () =>
    api("/api/products").then(setProducts).catch(() => {});
  const loadProducts = () =>
    api("/api/products")
      .then((p) => {
        setProducts(p);
        setProductsReady(true);
        setLoadError("");
        return p;
      })
      .catch((e) => {
        setLoadError("Ürünler yüklenemedi. " + e.message);
      });
  const cartQuery = (params = {}, code = coupon) => {
    const q = new URLSearchParams(params);
    if (code) q.set("coupon", code);
    return q.size ? "?" + q : "";
  };
  const loadCart = async (code = coupon) => {
    if (!isBuyer) return;
    setCartError("");
    try {
      const next = await api("/api/cart" + cartQuery({}, code));
      setCart(next);
      return next;
    } catch (e) {
      setCartError(e.message);
    }
  };
  const loadAddresses = () =>
    api("/api/addresses")
      .then((list) => {
        setAddresses(list);
        setAddressChoice((cur) =>
          list.some((a) => a._id === cur && a.phone) ? cur : list.find((a) => a.phone)?._id || "new",
        );
      })
      .catch(() => {});
  const loadNotifications = () =>
    api("/api/notifications").then(setNotifications).catch(() => {});
  useEffect(() => {
    // Önceki üyenin sepeti, kodu ve adresleri yeni oturuma taşınmaz.
    setCart(EMPTY_CART);
    setCartError("");
    setCoupon("");
    setCouponText("");
    setCouponError("");
    setAddresses([]);
    setAddressChoice("new");
    setNotifications([]);
    setAllNotifications(false);
    setOrders([]);
    if (!user) return;
    if (user.role === "customer") {
      const wish = pendingAdd.current;
      pendingAdd.current = null;
      // Girişten önce "Sepete ekle" denmişse ürün seçilen rengiyle eklenir.
      if (wish) addToCart(wish.p, { color: wish.color }).then((ok) => ok || loadCart(""));
      else loadCart("");
    }
    loadAddresses();
    loadNotifications();
  }, [user?.id]);
  // Başka sekmede değişen sepet eski hâliyle onaylanmasın.
  useEffect(() => {
    if (modal === "cart" && user) loadCart();
    if (modal === "account" && user) loadNotifications();
  }, [modal]);
  /* Sunucu oturumu geçersiz sayarsa sayfa giriş yapılmış görünmeye devam etmez. */
  const userRef = useRef();
  userRef.current = user;
  const modalRef = useRef();
  modalRef.current = modal;
  useEffect(() => {
    const onEnd = () => {
      if (!userRef.current) return;
      userRef.current = null;
      setUser(null);
      setPage((p) => (p === "admin" ? "home" : p));
      setAfterLogin(["cart", "account"].includes(modalRef.current) ? modalRef.current : null);
      setLoginNotice("Oturumunuz sona erdi. Devam etmek için yeniden giriş yapın.");
      setModal("login");
    };
    window.addEventListener(SESSION_ENDED, onEnd);
    return () => window.removeEventListener(SESSION_ENDED, onEnd);
  }, []);
  useEffect(() => {
    setVisible(settings?.commerce.pageSize || 8);
  }, [category, search, settings]);
  const saveConsent = async (value) => {
    try {
      const r = await api("/api/consent", {
        method: "POST",
        body: JSON.stringify({ analytics: value }),
      });
      setConsent(r.analytics);
    } catch (e) {
      notify(e.message);
    }
  };
  const trackView = (p) => {
    if (consent !== true || !settings?.analytics.optionalAnalytics || isStaff) return;
    api("/api/events", {
      method: "POST",
      body: JSON.stringify({
        eventType: "product_view",
        productId: p._id,
        ...(globalThis.crypto?.randomUUID ? { eventId: crypto.randomUUID() } : {}),
      }),
    }).catch(() => {});
  };
  /* Sitede geçirilen süre: yalnızca analitik izni verilmişse, sayfa/ürün
     değiştiğinde veya sekme gizlenirken gönderilir. */
  const dwellKey =
    modal === "studio" ? "studio" : modal === "detail" ? "product" : modal === "cart" ? "cart"
    : page === "home" ? "home" : "other";
  const dwellProduct = ["studio", "detail"].includes(modal) ? selected?._id : undefined;
  const dwellOn = consent === true && settings?.analytics.optionalAnalytics && !isStaff;
  useEffect(() => {
    if (!dwellOn) return;
    let since = performance.now();
    const flush = () => {
      const sec = Math.round((performance.now() - since) / 1000);
      since = performance.now();
      if (sec < 1) return;
      const body = JSON.stringify({
        eventType: "dwell",
        page: dwellKey,
        durationSec: sec,
        ...(dwellProduct ? { productId: dwellProduct } : {}),
      });
      const sent = navigator.sendBeacon?.(
        "/api/events",
        new Blob([body], { type: "application/json" }),
      );
      if (!sent)
        fetch("/api/events", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
          keepalive: true,
        }).catch(() => {});
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") flush();
      else since = performance.now();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [dwellOn, dwellKey, dwellProduct]);
  const openDetail = (p) => {
    setModal("detail");
    setSelected(p);
    trackView(p);
  };
  /* FR-027: 3D önizleme ziyaretçi dahil herkese açıktır. */
  const wantStudio = useRef(null);
  const studioDraft = useRef(null);
  const openStudio = (p, set) => {
    if (!productsReady && !p) {
      // Ürün listesi henüz gelmedi: gelince stüdyo kendiliğinden açılır.
      wantStudio.current = true;
      notify(loadError || "Ürünler yükleniyor, stüdyo birazdan açılacak…");
      return;
    }
    studioDraft.current = null;
    const target =
      p?.model3dUrl && p.isActive !== false
        ? p
        : products.find((x) => x.model3dUrl && x.isActive !== false);
    if (!previewOn || !target) return notify(VAL.VAL018);
    // set: balkon önerisindeki takımın parçaları (plan konumlarıyla).
    setStudioSet(set?.length ? set : null);
    setSelected(target);
    setModal("studio");
  };
  useEffect(() => {
    if (!productsReady || !wantStudio.current) return;
    wantStudio.current = null;
    if (!modal) openStudio();
  }, [productsReady]);
  /* opts: { color, quantity, quiet } — 3D sahnedeki ürünler toplu eklenirken
     kullanılır. Başarılıysa true döner. */
  const pendingAdd = useRef(null);
  const colorOf = (p, opts = {}) =>
    opts.color ?? picked[p._id] ?? p.colorOptions?.[0]?.hex ?? "";
  const add = async (p, opts = {}) => {
    if (!user) {
      pendingAdd.current = { p, color: colorOf(p, opts) };
      setAfterLogin(modal === "detail" ? "detail" : null);
      setLoginNotice("Giriş yaptığınızda seçtiğiniz ürün sepetinize eklenecek.");
      setModal("login");
      return;
    }
    if (!isBuyer) return notify("Yönetici hesabıyla sipariş verilemez.");
    return addToCart(p, opts);
  };
  const addToCart = async (p, opts = {}) => {
    const color = colorOf(p, opts);
    const key = p._id + "|" + color;
    // Aynı ürünün isteği sürerken ikinci tıklama yeni adet eklemez.
    if (addingRef.current.has(key)) return false;
    addingRef.current.add(key);
    setAdding([...addingRef.current]);
    try {
      const ok = await queueCart(
        "/api/cart/items",
        {
          method: "POST",
          body: JSON.stringify({
            productId: p._id,
            ...(opts.quantity > 1 ? { quantity: opts.quantity } : {}),
            ...(color ? { color } : {}),
          }),
        },
        {},
        p.name,
      );
      if (ok && !opts.quiet) notify("Ürün sepetinize eklendi");
      if (!ok) refreshProducts();
      return ok;
    } finally {
      addingRef.current.delete(key);
      setAdding([...addingRef.current]);
    }
  };
  const addingRef = useRef(new Set());
  const isAdding = (p) => adding.some((k) => k.startsWith(p._id + "|"));
  /* Sepet adedi: ekran hemen güncellenir (iyimser), istekler sırayla
     gönderilir; art arda hızlı tıklamalar kaybolmaz. Sunucunun son yanıtı
     (fiyat, kargo, stok) ekrandaki değerin yerine geçer; o ana kadar toplam
     yerine "hesaplanıyor" yazar. Başarılıysa true döner. */
  const cartQueue = useRef(Promise.resolve());
  const pendingCart = useRef(0);
  const queueCart = (url, opts, params = {}, label = "") => {
    pendingCart.current++;
    setCartStale(true);
    const run = cartQueue.current.then(async () => {
      let next,
        ok = true;
      try {
        next = await api(url + cartQuery(params), opts);
      } catch (e) {
        ok = false;
        notify((label ? label + ": " : "") + e.message);
      }
      pendingCart.current--;
      if (pendingCart.current === 0) {
        if (ok) {
          setCart(next);
          setCartError("");
        } else await loadCart();
        if (pendingCart.current === 0) setCartStale(false);
      }
      return ok;
    });
    cartQueue.current = run;
    return run;
  };
  const stepQuantity = (line, delta) => {
    const now = cart.items.find((i) => lineKey(i) === lineKey(line)) || line;
    const room = roomOf(cart, now);
    // Stok adedin altına indiyse "−" doğrudan alınabilecek adede götürür.
    const quantity = delta < 0 ? Math.min(now.quantity + delta, Math.max(room, 1)) : now.quantity + delta;
    if (quantity < 1) return;
    if (quantity > room)
      return notify(line.name + ": en fazla " + line.stock + " adet alabilirsiniz.");
    setCart((c) => ({
      ...c,
      items: c.items.map((i) => (lineKey(i) === lineKey(line) ? { ...i, quantity } : i)),
    }));
    return queueCart(
      "/api/cart/items/" + line.productId,
      { method: "PATCH", body: JSON.stringify({ quantity }) },
      { color: line.color || "" },
    );
  };
  const removeLine = async (line) => {
    setCart((c) => ({ ...c, items: c.items.filter((i) => lineKey(i) !== lineKey(line)) }));
    if (
      await queueCart(
        "/api/cart/items/" + line.productId,
        { method: "DELETE" },
        { color: line.color || "" },
      )
    )
      notify(line.name + " sepetten çıkarıldı.");
  };
  const applyCoupon = async (code) => {
    const next = await loadCart(code);
    if (!next) return;
    if (next.summary.couponValid) {
      setCoupon(code);
      setCouponError("");
      return;
    }
    setCouponError("İndirim kodu geçersiz");
    setCoupon("");
    if (coupon) loadCart("");
  };
  const clearCoupon = () => {
    setCoupon("");
    setCouponText("");
    setCouponError("");
    loadCart("");
  };
  const saveAddress = async (body) => {
    const saved = await api("/api/addresses", { method: "POST", body: JSON.stringify(body) });
    await loadAddresses();
    setAddressChoice(saved._id);
    return saved._id;
  };
  const placeOrder = async ({ addressId }) => {
    if (couponText.trim() && couponText.trim() !== coupon) {
      setCouponError("Bu kod henüz uygulanmadı.");
      throw Error("Yazdığınız indirim kodu uygulanmadı. “Uygula”ya basın ya da kutuyu temizleyin.");
    }
    try {
      const r = await api("/api/orders", {
        method: "POST",
        body: JSON.stringify({
          addressId,
          acceptTerms: true,
          couponCode: cart.summary?.couponCode,
          // Üyenin ekranda gördüğü içerik; değiştiyse sunucu yeniden onay ister.
          cartSignature: cart.signature,
        }),
      });
      if (r.url) {
        location.href = r.url;
        return;
      }
      await api("/api/orders/" + r.order._id + "/pay", { method: "POST" });
    } catch (e) {
      if (e.data?.cart) setCart(e.data.cart);
      else loadCart();
      refreshProducts();
      throw e;
    }
    setCoupon("");
    setCouponText("");
    await loadCart("");
    refreshProducts();
    notify("Demo sipariş oluşturuldu. Gerçek ödeme alınmadı.");
    await openOrders();
  };
  const count = cart.items.reduce((s, i) => s + i.quantity, 0);
  useEffect(() => {
    // Oturum ayrı ve önce sorgulanır: ürün listesi gelene kadar "çıkış
    // yapılmış" görünüm gösterilmez (madde 41).
    api("/api/me")
      .then(setUser)
      .catch(() => setUser(null));
    // Her istek bağımsızdır: biri başarısız olursa katalog yine açılır.
    loadProducts().then((p) => p && openLinkedProduct(p));
    api("/api/payment-config").then(setPayment).catch(() => {});
    api("/api/settings/public").then(setSettings).catch(() => {});
    api("/api/categories").then(setCategories).catch(() => {});
    api("/api/consent").then((c) => setConsent(c.analytics)).catch(() => {});
    const params = new URLSearchParams(location.search);
    const resetToken = params.get("reset");
    if (resetToken && /^[a-f\d]{64}$/.test(resetToken)) {
      setResetToken(resetToken);
      setModal("reset");
    }
    // Ödeme dönüşü adreste kalmaz; giriş gerekirse sonuç girişten sonra gösterilir.
    const paid = params.get("payment");
    if (paid) sessionStorage.setItem(PAYMENT_KEY, paid);
    if (resetToken || paid) history.replaceState({}, "", "/");
  }, []);
  /* Paylaşılan ürün bağlantısı: /?urun=<id> */
  const openLinkedProduct = async (list) => {
    const id = new URLSearchParams(location.search).get("urun");
    if (!id) return;
    history.replaceState(history.state, "", "/");
    let p = list.find((x) => x._id === id);
    if (!p) p = await api("/api/products/" + encodeURIComponent(id)).catch(() => null);
    if (!p) return notify("Bağlantıdaki ürün bulunamadı. Diğer ürünlerimize göz atabilirsiniz.");
    setSelected(p);
    setModal("detail");
  };
  useEffect(() => {
    const id = sessionStorage.getItem(PAYMENT_KEY);
    if (!id || user === undefined) return;
    if (!user) {
      setLoginNotice("Ödemenizin sonucunu görmek için siparişi verdiğiniz hesapla giriş yapın.");
      setModal("login");
      return;
    }
    sessionStorage.removeItem(PAYMENT_KEY);
    api("/api/orders/" + encodeURIComponent(id) + "/pay", { method: "POST" })
      .then(() => ({
        title: "Ödemeniz alındı",
        text: "Siparişiniz oluşturuldu. Durumunu Siparişlerim bölümünden takip edebilirsiniz.",
      }))
      .catch((e) => ({
        title:
          e.code === "stock_conflict"
            ? "Siparişiniz tamamlanamadı"
            : e.code === "payment_failed"
              ? "Ödeme başarısız"
              : "Ödeme sonucu doğrulanamadı",
        text:
          e.code === "payment_failed"
            ? e.message + " Siparişlerim bölümünden ödemeyi yeniden deneyebilir ya da siparişi iptal edebilirsiniz."
            : e.message === "Ödeme doğrulanıyor."
              ? "Ödemeniz henüz onaylanmadı. Birkaç dakika sonra Siparişlerim bölümünden kontrol edin."
              : e.message,
      }))
      .then((r) => {
        setPaymentResult(r);
        setModal("payment");
        loadCart("");
        refreshProducts();
      });
  }, [user?.id, user === undefined]);
  useEffect(() => {
    if (toast) {
      const t = setTimeout(() => {
        setToastHiding(true);
        setTimeout(() => { setToast(""); setToastHiding(false); }, 350);
      }, 4650);
      return () => clearTimeout(t);
    }
  }, [toast]);
  /* Animation hooks */
  useScrollReveal();
  useParallax();
  useNavbarScroll();
  const openOrders = async () => {
    try {
      setOrders(await api("/api/orders"));
      setModal("orders");
    } catch (e) {
      if (e.code !== "auth") notify(e.message);
    }
  };
  let shown = products.filter(
    (p) => (category === "Tümü" || category === p.category) && matchesSearch(p, search),
  );
  // Kategori listesi gelmezse sekmeler ürünlerden çıkarılır.
  const categoryNames = categories.length
    ? categories.map((c) => c.name)
    : [...new Set(products.map((p) => p.category))];
  useEffect(() => {
    if (category !== "Tümü" && categories.length && !categories.some((c) => c.name === category))
      setCategory("Tümü");
  }, [categories]);
  useEffect(() => {
    if (page !== "home" || location.pathname !== "/") return;
    // Ürün bağlantısı işlenene kadar adres değiştirilmez.
    if (/[?&](urun|reset|payment)=/.test(location.search)) return;
    history.replaceState(history.state, "", catalogUrl({ category, search, sort }));
  }, [page, category, search, sort]);
  if (sort === "low") shown.sort((a, b) => a.price - b.price);
  if (sort === "high") shown.sort((a, b) => b.price - a.price);
  const go = (nextPage, url) => {
    navigate(url);
    setModal(null);
    setPage(nextPage);
    window.scrollTo(0, 0);
  };
  const openInfo = (k) => go("info:" + k, infoHref(k));
  const openAbout = () => go("about", infoHref(ABOUT));
  const goHome = () => go("home", catalogUrl({ category, search, sort }));
  // Yeni sayfa açılınca klavye odağı altbilgide kalmaz, sayfa başlığına geçer.
  const firstPage = useRef(true);
  useEffect(() => {
    if (firstPage.current) {
      firstPage.current = false;
      return;
    }
    if (page === "home" || page === "admin") return;
    const h = document.querySelector("main h1");
    if (!h) return;
    h.tabIndex = -1;
    h.focus({ preventScroll: true });
  }, [page]);
  const closeModal = () => {
    // Stüdyodan girişe geçen üye vazgeçerse yerleşimine döner.
    const back = ["login", "register", "forgot"].includes(modal) && afterLogin === "studio" ? "studio" : null;
    setModal(back);
    setAfterLogin(null);
    setLoginNotice("");
    pendingAdd.current = null;
    return back;
  };
  closeRef.current = closeModal;
  useEffect(() => {
    const onPop = () => {
      if (skipPop.current) {
        skipPop.current = false;
        return;
      }
      if (modalRef.current) {
        if (closeRef.current()) history.pushState({ wbModal: true }, "", location.href);
        return;
      }
      const u = readUrl();
      setPage(u.page);
      setCategory(u.category);
      setSearch(u.search);
      setSort(u.sort);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const collection = () => {
    if (page !== "home") navigate(catalogUrl({ category, search, sort }));
    setModal(null);
    setPage("home");
    setPageKey(k => k + 1);
    setTimeout(
      () =>
        document
          .getElementById("collection")
          ?.scrollIntoView({ behavior: "smooth" }),
      30,
    );
  };
  const loggedIn = (u) => {
    setUser(u);
    setLoginNotice("");
    if (u.role === "admin") {
      setPage("admin");
      setModal(null);
    } else if (u.role === "manager") {
      staffModalShown.current = true;
      openPanel("orders");
    } else setModal(afterLogin);
    setAfterLogin(null);
    notify("Hoş geldin, " + u.name);
  };
  const logout = async () => {
    try {
      await api("/api/logout", { method: "POST" });
    } catch (e) {
      return notify("Çıkış yapılamadı, hâlâ giriş yapmış durumdasınız. " + e.message);
    }
    setUser(null);
    setModal(null);
    setPage("home");
  };
  const unread = notifications.filter((n) => !n.read).length;
  const readNotifications = async (path) => {
    try {
      await api("/api/notifications/" + path, { method: "POST" });
      await loadNotifications();
    } catch (e) {
      notify(e.message);
    }
  };
  const similar = selected?.isActive === false
    ? [...products]
        .sort((a, b) => (b.category === selected.category) - (a.category === selected.category))
        .slice(0, 3)
    : [];
  return (
    <>
      <div className="announcement" hidden={panelView} role="region" aria-label="Duyuru">
        <em className="ann-lead">Doğanın içinde, evinizin konforunda.</em>{" "}
        <span>
          {shippingText(settings) || "Güvenli ödeme · Kolay teslimat"}
        </span>
      </div>
      <header className="navbar">
        <a
          className="brand"
          href="/"
          onClick={(e) => {
            e.preventDefault();
            goHome();
          }}
        >
          <span className="brand-symbol">✳</span>
          <span>
            woody<span className="brand-bottom">bambu.</span>
          </span>
        </a>
        <nav hidden={panelView}>
          <button
            className={page === "home" ? "active" : ""}
            onClick={collection}
          >
            Koleksiyon
          </button>
          {previewOn && (
            <button onClick={() => openStudio(products[0])}>
              Bahçeni Tasarla <span className="tiny-tag">3D</span>
            </button>
          )}
          <button className={page === "about" ? "active" : ""} onClick={openAbout}>
            Hikâyemiz
          </button>
        </nav>
        <div className="nav-actions">
          <button
            className="icon search-icon"
            hidden={panelView}
            aria-label="Ürün ara"
            onClick={() => {
              collection();
              setTimeout(() => document.getElementById("search")?.focus(), 100);
            }}
          >
            ⌕
          </button>
          {user?.role === "manager" && !panelView && (
            <button className="secondary" onClick={() => openPanel("orders")}>
              ← Yönetim paneli
            </button>
          )}
          <button
            className="account"
            aria-label={user ? `Hesabım (${user.name})${unread ? `, ${unread} okunmamış bildirim` : ""}` : user === undefined ? "Hesap bilgisi yükleniyor" : "Giriş yap / üye ol"}
            aria-busy={user === undefined}
            disabled={user === undefined}
            onClick={() => setModal(user ? "account" : "login")}
          >
            ♙ <span>{user ? user.name.split(" ")[0] : user === undefined ? "…" : "Giriş yap"}</span>
            {unread > 0 && <b className="unread-badge" aria-hidden="true">{unread > 9 ? "9+" : unread}</b>}
          </button>
          <button className="cart-btn" hidden={isStaff} onClick={() => setModal("cart")}>
            Sepet <span>{count}</span>
          </button>
        </div>
      </header>
      {loadError && (
        <div className="error-banner">
          {loadError} <button onClick={loadProducts}>Tekrar dene</button>
        </div>
      )}
      {shownPage === "admin" ? (
        <Suspense fallback={<main className="admin">Yükleniyor…</main>}>
          <Admin
            editRequest={editRequest}
            tabRequest={tabRequest}
            user={user}
            api={api}
            notify={notify}
            refresh={() => {
              refreshProducts();
              api("/api/settings/public").then(setSettings).catch(() => {});
              api("/api/categories").then(setCategories).catch(() => {});
            }}
          />
        </Suspense>
      ) : page.startsWith("info:") ? (
        <InfoPage
          key={page}
          name={page.slice(5)}
          settings={settings}
          onHome={collection}
          onOpen={openInfo}
        />
      ) : page === "notfound" ? (
        <NotFound onHome={collection} />
      ) : page === "about" ? (
        <main className="about page-transition" key={"about-" + pageKey}>
          <span className="eyebrow reveal">HİKÂYEMİZ</span>
          <h1 className="reveal">
            Bir bahçeden
            <br />
            çok daha fazlası.
          </h1>
          <p className="reveal">
            Woody Bambu, Nisa Nur Çakır ve Zeynep Ulusoy'un bahçe mobilyası
            alışverişini bir tasarım deneyimine dönüştüren web programlama
            projesidir.
          </p>
          {previewOn ? (
            <>
              <p className="reveal">
                Mobilyayı satın almadan önce kendi alanınızda deneyin. Bahçe
                fotoğrafınızı yükleyin, 3D modeli yerleştirin ve sizin için doğru
                düzeni bulun.
              </p>
              <button className="primary reveal" onClick={() => openStudio(products[0])}>
                Tasarım stüdyosunu keşfet ↗
              </button>
            </>
          ) : (
            <button className="primary reveal" onClick={collection}>
              Koleksiyonu keşfet ↗
            </button>
          )}
        </main>
      ) : (
        <main className="page-transition" key={"home-" + pageKey}>
          <section className="hero">
            <div className="hero-image" />
            <div className="hero-shade" />
            <div className="hero-content">
              <span className="eyebrow light">AÇIK HAVADA YAŞAM SANATI</span>
              <h1>
                Biraz doğa.
                <br />
                Biraz huzur.
                <br />
                <em>Tam senlik bir bahçe.</em>
              </h1>
              <p>
                Yaşam alanını dışarı taşı. Zamansız tasarımları keşfet
                {previewOn ? (
                  <>
                    ,<br className="desktop" /> satın almadan önce kendi bahçende gör.
                  </>
                ) : (
                  "."
                )}
              </p>
              <div className="hero-buttons">
                <button className="cream-btn" onClick={collection}>
                  Koleksiyonu keşfet <span>↗</span>
                </button>
                {previewOn && (
                  <button className="glass-btn" onClick={() => openStudio(products[0])}>
                    ◈ Bahçemde dene
                  </button>
                )}
              </div>
              <div className="hero-bottom">
                <span>DOĞADAN İLHAM ALAN TASARIMLAR</span>
                {visitorCount > 0 && (
                  <span className="visitor-counter" role="status" aria-live="polite">
                    <span className="pulse-dot" />
                    <span className="count">{visitorCount}</span>
                    <span>kişi şu an geziyor</span>
                  </span>
                )}
              </div>
            </div>
            <div className="hero-label">
              <span>YENİ KOLEKSİYON</span>
              <strong>Dışarıda hayat var.</strong>
            </div>
          </section>
          <section className="benefits">
            <div className="reveal">
              <span>♧</span>
              <p>
                Doğaya yakın tasarım
                <small>Doğal dokular, zamansız çizgiler</small>
              </p>
            </div>
            {previewOn && (
              <div className="reveal">
                <span>◈</span>
                <p>
                  Önce bahçende gör<small>Fotoğrafın üzerinde 3D deneyim</small>
                </p>
              </div>
            )}
            <div className="reveal">
              <span>♙</span>
              <p>
                Senin için burada
                <small>Kolay alışveriş, şeffaf sipariş takibi</small>
              </p>
            </div>
            <div className="reveal">
              <span>↗</span>
              <p>
                Kapına kadar
                <small>{shippingText(settings, true) || "Kolay teslimat"}</small>
              </p>
            </div>
          </section>
          <Balcony
            api={api}
            products={products}
            previewOn={previewOn}
            onPreview={openStudio}
            onDetail={openDetail}
          />
          <section className="collection" id="collection">
            <div className="section-heading reveal">
              <div>
                <span className="eyebrow">BAHÇENİN YENİ FAVORİLERİ</span>
                <h2>Dışarıda güzel bir hayat.</h2>
              </div>
              <p>
                Küçük bir balkon ya da kocaman bir bahçe.
                <br />
                Her alan için, sana ait bir köşe.
              </p>
            </div>
            <div className="filters">
              <div className="tabs">
                {["Tümü", ...categoryNames].map((c) => (
                  <button
                    key={c}
                    aria-pressed={c === category}
                    className={c === category ? "selected" : ""}
                    onClick={() => setCategory(c)}
                  >
                    {c}
                  </button>
                ))}
              </div>
              <div className="filter-controls">
                <input
                  id="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Ürün ara…"
                  aria-label="Ürün ara"
                />
                <select
                  value={sort}
                  onChange={(e) => setSort(e.target.value)}
                  aria-label="Sıralama"
                >
                  <option value="featured">Önerilen sıralama</option>
                  <option value="low">Fiyat: düşükten yükseğe</option>
                  <option value="high">Fiyat: yüksekten düşüğe</option>
                </select>
              </div>
            </div>
            <div className="product-grid reveal-stagger">
              {shown.slice(0, visible).map((p, i) => (
                <article className="product reveal" key={p._id}>
                  <div className="product-image">
                    <button
                      className="image-open"
                      onClick={() => {
                        openDetail(p);
                      }}
                      aria-label={p.name + " detayları"}
                    >
                      <ColorImage p={p} hex={colorOf(p)} alt={p.name} loading="lazy" />
                    </button>
                    {p.popular && <span className="product-tag">ÇOK SEVİLEN</span>}
                    {["manager", "admin"].includes(user?.role) && (
                      <button
                        className="try-btn staff-edit"
                        style={{ top: 12, bottom: "auto", left: 12 }}
                        onClick={() => {
                          setEditRequest({ id: p._id, n: Date.now() });
                          setPage("admin");
                        }}
                      >
                        ✎ Düzenle
                      </button>
                    )}
                    <button
                      className="quick-add"
                      onClick={() => add(p)}
                      aria-label={p.name + " sepete ekle"}
                      disabled={!p.stock || isAdding(p)}
                      aria-busy={isAdding(p)}
                    >
                      +
                    </button>
                    {previewOn && p.model3dUrl && (
                      <button className="try-btn" onClick={() => openStudio(p)}>
                        ◈ Bahçede Gör
                      </button>
                    )}
                  </div>
                  <div className="product-meta">
                    <small>{p.category.toLocaleUpperCase("tr")}</small>
                    <span className={"stock-label" + (p.stock ? "" : " out")}>
                      {stockText(p.stock)}
                    </span>
                    <h3>
                      <button
                        onClick={() => {
                          openDetail(p);
                        }}
                      >
                        {p.name}
                      </button>
                    </h3>
                    <div className="price-row">
                      <span>{money(p.price)}</span>
                      <Swatches p={p} picked={picked} setPicked={setPicked} />
                    </div>
                  </div>
                </article>
              ))}
            </div>
            {!productsReady && !loadError && (
              <p className="empty" role="status">Ürünler yükleniyor…</p>
            )}
            {productsReady && !shown.length && (
              <p className="empty">
                Aramanıza uygun ürün bulunamadı.{" "}
                {(search || category !== "Tümü") && (
                  <button className="text-btn" onClick={() => { setSearch(""); setCategory("Tümü"); }}>
                    Filtreleri temizle
                  </button>
                )}
              </p>
            )}
            {shown.length > visible && (
              <button
                className="secondary load-more"
                onClick={() => setVisible((v) => v + (settings?.commerce.pageSize || 8))}
              >
                Daha fazla ürün göster ({shown.length - visible})
              </button>
            )}
          </section>
          {previewOn && <section className="design-promo">
            <div className="promo-photo reveal-left">
              <span className="floating-pill">
                ◈ SENİN ALANIN, SENİN TASARIMIN
              </span>
            </div>
            <div className="promo-copy reveal-right">
              <span className="eyebrow">HAYAL ETMEKLE KALMA</span>
              <h2>
                Bahçende nasıl
                <br />
                duracağını <em>gör.</em>
              </h2>
              <p>
                Bir fotoğraf yükle, favori mobilyanı yerleştir.
                <br />
                Döndür, boyutlandır, hayalindeki köşeyi oluştur.
              </p>
              <button
                className="primary"
                onClick={() => {
                  openStudio(products[0]);
                }}
              >
                Bahçemi tasarlamaya başla ↗
              </button>
              <small>
                Ücretsiz · İndirme gerektirmez · Fotoğrafın sende kalır
              </small>
            </div>
          </section>}
        </main>
      )}
      <footer hidden={panelView}>
        <div className="footer-top">
          <div>
            <a className="brand" href="/" onClick={(e) => { e.preventDefault(); goHome(); }}>
              <span className="brand-symbol">✳</span>
              <span>
                woody<span className="brand-bottom">bambu.</span>
              </span>
            </a>
            <p>Güzel anlar, açık havada başlar.</p>
          </div>
          <div>
            <strong>Keşfet</strong>
            <button onClick={collection}>Koleksiyon</button>
            {previewOn && (
              <button onClick={() => openStudio(products[0])}>3D tasarım stüdyosu</button>
            )}
          </div>
          <div>
            <strong>Hesabın</strong>
            <button onClick={() => setModal(user ? "account" : "login")} disabled={user === undefined}>
              {user ? "Hesabım" : "Giriş / Üyelik"}
            </button>
            {!isStaff && user && <button onClick={openOrders}>Siparişlerim</button>}
          </div>
          <div>
            <strong>Yardım</strong>
            {Object.entries(INFO_PAGES).map(([k, v]) => (
              <a key={k} href={infoHref(k)} onClick={(e) => { e.preventDefault(); openInfo(k); }}>
                {v.title}
              </a>
            ))}
          </div>
          <div>
            <strong>Birlikte tasarlayalım.</strong>
            <p>Bahçen için yeni bir başlangıç.</p>
            <button onClick={openAbout}>
              Hikâyemizi keşfet ↗
            </button>
          </div>
        </div>
        <div className="footer-bottom">
          <span>© {new Date().getFullYear()} Woody Bambu</span>
          <span>Web Programlama Projesi · Nisa Nur Çakır & Zeynep Ulusoy</span>
        </div>
      </footer>
      {settings?.analytics.optionalAnalytics && consent === null && !isStaff && !modal && (
        <div className="consent" role="region" aria-label="Analitik izni">
          <p>
            Ürünleri nasıl incelediğinizi anonim olarak ölçmek için izninizi
            istiyoruz. Ödeme, sepet ve sipariş kayıtları bu tercihten bağımsız
            tutulur; bahçe fotoğrafınız hiçbir zaman ölçüme alınmaz.
          </p>
          <div>
            <button className="primary" onClick={() => saveConsent(true)}>
              İzin ver
            </button>
            <button className="secondary" onClick={() => saveConsent(false)}>
              Reddet
            </button>
          </div>
        </div>
      )}
      {toast && (
        <div className={"toast" + (toastHiding ? " hiding" : "")} role="status">
          {toast}
          <button onClick={() => { setToastHiding(true); setTimeout(() => { setToast(""); setToastHiding(false); }, 350); }} aria-label="Bildirimi kapat">
            ×
          </button>
        </div>
      )}
      {modal === "studio" && selected && (
        <Suspense
          fallback={<div className="toast">3D stüdyo hazırlanıyor…</div>}
        >
          <Studio
            product={selected}
            initialPieces={studioSet}
            pickedColors={picked}
            products={products}
            user={user}
            api={api}
            notify={notify}
            settings={settings}
            onAddToCart={add}
            cartItems={cart.items}
            draft={studioDraft.current}
            onLoginRequest={(draft) => {
              // Girişten sonra ya da vazgeçince aynı yerleşimle devam edilir.
              studioDraft.current = draft;
              setLoginNotice(VAL.VAL019);
              setAfterLogin("studio");
              setModal("login");
            }}
            onClose={closeModal}
          />
        </Suspense>
      )}
      {modal && modal !== "studio" && (
        <div
          className="overlay"
          // Yazı seçerken fare pencere dışında bırakılırsa pencere kapanmaz.
          onMouseDown={(e) => (overlayPress.current = e.target === e.currentTarget)}
          onClick={(e) => {
            if (e.target === e.currentTarget && overlayPress.current) closeModal();
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-label={MODAL_LABELS[modal] || (modal === "detail" ? selected?.name : null) || "Pencere"}
            className={"modal " + (modal === "cart" ? "cart-modal" : "")}
          >
            <button
              className="close icon"
              onClick={closeModal}
              aria-label="Kapat"
            >
              ×
            </button>
            {["login", "register"].includes(modal) && (
              <>
                <span className="eyebrow">BAHÇENE HOŞ GELDİN</span>
                <h2>
                  {modal === "login"
                    ? "Merhaba."
                    : "Yeni bir başlangıç."}
                </h2>
                <AuthForm key={modal} mode={modal} notice={loginNotice} onDone={loggedIn} />
                {modal === "login" && (
                  <button className="text-btn" onClick={() => setModal("forgot")}>
                    Şifremi unuttum
                  </button>
                )}
                <button
                  className="text-btn"
                  onClick={() =>
                    setModal(modal === "login" ? "register" : "login")
                  }
                >
                  {modal === "login"
                    ? "Hesabın yok mu? Üye ol"
                    : "Hesabın var mı? Giriş yap"}
                </button>
              </>
            )}
            {modal === "forgot" && <ForgotForm onBack={() => setModal("login")} />}
            {modal === "reset" && (
              <ResetForm
                token={resetToken}
                notify={notify}
                onDone={() => {
                  setResetToken("");
                  setModal("login");
                }}
              />
            )}
            {modal === "payment" && paymentResult && (
              <div role="status">
                <h2>{paymentResult.title}</h2>
                <p>{paymentResult.text}</p>
                <button className="primary" onClick={openOrders}>
                  Siparişlerim
                </button>
              </div>
            )}
            {modal === "account" && user && (
              <>
                <h2>Merhaba, {user.name}</h2>
                <p>{user.email}</p>
                <span className="badge">{ROLE_LABELS[user.role] || user.role}</span>
                <ProfileForm user={user} setUser={setUser} notify={notify} />
                <div className="account-actions">
                  {!isStaff && (
                    <button className="primary" onClick={openOrders}>
                      Siparişlerim
                    </button>
                  )}
                  {user.role === "manager" && (
                    <>
                      <button className="primary" onClick={() => openPanel("orders")}>
                        Gelen siparişler
                      </button>
                      <button className="secondary" onClick={() => openPanel("overview")}>
                        Satış analizi
                      </button>
                    </>
                  )}
                  {isStaff && (
                    <button
                      className={user.role === "admin" ? "primary" : "secondary"}
                      onClick={() => openPanel(user.role === "admin" ? "overview" : "products")}
                    >
                      Yönetim paneli
                    </button>
                  )}
                </div>
                <div className="section-row">
                  <h3>Bildirimler{unread > 0 && ` (${unread} okunmamış)`}</h3>
                  {unread > 0 && (
                    <button className="text-btn" onClick={() => readNotifications("read-all")}>
                      Tümünü okundu yap
                    </button>
                  )}
                </div>
                {!notifications.length ? (
                  <p className="muted">Yeni bildiriminiz yok.</p>
                ) : (
                  <ul className="notifications">
                    {(allNotifications ? notifications : notifications.slice(0, 8)).map((n) => (
                      <li key={n._id} className={n.read ? "" : "unread"}>
                        <span>{n.message}</span>
                        <small>{istanbulDate(n.createdAt)}</small>
                        {!n.read && (
                          <button
                            className="text-btn"
                            onClick={() => readNotifications(n._id + "/read")}
                          >
                            Okundu
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {notifications.length > 8 && (
                  <button className="text-btn" onClick={() => setAllNotifications((v) => !v)}>
                    {allNotifications ? "Daha az göster" : `Tümünü göster (${notifications.length})`}
                  </button>
                )}
                {!isStaff && (
                  <>
                <h3>Adreslerim</h3>
                {addresses.map((a) => (
                  <div className="address-row" key={a._id}>
                    <div>
                      <strong>{a.title}</strong>
                      <p>
                        {a.fullName}, {a.line}, {a.district}/{a.city}
                        {a.phone ? ` · ${a.phone}` : ""}
                      </p>
                      {!a.phone && <small className="warn">Telefon eksik: siparişte kullanmak için adresi yeniden ekleyin.</small>}
                    </div>
                    <button
                      className="text-btn"
                      aria-label={a.title + " adresini sil"}
                      onClick={async () => {
                        if (!confirm(`“${a.title}” adresi silinsin mi?`)) return;
                        try {
                          await api("/api/addresses/" + a._id, { method: "DELETE" });
                          await loadAddresses();
                          notify("Adres silindi");
                        } catch (e) {
                          notify(e.message);
                        }
                      }}
                    >
                      Sil
                    </button>
                  </div>
                ))}
                <details className="address-form">
                  <summary>+ Yeni adres ekle</summary>
                  <AddressForm
                    onSave={async (body) => {
                      await api("/api/addresses", { method: "POST", body: JSON.stringify(body) });
                      loadAddresses();
                      notify("Adres kaydedildi");
                    }}
                  />
                </details>
                  </>
                )}
                {settings?.analytics.optionalAnalytics && !isStaff && (
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={consent === true}
                      onChange={(e) => saveConsent(e.target.checked)}
                    />
                    Ürün deneyimini iyileştirmek için anonim davranış ölçümüne izin veriyorum
                  </label>
                )}
                <button className="text-btn" onClick={logout}>
                  Çıkış yap
                </button>
              </>
            )}
            {modal === "detail" && selected && (
              <>
                <Gallery key={selected._id} p={selected} hex={colorOf(selected)} />
                <span className="eyebrow">{selected.category}</span>
                <h2>{selected.name}</h2>
                <p>{selected.description}</p>
                <h3>{money(selected.price)}</h3>
                <Swatches p={selected} picked={picked} setPicked={setPicked} large />
                <ProductSpecs p={selected} />
                <p className="muted ship-line">{shippingText(settings)}</p>
                <p>
                  {selected.isActive === false
                    ? "Bu ürün artık satışta değil."
                    : stockText(selected.stock)}
                  {previewOn &&
                    selected.isActive !== false &&
                    selected.model3dUrl &&
                    (selected.model3dUrl.startsWith("builtin:")
                      ? " · Temsili 3D model ile önizleme"
                      : " · Ürünün kendi 3D modeliyle önizleme")}
                </p>
                {selected.isActive === false ? (
                  similar.length > 0 && (
                    <div className="similar">
                      <h3>Benzer ürünler</h3>
                      {similar.map((p) => (
                        <button key={p._id} className="secondary" onClick={() => openDetail(p)}>
                          {p.name} · {money(p.price)}
                        </button>
                      ))}
                    </div>
                  )
                ) : (
                  <button
                    className="primary"
                    onClick={() => add(selected)}
                    disabled={!selected.stock || isAdding(selected)}
                  >
                    {isAdding(selected) ? "Ekleniyor…" : "Sepete ekle"}
                  </button>
                )}
                {previewOn && selected.model3dUrl && selected.isActive !== false && (
                  <button
                    className="secondary"
                    onClick={() => openStudio(selected)}
                  >
                    ◈ Bahçede Gör
                  </button>
                )}
                <CopyLink id={selected._id} notify={notify} />
              </>
            )}
            {modal === "cart" && (
              <CartPanel
                user={user}
                cart={cart}
                cartError={cartError}
                stale={cartStale}
                settings={settings}
                payment={payment}
                products={products}
                coupon={{
                  text: couponText,
                  setText: (v) => {
                    setCouponText(v);
                    setCouponError("");
                  },
                  applied: coupon,
                  error: couponError || (coupon && cart.summary?.couponValid === false ? "İndirim kodu geçersiz" : ""),
                  onApply: applyCoupon,
                  onClear: clearCoupon,
                }}
                checkout={{ addresses, addressChoice, setAddressChoice, saveAddress, onOrder: placeOrder }}
                onLogin={() => {
                  setAfterLogin("cart");
                  setModal("login");
                }}
                onReload={() => loadCart()}
                onStep={stepQuantity}
                onRemove={removeLine}
              />
            )}
            {modal === "orders" && (
              <OrdersPanel
                orders={orders}
                notify={notify}
                reload={async () => {
                  await openOrders();
                  refreshProducts();
                }}
                onShop={collection}
              />
            )}
          </section>
        </div>
      )}
    </>
  );
}
const MODAL_LABELS = {
  login: "Giriş yap",
  register: "Üye ol",
  forgot: "Şifremi unuttum",
  reset: "Yeni şifre belirle",
  account: "Hesabım",
  cart: "Sepetin",
  orders: "Siparişlerim",
  payment: "Ödeme sonucu",
};

function shippingText(settings, short) {
  const c = settings?.commerce;
  if (!c) return "";
  const free = c.freeShipThreshold > 0,
    fee = c.shippingFee > 0;
  if (free && fee)
    return short
      ? `${money(c.freeShipThreshold)} ve üzeri ücretsiz, altında kargo ${money(c.shippingFee)}`
      : `${money(c.freeShipThreshold)} ve üzeri ücretsiz teslimat · altındaki siparişlerde kargo ${money(c.shippingFee)}`;
  if (fee) return `Kargo ücreti ${money(c.shippingFee)}`;
  return "Ücretsiz teslimat";
}

/* Hesabım: ad, e-posta ve şifre değiştirme (madde 32). */
function ProfileForm({ user, setUser, notify }) {
  const [busy, setBusy] = useState(false);
  const submit = (fn) => async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await fn(new FormData(e.target), e.target);
    } catch (err) {
      notify(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <details className="address-form profile-form">
      <summary>Hesap bilgilerimi düzenle</summary>
      <form
        className="admin-form"
        onSubmit={submit(async (f) => {
          const body = { name: f.get("name"), email: f.get("email") };
          if (body.email.trim().toLowerCase() !== user.email) body.currentPassword = f.get("currentPassword");
          setUser(await api("/api/me", { method: "PATCH", body: JSON.stringify(body) }));
          notify("Hesap bilgileriniz güncellendi");
        })}
      >
        <label>
          Ad soyad
          <input name="name" defaultValue={user.name} required maxLength="80" autoComplete="name" />
        </label>
        <label>
          E-posta
          <input name="email" defaultValue={user.email} required autoComplete="email" />
        </label>
        <label>
          Mevcut şifre (e-posta değişirse gerekir)
          <input name="currentPassword" type="password" maxLength="128" autoComplete="current-password" />
        </label>
        <button className="secondary" disabled={busy}>Bilgileri kaydet</button>
      </form>
      <form
        className="admin-form"
        onSubmit={submit(async (f, form) => {
          if (f.get("newPassword") !== f.get("newPassword2")) throw Error("Yeni şifreler aynı değil.");
          await api("/api/me/password", {
            method: "POST",
            body: JSON.stringify({ currentPassword: f.get("currentPassword"), newPassword: f.get("newPassword") }),
          });
          form.reset();
          notify("Şifreniz değiştirildi");
        })}
      >
        <label>
          Mevcut şifre
          <input name="currentPassword" type="password" required maxLength="128" autoComplete="current-password" />
        </label>
        <label>
          Yeni şifre
          <input name="newPassword" type="password" required minLength="8" maxLength="72" autoComplete="new-password" />
        </label>
        <label>
          Yeni şifre (tekrar)
          <input name="newPassword2" type="password" required minLength="8" maxLength="72" autoComplete="new-password" />
        </label>
        <button className="secondary" disabled={busy}>Şifreyi değiştir</button>
      </form>
    </details>
  );
}

/* Ürün detayı: ölçü ve malzeme bilgisi (madde 10). */
function ProductSpecs({ p }) {
  const dims = [p.widthCm, p.depthCm, p.heightCm].every((v) => Number.isFinite(v) && v > 0)
    ? `${p.widthCm} × ${p.depthCm} × ${p.heightCm} cm`
    : [p.widthCm, p.depthCm].every((v) => Number.isFinite(v) && v > 0)
      ? `${p.widthCm} × ${p.depthCm} cm`
      : null;
  return (
    <dl className="specs">
      {dims && (
        <>
          <dt>Ölçüler (en × derinlik × yükseklik)</dt>
          <dd>{dims}</dd>
        </>
      )}
      <dt>Malzeme</dt>
      <dd>{materialOf(p)}</dd>
    </dl>
  );
}

/* Ürün bağlantısını kopyalar: /?urun=<id> açılınca ürün detayı gelir. */
function CopyLink({ id, notify }) {
  const url = `${location.origin}/?urun=${id}`;
  return (
    <a
      className="text-btn product-link"
      href={url}
      onClick={async (e) => {
        e.preventDefault();
        try {
          await navigator.clipboard.writeText(url);
          notify("Ürün bağlantısı kopyalandı");
        } catch {
          window.prompt("Ürün bağlantısı", url);
        }
      }}
    >
      🔗 Ürün bağlantısını kopyala
    </a>
  );
}

function Swatches({ p, picked, setPicked, large }) {
  const list = p.colorOptions?.length
    ? p.colorOptions
    : p.color
      ? [{ name: p.color, hex: p.color.toLowerCase() }]
      : [];
  if (!list.length) return null;
  const current = (picked[p._id] || list[0].hex).toLowerCase();
  const sel = list.find((c) => c.hex === current) || list[0];
  const label = (c) => (c.pantoneName ? `${c.name} · Pantone ${c.pantoneName}` : c.name);
  return (
    <span className={"swatches" + (large ? " large" : "")} role="group" aria-label="Renk seçenekleri">
      {list.map((c) => (
        <button
          type="button"
          key={c.hex}
          className={"swatch" + (c.hex === sel.hex ? " on" : "")}
          style={{ background: c.hex }}
          title={label(c)}
          aria-label={label(c)}
          aria-pressed={c.hex === sel.hex}
          disabled={list.length < 2}
          onClick={(e) => {
            e.stopPropagation();
            setPicked((s) => ({ ...s, [p._id]: c.hex }));
          }}
        />
      ))}
      <em className="swatch-name">
        {sel.name}
        {list.length > 1 && !large && <small> · {list.length} renk</small>}
        {sel.pantoneName && (
          <small className="swatch-pantone">
            Pantone {sel.pantoneName}
            {large && ` (${sel.pantone})`}
          </small>
        )}
      </em>
    </span>
  );
}
createRoot(document.getElementById("root")).render(<App />);
