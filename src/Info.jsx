import React from "react";
import { money } from "./util.js";

/* Bilgi sayfaları: iletişim, iade, KVKK, mesafeli satış, ön bilgilendirme, SSS.
   Adresleri paylaşılabilir: /?sayfa=<anahtar>. Sözleşme onay kutusundaki
   bağlantılar bu sayfaları yeni sekmede açar.
   Not: Woody Bambu bir ders projesidir; metinler e-ticaret mevzuatındaki
   başlıkları örnekler ve hukuki danışmanlık yerine geçmez. */

export const infoHref = (k) => "/?sayfa=" + k;

const SELLER = "Woody Bambu (Web Programlama Projesi · Nisa Nur Çakır & Zeynep Ulusoy)";
const ship = (s) => {
  const c = s?.commerce;
  if (!c) return "Kargo ücreti sepette gösterilir.";
  const fee = c.shippingFee > 0 ? money(c.shippingFee) : null;
  const free = c.freeShipThreshold > 0 ? money(c.freeShipThreshold) : null;
  if (fee && free) return `${free} ve üzeri siparişlerde kargo ücretsizdir; altındaki siparişlerde kargo ücreti ${fee}'dir.`;
  if (fee) return `Kargo ücreti ${fee}'dir.`;
  return "Kargo ücretsizdir.";
};

export const INFO_PAGES = {
  iletisim: {
    title: "İletişim",
    body: () => (
      <>
        <p>
          Woody Bambu, bahçe mobilyası alışverişini 3D önizlemeyle birleştiren bir web
          programlama projesidir. Sitedeki ödemeler iyzico test (sandbox) ortamında ya da
          demo modunda alınır; gerçek ürün gönderimi yapılmaz.
        </p>
        <h3>Satıcı</h3>
        <p>{SELLER}</p>
        <h3>Sipariş ve hesap soruları</h3>
        <p>
          Siparişinizin durumunu Hesabım → Siparişlerim bölümünden izleyebilirsiniz.
          Hesabınıza giremiyorsanız giriş penceresindeki “Şifremi unuttum” bağlantısını
          kullanın.
        </p>
      </>
    ),
  },
  sss: {
    title: "Sıkça sorulan sorular",
    body: (s) => (
      <>
        <h3>Üye olmadan sipariş verebilir miyim?</h3>
        <p>
          Ürünleri ve 3D önizlemeyi herkes kullanabilir. Sepet ve sipariş için üyelik
          gerekir; böylece siparişlerinizi ve adreslerinizi hesabınızdan takip edersiniz.
        </p>
        <h3>Kargo ücreti ne kadar?</h3>
        <p>{ship(s)}</p>
        <h3>“Bahçede Gör” nasıl çalışır?</h3>
        <p>
          Bahçenizin ya da balkonunuzun fotoğrafını yükleyin, ürünün 3D modelini
          fotoğrafın üzerine yerleştirin. Önizleme temsilidir; ölçü ve perspektif
          birebir olmayabilir. Fotoğrafınız siz kaydetmeyi seçmedikçe sunucuya
          gönderilmez.
        </p>
        <h3>Balkonuma ne sığar?</h3>
        <p>
          Ana sayfadaki “Balkonuna ne sığar?” bölümüne balkonun enini ve derinliğini
          yazın. Kapı tarafında en az 60 cm geçiş payı bırakan ürünler ve takımlar
          önerilir.
        </p>
        <h3>İade edebilir miyim?</h3>
        <p>
          Evet, teslimattan sonra 14 gün içinde cayma hakkınızı kullanabilirsiniz.
          Hesabım → Siparişlerim bölümünde teslim edilen siparişin altındaki “İade talebi
          oluştur” düğmesini kullanın. Ayrıntılar İade ve cayma hakkı sayfasında.
        </p>
      </>
    ),
  },
  iade: {
    title: "İade ve cayma hakkı",
    body: () => (
      <>
        <p>
          Mesafeli Sözleşmeler Yönetmeliği uyarınca ürünü teslim aldığınız tarihten
          itibaren 14 gün içinde herhangi bir gerekçe göstermeden cayma hakkınızı
          kullanabilirsiniz.
        </p>
        <h3>Nasıl iade ederim?</h3>
        <ol>
          <li>
            Giriş yapıp Hesabım → Siparişlerim bölümünü açın. Teslim edilen siparişin altındaki
            “İade talebi oluştur” düğmesine basın.
          </li>
          <li>Talebiniz yöneticilere iletilir; alındığını aynı siparişin altında görürsünüz.</li>
          <li>Ürünü kullanılmamış ve orijinal ambalajıyla hazırlayıp kargoya verin.</li>
          <li>Ürün bize ulaşınca siparişin durumu “İade edildi” olur ve size bildirim gelir.</li>
        </ol>
        <h3>Ücret iadesi</h3>
        <p>
          İade edilen ürün bize ulaştıktan sonra en geç 14 gün içinde ödeme, ödemenin
          yapıldığı yönteme iade edilir. Ürün hasarlı veya eksik teslim edildiyse iade
          kargo ücreti alınmaz.
        </p>
      </>
    ),
  },
  kvkk: {
    title: "KVKK aydınlatma metni",
    body: () => (
      <>
        <p>
          6698 sayılı Kişisel Verilerin Korunması Kanunu kapsamında veri sorumlusu{" "}
          {SELLER}’dır.
        </p>
        <h3>İşlenen veriler</h3>
        <p>
          Ad soyad, e-posta, teslimat adresi ve telefon numarası; sipariş ve ödeme
          kayıtları; izin verdiyseniz anonim ürün inceleme olayları.
        </p>
        <h3>Amaç ve hukuki sebep</h3>
        <p>
          Üyelik ve siparişin kurulması ve ifası (KVKK m.5/2-c), yasal saklama
          yükümlülükleri (m.5/2-ç) ve açık rızanıza dayalı anonim analiz.
        </p>
        <h3>Aktarım</h3>
        <p>
          Ödeme bilgileriniz yalnızca ödeme kuruluşu iyzico’ya iletilir; kart bilgileri
          bu sitede saklanmaz. Bahçe fotoğrafınız siz kaydetmeyi seçmedikçe sunucuya
          gönderilmez.
        </p>
        <h3>Haklarınız</h3>
        <p>
          KVKK m.11 uyarınca verilerinize erişme, düzeltilmesini veya silinmesini isteme
          ve işlemeye itiraz etme haklarınız vardır. Hesap bilgilerinizi Hesabım
          bölümünden güncelleyebilirsiniz.
        </p>
      </>
    ),
  },
  "on-bilgilendirme": {
    title: "Ön bilgilendirme formu",
    body: (s) => (
      <>
        <h3>Satıcı</h3>
        <p>{SELLER}</p>
        <h3>Ürün ve fiyat</h3>
        <p>
          Sipariş edilen ürünlerin adı, adedi, rengi ve vergiler dahil satış fiyatı
          ödeme adımında sepet özetinde gösterilir. {ship(s)}
        </p>
        <h3>Ödeme ve teslimat</h3>
        <p>
          Ödeme iyzico güvenli ödeme sayfasında alınır. Ürünler ödeme onayından sonra
          en geç 30 gün içinde teslimat adresinize gönderilir.
        </p>
        <h3>Cayma hakkı</h3>
        <p>Teslimattan itibaren 14 gün içinde cayma hakkınızı kullanabilirsiniz.</p>
      </>
    ),
  },
  "mesafeli-satis": {
    title: "Mesafeli satış sözleşmesi",
    body: (s) => (
      <>
        <h3>1. Taraflar</h3>
        <p>
          Satıcı: {SELLER}. Alıcı: siparişi veren Woody Bambu üyesi; adı ve teslimat
          adresi sipariş kaydındaki gibidir.
        </p>
        <h3>2. Konu</h3>
        <p>
          Alıcının sitede elektronik ortamda sipariş verdiği ürünlerin satışı ve
          teslimine ilişkin hak ve yükümlülükler, 6502 sayılı Tüketicinin Korunması
          Hakkında Kanun ve Mesafeli Sözleşmeler Yönetmeliği’ne göre belirlenir.
        </p>
        <h3>3. Fiyat, ödeme ve teslimat</h3>
        <p>
          Ürün bedeli, kargo ücreti ve toplam tutar ödeme adımında gösterilir ve
          sunucuda yeniden hesaplanır. {ship(s)} Teslimat ödeme onayından sonra en geç
          30 gün içinde yapılır.
        </p>
        <h3>4. Cayma hakkı</h3>
        <p>
          Alıcı, teslimattan itibaren 14 gün içinde gerekçe göstermeden cayma hakkını
          kullanabilir. Ücret iadesi ürün satıcıya ulaştıktan sonra 14 gün içinde yapılır.
        </p>
        <h3>5. Uyuşmazlık</h3>
        <p>
          Uyuşmazlıklarda Ticaret Bakanlığınca ilan edilen parasal sınırlar içinde
          tüketici hakem heyetleri ve tüketici mahkemeleri yetkilidir.
        </p>
      </>
    ),
  },
};

export function NotFound({ onHome }) {
  return (
    <main className="info-page page-transition">
      <span className="eyebrow">404</span>
      <h1>Bu sayfa bulunamadı.</h1>
      <p>Adres yanlış yazılmış ya da sayfa kaldırılmış olabilir.</p>
      <button className="primary" onClick={onHome}>
        Koleksiyona dön
      </button>
    </main>
  );
}

export function InfoPage({ name, settings, onHome, onOpen }) {
  const page = INFO_PAGES[name];
  if (!page) return null;
  return (
    <main className="info-page page-transition">
      <span className="eyebrow">YARDIM</span>
      <h1>{page.title}</h1>
      <div className="info-body">{page.body(settings)}</div>
      <nav className="info-links" aria-label="Diğer bilgi sayfaları">
        {Object.entries(INFO_PAGES)
          .filter(([k]) => k !== name)
          .map(([k, v]) => (
            <a
              key={k}
              href={infoHref(k)}
              onClick={(e) => {
                e.preventDefault();
                onOpen(k);
              }}
            >
              {v.title}
            </a>
          ))}
      </nav>
      <button className="secondary" onClick={onHome}>
        ← Alışverişe dön
      </button>
    </main>
  );
}
