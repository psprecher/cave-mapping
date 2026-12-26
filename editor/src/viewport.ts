// Pan and zoom. The scan and drawing are drawn at `scale` screen px per image px,
// and the view group is translated by (tx, ty).

const MIN_SCALE = 0.05;
const MAX_SCALE = 16;
/** Screen px the pointer must move before a press becomes a pan. */
const DRAG_START = 4;
/** The same for a finger, which rolls a little during a tap. */
const TOUCH_DRAG_START = 10;

/** A drag that moves something on the page instead of the view. */
export interface Grab {
  /** The pointer is now at this client position. */
  move(clientX: number, clientY: number): void;
  end(): void;
  /** A second finger came down, or the browser took the pointer: put it back. */
  cancel(): void;
}

export class Viewport {
  scale = 1;
  tx = 0;
  ty = 0;
  private drag: { x: number; y: number; tx: number; ty: number; id: number; moved: boolean; grab: Grab | null } | null = null;
  /** Fingers on the canvas, in client coords. Two of them pinch: zoom and pan together. */
  private touches = new Map<number, [number, number]>();
  private pending = false;
  private scaleChanged = false;

  constructor(
    private svg: SVGSVGElement,
    private group: SVGGElement,
    private contentSize: () => { width: number; height: number } | null,
    private onChange: (scaleChanged: boolean) => void,
    /** A press and release without dragging: a click on the page. */
    private onClick: (e: PointerEvent) => void = () => {},
    /** What a drag from this press moves, or null to pan. */
    private grabAt: (e: PointerEvent) => Grab | null = () => null,
  ) {
    svg.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    svg.addEventListener('pointerdown', (e) => this.onDown(e));
    svg.addEventListener('pointermove', (e) => this.onMove(e));
    svg.addEventListener('pointerup', (e) => this.onUp(e));
    svg.addEventListener('pointercancel', (e) => this.onUp(e));
    new ResizeObserver(() => this.apply(false)).observe(svg);
  }

  /** Image coordinates under a screen (client) position. */
  toImage(clientX: number, clientY: number): [number, number] {
    const r = this.svg.getBoundingClientRect();
    return [(clientX - r.left - this.tx) / this.scale, (clientY - r.top - this.ty) / this.scale];
  }

  fit() {
    const size = this.contentSize();
    if (size) this.fitRect([0, 0, size.width, size.height], 10);
  }

  /** Fit an image-space rectangle [x0, y0, x1, y1] into the view, with a margin in screen px, zooming in no further than maxScale. */
  fitRect([x0, y0, x1, y1]: [number, number, number, number], margin: number, maxScale = MAX_SCALE) {
    const r = this.svg.getBoundingClientRect();
    const w = Math.max(1, x1 - x0);
    const h = Math.max(1, y1 - y0);
    const s = clamp(Math.min((r.width - 2 * margin) / w, (r.height - 2 * margin) / h), MIN_SCALE, Math.min(maxScale, MAX_SCALE));
    this.setScale(s);
    this.tx = r.width / 2 - ((x0 + x1) / 2) * s;
    this.ty = r.height / 2 - ((y0 + y1) / 2) * s;
    this.apply(true);
  }

  /** The scale fitRect would pick for a rectangle, before the max. */
  fitScale([x0, y0, x1, y1]: [number, number, number, number], margin: number): number {
    const r = this.svg.getBoundingClientRect();
    return Math.min((r.width - 2 * margin) / Math.max(1, x1 - x0), (r.height - 2 * margin) / Math.max(1, y1 - y0));
  }

  /** Zoom around a screen point (client coords), by default the centre of the view. */
  zoomBy(factor: number, clientX?: number, clientY?: number) {
    const r = this.svg.getBoundingClientRect();
    const mx = (clientX ?? r.left + r.width / 2) - r.left;
    const my = (clientY ?? r.top + r.height / 2) - r.top;
    const old = this.scale;
    const s = clamp(old * factor, MIN_SCALE, MAX_SCALE);
    if (s === old) return;
    this.tx = mx - ((mx - this.tx) * s) / old;
    this.ty = my - ((my - this.ty) * s) / old;
    this.setScale(s);
    this.apply(true);
  }

  private setScale(s: number) {
    if (s !== this.scale) this.scaleChanged = true;
    this.scale = s;
  }

  private onWheel(e: WheelEvent) {
    e.preventDefault();
    const step = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    this.zoomBy(Math.exp(-step * 0.0015), e.clientX, e.clientY);
  }

  /** Count a finger that went down on a handle, so that a second one starts a pinch. */
  addTouch(e: PointerEvent) {
    this.touches.set(e.pointerId, [e.clientX, e.clientY]);
  }

  private onDown(e: PointerEvent) {
    if (e.button !== 0 && e.button !== 1) return;
    if (e.pointerType === 'touch') {
      this.touches.set(e.pointerId, [e.clientX, e.clientY]);
      if (this.touches.size > 1) {
        if (this.drag?.moved) this.drag.grab?.cancel();
        this.drag = null; // a pinch, not a pan or a click
        this.svg.parentElement?.classList.remove('dragging');
        this.svg.setPointerCapture(e.pointerId);
        return;
      }
    }
    this.drag = { x: e.clientX, y: e.clientY, tx: this.tx, ty: this.ty, id: e.pointerId, moved: e.button === 1, grab: e.button === 0 ? this.grabAt(e) : null };
    this.svg.setPointerCapture(e.pointerId);
  }

  private onMove(e: PointerEvent) {
    if (this.touches.size === 2 && this.touches.has(e.pointerId)) return this.pinch(e);
    if (this.touches.has(e.pointerId)) this.touches.set(e.pointerId, [e.clientX, e.clientY]);
    if (!this.drag || e.pointerId !== this.drag.id) return;
    if (!this.drag.moved) {
      // Small movements during a click are not a pan.
      if (Math.hypot(e.clientX - this.drag.x, e.clientY - this.drag.y) < (e.pointerType === 'touch' ? TOUCH_DRAG_START : DRAG_START)) return;
      this.drag.moved = true;
      this.svg.parentElement?.classList.add('dragging');
    }
    if (this.drag.grab) return this.drag.grab.move(e.clientX, e.clientY);
    this.tx = this.drag.tx + e.clientX - this.drag.x;
    this.ty = this.drag.ty + e.clientY - this.drag.y;
    this.apply(false);
  }

  private pinch(e: PointerEvent) {
    const measure = () => {
      const [a, b] = [...this.touches.values()];
      return { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1 };
    };
    const old = measure();
    this.touches.set(e.pointerId, [e.clientX, e.clientY]);
    const now = measure();
    this.tx += now.x - old.x;
    this.ty += now.y - old.y;
    this.zoomBy(now.d / old.d, now.x, now.y);
    this.apply(false);
  }

  private onUp(e: PointerEvent) {
    this.touches.delete(e.pointerId);
    if (!this.drag || e.pointerId !== this.drag.id) return;
    const click = !this.drag.moved && e.type === 'pointerup' && e.button === 0;
    const grab = this.drag.moved ? this.drag.grab : null;
    this.drag = null;
    this.svg.parentElement?.classList.remove('dragging');
    if (e.type === 'pointercancel') grab?.cancel();
    else grab?.end();
    if (click) this.onClick(e);
  }

  /** Move the group now; re-render (for a new scale) once per frame. */
  private apply(scaleChanged: boolean) {
    this.group.setAttribute('transform', `translate(${this.tx} ${this.ty})`);
    if (scaleChanged) this.scaleChanged = true;
    if (this.pending) return;
    this.pending = true;
    requestAnimationFrame(() => {
      this.pending = false;
      const changed = this.scaleChanged;
      this.scaleChanged = false;
      this.onChange(changed);
    });
  }
}

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v));
}
