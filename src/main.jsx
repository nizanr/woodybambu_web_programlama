import React, { useEffect, useState, useRef, useCallback, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import {
  api,
  money,
  ROLE_LABELS,
  STATUS_LABELS,
  VAL,
  istanbulDate,
} from "./util.js";
const Studio = lazy(() => import("./Studio"));
const Admin = lazy(() => import("./Admin"));
import Balcony from "./Balcony.jsx";
import { InfoPage, INFO_PAGES, infoHref } from "./Info.jsx";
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

/* ─── Live Visitor Count Hook (SSE) ─── */
function useVisitorCount() {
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
      // (madde 15). Bu arada son sayı sunucudan bir kez okunur.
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

function App() {
  const [products, setProducts] = useState([]),
    // undefined: oturum henüz sorgulanıyor (çıkış yapılmış gibi görünmesin).
    [user, setUser] = useState(undefined),
    [page, setPage] = useState(() => {
      const k = new URLSearchParams(location.search).get("sayfa");
      return k && INFO_PAGES[k] ? "info:" + k : "home";
    }),
    [category, setCategory] = useState("Tümü"),
    [search, setSearch] = useState(""),
    [sort, setSort] = useState("featured"),
    [modal, setModal] = useState(null),
    [selected, setSelected] = useState(null),
    [studioSet, setStudioSet] = useState(null),
    [toast, setToast] = useState(""),
    [toastHiding, setToastHiding] = useState(false),
    [orders, setOrders] = useState([]),
    [payment, setPayment] = useState(null),
    [busy, setBusy] = useState(false),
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
        setModal(null);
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
  const [cart, setCart] = useState({ items: [], summary: null }),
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
  const loadCart = async (code = coupon) => {
    if (!isBuyer) return setCart({ items: [], summary: null });
    try {
      setCart(await api("/api/cart" + (code ? "?coupon=" + encodeURIComponent(code) : "")));
    } catch {}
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
    if (!user) {
      setCart({ items: [], summary: null });
      setAddresses([]);
      setNotifications([]);
      return;
    }
    loadCart();
    loadAddresses();
    loadNotifications();
  }, [user?.id]);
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
     değiştiğinde veya sekme gizlenirken gönderilir (BR-015). */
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
  const openStudio = (p, set) => {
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
  /* opts: { color, quantity, quiet } — 3D sahnedeki ürünler toplu eklenirken
     kullanılır. Başarılıysa true döner. */
  const add = async (p, opts = {}) => {
    if (!user) {
      notify(
        modal === "studio" ? VAL.VAL019 : "Sepete eklemek için giriş yapın veya üye olun.",
      );
      if (modal === "studio") setAfterLogin("studio");
      setModal("login");
      return;
    }
    if (!isBuyer) return notify("Yönetici hesabıyla sipariş verilemez.");
    try {
      setCart(
        await api("/api/cart/items" + couponQuery(), {
          method: "POST",
          body: JSON.stringify({
            productId: p._id,
            ...(opts.quantity > 1 ? { quantity: opts.quantity } : {}),
            ...((opts.color ?? picked[p._id]) ? { color: opts.color ?? picked[p._id] } : {}),
          }),
        }),
      );
      if (!opts.quiet) notify("Ürün sepetinize eklendi");
      return true;
    } catch (e) {
      notify(p.name + ": " + e.message);
      refreshProducts();
      return false;
    }
  };
  /* Sepet adedi: ekran hemen güncellenir (iyimser), istekler sırayla
     gönderilir; art arda hızlı tıklamalar kaybolmaz. Sunucunun son yanıtı
     (fiyat, kargo, stok) ekrandaki değerin yerine geçer. */
  const cartQueue = useRef(Promise.resolve());
  const pendingCart = useRef(0);
  const couponQuery = () => (coupon ? "?coupon=" + encodeURIComponent(coupon) : "");
  // Sepet satırı ürün + renktir (aynı ürünün iki rengi ayrı satır).
  const sameLine = (a, b) => a.productId === b.productId && (a.color || "") === (b.color || "");
  const lineUrl = (line) =>
    "/api/cart/items/" + line.productId + "?color=" + encodeURIComponent(line.color || "");
  // Stok sınırı ürüne aittir: tüm renklerin toplamı.
  const inCartTotal = (productId) =>
    cart.items.reduce((n, i) => (i.productId === productId ? n + i.quantity : n), 0);
  const queueCart = (url, opts) => {
    pendingCart.current++;
    const run = cartQueue.current.then(async () => {
      try {
        const next = await api(url + couponQuery().replace("?", "&"), opts);
        if (pendingCart.current === 1) setCart(next);
      } catch (e) {
        notify(e.message);
        await loadCart();
      } finally {
        pendingCart.current--;
      }
    });
    cartQueue.current = run;
    return run;
  };
  const stepQuantity = (line, delta) => {
    const now = cart.items.find((i) => sameLine(i, line))?.quantity ?? line.quantity;
    const quantity = now + delta;
    if (quantity < 1) return;
    if (delta > 0 && inCartTotal(line.productId) + delta > line.stock)
      return notify(line.name + ": en fazla " + line.stock + " adet alabilirsiniz.");
    setCart((c) => ({
      ...c,
      items: c.items.map((i) => (sameLine(i, line) ? { ...i, quantity } : i)),
    }));
    return queueCart(lineUrl(line), {
      method: "PATCH",
      body: JSON.stringify({ quantity }),
    });
  };
  const removeLine = (line) => {
    setCart((c) => ({ ...c, items: c.items.filter((i) => !sameLine(i, line)) }));
    notify(line.name + " sepetten çıkarıldı.");
    return queueCart(lineUrl(line), { method: "DELETE" });
  };
  const count = cart.items.reduce((s, i) => s + i.quantity, 0);
  useEffect(() => {
    // Oturum ayrı ve önce sorgulanır: ürün listesi gelene kadar "çıkış
    // yapılmış" görünüm gösterilmez (madde 41).
    api("/api/me")
      .then(setUser)
      .catch(() => setUser(null));
    Promise.all([
      api("/api/products"),
      api("/api/payment-config"),
      api("/api/settings/public"),
      api("/api/categories"),
      api("/api/consent"),
    ])
      .then(([p, c, s, cats, cons]) => {
        setProducts(p);
        setProductsReady(true);
        const linked = new URLSearchParams(location.search).get("urun");
        const lp = linked && p.find((x) => x._id === linked);
        if (lp) {
          setSelected(lp);
          setModal("detail");
        }
        if (linked) history.replaceState({}, "", "/");
        setPayment(c);
        setSettings(s);
        setCategories(cats);
        setConsent(cons.analytics);
      })
      .catch((e) => setLoadError(e.message));
    const resetToken = new URLSearchParams(location.search).get("reset");
    if (resetToken && /^[a-f\d]{64}$/.test(resetToken)) {
      setResetToken(resetToken);
      setModal("reset");
      history.replaceState({}, "", "/");
    }
    const id = new URLSearchParams(location.search).get("payment");
    if (id)
      api("/api/orders/" + id + "/pay", { method: "POST" })
        .then(() => {
          notify("Ödeme doğrulandı. Siparişlerinizden takip edebilirsiniz.");
          api("/api/cart").then(setCart).catch(() => {});
          refreshProducts();
          history.replaceState({}, "", "/");
        })
        .catch((e) => notify(e.message));
  }, []);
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
      notify(e.message);
      setModal("login");
    }
  };
  const q = fold(search.trim());
  let shown = products.filter(
    (p) =>
      (category === "Tümü" || category === p.category) &&
      (!q || fold([p.name, p.category, p.description].join(" ")).includes(q)),
  );
  if (sort === "low") shown.sort((a, b) => a.price - b.price);
  if (sort === "high") shown.sort((a, b) => b.price - a.price);
  const openInfo = (k) => {
    setModal(null);
    setPage("info:" + k);
    history.pushState({}, "", infoHref(k));
    window.scrollTo(0, 0);
  };
  useEffect(() => {
    const onPop = () => {
      const k = new URLSearchParams(location.search).get("sayfa");
      setPage(k && INFO_PAGES[k] ? "info:" + k : "home");
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const collection = () => {
    if (location.search.includes("sayfa=")) history.pushState({}, "", "/");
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
  return (
    <>
      <div className="announcement" hidden={panelView}>
        <em className="ann-lead">Doğanın içinde, evinizin konforunda.</em>{" "}
        <span>
          {shippingText(settings) || "Güvenli ödeme · Kolay teslimat"}
        </span>
      </div>
      <header className="navbar">
        <a
          className="brand"
          href="#"
          onClick={(e) => {
            e.preventDefault();
            setPage("home");
            window.scrollTo(0, 0);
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
          <button
            onClick={() => {
              openStudio(products[0]);
            }}
          >
            Bahçeni Tasarla <span className="tiny-tag">3D</span>
          </button>
          <button
            onClick={() => {
              setPage("about");
              window.scrollTo(0, 0);
            }}
          >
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
            aria-label={user ? `Hesabım (${user.name})` : user === undefined ? "Hesap bilgisi yükleniyor" : "Giriş yap / üye ol"}
            aria-busy={user === undefined}
            disabled={user === undefined}
            onClick={() => setModal(user ? "account" : "login")}
          >
            ♙ <span>{user ? user.name.split(" ")[0] : user === undefined ? "…" : "Giriş yap"}</span>
          </button>
          <button className="cart-btn" hidden={isStaff} onClick={() => setModal("cart")}>
            Sepet <span>{count}</span>
          </button>
        </div>
      </header>
      {loadError && (
        <div className="error-banner">
          {loadError}{" "}
          <button onClick={() => location.reload()}>Tekrar dene</button>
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
          <p className="reveal">
            Mobilyayı satın almadan önce kendi alanınızda deneyin. Bahçe
            fotoğrafınızı yükleyin, 3D modeli yerleştirin ve sizin için doğru
            düzeni bulun.
          </p>
          <button
            className="primary reveal"
            onClick={() => {
              openStudio(products[0]);
            }}
          >
            Tasarım stüdyosunu keşfet ↗
          </button>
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
                Yaşam alanını dışarı taşı. Zamansız tasarımları keşfet,
                <br className="desktop" /> satın almadan önce kendi bahçende
                gör.
              </p>
              <div className="hero-buttons">
                <button className="cream-btn" onClick={collection}>
                  Koleksiyonu keşfet <span>↗</span>
                </button>
                <button
                  className="glass-btn"
                  onClick={() => {
                    openStudio(products[0]);
                  }}
                >
                  ◈ Bahçemde dene
                </button>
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
            <div className="reveal">
              <span>◈</span>
              <p>
                Önce bahçende gör<small>Fotoğrafın üzerinde 3D deneyim</small>
              </p>
            </div>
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
                {["Tümü", ...categories.map((c) => c.name)].map((c) => (
                  <button
                    key={c}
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
                      <ColorImage p={p} hex={picked[p._id]} alt={p.name} loading="lazy" />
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
                      disabled={!p.stock}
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
                      {!p.stock ? "Tükendi" : p.stock <= 3 ? `Son ${p.stock} ürün` : "Stokta"}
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
          <section className="design-promo">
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
          </section>
        </main>
      )}
      <footer hidden={panelView}>
        <div className="footer-top">
          <div>
            <a className="brand">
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
            <button
              onClick={() => {
                openStudio(products[0]);
              }}
            >
              3D tasarım stüdyosu
            </button>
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
            <button onClick={() => { setPage("about"); window.scrollTo(0, 0); }}>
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
            onLoginRequest={() => {
              notify(VAL.VAL019);
              setAfterLogin("studio");
              setModal("login");
            }}
            onClose={() => setModal(null)}
          />
        </Suspense>
      )}
      {modal && modal !== "studio" && (
        <div className="overlay" onClick={() => setModal(null)}>
          <section
            role="dialog"
            aria-modal="true"
            aria-label={MODAL_LABELS[modal] || (modal === "detail" ? selected?.name : null) || "Pencere"}
            className={"modal " + (modal === "cart" ? "cart-modal" : "")}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              className="close icon"
              onClick={() => setModal(null)}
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
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setBusy(true);
                    try {
                      const body = Object.fromEntries(new FormData(e.target));
                      if (modal === "register") body.kvkk = body.kvkk === "on";
                      const u = await api("/api/auth/" + modal, {
                        method: "POST",
                        body: JSON.stringify(body),
                      });
                      setUser(u);
                      if (u.role === "admin") {
                        setPage("admin");
                        setModal(null);
                      } else if (u.role === "manager") {
                        staffModalShown.current = true;
                        openPanel("orders");
                      } else setModal(afterLogin);
                      setAfterLogin(null);
                      notify("Hoş geldin, " + u.name);
                    } catch (e) {
                      notify(e.message);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {modal === "register" && (
                    <label>
                      Ad soyad
                      <input
                        name="name"
                        required
                        maxLength="80"
                        autoComplete="name"
                      />
                    </label>
                  )}
                  <label>
                    E-posta
                    <input
                      name="email"
                      type={modal === "login" ? "text" : "email"}
                      required
                      autoComplete={modal === "login" ? "username" : "email"}
                    />
                  </label>
                  <label>
                    Şifre
                    <input
                      name="password"
                      type="password"
                      required
                      minLength={modal === "login" ? undefined : "8"}
                      maxLength="128"
                      autoComplete={
                        modal === "login" ? "current-password" : "new-password"
                      }
                    />
                  </label>
                  {modal === "register" && (
                    <label className="check">
                      <input type="checkbox" name="kvkk" required />
                      <span>
                        <a href={infoHref("kvkk")} target="_blank" rel="noopener">
                          KVKK aydınlatma metnini
                        </a>{" "}
                        okudum, kişisel verilerimin üyelik ve sipariş için işlenmesini kabul ediyorum.
                      </span>
                    </label>
                  )}
                  <button className="primary" disabled={busy}>
                    {busy
                      ? "Lütfen bekleyin…"
                      : modal === "login"
                        ? "Giriş yap"
                        : "Hesap oluştur"}
                  </button>
                </form>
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
            {modal === "forgot" && <ForgotForm notify={notify} onBack={() => setModal("login")} />}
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
                <h3>Bildirimler</h3>
                {!notifications.length ? (
                  <p className="muted">Yeni bildiriminiz yok.</p>
                ) : (
                  <ul className="notifications">
                    {notifications.slice(0, 8).map((n) => (
                      <li key={n._id} className={n.read ? "" : "unread"}>
                        <span>{n.message}</span>
                        <small>{istanbulDate(n.createdAt)}</small>
                        {!n.read && (
                          <button
                            className="text-btn"
                            onClick={async () => {
                              await api("/api/notifications/" + n._id + "/read", { method: "POST" }).catch(() => {});
                              loadNotifications();
                            }}
                          >
                            Okundu
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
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
                      onClick={async () => {
                        try {
                          await api("/api/addresses/" + a._id, { method: "DELETE" });
                          loadAddresses();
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
                    notify={notify}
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
                <button
                  className="text-btn"
                  onClick={async () => {
                    await api("/api/logout", { method: "POST" });
                    setUser(null);
                    setModal(null);
                    setPage("home");
                  }}
                >
                  Çıkış yap
                </button>
              </>
            )}
            {modal === "detail" && selected && (
              <>
                <Gallery key={selected._id} p={selected} hex={picked[selected._id]} />
                <span className="eyebrow">{selected.category}</span>
                <h2>{selected.name}</h2>
                <p>{selected.description}</p>
                <h3>{money(selected.price)}</h3>
                <Swatches p={selected} picked={picked} setPicked={setPicked} large />
                <ProductSpecs p={selected} />
                <p className="muted ship-line">{shippingText(settings)}</p>
                <p>
                  {selected.isActive === false
                    ? VAL.VAL004
                    : selected.stock > 0
                      ? selected.stock <= 9
                        ? `Stokta son ${selected.stock} adet`
                        : "Stokta"
                      : "Tükendi"}
                  {previewOn &&
                    selected.model3dUrl &&
                    (selected.model3dUrl.startsWith("builtin:")
                      ? " · Temsili 3D model ile önizleme"
                      : " · Ürünün kendi 3D modeliyle önizleme")}
                </p>
                <button
                  className="primary"
                  onClick={() => add(selected)}
                  disabled={!selected.stock || selected.isActive === false}
                >
                  Sepete ekle
                </button>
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
              <>
                <span className="eyebrow">SANA AİT BİR KÖŞE</span>
                <h2>
                  Sepetin <small>({count})</small>
                </h2>
                {!user ? (
                  <>
                    <p className="empty">Sepet oluşturmak için giriş yapın veya üye olun.</p>
                    <button className="primary" onClick={() => setModal("login")}>
                      Giriş yap
                    </button>
                  </>
                ) : !cart.items.length ? (
                  <>
                    <p className="empty">
                      Sepetin henüz boş. Bahçen için güzel bir şey seç.
                    </p>
                    <button className="primary" disabled>
                      Ödemeye geç
                    </button>
                  </>
                ) : (
                  <>
                    {cart.items.map((i) => (
                      <div className="cart-item" key={i.productId + "|" + (i.color || "")}>
                        <img
                          src={i.image || products.find((p) => p._id === i.productId)?.image || PLACEHOLDER_IMG}
                          alt={i.name}
                          onError={(e) => {
                            if (!e.currentTarget.src.endsWith(PLACEHOLDER_IMG)) e.currentTarget.src = PLACEHOLDER_IMG;
                          }}
                        />
                        <div className="cart-line">
                          <strong>{i.name}</strong>
                          {i.colorName && (
                            <span className="cart-color">
                              <i style={{ background: i.color }} aria-hidden="true" /> Renk: {i.colorName}
                            </span>
                          )}
                          <p>
                            {money(i.price)} / adet
                            {!i.isActive && <em className="warn"> · {VAL.VAL004}</em>}
                          </p>
                          <div className="quantity">
                            <button
                              aria-label={`${i.name} adedini azalt`}
                              title={i.quantity <= 1 ? "Ürünü çıkarmak için Kaldır'a basın" : undefined}
                              disabled={i.quantity <= 1}
                              onClick={() => stepQuantity(i, -1)}
                            >
                              −
                            </button>
                            <span aria-live="polite">{i.quantity}</span>
                            <button
                              aria-label={`${i.name} adedini artır`}
                              disabled={inCartTotal(i.productId) >= i.stock}
                              onClick={() => stepQuantity(i, 1)}
                            >
                              +
                            </button>
                            <button onClick={() => removeLine(i)}>Kaldır</button>
                          </div>
                          {inCartTotal(i.productId) >= i.stock && (
                            <small className="muted">Bu üründen en fazla {i.stock} adet alabilirsiniz.</small>
                          )}
                        </div>
                        <strong className="line-total" aria-label={`Satır toplamı ${money(i.price * i.quantity)}`}>
                          {money(i.price * i.quantity)}
                        </strong>
                      </div>
                    ))}
                    {settings?.commerce.couponEnabled && (
                      <form
                        className="coupon"
                        onSubmit={(e) => {
                          e.preventDefault();
                          loadCart(coupon);
                        }}
                      >
                        <label>
                          İndirim kodu
                          <input
                            value={coupon}
                            onChange={(e) => setCoupon(e.target.value.toUpperCase())}
                            maxLength="20"
                          />
                        </label>
                        <button className="secondary">Uygula</button>
                        {coupon && cart.summary?.couponValid === false && (
                          <small className="warn">İndirim kodu geçersiz</small>
                        )}
                      </form>
                    )}
                    <dl className="summary">
                      <dt>Ara toplam</dt>
                      <dd>{money(cart.summary?.subtotal)}</dd>
                      {cart.summary?.discount > 0 && (
                        <>
                          <dt>İndirim ({cart.summary.couponCode})</dt>
                          <dd>−{money(cart.summary.discount)}</dd>
                        </>
                      )}
                      <dt>Kargo</dt>
                      <dd>{cart.summary?.shipping ? money(cart.summary.shipping) : "Ücretsiz"}</dd>
                      {cart.summary?.shipping > 0 && settings?.commerce.freeShipThreshold > 0 && (
                        <dd className="ship-hint">
                          {money(settings.commerce.freeShipThreshold - cart.summary.subtotal)} daha
                          ekleyin, kargo ücretsiz olsun.
                        </dd>
                      )}
                      <dt className="total">Genel toplam</dt>
                      <dd className="total">{money(cart.summary?.total)}</dd>
                    </dl>
                    <p className="muted">
                      Tutar sunucuda hesaplanır; ödeme öncesinde stok ve fiyat yeniden doğrulanır.
                    </p>
                    <div className="payment-note">
                      {payment?.label || "Ödeme bilgisi yükleniyor…"}
                      {payment?.provider === "iyzico" &&
                        " · Sandbox test bilgileri kullanılır. Gerçek kart veya kimlik bilgisi girmeyin."}
                    </div>
                    {!["customer", "admin"].includes(user.role) ? (
                      <p className="warn">Yönetici hesabıyla sipariş verilemez.</p>
                    ) : (
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          const f = new FormData(e.target);
                          let addressId = f.get("addressId");
                          setBusy(true);
                          try {
                            await cartQueue.current;
                            if (!addressId || addressId === "new") {
                              // Yeni adres hesaba kaydedilir; sipariş bu adresle verilir.
                              const saved = await api("/api/addresses", {
                                method: "POST",
                                body: JSON.stringify({
                                  title: "Teslimat adresi",
                                  fullName: f.get("fullName"),
                                  phone: f.get("phone"),
                                  city: f.get("city"),
                                  district: f.get("district"),
                                  line: f.get("line"),
                                }),
                              });
                              addressId = saved._id;
                              await loadAddresses();
                              setAddressChoice(saved._id);
                            }
                            const r = await api("/api/orders", {
                              method: "POST",
                              body: JSON.stringify({
                                addressId,
                                acceptTerms: f.get("ch_distance_sales") === "on",
                                couponCode: cart.summary?.couponCode,
                              }),
                            });
                            if (r.url) {
                              location.href = r.url;
                              return;
                            }
                            await api("/api/orders/" + r.order._id + "/pay", {
                              method: "POST",
                            });
                            setCoupon("");
                            await loadCart("");
                            refreshProducts();
                            notify(
                              "Demo sipariş oluşturuldu. Gerçek ödeme alınmadı.",
                            );
                            await openOrders();
                          } catch (e) {
                            notify(e.message);
                            loadCart();
                            refreshProducts();
                          } finally {
                            setBusy(false);
                          }
                        }}
                      >
                        <label>
                          Teslimat adresi
                          <select
                            name="addressId"
                            value={addressChoice}
                            onChange={(e) => setAddressChoice(e.target.value)}
                          >
                            {addresses.map((a) => (
                              <option key={a._id} value={a._id} disabled={!a.phone}>
                                {a.title} — {a.line}, {a.district}/{a.city}
                                {a.phone ? "" : " (telefon eksik)"}
                              </option>
                            ))}
                            <option value="new">Yeni adres ekle</option>
                          </select>
                        </label>
                        {addressChoice === "new" && <AddressFields />}
                        <label className="check">
                          <input type="checkbox" name="ch_distance_sales" required />
                          <span>
                            <a href={infoHref("on-bilgilendirme")} target="_blank" rel="noopener">
                              Ön bilgilendirme formunu
                            </a>{" "}
                            ve{" "}
                            <a href={infoHref("mesafeli-satis")} target="_blank" rel="noopener">
                              mesafeli satış sözleşmesini
                            </a>{" "}
                            okudum, onaylıyorum.
                          </span>
                        </label>
                        <button className="primary" disabled={busy || !cart.items.length}>
                          {busy
                            ? "İşleniyor…"
                            : payment?.provider === "iyzico"
                              ? "Güvenli ödemeye geç ↗"
                              : "Demo ödemeyi tamamla"}
                        </button>
                      </form>
                    )}
                  </>
                )}
              </>
            )}
            {modal === "orders" && (
              <>
                <h2>Siparişlerim</h2>
                {!orders.length ? (
                  <>
                    <p>Henüz siparişin yok.</p>
                    <button className="primary" onClick={() => { setModal(null); collection(); }}>
                      Alışverişe başla ↗
                    </button>
                  </>
                ) : (
                  orders.map((o) => (
                    <div className="order" key={o._id}>
                      <div>
                        <strong>#{o._id.slice(-8).toUpperCase()}</strong>
                        <span className="badge">{STATUS_LABELS[o.status] || o.status}</span>
                      </div>
                      <p>
                        {o.items
                          .map((i) => `${i.name}${i.colorName ? ` (${i.colorName})` : ""} × ${i.quantity}`)
                          .join(", ")}
                      </p>
                      <p className="muted">
                        Ara toplam {money(o.subtotal ?? o.total)}
                        {o.discount > 0 && ` · İndirim −${money(o.discount)}`}
                        {` · Kargo ${o.shipping ? money(o.shipping) : "ücretsiz"}`}
                      </p>
                      <strong>{money(o.total)}</strong>
                      <small>{istanbulDate(o.createdAt)}</small>
                      {o.status === "pending" && o.paymentMode === "demo" && (
                        <button
                          onClick={async () => {
                            try {
                              await api("/api/orders/" + o._id + "/cancel", {
                                method: "POST",
                              });
                              await openOrders();
                              notify("Sipariş iptal edildi");
                            } catch (e) {
                              notify(e.message);
                            }
                          }}
                        >
                          Siparişi iptal et
                        </button>
                      )}
                      {o.status === "pending" && (
                        <button
                          className="secondary"
                          onClick={async () => {
                            try {
                              await api("/api/orders/" + o._id + "/pay", {
                                method: "POST",
                              });
                              await openOrders();
                              refreshProducts();
                              notify("Ödeme doğrulandı");
                            } catch (e) {
                              notify(e.message);
                            }
                          }}
                        >
                          Ödeme durumunu doğrula
                        </button>
                      )}
                    </div>
                  ))
                )}
              </>
            )}
          </section>
        </div>
      )}
    </>
  );
}
function AddressForm({ onSave, notify }) {
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="admin-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          await onSave(Object.fromEntries(new FormData(e.target)));
          e.target.reset();
        } catch (err) {
          notify(err.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <label>
        Adres başlığı
        <input name="title" maxLength="40" placeholder="Ev, iş…" />
      </label>
      <AddressFields />
      <button className="primary" disabled={busy}>Adresi kaydet</button>
    </form>
  );
}

/* Teslimat adresi alanları: ad soyad, telefon, il, ilçe, açık adres (madde 29). */
function AddressFields() {
  return (
    <div className="address-fields">
      <label>
        Ad soyad
        <input name="fullName" required maxLength="80" autoComplete="name" />
      </label>
      <label>
        Telefon
        <input
          name="phone"
          type="tel"
          required
          inputMode="tel"
          maxLength="20"
          autoComplete="tel"
          placeholder="05xx xxx xx xx"
          pattern="^(\+90|0)?\s*[2-5][\d\s]{9,13}$"
          title="10 haneli telefon numarası, ör. 0532 123 45 67"
        />
      </label>
      <label>
        İl
        <input name="city" required maxLength="40" autoComplete="address-level1" />
      </label>
      <label>
        İlçe
        <input name="district" required maxLength="40" autoComplete="address-level2" />
      </label>
      <label className="wide">
        Açık adres
        <textarea
          name="line"
          required
          minLength="10"
          maxLength="300"
          autoComplete="street-address"
          placeholder="Mahalle, sokak, bina ve daire numarası"
        />
      </label>
    </div>
  );
}

const PLACEHOLDER_IMG = "/images/garden-hero.png";
const MODAL_LABELS = {
  login: "Giriş yap",
  register: "Üye ol",
  forgot: "Şifremi unuttum",
  reset: "Yeni şifre belirle",
  account: "Hesabım",
  cart: "Sepetin",
  orders: "Siparişlerim",
};

function shippingText(settings, short) {
  const c = settings?.commerce;
  if (!c) return "";
  const free = c.freeShipThreshold > 0,
    fee = c.shippingFee > 0;
  if (free && fee)
    return short
      ? `${money(c.freeShipThreshold)} üzeri ücretsiz, altında kargo ${money(c.shippingFee)}`
      : `${money(c.freeShipThreshold)} üzeri ücretsiz teslimat · altındaki siparişlerde kargo ${money(c.shippingFee)}`;
  if (fee) return `Kargo ücreti ${money(c.shippingFee)}`;
  return "Ücretsiz teslimat";
}

function ForgotForm({ notify, onBack }) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState("");
  return (
    <>
      <span className="eyebrow">HESABINA DÖN</span>
      <h2>Şifremi unuttum</h2>
      {done ? (
        <p>{done}</p>
      ) : (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              const r = await api("/api/auth/forgot", {
                method: "POST",
                body: JSON.stringify({ email: new FormData(e.target).get("email") }),
              });
              setDone(r.message);
              if (r.devLink) console.info("Şifre sıfırlama bağlantısı (geliştirme):", r.devLink);
            } catch (err) {
              notify(err.message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <p className="muted">Hesabınızın e-posta adresini yazın; şifre yenileme bağlantısı gönderelim.</p>
          <label>
            E-posta
            <input name="email" type="email" required autoComplete="email" />
          </label>
          <button className="primary" disabled={busy}>
            {busy ? "Lütfen bekleyin…" : "Bağlantı gönder"}
          </button>
        </form>
      )}
      <button className="text-btn" onClick={onBack}>
        ← Girişe dön
      </button>
    </>
  );
}

function ResetForm({ token, notify, onDone }) {
  const [busy, setBusy] = useState(false);
  return (
    <>
      <h2>Yeni şifre belirle</h2>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.target);
          if (f.get("password") !== f.get("password2")) return notify("Şifreler aynı değil.");
          setBusy(true);
          try {
            const r = await api("/api/auth/reset", {
              method: "POST",
              body: JSON.stringify({ token, password: f.get("password") }),
            });
            notify(r.message);
            onDone();
          } catch (err) {
            notify(err.message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <label>
          Yeni şifre
          <input name="password" type="password" required minLength="8" maxLength="128" autoComplete="new-password" />
        </label>
        <label>
          Yeni şifre (tekrar)
          <input name="password2" type="password" required minLength="8" maxLength="128" autoComplete="new-password" />
        </label>
        <button className="primary" disabled={busy}>
          {busy ? "Lütfen bekleyin…" : "Şifreyi güncelle"}
        </button>
      </form>
    </>
  );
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
          <input name="newPassword" type="password" required minLength="8" maxLength="128" autoComplete="new-password" />
        </label>
        <label>
          Yeni şifre (tekrar)
          <input name="newPassword2" type="password" required minLength="8" maxLength="128" autoComplete="new-password" />
        </label>
        <button className="secondary" disabled={busy}>Şifreyi değiştir</button>
      </form>
    </details>
  );
}

/* Türkçe harf esnek arama: "sezlong" → "Şezlong", "SANDALYE" → "sandalye". */
const fold = (v) =>
  String(v || "")
    .toLocaleLowerCase("tr")
    .replace(/[ıi̇]/g, "i")
    .replace(/ş/g, "s")
    .replace(/ğ/g, "g")
    .replace(/ü/g, "u")
    .replace(/ö/g, "o")
    .replace(/ç/g, "c")
    .replace(/â/g, "a")
    .replace(/î/g, "i")
    .replace(/û/g, "u");

/* Seçilen renge ait görsel (madde 3): yöneticinin o renge bağladığı
   fotoğraf; yoksa temsili 3D modelli ürünlerde modelin o renkteki görüntüsü;
   ikisi de yoksa ürünün kapak fotoğrafı. */
const builtinKind = (p) => p?.model3dUrl?.match(/^builtin:(chair|sofa|table|lounger)$/)?.[1];
function useColorImage(p, hex) {
  const opts = p?.colorOptions || [];
  const opt = hex ? opts.find((c) => c.hex === hex) : null;
  const isDefault = !opt || opt.hex === opts[0]?.hex;
  const kind = builtinKind(p);
  const ownPhoto = p?.image || p?.images?.[0];
  const seedRender = typeof p?.image === "string" && p.image.startsWith("/images/product-");
  const [render, setRender] = useState(null);
  const want = !opt?.image && !isDefault && kind && seedRender ? opt.hex : null;
  useEffect(() => {
    let live = true;
    setRender(null);
    if (!want) return;
    import("./snapshot.js")
      .then((m) => live && setRender(m.snapshot(kind, want, 640)))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [want, kind]);
  if (opt?.image) return opt.image;
  if (want && render) return render;
  return ownPhoto || PLACEHOLDER_IMG;
}
function ColorImage({ p, hex, ...rest }) {
  const src = useColorImage(p, hex);
  return <img src={src} {...rest} />;
}

/* Ürün detayı: ölçü ve malzeme bilgisi (madde 10). */
const KIND_MATERIAL = {
  chair: "Bambu iskelet, dış mekâna dayanıklı kumaş minder",
  sofa: "Bambu iskelet, çıkarılabilir kılıflı dış mekân minderleri",
  table: "Bambu iskelet, çıtalı masif ahşap tabla",
  lounger: "Bambu iskelet, ayarlanabilir sırt, dış mekân minderi",
};
function ProductSpecs({ p }) {
  const kind = builtinKind(p);
  const material = p.material?.trim() || KIND_MATERIAL[kind] || "Bambu ve doğal ahşap";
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
      <dd>{material}</dd>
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

/* Ürün detayı: kapak fotoğrafı ve diğer fotoğrafların küçük resimleri.
   İlk görsel seçilen renge göre değişir. */
function Gallery({ p, hex }) {
  const colorSrc = useColorImage(p, hex);
  const base = p.images?.length ? p.images : [p.image];
  const photos = [colorSrc, ...base.filter((x) => x !== colorSrc && x !== p.image && x !== base[0])];
  const [i, setI] = useState(0);
  useEffect(() => setI(0), [colorSrc]);
  const go = (d) => setI((i + d + photos.length) % photos.length);
  return (
    <div className="gallery">
      <div className="gallery-main">
        <img className="detail-image" src={photos[i]} alt={`${p.name} – ${i + 1}. fotoğraf`} />
        {photos.length > 1 && (
          <>
            <button className="gallery-nav prev" onClick={() => go(-1)} aria-label="Önceki fotoğraf">
              ‹
            </button>
            <button className="gallery-nav next" onClick={() => go(1)} aria-label="Sonraki fotoğraf">
              ›
            </button>
          </>
        )}
      </div>
      {photos.length > 1 && (
        <div className="gallery-thumbs">
          {photos.map((src, j) => (
            <button
              key={j + src.slice(-40)}
              className={j === i ? "active" : ""}
              onClick={() => setI(j)}
              aria-label={`${j + 1}. fotoğraf`}
              aria-current={j === i}
            >
              <img src={src} alt="" loading="lazy" />
            </button>
          ))}
        </div>
      )}
    </div>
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
  const label = (c) => c.name;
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
      </em>
    </span>
  );
}
createRoot(document.getElementById("root")).render(<App />);
