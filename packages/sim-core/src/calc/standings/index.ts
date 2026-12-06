import type { Car, SimState } from "../../model";
import { validSectorStarts } from "../delta/sectors";
import type { GapReferenceLap } from "../gaps";
import { bestLapGap, lapTimeChain, raceGap } from "./gap";
import { hasOfficialOrder, officialOrder, raceOrder, type OrderCar } from "./order";
import { projectIRatingChanges } from "./irating";
import { newPitHistory, stepPit, stintLaps, type PitHistory } from "./pit";
import { strengthOfField } from "./sof";
import type { Standings, StandingsEntry, StandingsGap, StandingsInputs } from "./types";

export * from "./types";
export { strengthOfField } from "./sof";
export { projectIRatingChanges } from "./irating";
export { officialOrder, raceOrder, type OrderCar } from "./order";
export { raceGap, bestLapGap, lapTimeChain } from "./gap";
export { newPitHistory, stepPit, stintLaps, type PitHistory } from "./pit";

type Phase = NonNullable<SimState["session"]["phase"]>;

function isRacePhase(phase: Phase | null): boolean {
  return phase === "racing" || phase === "checkered" || phase === "cooldown";
}

/**
 * lapsCompleted + lapDistPct for a car that is in the world; null otherwise. In a race a missing
 * lap count with a known lap fraction is the grid before the first S/F crossing (iRacing reports
 * -1 there, which the adapter turns into null), so the car is a lap behind: progress = pct - 1.
 */
export function progressLaps(car: Car, race = false): number | null {
  if (!car.connected) return null;
  const { lapsCompleted, lapDistPct: pct } = car;
  if (pct === null || !Number.isFinite(pct) || pct < 0) return null;
  const laps = lapsCompleted ?? (race ? -1 : null);
  if (laps === null) return null;
  return laps + pct;
}

function positiveOrNull(value: number | null | undefined): number | null {
  return value !== null && value !== undefined && Number.isFinite(value) && value > 0
    ? value
    : null;
}

/** Crossings kept per car beyond the latest, so a car behind can still be matched. */
const LINE_LAPS_KEPT = 3;
/** A frame-to-frame step in lap fraction beyond this (either way) is a jump (tow, reset, replay seek). */
const MAX_SECTOR_STEP = 0.25;

/** Per car: when it last passed each sector start, and its latest completed sector times. */
interface SectorLog {
  /** Session time at each sector start (index 0 = the line); null when not seen since a jump. */
  passed: (number | null)[];
  /** Replaced, never mutated, so an unchanged list keeps its identity between frames. */
  times: readonly (number | null)[];
}

interface ClassAcc {
  leader: number;
  prev: number;
  rank: number;
  bestS: number | null;
  ratings: (number | null)[];
}

/**
 * Standings for every non-pace car, once per frame. The pure definitions live in the sibling
 * files; this class only keeps the history they need (pit and stint state, the start grid and the
 * finishing order).
 */
/** Team drivers are told apart by member id where the sim gives one, else by name. */
function driverKey(id: number | null, name: string): string {
  return id !== null ? `id:${id}` : `name:${name}`;
}

export class StandingsTracker {
  private pit = new Map<number, PitHistory>();
  private prevLaps = new Map<number, number>();
  private finishRank = new Map<number, number>();
  /** Progress frozen at the line crossing, per finished car. */
  private finishProgress = new Map<number, number>();
  /** Progress of every car in the previous frame, to find who led before a crossing. */
  private prevProgress = new Map<number, number>();
  /** Last known progress per car, kept for cars that leave the world after the flag. */
  private lastProgress = new Map<number, number>();
  /** The leader has taken the flag, so crossings now count as finishes. */
  private leaderFinished = false;
  private startPositions = new Map<number, number>();
  private startRecorded = false;
  /** Session time of each car's recent timing-line crossings, keyed by the lap count completed. */
  private crossings = new Map<number, Map<number, number>>();
  /** Lap fraction and session time of each car in the previous frame, to time a crossing. */
  private prevPct = new Map<number, number>();
  private prevTickS: number | null = null;
  /** The track's sector starts (validated); null without sector data. */
  private sectorStarts: number[] | null = null;
  private sectorLogs = new Map<number, SectorLog>();
  /** Team events: per car, every driver seen in it this session with their rating and laps. */
  private teamDrivers = new Map<number, Map<string, { iRating: number; laps: number }>>();
  /** Team events: each car's completed laps at the last frame, to credit new laps to its driver. */
  private teamLaps = new Map<number, number>();
  /**
   * Every car rated so far this race, so a car that retires or disconnects stays in the
   * projection: the sim still classifies it, behind the cars that completed more laps.
   */
  private raceField = new Map<number, { classKey: string; iRating: number; laps: number }>();

  reset(): void {
    this.pit.clear();
    this.prevLaps.clear();
    this.finishRank.clear();
    this.finishProgress.clear();
    this.prevProgress.clear();
    this.lastProgress.clear();
    this.leaderFinished = false;
    this.startPositions.clear();
    this.startRecorded = false;
    this.crossings.clear();
    this.prevPct.clear();
    this.prevTickS = null;
    this.sectorStarts = null;
    this.sectorLogs.clear();
    this.teamDrivers.clear();
    this.teamLaps.clear();
    this.raceField.clear();
  }

  /**
   * The rating a car races on. In a team event the sim reports only the driver in the car, but the
   * result counts for the whole team: iRacing rates the team on each driver's iRating weighted by
   * their share of the car's laps. New laps are credited to whoever is in the car when they are
   * completed. Before anyone has completed a lap the driver in the car stands for the team.
   * Outside team events, the driver's own rating.
   */
  private raceRating(car: Car, teamRacing: boolean): number | null {
    if (car.iRating === null || !(car.iRating > 0)) return null;
    if (!teamRacing) return car.iRating;
    let drivers = this.teamDrivers.get(car.carIdx);
    if (!drivers) this.teamDrivers.set(car.carIdx, (drivers = new Map()));
    const name = driverKey(car.driverId ?? null, car.driverName ?? `#${car.carIdx}`);
    const me = drivers.get(name) ?? { iRating: car.iRating, laps: 0 };
    me.iRating = car.iRating;
    const laps = car.lapsCompleted;
    const prev = this.teamLaps.get(car.carIdx);
    if (laps !== null && Number.isFinite(laps)) {
      if (prev !== undefined && laps > prev) me.laps += laps - prev;
      this.teamLaps.set(car.carIdx, laps);
    }
    drivers.set(name, me);
    let weighted = 0;
    let total = 0;
    for (const d of drivers.values()) {
      weighted += d.iRating * d.laps;
      total += d.laps;
    }
    return total > 0 ? weighted / total : car.iRating;
  }

  /**
   * The player's share of their team car's laps, 0..1; null outside team events, when the sim
   * does not say who the player is, or before any laps are credited. iRacing splits the team's
   * change between its drivers by this share.
   */
  private playerLapShare(state: SimState): number | null {
    if (state.session.teamRacing !== true) return null;
    const carIdx = state.playerCarIdx;
    const userId = state.playerUserId ?? null;
    if (carIdx === null || userId === null) return null;
    const drivers = this.teamDrivers.get(carIdx);
    if (!drivers) return null;
    let total = 0;
    for (const d of drivers.values()) total += d.laps;
    if (total <= 0) return null;
    return (drivers.get(driverKey(userId, ""))?.laps ?? 0) / total;
  }

  /** New sector starts forget every car's sector log. */
  private setSectorStarts(starts: readonly number[] | null): void {
    const valid = validSectorStarts(starts);
    const same =
      valid === null || this.sectorStarts === null
        ? valid === this.sectorStarts
        : valid.length === this.sectorStarts.length &&
          valid.every((v, i) => v === this.sectorStarts?.[i]);
    if (same) return;
    this.sectorStarts = valid;
    this.sectorLogs.clear();
  }

  /**
   * Times the sector boundaries the car passed since the previous frame, each interpolated by lap
   * fraction between the two frames (like the line crossing), and completes the sector that ends
   * at each one. A step back, a big jump or a car leaving the world forgets the open crossings.
   */
  private recordSectors(car: Car, nowS: number | null): void {
    const starts = this.sectorStarts;
    if (starts === null) return;
    const n = starts.length;
    let log = this.sectorLogs.get(car.carIdx);
    if (!log) {
      log = { passed: new Array<number | null>(n).fill(null), times: new Array(n).fill(null) };
      this.sectorLogs.set(car.carIdx, log);
    }
    const p0 = this.prevPct.get(car.carIdx);
    const p1 = car.lapDistPct;
    const t0 = this.prevTickS;
    const valid =
      car.connected && p1 !== null && Number.isFinite(p1) && p1 >= 0 && p1 < 1 && nowS !== null;
    if (!valid || p0 === undefined || t0 === null || !(nowS > t0)) {
      if (!valid) log.passed.fill(null);
      return;
    }
    // Forward distance covered, across the line when the fraction wrapped.
    const wrapped = p1 < p0 && p0 - p1 > 0.5;
    const span = wrapped ? 1 - p0 + p1 : p1 - p0;
    if (span <= 0) {
      if (span < 0) log.passed.fill(null);
      return;
    }
    if (span > MAX_SECTOR_STEP) {
      log.passed.fill(null);
      return;
    }
    const pass = (j: number, at: number): void => {
      const atS = t0 + ((nowS - t0) * (at - p0)) / span;
      const prev = (j + n - 1) % n;
      const from = log.passed[prev] ?? null;
      if (from !== null && atS > from) {
        const times = [...log.times];
        times[prev] = atS - from;
        log.times = times;
      }
      log.passed[prev] = null;
      log.passed[j] = atS;
    };
    // Boundaries in the order they were passed; positions are measured from p0 along the lap.
    for (let j = 1; j < n; j++) {
      const b = starts[j] as number;
      if (b > p0 && (wrapped || b <= p1)) pass(j, b);
    }
    if (wrapped) {
      pass(0, 1);
      for (let j = 1; j < n; j++) {
        const b = starts[j] as number;
        if (b <= p1) pass(j, 1 + b);
      }
    }
  }

  /**
   * The flag falls when the clock runs out, but a car only finishes when it crosses the line after
   * the leader has. Cars crossing before that (a lapped car passing the line during the leader's
   * last lap) keep racing. The leader is whoever was furthest ahead in the previous frame.
   */
  private acceptFinishers(
    cars: readonly Car[],
    crossed: readonly number[],
    progress: readonly (number | null)[],
  ): void {
    if (crossed.length === 0) return;
    if (!this.leaderFinished) {
      let leader = -1;
      let best = -Infinity;
      for (let i = 0; i < cars.length; i++) {
        const before = this.prevProgress.get((cars[i] as Car).carIdx);
        if (progress[i] !== null && before !== undefined && before > best) {
          best = before;
          leader = i;
        }
      }
      if (leader < 0 || !crossed.includes(leader)) return;
      this.leaderFinished = true;
      this.finish(cars, leader);
    }
    const rest = crossed.filter((i) => !this.finishRank.has((cars[i] as Car).carIdx));
    rest.sort((a, b) => (cars[a]?.position ?? Infinity) - (cars[b]?.position ?? Infinity) || a - b);
    for (const i of rest) this.finish(cars, i);
  }

  private finish(cars: readonly Car[], i: number): void {
    const car = cars[i] as Car;
    this.finishRank.set(car.carIdx, this.finishRank.size + 1);
    // The counter has just ticked, so the car is at the line: its distance is whole laps.
    this.finishProgress.set(car.carIdx, car.lapsCompleted as number);
  }

  /**
   * Stores when the car crossed the line, interpolated between the previous frame and this one by
   * lap fraction (the line sits between the old fraction near 1 and the new one near 0).
   */
  private recordCrossing(car: Car, nowS: number): void {
    const lap = car.lapsCompleted as number;
    let atS = nowS;
    const p0 = this.prevPct.get(car.carIdx);
    const p1 = car.lapDistPct;
    const t0 = this.prevTickS;
    if (p0 !== undefined && p1 !== null && t0 !== null && nowS > t0) {
      const before = 1 - p0;
      const span = before + p1;
      if (before >= 0 && p1 >= 0 && span > 0 && span < 0.5)
        atS = t0 + ((nowS - t0) * before) / span;
    }
    let laps = this.crossings.get(car.carIdx);
    if (!laps) this.crossings.set(car.carIdx, (laps = new Map<number, number>()));
    laps.set(lap, atS);
    for (const k of laps.keys()) if (k < lap - LINE_LAPS_KEPT) laps.delete(k);
  }

  /**
   * The gap between `ahead` and `car` at the line on `car`'s last completed lap. Whole laps (from
   * the live interval) when lapped; null until both crossings of that lap are known.
   */
  private lineGap(ahead: Car, car: Car, live: StandingsGap | null): StandingsGap | null {
    if (live !== null && live.laps >= 1) return { laps: live.laps, seconds: null };
    const lap = car.lapsCompleted;
    if (lap === null) return null;
    const mine = this.crossings.get(car.carIdx)?.get(lap);
    const theirs = this.crossings.get(ahead.carIdx)?.get(lap);
    if (mine === undefined || theirs === undefined || mine < theirs) return null;
    return { laps: 0, seconds: mine - theirs };
  }

  next(state: SimState, inputs: StandingsInputs): Standings | null {
    if (!state.connected) return null;
    const cars: Car[] = [];
    for (const car of state.cars) if (car.isPaceCar !== true) cars.push(car);
    const n = cars.length;
    if (n === 0) return null;
    this.setSectorStarts(state.session.sectorStartPcts);

    const phase = state.session.phase;
    const race = state.session.type === "race" && isRacePhase(phase);
    const finishing = race && (phase === "checkered" || phase === "cooldown");

    // History first, so this frame's order already sees a car that just crossed the line.
    const progress: (number | null)[] = new Array<number | null>(n);
    const crossed: number[] = [];
    for (let i = 0; i < n; i++) {
      const car = cars[i] as Car;
      progress[i] = progressLaps(car, state.session.type === "race");
      let h = this.pit.get(car.carIdx);
      if (!h) this.pit.set(car.carIdx, (h = newPitHistory()));
      stepPit(h, car.onPitRoad, car.lapsCompleted, car.connected, car.inPitStall);
      const prev = this.prevLaps.get(car.carIdx);
      if (
        finishing &&
        car.lapsCompleted !== null &&
        prev !== undefined &&
        car.lapsCompleted > prev &&
        !this.finishRank.has(car.carIdx)
      ) {
        crossed.push(i);
      }
      if (
        car.lapsCompleted !== null &&
        prev !== undefined &&
        car.lapsCompleted === prev + 1 &&
        state.tickTimeS !== null
      ) {
        this.recordCrossing(car, state.tickTimeS);
      }
      this.recordSectors(car, state.tickTimeS);
      if (car.lapsCompleted !== null) this.prevLaps.set(car.carIdx, car.lapsCompleted);
      if (car.lapDistPct !== null) this.prevPct.set(car.carIdx, car.lapDistPct);
    }
    this.prevTickS = state.tickTimeS;
    if (finishing) this.acceptFinishers(cars, crossed, progress);
    // A finisher's distance is what it had at the line, whatever the sim reports afterwards (the
    // lap counter resets and the car leaves the world).
    for (let i = 0; i < n; i++) {
      const frozen = this.finishProgress.get((cars[i] as Car).carIdx);
      if (frozen !== undefined) progress[i] = frozen;
    }
    this.prevProgress.clear();
    for (let i = 0; i < n; i++) {
      const p = progress[i];
      if (p === null || p === undefined) continue;
      this.prevProgress.set((cars[i] as Car).carIdx, p);
      this.lastProgress.set((cars[i] as Car).carIdx, p);
    }
    if (finishing) {
      // A car that leaves the world after the flag (back to the garage) keeps its place.
      for (let i = 0; i < n; i++) {
        if (progress[i] === null)
          progress[i] = this.lastProgress.get((cars[i] as Car).carIdx) ?? null;
      }
    }

    const best: (number | null)[] = new Array<number | null>(n);
    const orderCars: OrderCar[] = new Array<OrderCar>(n);
    for (let i = 0; i < n; i++) {
      const car = cars[i] as Car;
      best[i] = positiveOrNull(car.bestLapS) ?? positiveOrNull(inputs.bestLapS(car.carIdx));
      orderCars[i] = {
        carIdx: car.carIdx,
        position: car.position,
        progress: progress[i] ?? null,
        bestLapS: best[i] ?? null,
        finishRank: this.finishRank.get(car.carIdx) ?? 0,
      };
    }
    // From cooldown the sim's own results are final; use them whenever it provides positions.
    const official = !race || (phase === "cooldown" && orderCars.some((c) => c.position !== null));
    const order = official ? officialOrder(orderCars) : raceOrder(orderCars);

    // Bests: the sim's own values, then the tracker's laps as a fallback.
    let sessionBest: number | null = null;
    const classes = new Map<string, ClassAcc>();
    for (let i = 0; i < n; i++) {
      const car = cars[i] as Car;
      const key = car.classId ?? "";
      let acc = classes.get(key);
      if (!acc) {
        acc = { leader: -1, prev: -1, rank: 0, bestS: null, ratings: [] };
        classes.set(key, acc);
      }
      acc.ratings.push(car.iRating);
      const simBest = positiveOrNull(car.bestLapS);
      if (simBest !== null) {
        if (sessionBest === null || simBest < sessionBest) sessionBest = simBest;
        if (acc.bestS === null || simBest < acc.bestS) acc.bestS = simBest;
      }
    }
    sessionBest ??= positiveOrNull(inputs.sessionBestLapS());
    const classBestLapS: Record<string, number> = {};
    const classSof: Record<string, number> = {};
    for (const [key, acc] of classes) {
      acc.bestS ??= positiveOrNull(inputs.classBestLapS(key));
      if (acc.bestS !== null) classBestLapS[key] = acc.bestS;
      const sof = strengthOfField(acc.ratings);
      if (sof !== null) classSof[key] = sof;
    }

    // The start grid is the live order at the first racing frame with known progress. A recording
    // that joins a race in progress (somebody already a lap in) has no start positions.
    let recordStart = false;
    if (race && phase === "racing" && !this.startRecorded) {
      let lead: number | null = null;
      for (const p of progress) if (p !== null && (lead === null || p > lead)) lead = p;
      if (lead !== null) {
        this.startRecorded = true;
        recordStart = lead < 1;
      }
    }

    const entries: StandingsEntry[] = new Array<StandingsEntry>(n);
    for (let i = 0; i < n; i++) {
      const car = cars[i] as Car;
      const h = this.pit.get(car.carIdx) as PitHistory;
      const carBest = positiveOrNull(car.bestLapS);
      entries[i] = {
        carIdx: car.carIdx,
        position: car.position,
        classPosition: car.classPosition,
        livePosition: null,
        liveClassPosition: null,
        progressLaps: progress[i] ?? null,
        gapToLeader: null,
        gapToClassLeader: null,
        interval: null,
        lineInterval: null,
        sectorTimes:
          this.sectorStarts === null ? null : (this.sectorLogs.get(car.carIdx)?.times ?? null),
        avgLapS: positiveOrNull(inputs.averageLapS(car.carIdx)),
        sessionBest: carBest !== null && carBest === sessionBest,
        classBest: carBest !== null && carBest === (classBestLapS[car.classId ?? ""] ?? null),
        pitStops: h.pitStops,
        lastPitLap: h.lastPitLap,
        stintLaps: stintLaps(h, this.finishProgress.get(car.carIdx) ?? car.lapsCompleted),
        prevStintLaps: h.prevStintLaps,
        startPosition: this.startPositions.get(car.carIdx) ?? null,
        iRatingChange: null,
      };
    }

    // Per-car reference lap, resolved at most once per frame (a car is "behind" in up to 3 gaps).
    const refs = new Map<number, GapReferenceLap | undefined>();
    const gap = (ahead: number, behind: number): StandingsGap => {
      if (!race) return bestLapGap(best[behind] ?? null, best[ahead] ?? null);
      const a = cars[ahead] as Car;
      const c = cars[behind] as Car;
      let ref = refs.get(c.carIdx);
      if (ref === undefined && !refs.has(c.carIdx)) {
        ref = inputs.carReference(c.carIdx) ?? inputs.trackReference(c.classId ?? "");
        refs.set(c.carIdx, ref);
      }
      const fallbackLapS = lapTimeChain(
        inputs.averageLapS(c.carIdx),
        best[behind],
        classBestLapS[c.classId ?? ""],
        sessionBest,
      );
      const pa = progress[ahead];
      const pc = progress[behind];
      if (pa === null || pc === null || pa === undefined || pc === undefined) {
        return { laps: 0, seconds: null };
      }
      return raceGap(pa, a.lapDistPct as number, pc, c.lapDistPct as number, ref, fallbackLapS);
    };

    // Walk the live order once: ranks, class leaders and the car ahead in the class.
    let leader = -1;
    let rank = 0;
    for (const i of order) {
      const car = cars[i] as Car;
      const ranked = official ? hasOfficialOrder(orderCars[i] as OrderCar) : progress[i] !== null;
      if (!ranked) continue;
      const e = entries[i] as StandingsEntry;
      const acc = classes.get(car.classId ?? "") as ClassAcc;
      rank += 1;
      acc.rank += 1;
      e.livePosition = rank;
      e.liveClassPosition = acc.rank;
      if (leader < 0) {
        leader = i;
        e.gapToLeader = { laps: 0, seconds: 0 };
      } else {
        e.gapToLeader = gap(leader, i);
      }
      if (acc.leader < 0) {
        acc.leader = i;
        e.gapToClassLeader = { laps: 0, seconds: 0 };
      } else {
        e.gapToClassLeader = gap(acc.leader, i);
        e.interval = gap(acc.prev, i);
        if (race) e.lineInterval = this.lineGap(cars[acc.prev] as Car, car, e.interval);
      }
      acc.prev = i;
      if (recordStart) {
        this.startPositions.set(car.carIdx, rank);
        e.startPosition = rank;
      }
    }

    // Projected iRating change per class from the live class order; races only. Cars that have
    // left (retired or disconnected) keep their place in the field, slotted in ahead of the first
    // running car with fewer completed laps, as the sim classifies them.
    if (race) {
      type Rated = { carIdx: number; iRating: number; laps: number; pos: number };
      const running = new Map<string, Rated[]>();
      for (let i = 0; i < n; i++) {
        const car = cars[i] as Car;
        const pos = (entries[i] as StandingsEntry).liveClassPosition;
        const rating = this.raceRating(car, state.session.teamRacing === true);
        if (pos === null || rating === null) continue;
        const classKey = car.classId ?? "";
        const laps =
          car.lapsCompleted !== null && Number.isFinite(car.lapsCompleted)
            ? car.lapsCompleted
            : (this.raceField.get(car.carIdx)?.laps ?? 0);
        this.raceField.set(car.carIdx, { classKey, iRating: rating, laps });
        let list = running.get(classKey);
        if (!list) running.set(classKey, (list = []));
        list.push({ carIdx: car.carIdx, iRating: rating, laps, pos });
      }
      const gone = new Map<string, Rated[]>();
      for (const [carIdx, r] of this.raceField) {
        if (running.get(r.classKey)?.some((c) => c.carIdx === carIdx)) continue;
        let list = gone.get(r.classKey);
        if (!list) gone.set(r.classKey, (list = []));
        list.push({ carIdx, iRating: r.iRating, laps: r.laps, pos: Infinity });
      }
      for (const [classKey, live] of running) {
        live.sort((a, b) => a.pos - b.pos);
        const left = (gone.get(classKey) ?? []).sort(
          (a, b) => b.laps - a.laps || a.carIdx - b.carIdx,
        );
        const order: Rated[] = [];
        let k = 0;
        for (const c of live) {
          while (k < left.length && (left[k] as Rated).laps > c.laps)
            order.push(left[k++] as Rated);
          order.push(c);
        }
        while (k < left.length) order.push(left[k++] as Rated);
        const changes = projectIRatingChanges(
          order.map((c, i) => ({ carIdx: c.carIdx, iRating: c.iRating, position: i + 1 })),
        );
        for (const e of entries) e.iRatingChange = changes.get(e.carIdx) ?? e.iRatingChange;
      }
      // In a team event the player's own row shows their lap-share part of the team's change.
      const share = this.playerLapShare(state);
      const mine = entries.find((e) => e.carIdx === state.playerCarIdx);
      if (share !== null && mine !== undefined && mine.iRatingChange !== null) {
        mine.iRatingChange = Math.round(mine.iRatingChange * share) + 0;
      }
    }

    return {
      entries,
      sessionBestLapS: sessionBest,
      classBestLapS,
      sof: strengthOfField(cars.map((c) => c.iRating)),
      classSof,
    };
  }
}
