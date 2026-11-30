// Block stacking rules, with no drawing, so they can be tested on their own.
// Works in video pixels (x right, y down). Blocks are cubes of side `size` that
// stay upright: they fall under gravity and land on the floor or on the top of
// the block below. Hands pick blocks up with a pinch and drop them by opening.

const GRAB_CM = 2.5;     // thumb and index tips closer than this: pinching
const RELEASE_CM = 4.5;  // further apart than this: open again (gap stops flicker)
const LOST_MS = 300;     // a hand gone this long lets go of its block
const SMOOTH = 0.6;      // per tracking frame: how far the grip moves toward the new reading
const SNAP = 0.18;       // landing within this fraction of a block of centre lines it up

export const BLOCK_COUNT = 8;

export class StackWorld {
  constructor() {
    this.w = 0;
    this.h = 0;
    this.size = 0;
    this.blocks = [];          // {i, x, y, vy, heldBy}
    this.hands = new Map();    // hand id -> {x, y, pinching, block, ox, oy, seen, near}
  }

  // Lay the blocks out in a row along the floor. Call when the video size changes.
  resize(w, h) {
    if (w === this.w && h === this.h) return;
    const first = !this.w;
    const sx = w / (this.w || w), sy = h / (this.h || h);
    this.w = w;
    this.h = h;
    this.size = Math.round(Math.min(w / 11, h / 7));
    if (first) this.reset();
    else for (const b of this.blocks) { b.x *= sx; b.y *= sy; }
  }

  get floor() { return this.h - this.size * 0.15; }

  reset() {
    const { w, size } = this;
    this.blocks = [];
    for (let i = 0; i < BLOCK_COUNT; i++) {
      this.blocks.push({ i, x: (w * (i + 1)) / (BLOCK_COUNT + 1), y: this.floor - size / 2 - size * 2, vy: 0, heldBy: null });
    }
    for (const s of this.hands.values()) s.block = null;
  }

  // Call with each tracking frame. `now` is in ms.
  update(frame, now = performance.now()) {
    const { w, h } = this;
    if (!w) return;
    for (const hand of frame?.hands || []) {
      const t = hand.points[4], f = hand.points[8];
      const gx = ((t.x + f.x) / 2) * w, gy = ((t.y + f.y) / 2) * h;
      let s = this.hands.get(hand.id);
      if (!s || now - s.seen > LOST_MS) {
        if (s?.block) this._drop(s);
        s = { x: gx, y: gy, pinching: false, block: null, ox: 0, oy: 0 };
        this.hands.set(hand.id, s);
      } else {
        s.x += (gx - s.x) * SMOOTH;
        s.y += (gy - s.y) * SMOOTH;
      }
      s.seen = now;

      // Pinch distance in cm from true hand shape; fall back to screen size if missing.
      let cm = hand.pinch;
      if (cm == null) {
        const palm = Math.hypot((hand.points[0].x - hand.points[9].x) * w, (hand.points[0].y - hand.points[9].y) * h) || 1;
        cm = (Math.hypot((t.x - f.x) * w, (t.y - f.y) * h) / palm) * 9;
      }
      const was = s.pinching;
      s.pinching = was ? cm < RELEASE_CM : cm < GRAB_CM;
      s.near = this._blockAt(s.x, s.y);

      if (s.pinching && !was) {
        const b = s.near;
        if (b) {
          b.heldBy = hand.id;
          b.vy = 0;
          s.block = b;
          s.ox = b.x - s.x;
          s.oy = b.y - s.y;
        }
      } else if (!s.pinching && was && s.block) {
        this._drop(s);
      }
    }
    for (const [id, s] of this.hands) {
      if (now - s.seen > LOST_MS) {
        if (s.block) this._drop(s);
        if (now - s.seen > 2000) this.hands.delete(id);
      }
    }
  }

  // Nearest free block whose square (padded a little) contains the point.
  _blockAt(x, y) {
    const reach = this.size * 0.75;
    let best = null, bd = Infinity;
    for (const b of this.blocks) {
      if (b.heldBy != null) continue;
      const dx = Math.abs(b.x - x), dy = Math.abs(b.y - y);
      if (dx > reach || dy > reach) continue;
      const d = Math.hypot(dx, dy);
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  }

  _drop(s) {
    s.block.heldBy = null;
    s.block.vy = 0;
    s.block = null;
  }

  // Advance the physics by dt seconds. Call every display frame.
  step(dt) {
    const { size, w } = this;
    if (!w) return;
    const half = size / 2;
    const clampX = (x) => Math.max(half, Math.min(w - half, x));

    // Held blocks follow their hand.
    for (const s of this.hands.values()) {
      const b = s.block;
      if (!b) continue;
      b.x = clampX(s.x + s.ox);
      b.y = Math.min(this.floor - half, Math.max(half, s.y + s.oy));
    }

    // Free blocks fall, lowest first so each lands on settled blocks below it.
    const g = this.h * 3;
    const free = this.blocks.filter((b) => b.heldBy == null).sort((a, b) => b.y - a.y);
    const settled = [];
    for (const b of free) {
      b.x = clampX(b.x);
      // Highest surface under this block: the floor, or the top of a settled
      // block that overlaps it sideways and sits below its centre.
      let rest = this.floor - half, under = null;
      for (const o of settled) {
        if (Math.abs(o.x - b.x) >= size * 0.98 || o.y <= b.y) continue;
        const top = o.y - size;
        if (top < rest) { rest = top; under = o; }
      }
      b.vy += g * dt;
      b.y += b.vy * dt;
      if (b.y >= rest) {
        // Landed (or was let go inside another block: it pops up on top).
        if (b.vy > 0 && under && Math.abs(under.x - b.x) < size * SNAP) b.x = under.x;
        b.y = rest;
        b.vy = 0;
      }
      settled.push(b);
    }
  }
}
