// turn.ts — ResortingList + PlayTurn flow (battle-logic.md §3, §6.1)
// Sort: speed GetStat(4) desc + tie-break −Position + team weight (ResortingList asm)

import { Unit, BattleLogEntry, EStat } from "./types";

// hằng tie-break team từ ResortingList asm (0x40f86a00_00000000 / 0x41086a00_00000000)
// giá trị double: ~99787.5 và ~137806 — team1 có key nhỏ hơn → sort trước khi cùng speed+pos
const TEAM_WEIGHT_A = new BigUint64Array([0x40f86a0000000000n]);
const TEAM_WEIGHT_B = new BigUint64Array([0x41086a0000000000n]);
export const teamWeights: [number, number] = [
  new Float64Array(TEAM_WEIGHT_A.buffer)[0],
  new Float64Array(TEAM_WEIGHT_B.buffer)[0],
];

export interface SortEntry {
  unit: Unit;
  team: 0 | 1;
  speedStat: number;   // [hero+0x350] = GetStat(4)
  negPos: number;      // [hero+0x358] = −Position
  teamWeight: number;
}

// ResortingList: sort desc theo speed; tie → −Position; tie tiếp → team weight
// (rng?: exact tie xuyên team — speed VÀ pos giống nhau, vd mirror comp — coin flip theo
// seed thay vì teamWeight: phe ưu tiên cố định tạo 100% win khi 2 đội identical,
// bug mirror 28/12. Game thật hiếm tie này vì stats/eq khác nhau.)
export function resortingList(team0: Unit[], team1: Unit[], rng?: () => number): SortEntry[] {
  const entries: SortEntry[] = [];
  const teams: Unit[][] = [team0, team1];
  for (let ti = 0; ti < 2; ti++) {
    for (const u of teams[ti]) {
      entries.push({
        unit: u,
        team: ti as 0 | 1,
        speedStat: u.speed,          // GetStat(4)
        negPos: -u.pos,
        teamWeight: teamWeights[ti],
      });
    }
  }
  // composite sort DESC trên cache fields (−pos DESC = pos nhỏ trước — hàng trước đánh trước)
  entries.sort((a, b) => {
    if (b.speedStat !== a.speedStat) return b.speedStat - a.speedStat;
    if (b.negPos !== a.negPos) return b.negPos - a.negPos;
    if (a.team !== b.team && rng) return rng() < 0.5 ? -1 : 1;
    return a.teamWeight - b.teamWeight;
  });
  return entries;
}

// IsAngerEnable (0x40f7964): mode==1 && currentAnger >= maximumAnger
export function isAngerEnable(u: Unit): boolean {
  if (u.isPet) return false; // pet dùng petEnergy riêng
  return u.maximumAnger > 0 && u.currentAnger >= u.maximumAnger;
}

// PlayTurn flow 1 turn (khung theo callee map — skill scripts thật sẽ điền vào Behavior)
export interface TurnContext {
  round: number;
  turn: number;
  log: BattleLogEntry[];
  rng: () => number;
}

export interface TurnHandlers {
  // Behavior per hero: trả action — "normal" | "active" | "skip"
  behavior: (actor: Unit, ctx: TurnContext) => "normal" | "active" | "skip";
  // SkillExecute cho active (script interpreter — TODO khi có scripts dump)
  executeSkill?: (actor: Unit, ctx: TurnContext) => void;
  // normal attack damage (damage.ts)
  normalAttack: (actor: Unit, target: Unit, ctx: TurnContext) => number;
  // join-attack handlers
  joinAttack?: (actor: Unit, target: Unit, ctx: TurnContext) => void;
}

// default target: front row = pos nhỏ nhất còn sống (findAttackHero khung)
export function pickTargetFront(foes: Unit[]): Unit | null {
  let t: Unit | null = null;
  for (const f of foes) if (f.hp > 0 && (t === null || f.pos < t.pos)) t = f;
  return t;
}

export function pickTargetBack(foes: Unit[]): Unit | null {
  let t: Unit | null = null;
  for (const f of foes) if (f.hp > 0 && (t === null || f.pos > t.pos)) t = f;
  return t;
}

// playTurn — 1 turn: sort → per-unit Behavior → end-of-turn effects
// handlers được sim.ts cấp (damage/pet/skill)
export function playTurn(
  team0: Unit[],
  team1: Unit[],
  ctx: TurnContext,
  h: TurnHandlers,
): void {
  const order = resortingList(team0, team1, ctx.rng);
  for (const e of order) {
    const u = e.unit;
    if (u.hp <= 0) continue;
    const action = h.behavior(u, ctx);
    if (action === "skip") continue;
    const foes = e.team === 0 ? team1 : team0;
    if (!foes.some((f) => f.hp > 0)) return;
    if (action === "active" && h.executeSkill) {
      h.executeSkill(u, ctx);
    } else {
      const t = pickTargetFront(foes);
      if (t) {
        h.normalAttack(u, t, ctx);
        if (h.joinAttack) h.joinAttack(u, t, ctx);
      }
    }
  }
  // end-of-turn: DOT ticks + effect expiry (SubEffect_TurnDelete → EffectDelete)
  dotTick(team0, ctx);
  dotTick(team1, ctx);
}

// DOT state gắn trên unit qua WeakMap ngoài — dot đã được set bởi damage.ts khi active có dotMul
export interface DotState {
  dmgPerTurn: number;
  turnsLeft: number;
}
const dots = new WeakMap<Unit, DotState>();

// GIỚI HẠN: 1 slot DoT/unit — DoT mới ghi đè DoT cũ (cần list effect nếu muốn đồng thời)
export function applyDot(target: Unit, dmgPerTurn: number, turns: number): void {
  dots.set(target, { dmgPerTurn, turnsLeft: turns });
}

function dotTick(team: Unit[], ctx: TurnContext): void {
  for (const u of team) {
    const d = dots.get(u);
    if (d && d.turnsLeft > 0 && u.hp > 0) {
      u.hp = Math.max(0, u.hp - d.dmgPerTurn);
      d.turnsLeft--;
      ctx.log.push({ round: ctx.round, turn: ctx.turn, actor: "dot", kind: "dot", target: u.mst.toString(), damage: d.dmgPerTurn });
    }
  }
}

// heal mỗi 2 round % maxHP (healer lowest HP ally) — theo engine v4; % thật từ action config
export function healTick(team: Unit[], ctx: TurnContext, healPct: number, healAll: boolean): void {
  if (healPct <= 0) return;
  let target: Unit | null = null;
  if (healAll) {
    for (const u of team) {
      if (u.hp > 0 && (target === null || u.hp / u.maxHp < target.hp / target.maxHp)) target = u;
    }
  }
  for (const u of team) {
    if (u.hp <= 0) continue;
    const prof = (u as Unit & { healPct?: number }).healPct ?? 0;
    const pct = prof > 0 ? prof : healPct;
    if (pct <= 0) continue;
    const t = healAll && target ? target : u;
    if (t.hp > 0 && t.hp < t.maxHp) {
      const healed = Math.min(pct * t.maxHp, t.maxHp - t.hp);
      t.hp += healed;
      ctx.log.push({ round: ctx.round, turn: ctx.turn, actor: u.mst.toString(), kind: "heal", target: t.mst.toString(), healed });
    }
  }
}

export { EStat };
