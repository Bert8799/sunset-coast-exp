import type { InputState, PointerDelta } from '../types/protocol';

/**
 * Browser input adapter. It only records peripheral state; the fixed-step
 * simulation owns when held keys are sampled and when press edges are used.
 */
export class InputSource implements InputState {
  private readonly held = new Set<string>();
  private readonly pressed = new Set<string>();
  private pointer: PointerDelta = { x: 0, y: 0 };
  private dragPointer: number | null = null;
  private readonly disposers: Array<() => void> = [];

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.listen(window, 'keydown', this.onKeyDown);
    this.listen(window, 'keyup', this.onKeyUp);
    this.listen(window, 'blur', this.releaseAll);
    this.listen(document, 'visibilitychange', this.onVisibility);
    this.listen(canvas, 'pointerdown', this.onPointerDown);
    this.listen(window, 'pointermove', this.onPointerMove);
    this.listen(window, 'pointerup', this.onPointerUp);
    this.listen(window, 'pointercancel', this.onPointerUp);
    this.listen(canvas, 'contextmenu', (event) => event.preventDefault());
  }

  isDown(code: string): boolean {
    return this.held.has(code);
  }

  consumePressed(code: string): boolean {
    if (!this.pressed.has(code)) return false;
    this.pressed.delete(code);
    return true;
  }

  /** Drops edges no simulation owner consumed during the fixed step. */
  endStep(): void {
    this.pressed.clear();
  }

  consumePointerDelta(): PointerDelta {
    const delta = this.pointer;
    this.pointer = { x: 0, y: 0 };
    return delta;
  }

  releaseAll = (): void => {
    this.held.clear();
    this.pressed.clear();
    this.dragPointer = null;
    this.pointer = { x: 0, y: 0 };
  };

  dispose(): void {
    for (const dispose of this.disposers) dispose();
    this.disposers.length = 0;
    this.releaseAll();
  }

  private listen(
    target: Window | Document | HTMLElement,
    type: string,
    listener: (event: Event) => void,
  ): void {
    target.addEventListener(type, listener);
    this.disposers.push(() => target.removeEventListener(type, listener));
  }

  private onKeyDown = (rawEvent: Event): void => {
    const event = rawEvent as KeyboardEvent;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (
      event.code === 'Space' ||
      event.code === 'ArrowLeft' ||
      event.code === 'ArrowRight' ||
      event.code === 'ArrowUp' ||
      event.code === 'ArrowDown'
    ) {
      event.preventDefault();
    }
    if (!this.held.has(event.code)) this.pressed.add(event.code);
    this.held.add(event.code);
  };

  private onKeyUp = (rawEvent: Event): void => {
    this.held.delete((rawEvent as KeyboardEvent).code);
  };

  private onVisibility = (): void => {
    if (document.hidden) this.releaseAll();
  };

  private onPointerDown = (rawEvent: Event): void => {
    const event = rawEvent as PointerEvent;
    if (event.button !== 0 && event.button !== 2) return;
    this.dragPointer = event.pointerId;
    this.canvas.setPointerCapture?.(event.pointerId);
  };

  private onPointerMove = (rawEvent: Event): void => {
    if (this.dragPointer === null) return;
    const event = rawEvent as PointerEvent;
    this.pointer.x += event.movementX;
    this.pointer.y += event.movementY;
  };

  private onPointerUp = (rawEvent: Event): void => {
    const event = rawEvent as PointerEvent;
    if (this.dragPointer !== event.pointerId) return;
    this.canvas.releasePointerCapture?.(event.pointerId);
    this.dragPointer = null;
  };
}
