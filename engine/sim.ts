// sim.ts — Monte Carlo runner: StartBattle → StartRound → PlayTurn → RoundCheck
// Khung theo flow BattleLogic (battle-logic.md §2-3). Skill scripts thật (InfoHero.ListNewSkill
// dump) sẽ cắm vào qua Unit.skills khi có — hiện dùng profile fan data như v4 fallback.

import { Unit, BattleResult, BattleLogEntry, HitEvent } from "./types";
import { playTurn, TurnContext, TurnHandlers, pickTargetFront, applyDot } from "./turn";
import { getDamage2 } from "./damage";
import { petEnergyOnAttack, petEnergyOnHit, petEnergyConsume } from "./pet";
import {
  SkillCtx, runSkillTiming, hasTimingRow, roundStartPhase, endRoundPhase,
  isControlled, isSilenced, noteDeath,
} from "./skills";

const ROUND_MAX = 40; // BattleLogic.RoundMax (đo trước: trận ~40 round)

export interface SimInput {
  team0: Unit[]; // team hành động trước khi hòa hệ thống? game quyết theo ResortingList
  team1: Unit[];
  seed: number;
  // golden calibration: mỗi đòn hit (mọi đường damage) bắn ra ngoài
  onHit?: (e: HitEvent) => void;
}

// RNG xorshift deterministic per match seed
function makeRng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    return (s >>> 0) / 0xffffffff;
  };
}

function isBattleEnable(team: Unit[]): boolean {
  return team.some((u) => u.hp > 0);
}

function roundCheck(t0: Unit[], t1: Unit[], round: number): number {
  const a = isBattleEnable(t0), b = isBattleEnable(t1);
  if (!b) return 1;
  if (!a) return 0;
  if (round >= ROUND_MAX) {
    // hòa: %HP còn lại nhiều hơn thắng (EndedRound pattern)
    const hp = (t: Unit[]) => t.reduce((s, u) => s + (u.hp > 0 ? u.hp / u.maxHp : 0), 0);
    return hp(t0) >= hp(t1) ? 1 : 0;
  }
  return -1;
}

// 1 trận đấu
export function simulateMatch(input: SimInput): BattleResult {
  const t0 = input.team0.map((u) => ({ ...u, hp: u.maxHp, currentAnger: 0 }));
  const t1 = input.team1.map((u) => ({ ...u, hp: u.maxHp, currentAnger: 0 }));
  const rng = makeRng(input.seed);
  const log: BattleLogEntry[] = [];
  let winner = -1;
  let endRound = ROUND_MAX;

  for (let round = 1; round <= ROUND_MAX; round++) {
    const ctx: TurnContext = { round, turn: 0, log, rng };
    const skillCtx: SkillCtx = { round, turn: 0, rng, log, teams: [t0, t1], onHit: input.onHit };
    const prevAlive = new Set([...t0, ...t1].filter((u) => u.hp > 0));
    roundStartPhase(t0, t1, skillCtx);
    const h: TurnHandlers = {
      behavior: (u) => {
        if (isControlled(u)) return "skip"; // CC 3001/3003 — mất lượt
        if (u.isPet) {
          const e = u.petEnergy;
          return e && e.current >= e.active ? "active" : "normal";
        }
        const wantsActive = u.maximumAnger > 0 && u.currentAnger >= u.maximumAnger;
        if (wantsActive && isSilenced(u)) return "normal"; // 2003 — không dùng active
        return wantsActive ? "active" : "normal";
      },
      normalAttack: (actor, target) => {
        // hero có script timing 1 → interpreter chạy group hành động thường
        if (hasTimingRow(actor.mst, 1, actor.skillLevel)) {
          runSkillTiming(actor, 1, skillCtx);
          gainAnger(actor, target);
          return 0;
        }
        const { damage, crit } = getDamage2(actor, target, null, 1.0, true, { rng, round, log: [] });
        target.hp = Math.max(0, target.hp - damage);
        if (target.hp <= 0) noteDeath(target, round);
        if (actor.isPet && petWants(actor)) petEnergyOnAttack(actor);
        if (target.isPet) petEnergyOnHit(target);
        gainAnger(actor, target);
        log.push({ round, turn: 0, actor: actor.mst.toString(), kind: "normal", target: target.mst.toString(), damage, note: crit ? "crit" : undefined });
        input.onHit?.({ actor: actor.mst, target: target.mst, damage, crit, kind: "normal" });
        return damage;
      },
      executeSkill: (actor) => {
        // đường interpreter khi hero có script timing 2; giữ fallback fan-data cho unit không script
        if (hasTimingRow(actor.mst, 2, actor.skillLevel)) {
          runSkillTiming(actor, 2, skillCtx);
          if (actor.isPet) petEnergyConsume(actor);
          else actor.currentAnger = 0; // AngerUse
          return;
        }
        const mates = t0.includes(actor) ? t0 : t1;
        const foes = mates === t0 ? t1 : t0;
        const t = pickTargetFront(foes);
        if (!t) return;
        const ext = actor as Unit & { activeMul?: number; dotMul?: number; dotTurns?: number };
        const mul = ext.activeMul ?? 1.4; // median fan data
        const { damage, crit } = getDamage2(actor, t, null, mul, true, { rng, round, log: [] });
        t.hp = Math.max(0, t.hp - damage);
        if (t.hp <= 0) noteDeath(t, round);
        log.push({ round, turn: 0, actor: actor.mst.toString(), kind: "active", target: t.mst.toString(), damage });
        input.onHit?.({ actor: actor.mst, target: t.mst, damage, crit, kind: "active" });
        if (ext.dotMul && ext.dotMul > 0) applyDot(t, ext.dotMul * actor.atk, ext.dotTurns ?? 3);
        if (actor.isPet) petEnergyConsume(actor);
        else actor.currentAnger = 0; // AngerUse
        void mates;
      },
    };
    playTurn(t0, t1, ctx, h);
    endRoundPhase(t0, t1, skillCtx, prevAlive);

    const r = roundCheck(t0, t1, round);
    if (r >= 0) { winner = r; endRound = round; break; }
  }

  if (winner < 0) winner = 0;
  return { win: winner === 1, rounds: endRound, log };
}

function petWants(u: Unit): boolean {
  const e = u.petEnergy;
  return !!e;
}

// gainAnger: normal attack +X anger (config per hero — v1: +25 mỗi action, +10 bị đánh)
// gainAnger: +25 khi đánh, +10 khi bị đánh — 2003 Silence chặn nhận energy
function gainAnger(actor: Unit, target: Unit): void {
  if (actor.maximumAnger > 0 && !isSilenced(actor)) actor.currentAnger = Math.min(actor.maximumAnger, actor.currentAnger + 25);
  if (target.maximumAnger > 0 && !isSilenced(target)) target.currentAnger = Math.min(target.maximumAnger, target.currentAnger + 10);
}

// Monte Carlo N trận
export function winRate(input: SimInput, n = 1000): { wr: number; wins: number } {
  let wins = 0;
  for (let i = 0; i < n; i++) {
    if (simulateMatch({ ...input, seed: 800001 + i * 7919 }).win) wins++;
  }
  return { wr: wins / n, wins };
}
