import React, { useState } from "react";
import { api } from "./util.js";
import { infoHref } from "./Info.jsx";
import { MSG, passwordError, validEmail } from "../server/rules.js";

/* Giriş, üyelik ve şifre yenileme formları. Hata formun içinde kalır. */

function useForm(send) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (e) => {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(e.target));
    setBusy(true);
    setError("");
    try {
      await send(values);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, submit, clear: () => error && setError("") };
}
const FormError = ({ id, text }) => (
  <p id={id} className="form-error" role="alert">
    {text}
  </p>
);

/* mode: "login" | "register". Çağıran taraf key={mode} verir; böylece girişte
   yazılan şifre üyelik formuna taşınmaz. */
export function AuthForm({ mode, notice, onDone }) {
  const login = mode === "login";
  const f = useForm(async (body) => {
    if (!login) {
      body.kvkk = body.kvkk === "on";
      if (!validEmail(body.email)) throw Error(MSG.VAL001);
      const weak = passwordError(body.password);
      if (weak) throw Error(weak);
    }
    await onDone(await api("/api/auth/" + mode, { method: "POST", body: JSON.stringify(body) }));
  });
  const invalid = f.error ? { "aria-invalid": true, "aria-describedby": "auth-error" } : {};
  return (
    <form onSubmit={f.submit} onChange={f.clear}>
      {notice && <p className="form-notice" role="status">{notice}</p>}
      {!login && (
        <label>
          Ad soyad
          <input name="name" required maxLength="80" autoComplete="name" />
        </label>
      )}
      <label>
        E-posta
        <input
          name="email"
          type={login ? "text" : "email"}
          required
          maxLength="254"
          autoComplete={login ? "username" : "email"}
          {...invalid}
        />
      </label>
      <label>
        Şifre
        <input
          name="password"
          type="password"
          required
          minLength={login ? undefined : "8"}
          maxLength={login ? "128" : "72"}
          autoComplete={login ? "current-password" : "new-password"}
          {...invalid}
        />
      </label>
      {!login && (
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
      <FormError id="auth-error" text={f.error} />
      <button className="primary" disabled={f.busy}>
        {f.busy ? "Lütfen bekleyin…" : login ? "Giriş yap" : "Hesap oluştur"}
      </button>
    </form>
  );
}

export function ForgotForm({ onBack }) {
  const [done, setDone] = useState("");
  const f = useForm(async ({ email }) => {
    const r = await api("/api/auth/forgot", { method: "POST", body: JSON.stringify({ email }) });
    setDone(r.message);
    if (r.devLink) console.info("Şifre sıfırlama bağlantısı (geliştirme):", r.devLink);
  });
  return (
    <>
      <span className="eyebrow">HESABINA DÖN</span>
      <h2>Şifremi unuttum</h2>
      {done ? (
        <p role="status">{done}</p>
      ) : (
        <form onSubmit={f.submit} onChange={f.clear}>
          <p className="muted">Hesabınızın e-posta adresini yazın; şifre yenileme bağlantısı gönderelim.</p>
          <label>
            E-posta
            <input name="email" type="email" required autoComplete="email" />
          </label>
          <FormError text={f.error} />
          <button className="primary" disabled={f.busy}>
            {f.busy ? "Lütfen bekleyin…" : "Bağlantı gönder"}
          </button>
        </form>
      )}
      <button className="text-btn" onClick={onBack}>
        ← Girişe dön
      </button>
    </>
  );
}

export function ResetForm({ token, notify, onDone }) {
  const f = useForm(async ({ password, password2 }) => {
    if (password !== password2) throw Error("Şifreler aynı değil.");
    const r = await api("/api/auth/reset", { method: "POST", body: JSON.stringify({ token, password }) });
    notify(r.message);
    onDone();
  });
  return (
    <>
      <h2>Yeni şifre belirle</h2>
      <form onSubmit={f.submit} onChange={f.clear}>
        <label>
          Yeni şifre
          <input name="password" type="password" required minLength="8" maxLength="72" autoComplete="new-password" />
        </label>
        <label>
          Yeni şifre (tekrar)
          <input name="password2" type="password" required minLength="8" maxLength="72" autoComplete="new-password" />
        </label>
        <FormError text={f.error} />
        <button className="primary" disabled={f.busy}>
          {f.busy ? "Lütfen bekleyin…" : "Şifreyi güncelle"}
        </button>
      </form>
    </>
  );
}
