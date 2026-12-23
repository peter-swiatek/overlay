import type { OverlayInstanceSettings } from "@overlay/overlays/contract";
import {
  DEFAULT_LAYOUT_ID,
  EMPTY_SIM_CONTEXT,
  SHARED_SETTINGS,
  isEmptySimContext,
  type LayoutsState,
  type SimContext,
} from "../shared/layout-types";
import type { Layout } from "./layout";
import { ContextChangeTracker, pickLayout } from "./layout-match";
import type { OverlayManifest, OverlaySettingsPatch } from "@overlay/overlays/contract";
import { manifestForInstance } from "@overlay/overlays/instances";
import { applySettingsPatch } from "@overlay/overlays/settings";
import { layoutSettingsOf, type LayoutOverlaySettings, type LayoutsStore } from "./layouts-store";

/** The parts of the overlay manager a switch drives. */
export interface SwitchableOverlays {
  /** Writes pending bounds into the (still) active layout now. */
  flushSave(): void;
  /** Moves the open windows to the new layout's bounds; later saves go to it. */
  replaceLayout(bounds: Layout): void;
  /** Overlays unlocked for dragging and resizing. */
  readonly isEditMode: boolean;
  setEditMode(editing: boolean): void;
}

/** A layout whose positions are being edited on their own (see LayoutSwitcher.beginEdit). */
interface EditSession {
  id: string;
  /** The layout that was active before; it comes back when automatic switching is off. */
  returnTo: string;
  /** The layout as it was, put back by Cancel. */
  saved: { bounds: Layout; enabled: Record<string, boolean> };
}

/** The parts of the overlay settings store a switch uses. */
export interface SwitchableSettings {
  getAll(): Record<string, OverlayInstanceSettings>;
  update(id: string, patch: unknown): OverlayInstanceSettings | undefined;
  onChange(listener: (id: string, settings: OverlayInstanceSettings) => void): () => void;
  onRemove(listener: (id: string) => void): () => void;
}

export interface LayoutSwitcherDeps {
  store: LayoutsStore;
  overlays: SwitchableOverlays;
  settings: SwitchableSettings;
  /** For checking and applying settings patches to copies kept per layout. */
  manifests?: readonly OverlayManifest[];
  /** Called after anything the Layouts page shows changed. */
  onStateChange?: (state: LayoutsState) => void;
}

/**
 * Applies layouts: switching flushes the old layout's bounds, moves the windows to the new
 * layout's bounds and turns instances on or off to match it. Turning an instance on or off
 * (anywhere in the app) is saved into the active layout. Also runs the automatic switch.
 */
export class LayoutSwitcher {
  private context: SimContext = EMPTY_SIM_CONTEXT;
  private readonly tracker = new ContextChangeTracker();
  /** True while a switch sets the on/off states, which are the new layout's already. */
  private applying = false;
  private editing: EditSession | null = null;
  /** True while `finishEdit` locks the overlays: `endEdit` picks the layout afterwards. */
  private finishing = false;

  constructor(private readonly deps: LayoutSwitcherDeps) {}

  /** Call once, after the overlay manager has started. */
  start(): void {
    const { store, settings } = this.deps;
    // The overlay settings are what the app last ran with: the active layout follows them.
    store.captureEnabled(settings.getAll());
    settings.onChange((id, s) => {
      if (this.applying) return;
      store.setEnabled(id, s.enabled);
      // A change to an overlay the active layout has its own settings for stays in that layout.
      if (store.ownOf(store.activeId, id)) store.setOwn(store.activeId, id, layoutSettingsOf(s));
    });
    settings.onRemove((id) => store.forgetInstance(id));
    store.onChange(() => this.notify());
  }

  state(): LayoutsState {
    const { store } = this.deps;
    return {
      layouts: store.views(),
      activeId: store.activeId,
      autoSwitch: store.autoSwitch,
      context: { ...this.context },
      editingId: this.editing?.id ?? null,
      shared: store.sharedAll(),
    };
  }

  get editingId(): string | null {
    return this.editing?.id ?? null;
  }

  /**
   * Edits one layout's positions on its own: it is shown (its overlays at its saved positions),
   * the overlays are unlocked and automatic switching pauses, so every drag and resize is saved
   * into that layout only. End with `endEdit`.
   */
  beginEdit(id: string): boolean {
    const { store, overlays } = this.deps;
    const target = store.get(id);
    if (!target) return false;
    if (this.editing?.id === id) return true;
    const returnTo = this.editing?.returnTo ?? store.activeId;
    if (this.editing) this.finishEdit(true);
    // Pending saves belong to the layout that is on screen now.
    overlays.flushSave();
    this.editing = {
      id,
      returnTo,
      saved: { bounds: structuredClone(target.bounds), enabled: { ...target.enabled } },
    };
    this.activate(id);
    if (!overlays.isEditMode) overlays.setEditMode(true);
    this.notify();
    return true;
  }

  /**
   * Ends editing: `keep` false (Cancel) puts the layout back as it was. Then the layout for the
   * current session comes back (or, with automatic switching off, the one that was active before).
   */
  endEdit(keep: boolean): boolean {
    if (!this.editing) return false;
    const { returnTo } = this.editing;
    this.finishEdit(keep);
    const { store } = this.deps;
    if (store.autoSwitch && !isEmptySimContext(this.context)) {
      this.tracker.reset();
      this.tracker.observe(this.context);
      this.activate(pickLayout(store.list(), this.context, DEFAULT_LAYOUT_ID));
    } else {
      this.activate(store.get(returnTo) ? returnTo : DEFAULT_LAYOUT_ID);
    }
    this.notify();
    return true;
  }

  /**
   * The overlays were locked some other way (tray, shortcut, top bar): that ends editing too, and
   * a session change that came while they were unlocked is acted on now.
   */
  onEditModeChanged(editing: boolean): void {
    if (editing || this.finishing) return;
    if (this.editing) this.endEdit(true);
    else this.evaluate();
  }

  private finishEdit(keep: boolean): void {
    const session = this.editing;
    if (!session) return;
    const { store, overlays } = this.deps;
    this.editing = null;
    overlays.flushSave();
    if (overlays.isEditMode) {
      this.finishing = true;
      try {
        overlays.setEditMode(false);
      } finally {
        this.finishing = false;
      }
    }
    if (!keep && store.get(session.id)) {
      store.restore(session.id, session.saved);
      if (store.activeId === session.id) {
        overlays.replaceLayout(session.saved.bounds);
        this.applyEnabled();
      }
    }
  }

  /** Makes `id` the active layout and applies it. Returns false for an unknown id. */
  activate(id: string): boolean {
    const { store, overlays } = this.deps;
    const target = store.get(id);
    if (!target) return false;
    if (store.activeId === id) return true;
    const from = store.activeId;
    overlays.flushSave();
    store.setActive(id);
    overlays.replaceLayout(target.bounds);
    this.applySettings(from, id);
    this.applyEnabled();
    return true;
  }

  /**
   * Swaps overlay settings between two layouts: an instance the new layout has its own settings
   * for gets them (the shared ones are kept aside first); one only the old layout had its own
   * settings for gets the shared ones back.
   */
  private applySettings(fromId: string, toId: string): void {
    const { store, settings } = this.deps;
    const live = settings.getAll();
    const ids = new Set([
      ...Object.keys(store.get(fromId)?.own ?? {}),
      ...Object.keys(store.get(toId)?.own ?? {}),
    ]);
    for (const id of ids) {
      const current = live[id];
      if (!current) continue;
      const wasOwn = store.ownOf(fromId, id) !== undefined;
      const next = store.ownOf(toId, id);
      if (!wasOwn) store.setShared(id, layoutSettingsOf(current));
      const apply = next ?? store.sharedOf(id);
      if (next === undefined) store.setShared(id, undefined);
      if (apply) this.applyOverlaySettings(id, apply);
    }
  }

  /**
   * Edits an overlay's settings as one layout has them: `target` is a layout id (its own copy) or
   * SHARED_SETTINGS. Whatever is on screen changes at once; a copy not on screen is patched where
   * it is kept. The name and on/off are not part of a layout's copy: they always go to the overlay.
   */
  updateSettings(target: string, instanceId: string, patch: OverlaySettingsPatch): boolean {
    const { store, settings } = this.deps;
    const live = settings.getAll()[instanceId];
    const manifest = manifestForInstance(instanceId, this.deps.manifests ?? []);
    if (!live || !manifest) return false;
    const activeOwn = store.ownOf(store.activeId, instanceId) !== undefined;
    const kept =
      target === SHARED_SETTINGS
        ? activeOwn
          ? store.sharedOf(instanceId)
          : undefined
        : target === store.activeId
          ? undefined
          : store.ownOf(target, instanceId);
    if (target !== SHARED_SETTINGS && !store.ownOf(target, instanceId)) return false;
    const { enabled, name, ...rest } = patch;
    if (enabled !== undefined || name !== undefined) {
      settings.update(instanceId, {
        ...(enabled !== undefined ? { enabled } : {}),
        ...(name !== undefined ? { name } : {}),
      });
    }
    if (kept === undefined) {
      // On screen: the overlay settings themselves (a change in the active layout's own copy is
      // saved into it by the change listener).
      if (Object.keys(rest).length > 0) settings.update(instanceId, rest);
      return true;
    }
    const next = applySettingsPatch(manifest, { ...live, ...kept }, rest);
    const copy = layoutSettingsOf(next);
    if (target === SHARED_SETTINGS) store.setShared(instanceId, copy);
    else store.setOwn(target, instanceId, copy);
    return true;
  }

  /**
   * Copies an overlay's settings as they are on screen to other layouts: each gets them as its own
   * settings and the overlay turned on; with `shared` they also become the shared settings.
   */
  copySettings(instanceId: string, layoutIds: readonly string[], shared: boolean): boolean {
    const { store, settings } = this.deps;
    const live = settings.getAll()[instanceId];
    if (!live) return false;
    const copy = layoutSettingsOf(live);
    for (const id of layoutIds) {
      if (!store.get(id) || id === store.activeId) continue;
      store.setOwn(id, instanceId, copy);
      this.setEnabled(id, instanceId, true);
    }
    if (shared && store.ownOf(store.activeId, instanceId) !== undefined) {
      store.setShared(instanceId, copy);
    }
    return true;
  }

  private applyOverlaySettings(id: string, s: LayoutOverlaySettings): void {
    this.applying = true;
    try {
      this.deps.settings.update(id, { common: s.common, options: s.options });
    } finally {
      this.applying = false;
    }
  }

  /**
   * Gives an overlay its own settings in one layout (a copy of the shared settings), or (`on`
   * false) goes back to the shared ones. In the active layout the overlay changes at once.
   */
  setOwnSettings(layoutId: string, instanceId: string, on: boolean): boolean {
    const { store, settings } = this.deps;
    const layout = store.get(layoutId);
    const current = settings.getAll()[instanceId];
    if (!layout || !current) return false;
    const isActive = layoutId === store.activeId;
    const has = store.ownOf(layoutId, instanceId) !== undefined;
    if (on === has) return true;
    if (on) {
      // The shared settings: the live ones, unless the active layout has its own right now.
      const activeOwn = store.ownOf(store.activeId, instanceId) !== undefined;
      const shared = activeOwn ? store.sharedOf(instanceId) : layoutSettingsOf(current);
      if (!shared) return false;
      if (isActive) store.setShared(instanceId, shared);
      store.setOwn(layoutId, instanceId, shared);
      return true;
    }
    store.setOwn(layoutId, instanceId, undefined);
    if (isActive) {
      const shared = store.sharedOf(instanceId);
      store.setShared(instanceId, undefined);
      if (shared) this.applyOverlaySettings(instanceId, shared);
    }
    return true;
  }

  /**
   * Turns an instance on or off in one group. In the active group the window opens or closes
   * at once (through the overlay settings, which saves it here); otherwise only the group changes.
   */
  setEnabled(layoutId: string, instanceId: string, on: boolean): boolean {
    const { store, settings } = this.deps;
    if (!store.get(layoutId)) return false;
    if (layoutId !== store.activeId) return store.setEnabledIn(layoutId, instanceId, on);
    if (!settings.getAll()[instanceId]) return false;
    settings.update(instanceId, { enabled: on });
    return true;
  }

  /** Opens and closes windows so they match the active group (switched on and offered for its game). */
  private applyEnabled(): void {
    const { store, settings } = this.deps;
    this.applying = true;
    try {
      for (const [instanceId, current] of Object.entries(settings.getAll())) {
        const on = store.isOn(store.activeId, instanceId);
        if (current.enabled !== on) settings.update(instanceId, { enabled: on });
      }
    } finally {
      this.applying = false;
    }
  }

  /**
   * A new layout copying the active one's positions and overlays, with `match` as its conditions.
   * With automatic switching on, it takes over when it is now the best match for the session.
   */
  create(match?: unknown, name?: unknown): string | undefined {
    const { store } = this.deps;
    const id = store.createFromActive(match, name);
    // A layout made for the current session takes over at once (its positions are the same).
    if (id !== undefined && store.autoSwitch && !this.editing && !isEmptySimContext(this.context)) {
      this.activate(pickLayout(store.list(), this.context, DEFAULT_LAYOUT_ID));
    }
    return id;
  }

  duplicate(id: string): string | undefined {
    return this.deps.store.duplicate(id);
  }

  rename(id: string, name: unknown): boolean {
    return this.deps.store.rename(id, name);
  }

  /** Deletes a layout; deleting the active one switches to Default first. */
  remove(id: string): boolean {
    const { store } = this.deps;
    if (id === DEFAULT_LAYOUT_ID || !store.get(id)) return false;
    if (this.editing?.id === id) this.endEdit(true);
    if (store.activeId === id) this.activate(DEFAULT_LAYOUT_ID);
    return store.remove(id);
  }

  /** Changes a group's conditions; a new game on the active group opens and closes windows to fit. */
  setMatch(id: string, patch: unknown): boolean {
    const changed = this.deps.store.setMatch(id, patch);
    if (changed && id === this.deps.store.activeId) this.applyEnabled();
    return changed;
  }

  /**
   * Hotkeys: shows the next (1) or previous (-1) layout in the order the Layouts page lists them,
   * wrapping around. Like a pick by hand it stays until the session context changes. Ends an
   * edit first (keeping it). Returns the layout now on screen.
   */
  step(direction: 1 | -1): string {
    const { store } = this.deps;
    if (this.editing) this.endEdit(true);
    const order = store.views().map((v) => v.id);
    const at = order.indexOf(store.activeId);
    const next = order[(at + direction + order.length) % order.length] ?? store.activeId;
    this.activate(next);
    return store.activeId;
  }

  /**
   * Hotkeys: back to automatic. Turns automatic switching on (if it was off) and shows the layout
   * that best matches the session now, dropping any pick by hand. Ends an edit first (keeping it).
   * Returns the layout now on screen.
   */
  resumeAutomatic(): string {
    const { store } = this.deps;
    if (this.editing) this.endEdit(true);
    store.setAutoSwitch(true);
    this.tracker.reset();
    if (!isEmptySimContext(this.context)) this.tracker.observe(this.context);
    this.activate(pickLayout(store.list(), this.context, DEFAULT_LAYOUT_ID));
    return store.activeId;
  }

  /** Turning the switch on applies the best layout for the current context right away. */
  setAutoSwitch(on: boolean): void {
    const { store } = this.deps;
    const was = store.autoSwitch;
    store.setAutoSwitch(on);
    if (on && !was) {
      this.tracker.reset();
      this.evaluate();
    }
  }

  /** The telemetry's (sim, car, session type) context; switches when it changed. */
  setContext(context: SimContext): void {
    this.context = { ...context };
    this.evaluate();
    this.notify();
  }

  private evaluate(): void {
    const { store } = this.deps;
    // Paused while the overlays are unlocked: a switch then would move them from under the user
    // and save the rest of the moves into another layout. Locking them looks again.
    if (this.editing || this.deps.overlays.isEditMode) return;
    if (!store.autoSwitch || !this.tracker.observe(this.context)) return;
    this.activate(pickLayout(store.list(), this.context, DEFAULT_LAYOUT_ID));
  }

  private notify(): void {
    this.deps.onStateChange?.(this.state());
  }
}
