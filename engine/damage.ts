// damage.ts — GetDamage2 port (battle-logic.md §4, §6.2)
// Pipeline 13 bước theo callee order disasm 0x40f9d50. Mọi hằng số có dẫn chứng.

import { Unit, DataBattleAction, EStat } from "./types";
import { applyDot } from "./turn";

export class Calc {
  value = 0;
  set(v: number): void { this.value = v; }
  multiplyAdd(rate: number): void { this.value += this.value * rate; }   // dmg += dmg×rate
  multiplySub(rate: number): void { this.value -= this.value * rate; }   // dmg −= dmg×rate
  multiply(rate: number): void { this.value *= rate; }
  add(v: number): void { this.value += v; }
  sub(v: number): void { this.value -= v; }
  floor(): void { this.value = Math.floor(this.value); }
}

// khắc hệ matrix — disasm GetTribeCounter (memory souls-damage-formula; ETribe bitflag
// Tribe1=32..Tribe6=1; circle: 32→16→8→4→32 1-chiều; 1↔2 2-chiều)
const TRIbeFlag: Record<number, number> = { 1: 32, 2: 16, 3: 8, 4: 4, 5: 2, 6: 1 };
export function tribeCounterMul(ta: number, tb: number, bonus = 0.2, decrease = 0.2): number {
  const a = TRIbeFlag[ta], b = TRIbeFlag[tb];
  if (!a || !b) return 1;
  if ((a === 32 && b === 16) || (a === 16 && b === 8) || (a === 8 && b === 4) || (a === 4 && b === 32) || (a === 1 && b === 2) || (a === 2 && b === 1))
    return 1 + bonus;
  if ((a === 32 && b === 4) || (a === 16 && b === 32) || (a === 8 && b === 16) || (a === 4 && b === 8))
    return 1 - decrease;
  return 1;
}

export interface DamageCtx {
  rng: () => number;
  round: number;
  log: BattleLogEntryLite[];
}
export interface BattleLogEntryLite {
  actor: number;
  target: number;
  damage: number;
  crit: boolean;
}

const DAMAGE_CAP_RATE = 0.75; // GetDamage2 asm: fmov #0.75 — cap 75% maxHP

// GetDamage2 port — damage 1 hit normal/active
// baseMultiplier: action_value1 từ skill script (normal thường 1.0, active theo desc)
export function getDamage2(
  actor: Unit,
  target: Unit,
  action: DataBattleAction | null,
  baseMultiplier: number,
  isCritRoll: boolean,
  ctx: DamageCtx,
): { damage: number; crit: boolean } {
  const calc = new Calc();

  // 1. CalculationSet — base = ATK × multiplier
  calc.set(actor.atk * baseMultiplier);

  // 2. crit roll
  let crit = false;
  if (isCritRoll && ctx.rng() < actor.critRate) {
    crit = true;
  }

  // 4. distance check — Vector2.Distance + attack_action_distance_min/max
  // (hex position — v1: bỏ qua vì pos flat; TODO decode khi scripts dump)

  // 5. buff multipliers actor: +X% buff (CalculationMultiplyAdd) rồi −X% debuff
  // (rate lấy từ effect list actor — hệ effect v1: dùng buffs gắn đơn giản trên unit)
  const buffs = (actor as Unit & { buffAtkRate?: number }).buffAtkRate ?? 0;
  const debuffs = (actor as Unit & { debuffAtkRate?: number }).debuffAtkRate ?? 0;
  if (buffs !== 0) calc.multiplyAdd(buffs);
  if (debuffs !== 0) calc.multiplySub(debuffs);

  // 6. penetration — từ action config, fallback stats
  let pen = actor.penetration;
  if (action?.attack_action_penetration_rate != null) pen = action.attack_action_penetration_rate;
  const ignoreDef = action?.attack_action_ignore_defend ?? false;
  const critIgnoreDef = crit && (action?.attack_action_cri_ignore_defend_rate != null);

  // 8. CalculationSub — trừ DEF sau penetration
  let defEff = target.def;
  if (ignoreDef) defEff = 0;
  else {
    defEff *= 1 - pen;
    if (critIgnoreDef) defEff *= 1 - (action?.attack_action_cri_ignore_defend_rate ?? 0);
  }
  calc.sub(defEff);

  // 9. tribe counter
  const tc = tribeCounterMul(actor.tribe, target.tribe);
  if (tc !== 1) {
    if (tc > 1) calc.multiplyAdd(tc - 1);
    else calc.multiplySub(1 - tc);
  }

  // 10. crit dmg bonus
  if (crit) {
    const cd = actor.critDmg - target.critDef; // cri_ignore_defend variant chưa decode — v1 trừ critDef
    if (cd > 0) calc.multiplyAdd(cd);
  }

  // 11. floor
  calc.floor();

  // damage-cap 0.75 maxHP target
  const cap = DAMAGE_CAP_RATE * target.maxHp;
  if (calc.value > cap) calc.value = Math.floor(cap);
  if (calc.value < 1) calc.value = 1;

  ctx.log.push({ actor: actor.mst, target: target.mst, damage: calc.value, crit });
  return { damage: calc.value, crit };
}

// DOT apply theo action (Tetanus 55% ATK ×3...) — gọi từ interpreter khi action_type DOT
export function applyDotFromAction(actor: Unit, target: Unit, dotMul: number, turns: number): void {
  applyDot(target, dotMul * actor.atk, turns);
}

export { EStat };
