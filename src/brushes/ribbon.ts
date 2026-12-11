import type { Mesh } from "./mesh";

export const SHARP = 0.6;

/** Round caps and joins, mitred ribbon between them. Emits triangles into a mesh. */
export class Ribbon {
  // prev: the last sample with its left/right edge points; cur: the pending sample.
  px = 0;
  py = 0;
  pr = 0;
  pa = 0;
  pb = 0;
  ps = 0;
  lx = 0;
  ly = 0;
  rx = 0;
  ry = 0;
  cx = 0;
  cy = 0;
  cr = 0;
  ca = 0;
  cb = 0;
  cs = 0;
  dirX = 1;
  dirY = 0;
  hasPrev = false;
  hasCur = false;

  constructor(public mesh: Mesh) {}

  clone(mesh: Mesh): Ribbon {
    return Object.assign(new Ribbon(mesh), { ...this, mesh });
  }

  push(x: number, y: number, r: number, a: number, b: number, s: number) {
    if (!this.hasPrev) {
      Object.assign(this, { px: x, py: y, pr: r, pa: a, pb: b, ps: s, hasPrev: true });
      return;
    }
    if (!this.hasCur) {
      const dx = x - this.px;
      const dy = y - this.py;
      const d = Math.hypot(dx, dy);
      if (d < 0.05) {
        this.pr = Math.max(this.pr, r);
        return;
      }
      this.dirX = dx / d;
      this.dirY = dy / d;
      const nx = -dy / d;
      const ny = dx / d;
      this.lx = this.px + nx * this.pr;
      this.ly = this.py + ny * this.pr;
      this.rx = this.px - nx * this.pr;
      this.ry = this.py - ny * this.pr;
      this.dot(this.px, this.py, this.pr, this.pa, this.pb, this.ps);
      Object.assign(this, { cx: x, cy: y, cr: r, ca: a, cb: b, cs: s, hasCur: true });
      return;
    }
    const ox = x - this.cx;
    const oy = y - this.cy;
    const dOut = Math.hypot(ox, oy);
    if (dOut < 0.05) return;
    const ix = this.cx - this.px;
    const iy = this.cy - this.py;
    const dIn = Math.hypot(ix, iy) || 1;
    const inX = -iy / dIn;
    const inY = ix / dIn;
    const outX = -oy / dOut;
    const outY = ox / dOut;
    const cos = (ix * ox + iy * oy) / (dIn * dOut);
    if (cos < SHARP) {
      this.quad(inX, inY);
      this.dirX = inY;
      this.dirY = -inX;
      this.dot(this.cx, this.cy, this.cr, this.ca, this.cb, this.cs);
      this.advance(
        this.cx + outX * this.cr,
        this.cy + outY * this.cr,
        this.cx - outX * this.cr,
        this.cy - outY * this.cr,
      );
    } else {
      let mx = inX + outX;
      let my = inY + outY;
      const m = Math.hypot(mx, my) || 1;
      mx /= m;
      my /= m;
      const k = 1 / Math.max(mx * inX + my * inY, 0.5);
      this.quad(mx * k, my * k);
    }
    this.dirX = ox / dOut;
    this.dirY = oy / dOut;
    this.cx = x;
    this.cy = y;
    this.cr = r;
    this.ca = a;
    this.cb = b;
    this.cs = s;
  }

  finish() {
    if (!this.hasPrev) return;
    if (!this.hasCur) {
      this.dot(this.px, this.py, this.pr, this.pa, this.pb, this.ps);
      return;
    }
    const dx = this.cx - this.px;
    const dy = this.cy - this.py;
    const d = Math.hypot(dx, dy) || 1;
    this.dirX = dx / d;
    this.dirY = dy / d;
    this.quad(-dy / d, dx / d);
    this.dot(this.px, this.py, this.pr, this.pa, this.pb, this.ps);
  }

  /** The quad from prev to cur, cur's edge points at cur ± n·r; then cur becomes prev. */
  private quad(nx: number, ny: number) {
    let lx = this.cx + nx * this.cr;
    let ly = this.cy + ny * this.cr;
    let rx = this.cx - nx * this.cr;
    let ry = this.cy - ny * this.cr;
    // On the inside of a bend tighter than the radius, the edge would run backwards and fold
    // the ribbon over itself; it stays put instead.
    const dx = this.cx - this.px;
    const dy = this.cy - this.py;
    if ((lx - this.lx) * dx + (ly - this.ly) * dy < 0) {
      lx = this.lx;
      ly = this.ly;
    }
    if ((rx - this.rx) * dx + (ry - this.ry) * dy < 0) {
      rx = this.rx;
      ry = this.ry;
    }
    const m = this.mesh;
    const { ps, pr, cs, cr } = this;
    m.vertex(this.lx, this.ly, 1, this.pa, this.pb, ps, pr);
    m.vertex(this.rx, this.ry, -1, this.pa, this.pb, ps, -pr);
    m.vertex(lx, ly, 1, this.ca, this.cb, cs, cr);
    m.vertex(this.rx, this.ry, -1, this.pa, this.pb, ps, -pr);
    m.vertex(rx, ry, -1, this.ca, this.cb, cs, -cr);
    m.vertex(lx, ly, 1, this.ca, this.cb, cs, cr);
    this.advance(lx, ly, rx, ry);
  }

  private advance(lx: number, ly: number, rx: number, ry: number) {
    this.px = this.cx;
    this.py = this.cy;
    this.pr = this.cr;
    this.pa = this.ca;
    this.pb = this.cb;
    this.ps = this.cs;
    this.lx = lx;
    this.ly = ly;
    this.rx = rx;
    this.ry = ry;
  }

  private dot(x: number, y: number, r: number, a: number, b: number, s: number) {
    const n = Math.min(40, Math.max(12, Math.round(8 + r * 1.5)));
    const m = this.mesh;
    const { dirX, dirY } = this;
    let ac = 1;
    let as = 0;
    for (let i = 1; i <= n; i++) {
      const t = (i / n) * Math.PI * 2;
      const bc = Math.cos(t);
      const bs = Math.sin(t);
      // Rim offsets in the stroke's frame: along it (c) and across it (s).
      m.vertex(x, y, 0, a, b, s, 0);
      m.vertex(x + (ac * dirX - as * dirY) * r, y + (ac * dirY + as * dirX) * r, 1, a, b, s + ac * r, as * r);
      m.vertex(x + (bc * dirX - bs * dirY) * r, y + (bc * dirY + bs * dirX) * r, 1, a, b, s + bc * r, bs * r);
      ac = bc;
      as = bs;
    }
  }
}
