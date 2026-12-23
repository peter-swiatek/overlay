import { ENGINEER_MESSAGE_SHOW_MS, type EngineerMessage } from "@overlay/overlays/engineer";

/** Messages waiting behind the one showing; one more is refused (the Engineer page says so). */
export const ENGINEER_QUEUE_MAX = 4;

export interface EngineerQueueDeps {
  setTimer(fn: () => void, ms: number): () => void;
  /** The message showing now changed (null: none). */
  onChange(message: EngineerMessage | null): void;
  /** How long each message shows; ENGINEER_MESSAGE_SHOW_MS by default. */
  showMs?: number;
}

/**
 * The driver's message queue: each message shows for 8 s, then the next one, in the order they
 * were sent. The Engineer message overlay (window or browser source) draws `current`.
 */
export class EngineerMessageQueue {
  private showing: EngineerMessage | null = null;
  private readonly waiting: EngineerMessage[] = [];
  private nextId = 1;
  private cancel: (() => void) | undefined;

  constructor(private readonly deps: EngineerQueueDeps) {}

  get current(): EngineerMessage | null {
    return this.showing;
  }

  get pending(): number {
    return this.waiting.length;
  }

  /** Queues a message (already cleaned); false when the queue is full. */
  push(text: string): EngineerMessage | null {
    if (this.showing !== null && this.waiting.length >= ENGINEER_QUEUE_MAX) return null;
    const message: EngineerMessage = { id: this.nextId++, text };
    if (this.showing === null) this.show(message);
    else this.waiting.push(message);
    return message;
  }

  /** Drops everything (app quit). */
  clear(): void {
    this.cancel?.();
    this.cancel = undefined;
    this.waiting.length = 0;
    if (this.showing !== null) {
      this.showing = null;
      this.deps.onChange(null);
    }
  }

  private show(message: EngineerMessage): void {
    this.showing = message;
    this.deps.onChange(message);
    this.cancel = this.deps.setTimer(
      () => this.advance(),
      this.deps.showMs ?? ENGINEER_MESSAGE_SHOW_MS,
    );
  }

  private advance(): void {
    this.cancel = undefined;
    const next = this.waiting.shift();
    if (next !== undefined) {
      this.show(next);
      return;
    }
    this.showing = null;
    this.deps.onChange(null);
  }
}
