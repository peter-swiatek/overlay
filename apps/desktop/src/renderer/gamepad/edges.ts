/** The parts of a `Gamepad` the scanner reads. */
export interface PadLike {
  readonly id: string;
  readonly buttons: readonly { readonly pressed: boolean }[];
}

interface Slot {
  id: string;
  pressed: boolean[];
}

/**
 * Finds button presses (rising edges) across polls of `navigator.getGamepads()`. State is kept
 * per gamepad slot and reused between polls, so a steady poll allocates nothing. A device that
 * appears in a slot (or replaces another) starts from its current state: a button already held
 * then does not count as a press.
 */
export class ButtonEdges {
  private readonly slots: (Slot | null)[] = [];
  private devicesChanged = false;

  /** Calls `onPress(deviceId, button)` for each button that went down since the last scan. */
  scan(pads: ArrayLike<PadLike | null>, onPress: (deviceId: string, button: number) => void): void {
    const count = Math.max(pads.length, this.slots.length);
    for (let i = 0; i < count; i++) {
      const pad = i < pads.length ? pads[i] : null;
      const slot = this.slots[i] ?? null;
      if (!pad) {
        if (slot) {
          this.slots[i] = null;
          this.devicesChanged = true;
        }
        continue;
      }
      if (!slot || slot.id !== pad.id) {
        const pressed: boolean[] = [];
        for (let b = 0; b < pad.buttons.length; b++) pressed.push(pad.buttons[b]?.pressed === true);
        this.slots[i] = { id: pad.id, pressed };
        this.devicesChanged = true;
        continue;
      }
      const prev = slot.pressed;
      const buttons = pad.buttons;
      for (let b = 0; b < buttons.length; b++) {
        const down = buttons[b]?.pressed === true;
        if (down && prev[b] !== true) onPress(pad.id, b);
        prev[b] = down;
      }
    }
  }

  /** The connected device ids when they changed since the last call, else null. */
  takeDevices(): string[] | null {
    if (!this.devicesChanged) return null;
    this.devicesChanged = false;
    const ids: string[] = [];
    for (const slot of this.slots) if (slot && !ids.includes(slot.id)) ids.push(slot.id);
    return ids;
  }
}
