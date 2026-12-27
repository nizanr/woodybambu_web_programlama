import React, { useState } from "react";

/* Adres formu: hesap penceresinde ve ödeme adımında kullanılır. */

const HAS_WORD = ".*\\p{L}{2,}.*";

/* Teslimat adresi alanları: ad soyad, telefon, il, ilçe, açık adres (madde 29).
   invalid: sunucunun reddettiği alan adları. */
export function AddressFields({ invalid = [] }) {
  const bad = (k) => (invalid.includes(k) ? { "aria-invalid": true } : {});
  return (
    <div className="address-fields">
      <label>
        Ad soyad
        <input name="fullName" required maxLength="80" autoComplete="name" {...bad("fullName")} />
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
          pattern="(\+90|0)?\s*[2-5][\d\s]{9,13}"
          title="10 haneli telefon numarası, ör. 0532 123 45 67"
          {...bad("phone")}
        />
      </label>
      <label>
        İl
        <input
          name="city"
          required
          maxLength="40"
          autoComplete="address-level1"
          pattern={HAS_WORD}
          title="İl adını harflerle yazın, ör. İstanbul"
          {...bad("city")}
        />
      </label>
      <label>
        İlçe
        <input
          name="district"
          required
          maxLength="40"
          autoComplete="address-level2"
          pattern={HAS_WORD}
          title="İlçe adını harflerle yazın, ör. Kadıköy"
          {...bad("district")}
        />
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
          {...bad("line")}
        />
      </label>
    </div>
  );
}

const FIELD_NAMES = { fullName: "Ad soyad", phone: "Telefon", city: "İl", district: "İlçe", line: "Açık adres" };
/** Sunucu hatasına hatalı alanların adını ekler. */
export const addressErrorText = (e) =>
  e.data?.fields?.length
    ? `${e.message} Kontrol edilecek alanlar: ${e.data.fields.map((k) => FIELD_NAMES[k] || k).join(", ")}.`
    : e.message;

export function AddressForm({ onSave }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  return (
    <form
      className="admin-form"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.target;
        setBusy(true);
        setError(null);
        try {
          await onSave(Object.fromEntries(new FormData(form)));
          form.reset();
        } catch (err) {
          setError(err);
        } finally {
          setBusy(false);
        }
      }}
    >
      <label>
        Adres başlığı
        <input name="title" maxLength="40" placeholder="Ev, iş…" />
      </label>
      <AddressFields invalid={error?.data?.fields} />
      {error && <p className="form-error" role="alert">{addressErrorText(error)}</p>}
      <button className="primary" disabled={busy}>Adresi kaydet</button>
    </form>
  );
}
