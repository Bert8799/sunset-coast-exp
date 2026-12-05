/**
 * Keyboard + mouse look.
 *
 * Mouse movement always drives the camera: clicking the canvas captures the
 * pointer (true FPS-style look), and if the browser refuses pointer lock the
 * hover movement still rotates the view. Nothing needs to be held down.
 */
export class Input {
  private keys = new Set<string>();
  /** Accumulated look delta since the last consume. */
  private lookDX = 0;
  private lookDY = 0;
  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private readonly onKeyUp: (e: KeyboardEvent) => void;
  private readonly onPointerDown: (e: PointerEvent) => void;
  private readonly onMouseMove: (e: MouseEvent) => void;
  private fireDown = false;
  private readonly onBlur: () => void;
  private readonly onUp: () => void;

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
    this.onBlur = () => {
      this.keys.clear();
      this.fireDown = false;
    };
    this.onUp = () => {
      this.fireDown = false;
    };
    this.onPointerDown = (e: PointerEvent) => {
      if (e.button === 0) this.fireDown = true;
      if (this.locked) return;
      const request = this.target.requestPointerLock?.bind(this.target);
      if (!request) return;
      try {
        const result = request() as unknown as Promise<void> | undefined;
        if (result && typeof result.catch === 'function') result.catch(() => {});
      } catch {
        // Pointer lock unavailable (headless / denied): hover look still works.
      }
    };
    this.onMouseMove = (e: MouseEvent) => {
      const dx = e.movementX ?? 0;
      const dy = e.movementY ?? 0;
      if (dx === 0 && dy === 0) return;
      this.lookDX += dx;
      this.lookDY += dy;
    };

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    this.target.addEventListener('pointerdown', this.onPointerDown);
    document.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.onUp);
    window.addEventListener('blur', this.onBlur);
  }

  /** True while the left mouse button is held (firing). */
  get firing(): boolean {
    return this.fireDown;
  }

  get locked(): boolean {
    return document.pointerLockElement === this.target;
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

  /** Look delta for this frame, in screen pixels. */
  consumeLook(): { dx: number; dy: number } {
    const out = { dx: this.lookDX, dy: this.lookDY };
    this.lookDX = 0;
    this.lookDY = 0;
    return out;
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    this.target.removeEventListener('pointerdown', this.onPointerDown);
    document.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('pointerup', this.onUp);
    window.removeEventListener('pointercancel', this.onUp);
  }
}
