import * as THREE from "three";
import { buildBuiltin } from "./models3d.js";

/* Temsili modelli (builtin:*) ürünün seçilen renkteki görseli.
   Ürün kartı ve detay penceresi renk değişince bu görseli gösterir
   (madde 3). Tek bir gizli WebGL tuvali kullanılır; sonuçlar önbelleğe alınır.
   Ürün fotoğraflarıyla aynı kadraj ve arka plan rengi kullanılır. */

const BG = "#f0ede6";
const cache = new Map();
let renderer, scene, camera;

function setup(size) {
  if (!renderer) {
    renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    scene = new THREE.Scene();
    scene.background = new THREE.Color(BG);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8270, 2.4));
    const key = new THREE.DirectionalLight(0xffffff, 2.6);
    key.position.set(3, 5, 4);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xffffff, 0.8);
    fill.position.set(-4, 2, -2);
    scene.add(fill);
    camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
  }
  renderer.setPixelRatio(1);
  renderer.setSize(size, size, false);
}

/** type: chair|sofa|table|lounger · color: "#rrggbb" → PNG data URL ya da null */
export function snapshot(type, color, size = 640) {
  const key = `${type}|${color}|${size}`;
  if (cache.has(key)) return cache.get(key);
  let url = null;
  try {
    setup(size);
    const model = buildBuiltin(type, color);
    // Hafif yandan, biraz yukarıdan bakış; model kadraja sığdırılır.
    model.rotation.y = type === "lounger" ? -0.9 : -0.55;
    scene.add(model);
    const box = new THREE.Box3();
    model.traverse((o) => {
      if (o.isMesh && !o.userData.shadow) box.expandByObject(o);
    });
    const center = box.getCenter(new THREE.Vector3());
    const radius = box.getSize(new THREE.Vector3()).length() / 2;
    const dist = radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.12;
    const dir = new THREE.Vector3(0.05, 0.42, 1).normalize();
    camera.position.copy(center).addScaledVector(dir, dist);
    camera.lookAt(center.x, center.y - radius * 0.05, center.z);
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
    url = renderer.domElement.toDataURL("image/png");
    scene.remove(model);
    model.traverse((o) => {
      if (o.isMesh) {
        o.geometry.dispose();
        (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose());
      }
    });
  } catch {
    url = null;
  }
  cache.set(key, url);
  return url;
}
