import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { api } from "./util.js";
import { shrinkImage, uploadFile } from "./image.js";

/* Yönetim paneli: ürün fotoğrafları (çoklu, sıralı; ilki kapak) ve
   ürünün kendi 3D modeli (GLB yükleme ya da fotoğraftan üretim). */

export function useMediaConfig() {
  const [config, setConfig] = useState({ storage: null, model3d: false, maxImages: 8 });
  useEffect(() => {
    api("/api/admin/media/config").then(setConfig).catch(() => {});
  }, []);
  return config;
}

const imageLoads = (src) =>
  new Promise((resolve) => {
    const img = new Image();
    const timer = setTimeout(() => resolve(false), 10000);
    img.onload = () => (clearTimeout(timer), resolve(img.naturalWidth > 0));
    img.onerror = () => (clearTimeout(timer), resolve(false));
    img.src = src;
  });

export function ImagesField({ images, setImages, config, notify }) {
  const [busy, setBusy] = useState(0);
  const [url, setUrl] = useState("");
  const [checking, setChecking] = useState(false);
  const max = config.maxImages || 8;
  const move = (i, d) => {
    const next = [...images];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    setImages(next);
  };
  const onFiles = async (files) => {
    const room = max - images.length;
    const picked = [...files].slice(0, room);
    if (files.length > room) notify(`En fazla ${max} fotoğraf eklenebilir.`);
    setBusy(picked.length);
    const urls = [];
    for (const file of picked) {
      try {
        urls.push(await uploadFile(await shrinkImage(file)));
      } catch (e) {
        notify(`${file.name}: ${e.message}`);
      }
      setBusy((n) => n - 1);
    }
    // Yükleme sürerken yapılan sıralama değişiklikleri korunur.
    setImages((cur) => [...cur, ...urls.filter((u) => !cur.includes(u))].slice(0, max));
  };
  return (
    <div className="media-editor">
      <strong>
        Ürün fotoğrafları ({images.length}/{max})
      </strong>
      <small className="muted">İlk fotoğraf kapak olarak kullanılır. Oklarla sıralayabilirsiniz.</small>
      <div className="media-grid">
        {images.map((src, i) => (
          <figure key={src} className={i === 0 ? "cover" : ""}>
            <img src={src} alt={`${i + 1}. fotoğraf`} loading="lazy" />
            {i === 0 && <span className="badge">Kapak</span>}
            <figcaption>
              <button type="button" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`${i + 1}. fotoğrafı sola al`}>
                ◀
              </button>
              {i > 0 && (
                <button type="button" onClick={() => setImages([src, ...images.filter((x) => x !== src)])}>
                  Kapak yap
                </button>
              )}
              <button
                type="button"
                disabled={i === images.length - 1}
                onClick={() => move(i, 1)}
                aria-label={`${i + 1}. fotoğrafı sağa al`}
              >
                ▶
              </button>
              <button type="button" onClick={() => setImages(images.filter((x) => x !== src))} aria-label={`${i + 1}. fotoğrafı kaldır`}>
                ×
              </button>
            </figcaption>
          </figure>
        ))}
      </div>
      {images.length < max && (
        <div className="media-add">
          {config.storage ? (
            <label className="file-button">
              {busy ? `Yükleniyor (${busy})…` : "+ Fotoğraf yükle"}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                disabled={busy > 0}
                onChange={(e) => {
                  onFiles(e.target.files);
                  e.target.value = "";
                }}
              />
            </label>
          ) : (
            <small className="muted">Dosya deposu ayarlı değil; yalnızca adres eklenebilir.</small>
          )}
          <input
            type="text"
            value={url}
            placeholder="ya da görsel adresi (https://… veya /images/…)"
            aria-label="Görsel adresi"
            onChange={(e) => setUrl(e.target.value)}
          />
          <button
            type="button"
            disabled={checking || !/^(https:\/\/\S+|\/images\/[\w-]+\.(png|jpg|webp))$/.test(url.trim())}
            onClick={async () => {
              // Açılmayan adres ürün fotoğrafı olarak eklenmez.
              setChecking(true);
              const ok = await imageLoads(url.trim());
              setChecking(false);
              if (!ok) return notify("Bu adreste görüntülenebilir bir fotoğraf bulunamadı.");
              setImages((cur) => (cur.includes(url.trim()) ? cur : [...cur, url.trim()].slice(0, max)));
              setUrl("");
            }}
          >
            {checking ? "Denetleniyor…" : "Ekle"}
          </button>
        </div>
      )}
    </div>
  );
}

export const MODEL_URL_PATTERN = "(https://.+\\.(glb|gltf)(\\?.*)?|/uploads/[\\w-]+\\.glb)";

export function ModelField({ modelUrl, setModelUrl, images, config, notify }) {
  const [busy, setBusy] = useState(false);
  const [source, setSource] = useState(images[0] || "");
  const [job, setJob] = useState(null);
  useEffect(() => {
    if (!images.includes(source)) setSource(images[0] || "");
  }, [images.join("|")]);
  // Üretim işini 5 sn'de bir yoklar; en fazla ~8 dakika.
  useEffect(() => {
    if (!job || !["queued", "running"].includes(job.status)) return;
    if (Date.now() - job.started > 8 * 60000) {
      setJob({ ...job, status: "failed", error: "3D üretimi çok uzun sürdü. Daha sonra tekrar deneyin." });
      return;
    }
    const t = setTimeout(async () => {
      try {
        const j = await api("/api/admin/model3d/jobs/" + job._id);
        setJob({ ...job, ...j });
        if (j.status === "done" && j.resultUrl) {
          setModelUrl(j.resultUrl);
          notify("3D model hazır. Önizleyin; beğendiyseniz Kaydet'e basın.");
        }
      } catch {
        setJob({ ...job, n: (job.n || 0) + 1 });
      }
    }, 5000);
    return () => clearTimeout(t);
  }, [job]);
  const generating = job && ["queued", "running"].includes(job.status);
  return (
    <div className="media-editor">
      <label>
        3D model dosyası (.glb)
        <input
          name="modelUrl"
          type="text"
          required
          pattern={MODEL_URL_PATTERN}
          value={modelUrl}
          placeholder="https://…/model.glb"
          onChange={(e) => setModelUrl(e.target.value)}
        />
      </label>
      <div className="media-add">
        {config.storage && (
          <label className="file-button">
            {busy ? "Yükleniyor…" : "GLB dosyası yükle"}
            <input
              type="file"
              accept=".glb,model/gltf-binary"
              disabled={busy}
              onChange={async (e) => {
                const file = e.target.files[0];
                e.target.value = "";
                if (!file) return;
                setBusy(true);
                try {
                  setModelUrl(await uploadFile(new Blob([file], { type: "model/gltf-binary" })));
                } catch (err) {
                  notify(err.message);
                }
                setBusy(false);
              }}
            />
          </label>
        )}
      </div>
      {config.model3d ? (
        <div className="model-generate">
          <strong>Fotoğraftan 3D üret</strong>
          <small className="muted">
            Ürünü sade bir zeminde, hafif çaprazdan ve tamamı görünecek şekilde çekin. Arka yüzü yapay
            zekâ tahmin eder; sonucu önizleyip beğenmezseniz kaydetmeyin. Bir üretim 1–2 dakika sürer.
          </small>
          {images.length ? (
            <div className="media-grid small">
              {images.map((src, i) => (
                <button
                  type="button"
                  key={src}
                  className={src === source ? "picked" : ""}
                  onClick={() => setSource(src)}
                  aria-pressed={src === source}
                  aria-label={`${i + 1}. fotoğrafı kullan`}
                >
                  <img src={src} alt="" />
                </button>
              ))}
            </div>
          ) : (
            <small className="warn">Önce en az bir fotoğraf ekleyin.</small>
          )}
          <button
            type="button"
            disabled={!source || generating}
            onClick={async () => {
              try {
                const j = await api("/api/admin/model3d/jobs", {
                  method: "POST",
                  body: JSON.stringify({ imageUrl: source }),
                });
                setJob({ ...j, started: Date.now() });
              } catch (e) {
                notify(e.message);
              }
            }}
          >
            {generating ? "3D model üretiliyor…" : "Seçili fotoğraftan 3D üret"}
          </button>
          {job?.status === "failed" && <small className="warn">{job.error}</small>}
        </div>
      ) : (
        <small className="muted">
          Fotoğraftan 3D üretim kapalı (sunucuda FAL_KEY ve CLOUDINARY_URL gerekir).
        </small>
      )}
      {new RegExp("^" + MODEL_URL_PATTERN + "$").test(modelUrl) && <ModelPreview url={modelUrl} />}
    </div>
  );
}

/* Döndürülebilir küçük 3D önizleme. */
export function ModelPreview({ url }) {
  const ref = useRef(null);
  const [state, setState] = useState("loading");
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let stop = false;
    let frame;
    setState("loading");
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    const w = el.clientWidth || 320;
    const h = 260;
    renderer.setSize(w, h);
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8a7a66, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 2);
    sun.position.set(3, 5, 4);
    scene.add(sun);
    const camera = new THREE.PerspectiveCamera(35, w / h, 0.01, 100);
    camera.position.set(2.2, 1.4, 3.2);
    let controls;
    let model;
    Promise.all([
      import("three/examples/jsm/loaders/GLTFLoader.js"),
      import("three/examples/jsm/controls/OrbitControls.js"),
    ])
      .then(async ([{ GLTFLoader }, { OrbitControls }]) => {
        const gltf = await new GLTFLoader().loadAsync(url);
        if (stop) return;
        model = gltf.scene;
        const box = new THREE.Box3().setFromObject(model);
        const size = box.getSize(new THREE.Vector3());
        model.position.sub(box.getCenter(new THREE.Vector3()));
        const holder = new THREE.Group();
        holder.add(model);
        holder.scale.setScalar(2 / Math.max(size.x, size.y, size.z, 0.001));
        scene.add(holder);
        controls = new OrbitControls(camera, renderer.domElement);
        controls.autoRotate = true;
        controls.enableDamping = true;
        setState("ready");
        const loop = () => {
          controls.update();
          renderer.render(scene, camera);
          frame = requestAnimationFrame(loop);
        };
        loop();
      })
      .catch(() => !stop && setState("error"));
    return () => {
      stop = true;
      cancelAnimationFrame(frame);
      controls?.dispose();
      scene.traverse((o) => {
        o.geometry?.dispose();
        for (const m of [].concat(o.material || [])) {
          for (const v of Object.values(m)) v?.isTexture && v.dispose();
          m.dispose?.();
        }
      });
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [url]);
  return (
    <div className="model-preview" ref={ref}>
      {state === "loading" && <small className="muted">3D model yükleniyor…</small>}
      {state === "error" && <small className="warn">3D model açılamadı.</small>}
    </div>
  );
}
