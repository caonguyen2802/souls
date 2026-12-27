// engine.test.ts — smoke + golden tests engine TS
import { describe, it, expect } from "vitest";
import { Unit, BattleLogEntry, EStat } from "../types";
import { resortingList, isAngerEnable, playTurn, TurnContext } from "../turn";
import { getDamage2, tribeCounterMul } from "../damage";
import { winRate, simulateMatch } from "../sim";
import { makePetUnit, petWantsSkill, petEnergyOnAttack } from "../pet";
import {
  getRepo, resolveGroup, runSkillTiming, endRoundPhase, noteDeath,
  getStat, isControlled, executeGroup, applyValueChanges,
  HANDLED_TYPES, UNHANDLED_TYPES, UNHANDLED_TIMINGS,
  type SkillCtx, type ResolvedAction,
} from "../skills";
import charactersJson from "../../data/json/characters.json";

function mk(mst: number, tribe: 1 | 2 | 3 | 4 | 5 | 6, pos: number, atk: number, hp: number, speed: number): Unit {
  return {
    mst, kind: "hero", heroId: undefined, tribe, pos, level: 935, grade: 20,
    atk, def: hp * 0.05, hp, speed, critRate: 0.2, critDmg: 1.0, penetration: 0.2, critDef: 0.1,
    maxHp: hp, currentAnger: 0, maximumAnger: 100, isPet: false,
  };
}

describe("turn.ts — ResortingList", () => {
  it("speed cao hành động trước", () => {
    const a = mk(1, 1, 1, 100, 1000, 80);
    const b = mk(2, 2, 2, 100, 1000, 120);
    const order = resortingList([a], [b]);
    expect(order[0].unit.mst).toBe(2);
  });
  it("cùng speed → pos nhỏ trước", () => {
    const a = mk(1, 1, 1, 100, 1000, 100);
    const b = mk(2, 2, 2, 100, 1000, 100);
    const order = resortingList([a], [b]);
    expect(order[0].unit.mst).toBe(1);
  });
  it("IsAngerEnable theo currentAnger >= maximumAnger", () => {
    const u = mk(1, 1, 1, 100, 1000, 100);
    u.maximumAnger = 100;
    u.currentAnger = 99;
    expect(isAngerEnable(u)).toBe(false);
    u.currentAnger = 100;
    expect(isAngerEnable(u)).toBe(true);
  });
});

describe("damage.ts — GetDamage2", () => {
  const rng = () => 0.99; // không crit (critRate 0.2 < 0.99)
  it("normal: dmg = atk − def×(1−pen), min 1", () => {
    const a = mk(1, 1, 1, 1000, 10000, 100);
    const t = mk(2, 1, 1, 1000, 10000, 90); // same tribe — không counter
    const { damage } = getDamage2(a, t, null, 1.0, true, { rng, round: 1, log: [] });
    expect(damage).toBe(1000 - Math.floor(t.def * 0.8));
  });
  it("khắc hệ: tribe 1 khắc 2 (flag 32→16)", () => {
    expect(tribeCounterMul(1, 2)).toBeCloseTo(1.2);
    expect(tribeCounterMul(2, 1)).toBeCloseTo(0.8);
    expect(tribeCounterMul(1, 3)).toBeCloseTo(1);
  });
  it("damage-cap 75% maxHp", () => {
    const a = mk(1, 1, 1, 999999, 100000, 100);
    const t = mk(2, 2, 1, 10, 1000, 90);
    const { damage } = getDamage2(a, t, null, 1.0, false, { rng, round: 1, log: [] });
    expect(damage).toBeLessThanOrEqual(750);
  });
});

describe("pet.ts", () => {
  it("energy model: start default → atkAdd gain → active", () => {
    const p = makePetUnit({
      mst: 51012, attribute: 1, level: 30, grade: 3,
      atk: 500, def: 200, hp: 5000, speed: 120,
      energyActive: 100, energyDefault: 60, energyAtkAdd: 40, energyHitAdd: 10, pos: 1001,
    });
    expect(petWantsSkill(p)).toBe(false);
    petEnergyOnAttack(p);
    expect(petWantsSkill(p)).toBe(true);
  });
});

describe("sim.ts — Monte Carlo", () => {
  const team = (mst0: number) => [
    mk(mst0, 1, 1, 1500, 20000, 110),
    mk(mst0 + 1, 3, 2, 1400, 22000, 100),
    mk(mst0 + 2, 3, 3, 1300, 21000, 95),
    mk(mst0 + 3, 2, 4, 1200, 20000, 105),
    mk(mst0 + 4, 3, 5, 1350, 20500, 100),
  ];
  it("mirror → ~50%", () => {
    const t = team(100);
    const { wr } = winRate({ team0: t, team1: t, seed: 1 }, 400);
    expect(wr).toBeGreaterThan(0.35);
    expect(wr).toBeLessThan(0.65);
  });
  it("atk×2 thắng gần chắc", () => {
    const t0 = team(100), t1 = team(200);
    for (const u of t0) u.atk *= 2;
    const { wr } = winRate({ team0: t0, team1: t1, seed: 1 }, 400);
    expect(wr).toBeGreaterThan(0.9);
  });
  it("speed cao toàn đội thắng hơn khi ngang power", () => {
    const t0 = team(100), t1 = team(300);
    for (const u of t1) u.speed -= 20;
    const { wr } = winRate({ team0: t0, team1: t1, seed: 1 }, 400);
    expect(wr).toBeGreaterThan(0.5);
  });
  it("simulateMatch trả log hợp lệ", () => {
    const r = simulateMatch({ team0: team(100), team1: team(200), seed: 42 });
    expect(typeof r.win).toBe("boolean");
    expect(r.log.length).toBeGreaterThan(0);
  });
});

// --- skills.ts: interpreter script thật (golden theo research/action-types.md mục 7) ---

const CHARS = charactersJson as unknown as Record<string, Record<string, number>>;

function heroFromData(id: string, pos = 1): Unit {
  const c = CHARS[id];
  return {
    mst: Number(id), kind: "hero", heroId: undefined,
    tribe: (c.character_attr || 1) as Unit["tribe"], pos, level: 935, grade: 20,
    atk: c.stat_atk, def: c.stat_def, hp: c.stat_hp, speed: c.stat_spd,
    critRate: c.stat_cri_rate || 0.1, critDmg: 1 + (c.stat_cri_power || 0),
    penetration: c.stat_def_pierce_rate || 0, critDef: c.stat_cri_def_rate || 0,
    maxHp: c.stat_hp, currentAnger: 0, maximumAnger: c.character_energy_activeskill || 100,
    isPet: false,
  };
}

function mkCtx(round: number, teams: [Unit[], Unit[]], log: BattleLogEntry[]): SkillCtx {
  const rng = () => 0.99; // không crit, mọi prob roll pass (data prob ≤ 0.7)
  return { round, turn: 0, rng, log, teams };
}

describe("skills.ts — resolve level delta (mục 2 doc)", () => {
  const repo = getRepo();
  const act = (g: ReturnType<typeof resolveGroup>, type: number) => g.find((a) => a.type === type)!;

  it("Zenon 50404 active: ATK 130% → 160% theo level, HealRecv −40% → −60%", () => {
    const l1 = resolveGroup(repo, 504040, 1);
    const l4 = resolveGroup(repo, 504040, 4);
    expect(act(l1, 101).v2).toBeCloseTo(1.3);
    expect(act(l4, 101).v2).toBeCloseTo(1.6);
    expect(act(l1, 2001).v3).toBeCloseTo(0.4);
    expect(act(l4, 2001).v3).toBeCloseTo(0.6);
  });
  it("Harfa 504010: 120→160% + Silence prob 0.55→0.70 (delta cộng dồn cả prob)", () => {
    const l1 = resolveGroup(repo, 504010, 1);
    const l4 = resolveGroup(repo, 504010, 4);
    expect(act(l1, 101).v2).toBeCloseTo(1.2);
    expect(act(l4, 101).v2).toBeCloseTo(1.6);
    expect(act(l1, 2003).prob).toBeCloseTo(0.55);
    expect(act(l4, 2003).prob).toBeCloseTo(0.70);
  });
  it("Harfa 504019 revive L5: 70% HP + 100% Energy (5 mốc delta khớp desc)", () => {
    const l5 = resolveGroup(repo, 504019, 5);
    expect(act(l5, 103).v1).toBeCloseTo(0.70);
    expect(act(l5, 103).v2).toBeCloseTo(1.00);
  });
  it("Zenon 5040412 delta chéo group: distance bonus 10103 = 0.15 → 0.25", () => {
    const l1 = resolveGroup(repo, 504040, 1);
    const l5 = resolveGroup(repo, 504040, 5);
    expect(act(l1, 101).distanceBonus).toBeCloseTo(0.15);
    expect(act(l5, 101).distanceBonus).toBeCloseTo(0.25);
  });
});

describe("skills.ts — runtime golden", () => {
  it("Carmen Poison: DoT = ATK×48% (L1) / ×62% (L4), tick đúng 3 turn", () => {
    for (const [lv, mul] of [[1, 0.48], [4, 0.62]] as const) {
      const car = heroFromData("50405");
      car.skillLevel = lv;
      car.pos = 1;
      const dummy = mk(999, 1, 2, 10, 1_000_000, 10);
      const teams: [Unit[], Unit[]] = [[car], [dummy]];
      const log: BattleLogEntry[] = [];
      runSkillTiming(car, 2, mkCtx(1, teams, log));
      // tick qua playTurn với behavior skip (dotTick chạy cuối turn)
      for (let r = 1; r <= 4; r++) {
        playTurn(teams[0], teams[1], { round: r, turn: 0, log, rng: () => 0.99 } as TurnContext, {
          behavior: () => "skip",
          normalAttack: () => 0,
        });
      }
      const dots = log.filter((e) => e.kind === "dot");
      expect(dots.length).toBe(3);
      const expected = Math.floor(car.atk * mul);
      for (const d of dots) expect(d.damage).toBe(expected);
    }
  });

  it("Harfa upon death: heal đồng đội 15% maxHP (v1=7 target maxHP), heal 1 lần/battle", () => {
    const harfa = heroFromData("50401");
    const ally = heroFromData("50402", 2);
    ally.hp = Math.floor(ally.maxHp * 0.5);
    harfa.hp = 0;
    noteDeath(harfa, 1);
    const teams: [Unit[], Unit[]] = [[harfa, ally], []];
    const log: BattleLogEntry[] = [];
    endRoundPhase(teams[0], teams[1], mkCtx(1, teams, log), new Set([harfa, ally]));
    const healed = Math.floor(ally.maxHp * 0.15);
    expect(ally.hp).toBe(Math.floor(ally.maxHp * 0.5) + healed);
    const heals = log.filter((e) => e.kind === "heal" && e.target === "50402");
    expect(heals.length).toBe(1);
    expect(heals[0].healed).toBe(healed);
    // round sau: limit battle 1 — không heal lặp
    endRoundPhase(teams[0], teams[1], mkCtx(2, teams, log), new Set([ally]));
    expect(log.filter((e) => e.kind === "heal" && e.target === "50402").length).toBe(1);
  });

  it("Harfa revive: chết round 1 → hồi sinh đầu round 3 với 70% HP + full Energy (L5)", () => {
    const harfa = heroFromData("50401");
    harfa.skillLevel = 5;
    const ally = heroFromData("50402", 2);
    harfa.hp = 0;
    noteDeath(harfa, 1);
    const teams: [Unit[], Unit[]] = [[harfa, ally], []];
    endRoundPhase(teams[0], teams[1], mkCtx(1, teams, []), new Set([harfa, ally]));
    expect(harfa.hp).toBe(0); // delay 2 round — chưa hồi sinh ở round 1
    for (const r of [2, 3]) {
      endRoundPhase(teams[0], teams[1], mkCtx(r, teams, []), new Set([ally]));
    }
    expect(harfa.hp).toBe(Math.floor(0.70 * harfa.maxHp));
    expect(harfa.currentAnger).toBe(harfa.maximumAnger); // v2 = 1.00 ở L5
  });

  it("Zenon active runtime: đánh hàng trước (pos ≤ 3) — log active có damage", () => {
    const zen = heroFromData("50404");
    zen.skillLevel = 1;
    const foes = [mk(1, 1, 1, 100, 50_000, 10), mk(2, 1, 2, 100, 50_000, 10), mk(3, 1, 3, 100, 50_000, 10), mk(4, 1, 4, 100, 50_000, 10)];
    const teams: [Unit[], Unit[]] = [[zen], [foes[0], foes[1], foes[2], foes[3]]];
    const log: BattleLogEntry[] = [];
    runSkillTiming(zen, 2, mkCtx(1, teams, log));
    const hits = log.filter((e) => e.kind === "active" && e.actor === "50404");
    expect(hits.length).toBe(3); // đúng 3 ô hàng trước
    expect(zen.unhandledSeen).toBeUndefined();
  });
});

describe("skills.ts — sweep 102 heroes + coverage", () => {
  const dummies = () => [
    mk(8001, 1, 1, 900, 30000, 60),
    mk(8002, 2, 2, 900, 30000, 60),
    mk(8003, 3, 3, 900, 30000, 60),
  ];

  it("interpreter chạy không crash với 102 heroes (simulateMatch full)", () => {
    const ids = Object.keys(CHARS);
    expect(ids.length).toBe(102);
    for (const id of ids) {
      const hero = heroFromData(id);
      const r = simulateMatch({ team0: [hero], team1: dummies(), seed: 7 });
      expect(typeof r.win).toBe("boolean");
    }
  });

  it("coverage action_type: mọi type trong data 102 hero đều handled hoặc noop-flag có chủ đích", () => {
    const repo = getRepo();
    const types = new Set<string>();
    for (const id of Object.keys(CHARS)) {
      for (const s of repo.skillsByMst.get(Number(id)) ?? []) {
        for (const gid of [s.action_index, s.action_index2]) {
          if (gid === "") continue;
          for (const a of repo.actionsByGroup.get(Number(gid)) ?? []) {
            if (a.action_type !== "") types.add(String(a.action_type));
          }
        }
      }
    }
    const notCovered = [...types].filter((t) => !HANDLED_TYPES.has(Number(t))).sort();
    // tier-B cố tình bỏ qua v1 (5 type, 6 dòng): 10105 penetration, 1007 steal stat,
    // 1009 health-rate stat, 4003 surge, 2007 bomb
    expect(notCovered).toEqual(["1007", "1009", "10105", "2007", "4003"]);
    const pct = (((types.size - notCovered.length) / types.size) * 100).toFixed(1);
    expect(Number(pct)).toBeGreaterThanOrEqual(85);
    console.log(
      `[coverage] action_type: ${types.size - notCovered.length}/${types.size} (${pct}%)` +
      ` | UNHANDLED runtime: [${[...UNHANDLED_TYPES].sort().join(", ")}]` +
      ` | timing chưa hỗ trợ: [${[...UNHANDLED_TIMINGS].sort((a, b) => Number(a) - Number(b)).join(", ")}]`,
    );
  });
});

// --- Regression tests review chéo (F1-F7) ---

describe("skills.ts — regression F1-F7", () => {
  it("F1: rate stat 51 fold vào ATK — Amanda ATK −15% enemy có tác dụng", () => {
    const amanda = heroFromData("50403");
    const dummy = mk(999, 1, 1, 1000, 50000, 10);
    runSkillTiming(amanda, 3, mkCtx(1, [[amanda], [dummy]], []));
    expect(getStat(dummy, EStat.Attack)).toBeCloseTo(dummy.atk * 0.85);
  });

  it("F2: chết vì DoT ghi deathRound — không revive ngay round chết", () => {
    const harfa = heroFromData("50401");
    harfa.skillLevel = 5;
    harfa.hp = 1;
    const carmen = heroFromData("50405");
    const teams: [Unit[], Unit[]] = [[harfa], [carmen]];
    runSkillTiming(carmen, 2, mkCtx(1, teams, [])); // poison
    playTurn(teams[0], teams[1], { round: 1, turn: 0, log: [], rng: () => 0.99 } as TurnContext, {
      behavior: () => "skip",
      normalAttack: () => 0,
    });
    expect(harfa.hp).toBe(0); // DoT tick kết liễu
    endRoundPhase(teams[0], teams[1], mkCtx(1, teams, []), new Set([harfa, carmen]));
    expect(harfa.hp).toBe(0); // delay 2 round — tuyệt đối không revive ngay round chết
    endRoundPhase(teams[0], teams[1], mkCtx(2, teams, []), new Set([carmen]));
    expect(harfa.hp).toBe(0);
    endRoundPhase(teams[0], teams[1], mkCtx(3, teams, []), new Set([carmen]));
    expect(harfa.hp).toBe(Math.floor(0.70 * harfa.maxHp));
  });

  it("F3: TimingTarget (team 6) có ghi nhận — Ripper trừ energy kẻ đánh full energy", () => {
    const rng = () => 0.25; // prob 0.5 pass; amount random [25,55] → floor(25 + 0.25×30) = 32
    const ripper = heroFromData("50409");
    const harfa = heroFromData("50401");
    harfa.currentAnger = harfa.maximumAnger; // select 9: "enemies with more than 100% energy"
    const teams: [Unit[], Unit[]] = [[harfa], [ripper]];
    const ctx: SkillCtx = { round: 1, turn: 0, rng, log: [], teams };
    // chưa bị đánh: team 6 rỗng → no-op + flag (không silent)
    runSkillTiming(ripper, 8, ctx);
    expect(ripper.unhandledSeen).toContain("timing-target:6");
    expect(harfa.currentAnger).toBe(harfa.maximumAnger);
    // harfa đánh ripper → ghi lastHitBy/lastHitTargets
    runSkillTiming(harfa, 1, ctx);
    expect(ripper.lastHitBy).toBe(harfa);
    expect(harfa.lastHitTargets).toContain(ripper);
    // ripper timing 8 lần nữa → 108 range [25,55] trừ energy harfa
    runSkillTiming(ripper, 8, ctx);
    expect(harfa.currentAnger).toBe(harfa.maximumAnger - 32);
  });

  it("F4: trigger gate — Carmen ATK-vs-Poison chỉ nổ khi kẻ đánh đang Poison", () => {
    const carmen = heroFromData("50405");
    const attacker = heroFromData("50401");
    const teams: [Unit[], Unit[]] = [[carmen], [attacker]];
    // (a) chưa có tương tác → trigger rỗng → không buff
    runSkillTiming(carmen, 8, mkCtx(1, teams, []));
    expect(getStat(carmen, EStat.Attack)).toBeCloseTo(carmen.atk);
    // (b) kẻ đánh SẠCH đánh carmen → trigger sel 22 không khớp → không buff
    runSkillTiming(attacker, 1, mkCtx(1, teams, []));
    runSkillTiming(carmen, 8, mkCtx(1, teams, []));
    expect(getStat(carmen, EStat.Attack)).toBeCloseTo(carmen.atk);
    // (c) carmen active poison attacker (key 70007), attacker đánh lại → trigger khớp → buff +30% (L3)
    runSkillTiming(carmen, 2, mkCtx(1, teams, []));
    runSkillTiming(attacker, 1, mkCtx(1, teams, []));
    runSkillTiming(carmen, 8, mkCtx(1, teams, []));
    expect(getStat(carmen, EStat.Attack)).toBeCloseTo(carmen.atk * 1.30);
  });

  it("F5: 10201 sửa v2 sibling (v1=23 nguyên vẹn, cap clamp); không sibling → flag", () => {
    const repo = getRepo();
    const provider = heroFromData("50301");
    const ctx = mkCtx(1, [[provider], []], []);
    // 503019 (desc): heal 40% damage dealt, +5%/round, max cap theo level (55% L1 → 75% L5)
    const l1 = applyValueChanges(provider, resolveGroup(repo, 503019, 1), ctx);
    const heal1 = l1.find((a) => a.type === 102)!;
    expect(heal1.v1).toBe(23); // source selector LastBehaviorSendRealDamage nguyên vẹn
    expect(heal1.v2).toBeCloseTo(0.45); // 0.4 + increment 0.05 (xấp xỉ tĩnh 1 lần)
    expect(l1.find((a) => a.type === 10201)).toBeUndefined();
    // cap scale theo level qua delta (v2 của 10201: 0.55 + 0.05×4)
    expect(resolveGroup(repo, 503019, 5).find((a) => a.type === 10201)!.v2).toBeCloseTo(0.75);
    // cap clamp giá trị sibling khi vượt
    const over: ResolvedAction[] = [
      { number: 1, type: 102, prob: 1, v1: 23, v2: 0.4, v3: 0, v4: 0, key: 0, srcGroup: 2, distanceBonus: 0, trueDamage: false },
      { number: 2, type: 10201, prob: 1, v1: 0.3, v2: 0.55, v3: 0, v4: 0, key: 0, srcGroup: 2, distanceBonus: 0, trueDamage: false },
    ];
    const clamped = applyValueChanges(provider, over, ctx);
    expect(clamped.find((a) => a.type === 102)!.v2).toBeCloseTo(0.55); // 0.7 → clamp cap 0.55
    // không sibling trong list → flag changesibling, không fallback
    const solo: ResolvedAction[] = [{
      number: 1, type: 10202, prob: 1, v1: 0.04, v2: 999, v3: 10, v4: 0,
      key: 0, srcGroup: 1, distanceBonus: 0, trueDamage: false,
    }];
    const out = applyValueChanges(provider, solo, ctx);
    expect(provider.unhandledSeen).toContain("changesibling:1");
    expect(out.find((a) => a.type === 10202)).toBeUndefined();
  });

  it("F6: 101 với v1 ≠ 1 (nguồn damage khác ATK) bị ghi nhận flag", () => {
    const h = heroFromData("801011"); // 8010113: 101 v1=8, round gate từ round 2
    const dummy = mk(998, 1, 1, 100, 50000, 10);
    runSkillTiming(h, 3, mkCtx(2, [[h], [dummy]], []));
    expect(h.unhandledSeen).toContain("v1:8");
  });

  it("F7: ReBehavior 110 bị chặn khi provider đang CC", () => {
    const repo = getRepo();
    const group = resolveGroup(repo, 5060301, 5); // [110 prob 1, 108 EnergySub 100]
    // không CC: group chạy lại 1 lần → trừ gấp đôi
    const p1 = heroFromData("50603");
    p1.maximumAnger = 1000;
    p1.currentAnger = 500;
    executeGroup(p1, group, [p1], mkCtx(1, [[p1], []], []), "active");
    expect(p1.currentAnger).toBe(300);
    // CC: chỉ chạy 1 lần
    const zen = heroFromData("50404");
    const p2 = heroFromData("50603");
    p2.pos = 4; // Zenon Restraint nhắm hàng 2-3 (pos > 3)
    p2.maximumAnger = 1000;
    p2.currentAnger = 500;
    const teams: [Unit[], Unit[]] = [[zen], [p2]];
    runSkillTiming(zen, 3, mkCtx(2, teams, [])); // round 2 = mốc gate every-4-rounds
    expect(isControlled(p2)).toBe(true);
    executeGroup(p2, group, [p2], mkCtx(2, teams, []), "active");
    expect(p2.currentAnger).toBe(400);
  });
});
