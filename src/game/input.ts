/**
 * Keyboard + drag-orbit input.
 * Exposes `setKey` so the automated CDP harness can drive the game deterministically.
 */
export class Input {
  private keys = new Set<string>();
  /** Accumulated pointer drag since the last consume (radians-ish pixels). */
  pointerDX = 0;
  pointerDY = 0;
  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private readonly onKeyUp: (e: KeyboardEvent) => void;
  private readonly onPointerDown: (e: PointerEvent) => void;
  private readonly onPointerMove: (e: PointerEvent) => void;
  private readonly onPointerUp: (e: PointerEvent) => void;
  private readonly onBlur: () => void;

  constructor(private readonly target: HTMLElement) {
    this.onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      if (
        ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyF', 'KeyR'].includes(
          e.code,
        )
      ) {
        e.preventDefault();
      }
    };
    this.onKeyUp = (e: KeyboardEvent) => {
      this.keys.delete(e.code);
    };
    this.onBlur = () => this.keys.clear();
    this.onPointerDown = (e: PointerEvent) => {
      this.dragging = true;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.target.setPointerCapture?.(e.pointerId);
    };
    this.onPointerMove = (e: PointerEvent) => {
      if (!this.dragging) return;
      this.pointerDX += e.clientX - this.lastX;
      this.pointerDY += e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
    };
    this.onPointerUp = () => {
      this.dragging = false;
    };

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    this.target.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
  }

  isDown(code: string): boolean {
    return this.keys.has(code);
  }

  /** True while any of the given codes is held. */
  any(codes: readonly string[]): boolean {
    for (const c of codes) if (this.keys.has(c)) return true;
    return false;
  }

  /** Programmatic key control (used by the headless verification harness). */
  setKey(code: string, down: boolean): void {
    if (down) this.keys.add(code);
    else this.keys.delete(code);
  }

  releaseAll(): void {
    this.keys.clear();
  }

  consumeDrag(): { dx: number; dy: number } {
    const out = { dx: this.pointerDX, dy: this.pointerDY };
    this.pointerDX = 0;
    this.pointerDY = 0;
    return out;
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    this.target.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
  }
}
