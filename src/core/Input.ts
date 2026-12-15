export class Input {
  private readonly keysDown = new Set<string>();
  private readonly keysJustPressed = new Set<string>();
  private lookDeltaX = 0;
  private lookDeltaY = 0;
  private wheelDelta = 0;
  private dragging = false;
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
    domElement.addEventListener('contextmenu', this.onContextMenu);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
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
    return this.dragging || this.isPointerLocked();
  }

  public requestPointerLock(): void {
    if (this.isPointerLocked()) return;
    const target = this.domElement as HTMLElement & {
      requestPointerLock?: (options?: { unadjustedMovement?: boolean }) => Promise<void> | void;
    };
    if (typeof target.requestPointerLock !== 'function') return;
    try {
      const result = target.requestPointerLock();
      if (result && typeof (result as Promise<void>).catch === 'function') {
        void (result as Promise<void>).catch(() => {
          // Browsers can reject pointer lock without a user gesture; drag-look still works.
        });
      }
    } catch {
      // Ignore restrictions in embedded or headless contexts.
    }
  }

  public exitPointerLock(): void {
    if (this.isPointerLocked()) {
      document.exitPointerLock();
    }
  }

  public clearAttack(): void {
    this.keysDown.delete('Mouse0');
    this.keysJustPressed.delete('Mouse0');
  }

  public clearHeldKeys(): void {
    this.keysDown.clear();
    this.keysJustPressed.clear();
    this.dragging = false;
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
    this.domElement.removeEventListener('contextmenu', this.onContextMenu);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    document.removeEventListener('pointerlockerror', this.onPointerLockError);
    this.domElement.removeEventListener('wheel', this.onWheel);
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (!event.repeat && !this.keysDown.has(event.code)) {
      this.keysJustPressed.add(event.code);
    }
    this.keysDown.add(event.code);
    if (
      event.code === 'Space' ||
      event.code === 'ArrowUp' ||
      event.code === 'ArrowDown' ||
      event.code === 'ArrowLeft' ||
      event.code === 'ArrowRight'
    ) {
      event.preventDefault();
    }
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.keysDown.delete(event.code);
  };

  private readonly onBlur = (): void => {
    this.keysDown.clear();
    this.keysJustPressed.clear();
    this.dragging = false;
  };

  private readonly onContextMenu = (event: Event): void => {
    event.preventDefault();
  };

  private readonly onCanvasClick = (): void => {
    this.requestPointerLock();
  };

  private readonly onPointerLockChange = (): void => {
    this.clearAttack();
    this.dragging = false;
  };

  private readonly onPointerLockError = (): void => {
    this.dragging = false;
  };

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (this.isPointerLocked()) {
      if (event.button === 0) {
        this.keysDown.add('Mouse0');
        this.keysJustPressed.add('Mouse0');
      }
      return;
    }
    if (event.button === 0 || event.button === 2) {
      this.dragging = true;
      this.lastPointerX = event.clientX;
      this.lastPointerY = event.clientY;
    }
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (this.isPointerLocked()) {
      this.lookDeltaX += event.movementX;
      this.lookDeltaY += event.movementY;
      return;
    }
    if (!this.dragging) return;
    this.lookDeltaX += event.clientX - this.lastPointerX;
    this.lookDeltaY += event.clientY - this.lastPointerY;
    this.lastPointerX = event.clientX;
    this.lastPointerY = event.clientY;
  };

  private readonly onPointerUp = (): void => {
    this.keysDown.delete('Mouse0');
    this.dragging = false;
  };

  private readonly onWheel = (event: WheelEvent): void => {
    this.wheelDelta += event.deltaY;
  };
}
