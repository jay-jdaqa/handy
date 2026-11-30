// Blocks mode: solid 3D toy blocks over the video that you pick up with a pinch
// and stack. The rules live in stack.js; this file draws them with three.js on
// a see-through canvas layer and animates every display frame.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { StackWorld } from "./stack.js?v=7";
import { PUPPET_COLORS } from "./puppets.js?v=7";

const BLOCK_COLORS = [0xff4b4b, 0xff9f1c, 0xffd21f, 0x34c759, 0x1fb5ff, 0x3d6bff, 0xa259ff, 0xff4fa0];
const FOV = 30;

export class StackBlocks {
  constructor(canvas) {
    this.canvas = canvas;
    this.world = new StackWorld();
    this._enabled = false;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(1); // the canvas buffer already matches the video size
    this.renderer.setClearColor(0x000000, 0);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(FOV, 1, 1, 10000);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(-0.4, 1, 0.8);
    this.scene.add(sun);

    this.meshes = BLOCK_COLORS.map((c) => {
      const m = new THREE.Mesh(
        new RoundedBoxGeometry(1, 1, 1, 3, 0.12),
        new THREE.MeshStandardMaterial({ color: c, roughness: 0.45, metalness: 0.05 }),
      );
      this.scene.add(m);
      return m;
    });
    this.cursors = new Map(); // hand id -> ring mesh at the pinch point
    this._last = performance.now();
    canvas.style.display = "none";
    requestAnimationFrame(this._tick);
  }

  get enabled() { return this._enabled; }
  set enabled(v) {
    this._enabled = v;
    this.canvas.style.display = v ? "" : "none";
  }

  reset() { this.world.reset(); }

  // Call with each tracking frame.
  update(frame) {
    const w = this.canvas.width, h = this.canvas.height;
    if (!w || !h) return;
    if (w !== this.world.w || h !== this.world.h) this._resize(w, h);
    this.world.update(frame);
  }

  _resize(w, h) {
    this.world.resize(w, h);
    this.renderer.setSize(w, h, false);
    // Place the camera so the z = 0 plane fills the view exactly, one unit per video pixel.
    // World y is up, so a screen point (x, y) sits at (x, -y, 0).
    const d = h / 2 / Math.tan((FOV * Math.PI) / 360);
    this.camera.aspect = w / h;
    this.camera.position.set(w / 2, -h / 2, d);
    this.camera.near = d / 10;
    this.camera.far = d * 10;
    this.camera.updateProjectionMatrix();
    const s = this.world.size;
    for (const m of this.meshes) m.scale.set(s, s, s);
  }

  _cursor(id) {
    let c = this.cursors.get(id);
    if (!c) {
      const col = PUPPET_COLORS[id % PUPPET_COLORS.length][0];
      c = new THREE.Mesh(
        new THREE.RingGeometry(0.7, 1, 32),
        new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.9, depthTest: false }),
      );
      c.renderOrder = 10;
      this.scene.add(c);
      this.cursors.set(id, c);
    }
    return c;
  }

  _tick = (now) => {
    const dt = Math.min(0.05, (now - this._last) / 1000);
    this._last = now;
    const W = this.world;
    if (this._enabled && W.w) {
      W.step(dt);
      const s = W.size;
      const highlight = new Map(); // block -> hand id (holding or pointing at it)
      for (const [id, hs] of W.hands) {
        const c = this._cursor(id);
        const live = now - hs.seen < 300;
        c.visible = live;
        if (!live) continue;
        const r = s * (hs.pinching ? 0.14 : 0.22);
        c.scale.set(r, r, 1);
        c.position.set(hs.x, -hs.y, s);
        c.material.opacity = hs.pinching ? 1 : 0.75;
        if (hs.block) highlight.set(hs.block, { id, held: true });
        else if (hs.near && !highlight.has(hs.near)) highlight.set(hs.near, { id, held: false });
      }
      for (const [id, c] of this.cursors) if (!W.hands.has(id)) c.visible = false;

      for (const b of W.blocks) {
        const m = this.meshes[b.i];
        const hl = highlight.get(b);
        // A held block comes forward a little and tilts toward the camera, so it reads as lifted.
        const lift = hl?.held ? 1 : 0;
        m.position.set(b.x, -b.y, lift * s * 0.6);
        m.rotation.set(lift * -0.25, lift * 0.35, 0);
        const em = m.material.emissive;
        if (hl) {
          em.set(PUPPET_COLORS[hl.id % PUPPET_COLORS.length][0]);
          m.material.emissiveIntensity = hl.held ? 0.55 : 0.25;
        } else {
          m.material.emissiveIntensity = 0;
        }
      }
      this.renderer.render(this.scene, this.camera);
    }
    requestAnimationFrame(this._tick);
  };
}
