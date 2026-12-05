export class Input {
  private readonly keysDown = new Set<string>();
  private readonly keysJustPressed = new Set<string>();
  private lookDeltaX = 0;
  private lookDeltaY = 0;
  private wheelDelta = 0;
  private isDragging = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private readonly domElement: HTMLElement;

  constructor(domElement: HTMLElement) {
    this.domElement = domElement;
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    domElement.addEventListener('click', this.onCanvasClick);
    domElement.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    document.addEventListener('pointerlockerror', this.onPointerLockError);
    domElement.addEventListener('wheel', this.onWheel, { passive: true });
  }

  public isDown(code: string): boolean {
    return this.keysDown.has(code);
  }

  public isAnyDown(codes: readonly string[]): boolean {
    for (const code of codes) {
      if (this.keysDown.has(code)) return true;
    }
    return false;
  }

  public consumePressed(code: string): boolean {
    if (!this.keysJustPressed.has(code)) return false;
    this.keysJustPressed.delete(code);
    return true;
  }

  public consumeLookDelta(): { dx: number; dy: number } {
    const dx = Math.max(-100, Math.min(100, this.lookDeltaX));
    const dy = Math.max(-100, Math.min(100, this.lookDeltaY));
    this.lookDeltaX = 0;
    this.lookDeltaY = 0;
    return { dx, dy };
  }

  public consumeWheelDelta(): number {
    const delta = this.wheelDelta;
    this.wheelDelta = 0;
    return delta;
  }

  public isPointerLocked(): boolean {
    return document.pointerLockElement === this.domElement;
  }

  public isOrbitActive(): boolean {
    return this.isDragging || this.isPointerLocked();
  }

  public requestPointerLock(): void {
    if (this.isPointerLocked()) return;
    const target = this.domElement as HTMLElement & {
      requestPointerLock?: () => Promise<void> | void;
    };
    if (typeof target.requestPointerLock !== 'function') return;
    try {
      const result = target.requestPointerLock();
      if (result && typeof (result as Promise<void>).catch === 'function') {
        void (result as Promise<void>).catch(() => {
          // Ignore pointer lock rejection in headless or restricted environments
        });
      }
    } catch {
      // Ignore synchronous pointer lock failures
    }
  }

  public endFrame(): void {
    this.keysJustPressed.clear();
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    this.domElement.removeEventListener('click', this.onCanvasClick);
    this.domElement.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    document.removeEventListener('pointerlockerror', this.onPointerLockError);
    this.domElement.removeEventListener('wheel', this.onWheel);
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (!this.keysDown.has(e.code)) {
      this.keysJustPressed.add(e.code);
    }
    this.keysDown.add(e.code);
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.keysDown.delete(e.code);
  };

  private readonly onBlur = (): void => {
    this.keysDown.clear();
    this.keysJustPressed.clear();
    this.isDragging = false;
  };

  private readonly onCanvasClick = (): void => {
    this.requestPointerLock();
  };

  private readonly onPointerLockChange = (): void => {
    this.isDragging = false;
  };

  private readonly onPointerLockError = (): void => {
    this.isDragging = false;
  };

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (this.isPointerLocked()) return;
    if (e.button === 0 || e.button === 2) {
      this.isDragging = true;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
    }
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (this.isPointerLocked()) {
      this.lookDeltaX += e.movementX || 0;
      this.lookDeltaY += e.movementY || 0;
      return;
    }
    if (!this.isDragging) return;
    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.lookDeltaX += dx;
    this.lookDeltaY += dy;
  };

  private readonly onPointerUp = (): void => {
    this.isDragging = false;
  };

  private readonly onWheel = (e: WheelEvent): void => {
    this.wheelDelta += e.deltaY;
  };
}
