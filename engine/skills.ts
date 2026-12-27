// skills.ts — interpreter script kỹ năng: CharacterSkill/Action/Target + level delta
// Nguồn ngữ nghĩa: research/action-types.md (mục 1-6). Không fallback im lặng:
// type/timing/select chưa hỗ trợ → ghi vào tập UNHANDLED_* + flag trên Unit.
//
// GIỚI HẠN v1 (đã biết, chưa xử lý):
// - DoT 1 slot/unit (WeakMap của turn.ts) — DoT sau ghi đè DoT trước
// - reviveLock (118) đặt flag nhưng chưa có chỗ đọc — 103 revive chưa bị chặn
// - timing 9 (93 rows "when attacked"/"upon kill") + 4/10/11/13/17/99 chưa dispatch
// - marking-based select (1/2/3/5) → target rỗng; adjacency hex không model
// - bundle (1000/2000) resolve level hardcode 99; lastBehaviorDamage lưu raw trước mitigation

import skillsJson from "../data/json/skills.json";
import actionsJson from "../data/json/skill_actions.json";
import targetsJson from "../data/json/skill_targets.json";
import roundsJson from "../data/json/skill_rounds.json";
import { Unit, DataBattleAction, BattleLogEntry, HitEvent, EStat } from "./types";
import { applyDot } from "./turn";
import { getDamage2 } from "./damage";

// --- 1. Load data JSON (path tương đối từ engine/ ra ../data/json) ---

interface RawSkillRow {
  mst_skill_id: number; number: number; group: number; motion: string;
  execute_battle: number | "";
  execute_dead: number | ""; execute_timing: number;
  trigger_round: number | ""; trigger_limit_battle: number | "";
  trigger_limit_round: number | ""; trigger_limit_turn: number | "";
  trigger_target: number | ""; trigger_count: number | ""; trigger_compare: number | "";
  trigger_target2: number | ""; trigger_count2: number | ""; trigger_compare2: number | "";
  action_prob: number | ""; action_target: number | ""; action_index: number | "";
  action_target2: number | ""; action_index2: number | "";
}
interface RawAction {
  mst_action_id: number; number: number; level: number | "";
  action_prob: number | ""; action_type: number | "";
  action_value1: number | ""; action_value2: number | "";
  action_value3: number | ""; action_value4: number | "";
  action_key: number | ""; change_action_id: number | ""; change_action_number: number | "";
}
interface RawTarget {
  mst_target_id: number; change_level: number | ""; change_index: number | "";
  team_type: number; team_value1: number | "";
  select_type: number | ""; select_value1: number | ""; select_value2: number | "";
  select_compare: number | ""; select_sort: number | "";
  select_count: number | ""; select_count_rnd: number | "";
}
interface RawRound {
  mst_round_id: number; change_level: number | ""; change_index: number | "";
  type: number | ""; value1: number | ""; value2: number | "";
}

function loadJson<T>(data: unknown): T {
  return data as T;
}

export interface SkillRepo {
  skillsByMst: Map<number, RawSkillRow[]>;
  actionsByGroup: Map<number, RawAction[]>;
  // index delta theo (change_action_id, change_action_number) — mục 2 doc
  deltasByTarget: Map<string, RawAction[]>;
  targetsById: Map<number, RawTarget[]>;
  roundsById: Map<number, RawRound[]>;
}

let repoCache: SkillRepo | null = null;
export function getRepo(): SkillRepo {
  if (repoCache) return repoCache;
  const skills = loadJson<RawSkillRow[]>(skillsJson);
  const actions = loadJson<RawAction[]>(actionsJson);
  const targets = loadJson<RawTarget[]>(targetsJson);
  const rounds = loadJson<RawRound[]>(roundsJson);
  const repo: SkillRepo = {
    skillsByMst: new Map(), actionsByGroup: new Map(), deltasByTarget: new Map(),
    targetsById: new Map(), roundsById: new Map(),
  };
  for (const s of skills) {
    const k = s.mst_skill_id;
    if (!repo.skillsByMst.has(k)) repo.skillsByMst.set(k, []);
    repo.skillsByMst.get(k)!.push(s);
  }
  for (const a of actions) {
    if (!repo.actionsByGroup.has(a.mst_action_id)) repo.actionsByGroup.set(a.mst_action_id, []);
    repo.actionsByGroup.get(a.mst_action_id)!.push(a);
    if (a.action_type === "" && a.change_action_id !== "") {
      const key = `${a.change_action_id}/${a.change_action_number}`;
      if (!repo.deltasByTarget.has(key)) repo.deltasByTarget.set(key, []);
      repo.deltasByTarget.get(key)!.push(a);
    }
  }
  for (const t of targets) {
    if (!repo.targetsById.has(t.mst_target_id)) repo.targetsById.set(t.mst_target_id, []);
    repo.targetsById.get(t.mst_target_id)!.push(t);
  }
  for (const r of rounds) {
    if (!repo.roundsById.has(r.mst_round_id)) repo.roundsById.set(r.mst_round_id, []);
    repo.roundsById.get(r.mst_round_id)!.push(r);
  }
  repoCache = repo;
  return repo;
}

const num = (v: number | "" | undefined, dflt = 0): number =>
  v === "" || v === undefined || v === null ? dflt : Number(v);

// --- 2. Resolve level delta (mục 2 doc) — DELTA CỘNG DỒN theo skill level ---

export interface ResolvedAction {
  number: number;
  type: number;
  prob: number;
  v1: number; v2: number; v3: number; v4: number;
  key: number;
  srcGroup: number;
  // post-process từ 10103/10106 cùng group
  distanceBonus: number;
  trueDamage: boolean;
}

// gộp dòng gốc (có action_type) + mọi delta repo-wide trỏ về (groupId, no) với delta.level <= level
export function resolveGroup(repo: SkillRepo, groupId: number, level: number): ResolvedAction[] {
  const rows = repo.actionsByGroup.get(groupId) ?? [];
  const bases = rows.filter((r) => r.action_type !== "");
  const out: ResolvedAction[] = bases.map((b) => ({
    number: b.number, type: num(b.action_type), prob: num(b.action_prob, 1),
    v1: num(b.action_value1), v2: num(b.action_value2), v3: num(b.action_value3), v4: num(b.action_value4),
    key: num(b.action_key), srcGroup: groupId, distanceBonus: 0, trueDamage: false,
  }));
  for (const b of bases) {
    const deltas = repo.deltasByTarget.get(`${groupId}/${b.number}`) ?? [];
    for (const d of deltas) {
      if (num(d.level, 1) > level) continue;
      const t = out.find((o) => o.number === b.number)!;
      if (d.action_prob !== "") t.prob += num(d.action_prob);
      if (d.action_value1 !== "") t.v1 += num(d.action_value1);
      if (d.action_value2 !== "") t.v2 += num(d.action_value2);
      if (d.action_value3 !== "") t.v3 += num(d.action_value3);
      if (d.action_value4 !== "") t.v4 += num(d.action_value4);
    }
  }
  out.sort((a, b) => a.number - b.number);
  // 10103 distance bonus / 10106 true damage: gắn lên action đánh (101) cùng group
  const atk = out.find((a) => a.type === 101);
  for (const a of out) {
    if (a.type === 10103 && atk) atk.distanceBonus += a.v3 > 0 ? a.v1 : 0;
    if (a.type === 10106 && atk && a.v1 > 0) atk.trueDamage = true;
  }
  return out.filter((a) => a.type !== 10103 && a.type !== 10106);
}

// --- 3. Script per hero ---

export interface RoundGate { type: number; v1: number; v2: number }
// trigger_target/count/compare (mục 4 doc): số unit khớp target phải >= ngưỡng (compare 1/default)
// hoặc <= ngưỡng (compare 2)
export interface SkillTrigger { targetId: number; count: number; compare: number }
export interface ResolvedSkillRow {
  number: number; group: number; timing: number; executeDead: boolean;
  // execute_battle=1: timing 3 chỉ round 1 (desc "start of battle"), timing 6 một lần/battle
  onceBattle: boolean;
  roundGate: RoundGate | null;
  triggers: SkillTrigger[];
  limitBattle: number; limitRound: number; limitTurn: number;
  rowProb: number;
  targetId: number; targetId2: number;
  actions: ResolvedAction[]; actions2: ResolvedAction[];
  selValue1: number; selValue1b: number;
  hasRevive: boolean;
}
export interface HeroScript { mst: number; maxLevel: number; rows: ResolvedSkillRow[] }

function resolveRoundGate(repo: SkillRepo, roundId: number, level: number): RoundGate | null {
  const rows = repo.roundsById.get(roundId) ?? [];
  const base = rows.find((r) => r.type !== "");
  if (!base) return null;
  const gate: RoundGate = { type: num(base.type), v1: num(base.value1), v2: num(base.value2) };
  for (const d of rows) {
    if (d.type !== "" || d.change_level === "" || num(d.change_level) > level) continue;
    if (d.value1 !== "") gate.v1 += num(d.value1);
    if (d.value2 !== "") gate.v2 += num(d.value2);
  }
  return gate;
}

export function buildHeroScript(repo: SkillRepo, mst: number, levelReq?: number): HeroScript | null {
  const rows = repo.skillsByMst.get(mst);
  if (!rows || rows.length === 0) return null;
  const groups = new Set<number>();
  for (const s of rows) {
    if (s.action_index !== "") groups.add(num(s.action_index));
    if (s.action_index2 !== "") groups.add(num(s.action_index2));
  }
  let maxLevel = 1;
  for (const g of groups) {
    for (const a of repo.actionsByGroup.get(g) ?? []) maxLevel = Math.max(maxLevel, num(a.level, 1));
  }
  const level = Math.min(levelReq ?? maxLevel, maxLevel);
  const out: ResolvedSkillRow[] = [];
  for (const s of rows) {
    const hasActions = s.action_index !== "" || s.action_index2 !== "";
    if (!hasActions) continue;
    const timing = num(s.execute_timing);
    if (![0, 1, 2, 3, 5, 6, 7, 8].includes(timing)) UNHANDLED_TIMINGS.add(String(timing));
    const targetId = num(s.action_target);
    const targetId2 = num(s.action_target2);
    const baseRow = (id: number): RawTarget | undefined =>
      repo.targetsById.get(id)?.find((r) => r.change_level === "") ?? repo.targetsById.get(id)?.[0];
    const t = targetId ? baseRow(targetId) : undefined;
    const t2 = targetId2 ? baseRow(targetId2) : undefined;
    const actions = s.action_index !== "" ? resolveGroup(repo, num(s.action_index), level) : [];
    const actions2 = s.action_index2 !== "" ? resolveGroup(repo, num(s.action_index2), level) : [];
    const onceBattle = num(s.execute_battle) === 1;
    const triggers: SkillTrigger[] = [];
    for (const [tid, cnt, cmp] of [
      [s.trigger_target, s.trigger_count, s.trigger_compare],
      [s.trigger_target2, s.trigger_count2, s.trigger_compare2],
    ] as const) {
      if (tid !== "") triggers.push({ targetId: num(tid), count: num(cnt, 1), compare: num(cmp, 1) });
    }
    out.push({
      number: s.number, group: s.group, timing, executeDead: num(s.execute_dead) === 1,
      onceBattle,
      roundGate: s.trigger_round !== "" ? resolveRoundGate(repo, num(s.trigger_round), level) : null,
      triggers,
      // timing 6 once-battle ("Upon death... once per battle") → limit battle 1
      limitBattle: onceBattle && timing === 6 ? Math.max(num(s.trigger_limit_battle), 1) : num(s.trigger_limit_battle),
      limitRound: num(s.trigger_limit_round), limitTurn: num(s.trigger_limit_turn),
      rowProb: num(s.action_prob, 1),
      targetId, targetId2,
      actions, actions2,
      selValue1: t ? num(t.select_value1) : 0, selValue1b: t2 ? num(t2.select_value1) : 0,
      hasRevive: [...actions, ...actions2].some((a) => a.type === 103),
    });
  }
  return { mst, maxLevel, rows: out };
}

const scriptCache = new Map<string, HeroScript | null>();
export function getHeroScript(mst: number, level?: number): HeroScript | null {
  const key = `${mst}@${level ?? "max"}`;
  if (!scriptCache.has(key)) scriptCache.set(key, buildHeroScript(getRepo(), mst, level));
  return scriptCache.get(key)!;
}

// --- 4. Runtime state (effect list per unit) ---

export type EffectClass = "buff" | "debuff" | "cc" | "silence" | "status" | "hot";
export interface Effect {
  type: number; cls: EffectClass; key: number;
  stat: number;          // EStat cho 1001/2001
  value: number;         // rate (flat=false) hoặc amount tuyệt đối (flat=true)
  flat: boolean;
  duration: number;      // 0/99 = không hết hạn
  turnsLeft: number;
  pool?: number;         // 1003 shield
  healPerTurn?: number;  // 1002
  lockType?: number;     // 1004: action type bị miễn
  charges?: number;      // 1004 / 4002
}
interface UnitRuntime {
  effects: Effect[];
  survive1hp: boolean;
  reviveLock: boolean;
  deathRound: number;
  lastBehaviorDamage: number;
  baseSpeed: number | null;
  counters: Map<string, number>;
}
const runtimes = new WeakMap<Unit, UnitRuntime>();
function rt(u: Unit): UnitRuntime {
  let r = runtimes.get(u);
  if (!r) {
    r = {
      effects: [], survive1hp: false, reviveLock: false, deathRound: 0,
      lastBehaviorDamage: 0, baseSpeed: null, counters: new Map(),
    };
    runtimes.set(u, r);
  }
  return r;
}
export function noteDeath(u: Unit, round: number): void {
  const r = rt(u);
  if (u.hp <= 0 && r.deathRound === 0) r.deathRound = round;
}

const RATE_STATS = new Set<number>([5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 18, 19, 20, 25, 51, 52, 53, 54, 55, 56, 57]);

// EStat rate 51-56 fold về stat gốc (mục 6 action-types.md): ATK/DEF/HP/Speed/Phys/Mag Rate
const RATE_FOLD: Record<number, number> = { 51: 1, 52: 2, 53: 3, 54: 4, 55: 15, 56: 16 };

function baseStat(u: Unit, stat: number): number {
  switch (stat) {
    case 1: return u.atk;
    case 2: return u.def;
    case 3: return u.maxHp;
    case 4: return u.speed;
    case 5: return u.critRate;
    case 6: return u.critDmg;
    default: return 0;
  }
}

// GetStat mock: base + flat, rồi ×(1 + rate). buff cộng, debuff trừ.
// Rate stat 51-56 fold về stat gốc (ATK −15% = effect stat 51 thấy được ở getStat(u,1))
export function getStat(u: Unit, stat: number): number {
  let rate = 0, flat = 0;
  for (const e of rt(u).effects) {
    const es = RATE_FOLD[e.stat] ?? e.stat;
    if (es !== stat) continue;
    const signed = e.cls === "buff" ? e.value : -e.value;
    if (e.flat) flat += signed;
    else rate += signed;
  }
  return (baseStat(u, stat) + flat) * (1 + rate);
}

// rate có dấu cho stat phủ nhận lệch hướng (18 Damage Taken: buff dương = giảm)
function polarityRate(u: Unit, stat: number): number {
  let r = 0;
  for (const e of rt(u).effects) {
    if (e.stat !== stat || e.flat) continue;
    r += e.cls === "buff" ? -e.value : e.value;
  }
  return r;
}

// presence-based: effect hết hạn bị xoá khỏi list nên còn trong list = đang active
// (battle-long có turnsLeft 0 — không được lọc theo turnsLeft)
export function isControlled(u: Unit): boolean {
  return rt(u).effects.some((e) => e.cls === "cc");
}
export function isSilenced(u: Unit): boolean {
  return rt(u).effects.some((e) => e.cls === "silence");
}
function hasEffectType(u: Unit, type: number): boolean {
  return rt(u).effects.some((e) => e.type === type);
}
function hasEffectKey(u: Unit, key: number): boolean {
  return rt(u).effects.some((e) => e.key === key && key > 0);
}

// --- 5. Coverage sets ---

// type có hành vi runtime trong interpreter (bảng mục 3)
export const HANDLED_TYPES: ReadonlySet<number> = new Set([
  101, 102, 103, 104, 105, 106, 107, 108, 110, 111, 112, 113, 118, 119, 120,
  1000, 1001, 1002, 1003, 1004, 1006, 10103, 10106, 10201, 10202, 10301,
  2000, 2001, 2002, 2003, 2004, 2016, 3001, 3003, 4002, 4004,
  9001, 9002, 9003, 9102, 9103, 9104, 9105, 9106, 9107, 9202, 9203, 9204, 9205, 9206, 9207,
  10001, 10002, 10003, 10005,
]);
// flag/marking — cố tình no-op ở v1 (marking/counter không track, Change_* flag rỗng)
export const NOOP_TYPES: ReadonlySet<number> = new Set([
  9001, 9002, 9003, 9205, 9206, 9207, 10001, 10002, 10003, 10005,
]);
// type gặp tại runtime mà interpreter không có nhánh
export const UNHANDLED_TYPES = new Set<string>();
export const UNHANDLED_TIMINGS = new Set<string>();
export const UNHANDLED_SELECTS = new Set<string>();

function seeUnhandled(u: Unit, kind: string, id: number | string): void {
  const k = `${kind}:${id}`;
  if (kind === "type") UNHANDLED_TYPES.add(String(id));
  else if (kind === "timing") UNHANDLED_TIMINGS.add(String(id));
  else if (kind === "select") UNHANDLED_SELECTS.add(String(id));
  if (!u.unhandledSeen) u.unhandledSeen = [];
  const arr = u.unhandledSeen;
  if (!arr.includes(k)) arr.push(k);
}

// --- 6. Target resolution (mục 5 doc) ---

export interface TargetResult {
  units: Unit[];
  selType: number;
  selValue1: number;
  teamType: number;
}

function sortUnits(list: Unit[], sort: number, stat: number): Unit[] {
  const val = (u: Unit): number => (stat === 3 ? u.maxHp : stat === 1 ? getStat(u, 1) : stat === 4 ? u.speed : baseStat(u, stat));
  if (sort === 1) return [...list].sort((a, b) => val(b) - val(a)); // cao trước
  if (sort === 2) return [...list].sort((a, b) => val(a) - val(b)); // thấp trước
  return list;
}

export function resolveTargets(provider: Unit, targetId: number, ctx: SkillCtx): TargetResult {
  const repo = getRepo();
  const rows = repo.targetsById.get(targetId);
  const t = rows?.find((r) => r.change_level === "") ?? rows?.[0];
  if (!t) return { units: [], selType: 0, selValue1: 0, teamType: 0 };
  const side = ctx.teams[0].includes(provider) ? 0 : 1;
  const mates = ctx.teams[side], foes = ctx.teams[1 - side];
  // team_value1 = mã range không gian: 1 tất cả, 2 đơn (gần nhất), 3 hàng trước, 7 hàng 2-3 (gần nhất)
  const range = num(t.team_value1, 1);
  const teamType = num(t.team_type);
  let pool: Unit[];
  switch (teamType) {
    case 1: pool = [provider]; break;                 // My
    case 2: pool = [...mates]; break;                 // Ally
    case 3: pool = [...foes]; break;                  // Enemy
    case 4: pool = [...mates, ...foes]; break;        // Every
    case 5: pool = provider.lastHitTargets ?? []; break;              // TimingLastTarget
    case 6: pool = provider.lastHitBy ? [provider.lastHitBy] : []; break; // TimingTarget
    case 7: {                                                          // TimingAllTarget — đội kẻ đánh
      const atk = provider.lastHitBy;
      pool = atk ? [...ctx.teams[ctx.teams[0].includes(atk) ? 0 : 1]] : [];
      break;
    }
    case 8: pool = [provider]; break;                 // ActionProvider
    case 9: pool = mates.filter((u) => u !== provider); break;
    default: pool = [...mates]; break;
  }
  if (range === 3) pool = pool.filter((u) => u.pos <= 3);
  if (range === 7) pool = pool.filter((u) => u.pos > 3);
  const selType = num(t.select_type);
  const selValue1 = num(t.select_value1);
  const compare = num(t.select_compare);
  const sort = num(t.select_sort);
  const alive = pool.filter((u) => u.hp > 0);
  let list: Unit[];
  switch (selType) {
    case 0: list = alive; break;
    case 7: // HealthPercent (+compare ngưỡng nếu có)
      list = compare > 0 ? alive.filter((u) => u.hp / u.maxHp <= selValue1) : alive;
      break;
    case 9: // EnergyPercent — lọc theo ngưỡng energy (Ripper: "enemies with more than 100% energy")
      list = selValue1 > 0
        ? alive.filter((u) => u.maximumAnger > 0 && u.currentAnger / u.maximumAnger >= selValue1)
        : alive;
      break;
    case 13: list = alive; break; // StatValue — sort theo stat dưới
    case 18: list = alive.filter((u) => isControlled(u)); break;   // đang CC
    case 19: list = pool.filter((u) => u.hp <= 0); break;          // Dead
    case 20: case 21: list = alive.filter((u) => u.tribe === selValue1); break;
    case 22: list = alive.filter((u) => hasEffectKey(u, selValue1)); break;
    case 23: list = alive.filter((u) => hasEffectType(u, selValue1)); break;
    case 1: case 2: case 3: case 5: // marking-based — v1 không track marking
      seeUnhandled(provider, "select", selType);
      list = [];
      break;
    case 4: case 11: case 14: case 24: case 27:
      seeUnhandled(provider, "select", selType);
      list = alive;
      break;
    default:
      list = alive;
      break;
  }
  const sortStat = selType === 7 ? 3 : selType === 9 ? 4 : selValue1 || 3;
  list = sortUnits(list, sort, sortStat);
  const count = num(t.select_count, 0);
  const rnd = num(t.select_count_rnd);
  if (count > 0) {
    if (rnd === 1) {
      const shuffled = [...list];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(ctx.rng() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }
      list = shuffled.slice(0, count);
    } else list = list.slice(0, count);
  }
  // range đơn (2) / hàng sau gần nhất (7): sau select+sort mới rút còn 1 mục tiêu gần nhất
  if ((range === 2 || range === 7) && list.length > 1) {
    list = [list.reduce((a, b) => (b.pos < a.pos ? b : a))];
  }
  return { units: list, selType, selValue1, teamType };
}

// --- 7. Execution context ---

export interface SkillCtx {
  round: number;
  turn: number;
  rng: () => number;
  log: BattleLogEntry[];
  teams: [Unit[], Unit[]];
  prevAlive?: Set<Unit>;
  onHit?: (e: HitEvent) => void;
}

function pushLog(ctx: SkillCtx, actor: Unit, kind: BattleLogEntry["kind"], target: Unit, amount: number, field: "damage" | "healed", note?: string): void {
  ctx.log.push({
    round: ctx.round, turn: ctx.turn, actor: actor.mst.toString(), kind,
    target: target.mst.toString(), [field]: amount, note,
  } as BattleLogEntry);
}

function roll(rng: () => number, prob: number): boolean {
  return prob >= 1 ? true : rng() < prob;
}

function addEnergy(u: Unit, amount: number): void {
  if (u.isPet) {
    if (u.petEnergy) u.petEnergy.current = Math.max(0, u.petEnergy.current + amount);
    return;
  }
  u.currentAnger = Math.max(0, Math.min(u.maximumAnger, u.currentAnger + amount));
}

function sourceValue(src: number, provider: Unit, target: Unit): number {
  switch (src) {
    case 1: return getStat(provider, EStat.Attack);
    case 2: return provider.maxHp;
    case 7: return target.maxHp;
    case 3: return provider.hp;
    case 8: return target.hp;
    case 23: return rt(provider).lastBehaviorDamage;
    case 21: return rt(provider).lastBehaviorDamage;
    default: return getStat(provider, EStat.Attack);
  }
}

// --- 8. Damage / heal / effect handlers ---

function dealDamage(provider: Unit, target: Unit, a: ResolvedAction, ctx: SkillCtx, kind: BattleLogEntry["kind"]): void {
  if (target.hp <= 0) return;
  if (hasEffectType(target, 4004)) { // Status_ImmuneShield — không nhận damage
    pushLog(ctx, provider, kind, target, 0, "damage", "immune");
    return;
  }
  const blink = rt(target).effects.find((e) => e.type === 4002 && (e.charges ?? 0) > 0);
  if (blink) {
    blink.charges = (blink.charges ?? 1) - 1;
    pushLog(ctx, provider, kind, target, 0, "damage", "blink");
    return;
  }
  const atkEff = getStat(provider, EStat.Attack);
  let mul = a.v2;
  if (a.distanceBonus > 0 && Math.abs(provider.pos - target.pos) <= 2) mul *= 1 + a.distanceBonus;
  const actor: Unit = { ...provider, atk: atkEff, buffAtkRate: 0, debuffAtkRate: 0 };
  const critRes = -polarityRate(target, 7);
  const tgt: Unit = { ...target, critDef: target.critDef + critRes };
  const action: DataBattleAction = {
    index: a.number, number: a.number, level: 1, action_type: a.type, action_prob: a.prob,
    action_value1: a.v1, action_value2: a.v2, action_value3: a.v3, action_value4: a.v4, action_value5: 0,
    action_key: a.key, find_id: 0, find_no: 0, bundle_key: 0, change_enable: false, effect_stack_value: 0,
    attack_action_ignore_defend: a.trueDamage, attack_action_penetration_rate: a.trueDamage ? 1 : undefined,
  };
  const { damage, crit } = getDamage2(actor, tgt, action, mul, true, { rng: ctx.rng, round: ctx.round, log: [] });
  let dmg = Math.max(1, Math.floor(damage * (1 + polarityRate(target, 18))));
  const recvEdit = polarityRate(target, 9204); // 9204/1006: buff dương = giảm damage nhận
  if (recvEdit !== 0) dmg = Math.max(1, Math.floor(dmg * (1 + recvEdit)));
  // shield hấp thụ trước
  for (const e of rt(target).effects) {
    if (e.type === 1003 && (e.pool ?? 0) > 0 && dmg > 0) {
      const absorbed = Math.min(e.pool!, dmg);
      e.pool = e.pool! - absorbed;
      dmg -= absorbed;
    }
  }
  if (dmg > 0 && rt(target).survive1hp && target.hp - dmg <= 0) {
    rt(target).survive1hp = false;
    target.hp = 1;
    target.lastHitBy = provider;
    (provider.lastHitTargets ??= []).push(target);
    pushLog(ctx, provider, kind, target, dmg, "damage", "survive1hp");
    return;
  }
  target.hp = Math.max(0, target.hp - dmg);
  if (target.hp <= 0) noteDeath(target, ctx.round);
  rt(provider).lastBehaviorDamage = damage; // raw getDamage2, trước mitigation/shield (F8)
  target.lastHitBy = provider;              // TimingTarget (team 6)
  (provider.lastHitTargets ??= []).push(target); // TimingLastTarget (team 5)
  pushLog(ctx, provider, kind, target, dmg, "damage");
  ctx.onHit?.({ actor: provider.mst, target: target.mst, damage: dmg, crit, kind: kind as HitEvent["kind"] });
}

function doHeal(provider: Unit, target: Unit, a: ResolvedAction, ctx: SkillCtx): void {
  const src = sourceValue(a.v1, provider, target);
  const recvRate = polarityRate(target, 25);
  const amount = Math.floor(src * a.v2 * (1 + recvRate));
  if (amount <= 0 || target.hp <= 0) return;
  const healed = Math.min(amount, target.maxHp - target.hp);
  target.hp += healed;
  pushLog(ctx, provider, "heal", target, healed, "healed");
}

function addEffectFromAction(provider: Unit, target: Unit, a: ResolvedAction, ctx: SkillCtx): void {
  const r = rt(target);
  const dur = a.v1 <= 0 || a.v1 >= 99 ? 0 : a.v1; // 0/99 = không hết hạn trong trận
  const mk = (cls: EffectClass, extra: Partial<Effect> = {}): Effect => ({
    type: a.type, cls, key: a.key, stat: 0, value: 0, flat: false,
    duration: dur, turnsLeft: dur, ...extra,
  });
  switch (a.type) {
    case 1001: case 2001: {
      const stat = a.v2;
      const flat = !RATE_STATS.has(stat);
      // stat 1/2/3 amount <= 1: % chỉ số của provider cộng flat (Dextor ATK +18% của chính anh ta)
      const value = flat && (stat === 1 || stat === 2 || stat === 3) && a.v3 > 0 && a.v3 <= 1
        ? a.v3 * getStat(provider, stat)
        : a.v3;
      r.effects.push(mk(a.type === 1001 ? "buff" : "debuff", { stat, value, flat }));
      break;
    }
    case 1002: { // HoT
      r.effects.push(mk("hot", { healPerTurn: sourceValue(a.v2, provider, target) * a.v3 }));
      break;
    }
    case 1003: { // Shield
      const pool = sourceValue(a.v2, provider, target) * a.v3;
      r.effects.push(mk("buff", { pool }));
      break;
    }
    case 1004: r.effects.push(mk("buff", { lockType: a.v2, charges: a.v1 > 0 ? a.v1 : 99 })); break;
    case 2003: r.effects.push(mk("silence")); break;
    case 2004: r.effects.push(mk("debuff")); break; // Aggro — AI v1 không đổi mục tiêu
    case 3001: case 3003: r.effects.push(mk("cc")); break;
    case 4002: r.effects.push(mk("status", { charges: a.v1 })); break;
    case 4004: r.effects.push(mk("status")); break;
    case 1006: r.effects.push(mk("buff", { stat: 9204, value: a.v2, flat: false })); break;
    case 2016: r.effects.push(mk("debuff", { lockType: a.v2 })); break;
    default: break;
  }
}

function clearEffects(target: Unit, cls: EffectClass | null, limit: number): void {
  const r = rt(target);
  const keep: Effect[] = [];
  let removed = 0;
  for (const e of r.effects) {
    const match = cls === null ? false : e.cls === cls && e.type !== 1003;
    if (match && (limit <= 0 || removed < limit)) {
      removed++;
      if (e.type === 2002) applyDot(target, 0, 0); // xoá mirror DoT → neutralize engine dot
      continue;
    }
    keep.push(e);
  }
  r.effects = keep;
}

// --- 9. ApplyAction — switch theo bảng mục 3 ---

function applyAction(provider: Unit, target: Unit, a: ResolvedAction, ctx: SkillCtx, kind: BattleLogEntry["kind"], reviveDelay = 0, depth = 0): void {
  // gate: target miễn nhiễm type này (1004) / bị khoá type này (2016)
  for (const e of rt(target).effects) {
    if (e.lockType === a.type && (e.charges ?? 99) > 0) {
      if (e.type === 1004) e.charges = (e.charges ?? 1) - 1;
      return;
    }
  }
  // 110 ReBehavior: gate CC xử lý ở executeGroup (re-fire là cấp group)
  if (!roll(ctx.rng, a.prob)) return;

  switch (a.type) {
    case 101:
      // v1 ≠ 1 = nguồn damage khác ATK (8/12/7) — v1 vẫn dùng ATK nhưng ghi nhận
      if (a.v1 !== 1) seeUnhandled(provider, "v1", a.v1);
      dealDamage(provider, target, a, ctx, kind);
      break;
    case 102: doHeal(provider, target, a, ctx); break;
    case 103: { // Revive — chờ theo delay (select_value1 của target row, đơn vị round)
      if (target.hp > 0) break;
      const deathRound = rt(target).deathRound;
      if (deathRound > 0 && ctx.round < deathRound + reviveDelay) break;
      target.hp = Math.floor(a.v1 * target.maxHp);
      target.currentAnger = Math.min(target.maximumAnger, Math.floor(a.v2 * target.maximumAnger));
      rt(target).deathRound = 0;
      pushLog(ctx, provider, "join", target, target.hp, "healed", "revive");
      break;
    }
    case 104: clearEffects(target, "buff", a.v1 > 0 ? a.v1 : 0); break;
    case 105: clearEffects(target, "debuff", a.v1 > 0 ? a.v1 : 0); break;
    case 106: clearEffects(target, "cc", a.v1 > 0 ? a.v1 : 0); break;
    case 107: addEnergy(target, a.v1); break;
    case 108: { // EnergySub: v2 > v1 = khoảng random [v1, v2] (Ripper "reduce 0~30 energy")
      const amount = a.v2 > a.v1 ? Math.floor(a.v1 + ctx.rng() * (a.v2 - a.v1)) : a.v1;
      addEnergy(target, -amount);
      break;
    }
    case 110: break; // re-fire xử lý ở executeGroup
    case 111: // InstantKill
      if (rt(target).survive1hp) { rt(target).survive1hp = false; target.hp = 1; break; }
      target.hp = 0;
      noteDeath(target, ctx.round);
      break;
    case 112: addEnergy(target, a.v1); break; // AngerAdd ~ energy meter hero
    case 113: addEnergy(target, -a.v1); break;
    case 118: rt(target).reviveLock = true; break; // F8: flag chưa có chỗ đọc — 103 chưa bị chặn
    case 119: { // xoá effect theo type
      const r = rt(target);
      r.effects = r.effects.filter((e) => e.type !== a.v1);
      if (a.v1 === 2002) applyDot(target, 0, 0); // neutralize DoT engine-side
      break;
    }
    case 120: { // EnergyAbsorb
      const drained = Math.floor((target.isPet ? (target.petEnergy?.current ?? 0) : target.currentAnger) * a.v1);
      addEnergy(target, -drained);
      addEnergy(provider, drained);
      break;
    }
    case 2002: { // DoT — qua handler applyDot có sẵn của turn.ts
      const perTurn = Math.floor(sourceValue(a.v2, provider, target) * a.v3 * (1 + polarityRate(target, 25)));
      applyDot(target, perTurn, a.v1);
      rt(target).effects.push({ type: 2002, cls: "debuff", key: a.key, stat: 0, value: a.v3, flat: false, duration: a.v1, turnsLeft: a.v1 });
      break;
    }
    case 9102: { // xoá effect theo action_key
      const r = rt(target);
      r.effects = r.effects.filter((e) => e.key !== a.v1);
      break;
    }
    case 9103: { // sửa value effect theo key (stat-effect only; DoT engine-side không sửa được)
      const e = rt(target).effects.find((x) => x.key === a.v1 && !x.flat);
      if (e) e.value = Math.max(0, e.value + a.v2);
      break;
    }
    case 9104: case 9105: case 9106: case 9107: { // gia hạn duration effect
      const cls: (EffectClass | null)[] = [null, null, "buff", "debuff", "cc"];
      const want = cls[a.type - 9103] ?? null;
      for (const e of rt(target).effects) {
        if (want && e.cls !== want) continue;
        if (a.type === 9104 && a.key > 0 && e.key !== a.key) continue;
        if (a.v3 === 2 && e.duration === 0) continue; // filter: chỉ effect có duration
        if (e.turnsLeft === 0) continue; // battle-long không đổi
        let next = Math.min(99, e.turnsLeft + a.v1);
        if (a.v2 > 0 && a.v2 < 99) next = Math.min(next, a.v2); // limitTurn trần
        e.turnsLeft = next;
      }
      break;
    }
    case 9202: rt(target).survive1hp = true; break;
    case 9203: { // trừ HP theo % stat
      const dmg = Math.floor(getStat(target, a.v1) * a.v2);
      target.hp = Math.max(0, target.hp - dmg);
      if (target.hp <= 0) noteDeath(target, ctx.round);
      pushLog(ctx, provider, "effect", target, dmg, "damage", "healthDecrease");
      ctx.onHit?.({ actor: provider.mst, target: target.mst, damage: dmg, crit: false, kind: "effect" });
      break;
    }
    case 9204: rt(target).effects.push({ type: 9204, cls: "buff", key: 0, stat: 9204, value: a.v1, flat: false, duration: 0, turnsLeft: 0 }); break;
    case 1000: case 2000: { // Bundle — bắn group tham chiếu tại v2 (guard depth chống cycle)
      const repo = getRepo();
      if (depth < 2 && a.v2 > 0 && repo.actionsByGroup.has(a.v2)) {
        const sub = resolveGroup(repo, a.v2, 99);
        for (const sa of sub) applyAction(provider, target, sa, ctx, kind, reviveDelay, depth + 1);
      }
      break;
    }
    case 10301: break; // trần heal/shield — v1 không cap
    case 9001: case 9002: case 9003: case 9205: case 9206: case 9207: break; // marking/counter — v1 no-op
    case 10001: case 10002: case 10003: case 10005: break; // flag cấu hình effect — v1 no-op
    case 4002: case 4004: case 1002: case 1003: case 1004: case 1001: case 2001: case 2003: case 2004: case 2016: case 3001: case 3003: case 1006:
      addEffectFromAction(provider, target, a, ctx);
      break;
    default:
      seeUnhandled(provider, "type", a.type);
      break;
  }
}

// --- 10. Group execution + trigger ---

function gateOk(row: ResolvedSkillRow, ctx: SkillCtx, actor: Unit): boolean {
  if ((row.timing === 0 || row.timing === 8) && ctx.round > 1) return false; // passive/aura — đầu battle
  if (row.onceBattle && row.timing === 3 && ctx.round > 1) return false;
  // revive có delay (select_value1 round): row chỉ mở khi tới hạn — tránh đốt limit battle
  if (row.hasRevive && row.selValue1 > 0) {
    const dr = rt(actor).deathRound;
    if (dr > 0 && ctx.round < dr + row.selValue1) return false;
  }
  // trigger_target/count/compare (mục 4): đếm unit khớp target, so ngưỡng theo compare.
  // Trigger marking-based (select 1/2/3/5) chưa đánh giá được → fail-open (resolveTargets đã flag select)
  for (const t of row.triggers) {
    const tr = resolveTargets(actor, t.targetId, ctx);
    if (tr.selType === 1 || tr.selType === 2 || tr.selType === 3 || tr.selType === 5) continue;
    const matches = tr.units.length;
    if (t.compare === 2 ? matches > t.count : matches < t.count) return false;
  }
  const g = row.roundGate;
  if (!g) return true;
  if (g.type === 2) return ctx.round >= g.v1 && (ctx.round - g.v1) % Math.max(1, g.v2) === 0;
  if (g.type === 3) return ctx.round >= g.v1;
  if (g.type === 4) return ctx.round <= g.v1;
  return true;
}

function limitOk(actor: Unit, row: ResolvedSkillRow, ctx: SkillCtx): boolean {
  const r = rt(actor);
  const check = (limit: number, scope: string): boolean => {
    if (limit < 1) return true;
    const key = `${row.number}:${scope}`;
    return (r.counters.get(key) ?? 0) < limit;
  };
  if (!check(row.limitBattle, "battle")) return false;
  if (!check(row.limitRound, "round")) return false;
  if (!check(row.limitTurn, "turn")) return false;
  const bump = (limit: number, scope: string): void => {
    if (limit < 1) return;
    const key = `${row.number}:${scope}`;
    r.counters.set(key, (r.counters.get(key) ?? 0) + 1);
  };
  bump(row.limitBattle, "battle");
  bump(row.limitRound, "round");
  bump(row.limitTurn, "turn");
  return true;
}

// 10201/10202 (mục 3 doc): sửa GIÁ TRỊ hệ số của action sibling trong cùng list.
// 10201: v1 = delta tĩnh, v2 = cap giá trị sau cộng (503019: heal 0.4+0.25 → clamp 0.55, v1=23 nguyên vẹn)
// 10202: v2 = mst_target_id đếm stack, v3 = trần stack; sibling 107 cộng v1 (points), 101/102 cộng v2 (hệ số)
export function applyValueChanges(provider: Unit, actions: ResolvedAction[], ctx: SkillCtx): ResolvedAction[] {
  const list = actions.map((a) => ({ ...a }));
  const isChange = (a: ResolvedAction): boolean => a.type >= 10201 && a.type <= 10206;
  for (const mod of list) {
    if (!isChange(mod)) continue;
    if (mod.type !== 10201 && mod.type !== 10202) { // 10203-10206 chưa decode
      seeUnhandled(provider, "type", mod.type);
      continue;
    }
    let stacks = 1;
    if (mod.type === 10202) {
      const matched = resolveTargets(provider, mod.v2, ctx).units.length;
      stacks = mod.v3 > 0 ? Math.min(matched, mod.v3) : matched;
    }
    const victim = list.find((x) => x !== mod && !isChange(x));
    if (!victim) { // không có sibling để sửa — không fallback, ghi nhận
      seeUnhandled(provider, "changesibling", mod.srcGroup);
      continue;
    }
    const field = victim.type === 107 ? "v1" : "v2";
    let v = victim[field] + mod.v1 * stacks;
    if (mod.type === 10201 && mod.v2 > 0) v = Math.max(-mod.v2, Math.min(mod.v2, v));
    victim[field] = v;
  }
  return list.filter((a) => !isChange(a));
}

// export cho test regression (F7) — không dùng trực tiếp trong sim
export function executeGroup(
  provider: Unit, actions: ResolvedAction[], targets: Unit[], ctx: SkillCtx,
  kind: BattleLogEntry["kind"], reviveDelay = 0, depth = 0,
): void {
  provider.lastHitTargets = []; // track mục tiêu trúng đòn của lần chạy gần nhất (team 5/6/7)
  const list = applyValueChanges(provider, actions, ctx);
  let rerun = false;
  for (const a of list) {
    if (a.type === 110) { // ReBehavior: prob = tỉ lệ bắn lại group; bị chặn khi đang CC (disasm 3001-3004)
      if (!isControlled(provider) && roll(ctx.rng, a.prob)) rerun = depth < 1;
      continue;
    }
    if (!roll(ctx.rng, a.prob)) continue;
    for (const t of targets) applyAction(provider, t, a, ctx, kind, reviveDelay);
  }
  if (rerun) executeGroup(provider, actions, targets, ctx, kind, reviveDelay, depth + 1);
}

export function runSkillTiming(actor: Unit, timing: number, ctx: SkillCtx): void {
  const script = getHeroScript(actor.mst, actor.skillLevel);
  if (!script) return;
  const kind: BattleLogEntry["kind"] = timing === 1 ? "normal" : timing === 2 ? "active" : "effect";
  for (const row of script.rows) {
    if (row.timing !== timing) continue;
    if (!gateOk(row, ctx, actor)) continue;
    if (!limitOk(actor, row, ctx)) continue;
    if (row.rowProb < 1 && !roll(ctx.rng, row.rowProb)) continue;
    const t1 = resolveTargets(actor, row.targetId, ctx);
    // team 5/6/7 rỗng = chưa có ghi nhận target tracking — không fallback im lặng
    if (row.actions.length > 0 && [5, 6, 7].includes(t1.teamType) && t1.units.length === 0) {
      seeUnhandled(actor, "timing-target", t1.teamType);
    }
    if (row.actions.length > 0) executeGroup(actor, row.actions, t1.units, ctx, kind, row.selValue1);
    if (row.actions2.length > 0) {
      const t2 = resolveTargets(actor, row.targetId2, ctx);
      if ([5, 6, 7].includes(t2.teamType) && t2.units.length === 0) {
        seeUnhandled(actor, "timing-target", t2.teamType);
      }
      executeGroup(actor, row.actions2, t2.units, ctx, kind, row.selValue1b);
    }
  }
}

export function hasTimingRow(mst: number, timing: number, level?: number): boolean {
  const script = getHeroScript(mst, level);
  return !!script && script.rows.some((r) => r.timing === timing);
}

// phát 1 timing cho cả team (dùng cho 0/3/5/6/7 từ sim)
export function runTeamTiming(team: Unit[], foes: Unit[], timing: number, ctx: SkillCtx, opts?: { includeDead?: boolean; deadThisRound?: Set<Unit> }): void {
  for (const u of team) {
    if (u.hp <= 0 && !opts?.includeDead) continue;
    if (timing === 6 && opts?.deadThisRound) {
      const ownerDeadNow = opts.deadThisRound.has(u);
      const enemyDead = foes.some((f) => opts.deadThisRound!.has(f));
      const wantsRevive = u.hp <= 0 && !!getHeroScript(u.mst, u.skillLevel)?.rows.some((r) => r.timing === 6 && r.hasRevive);
      if (!ownerDeadNow && !enemyDead && !wantsRevive) continue;
    }
    runSkillTiming(u, timing, ctx);
  }
}

// --- 11. Phase helpers cho sim ---

// đầu round: timing 0/8 (passive + aura) + timing 3 (RoundStart, gate theo trigger_round) + sync speed
export function roundStartPhase(t0: Unit[], t1: Unit[], ctx: SkillCtx): void {
  runTeamTiming(t0, t1, 0, ctx);
  runTeamTiming(t1, t0, 0, ctx);
  runTeamTiming(t0, t1, 8, ctx);
  runTeamTiming(t1, t0, 8, ctx);
  runTeamTiming(t0, t1, 3, ctx);
  runTeamTiming(t1, t0, 3, ctx);
  for (const u of [...t0, ...t1]) syncSpeed(u);
  // reset limit theo round
  for (const u of [...t0, ...t1]) {
    for (const k of [...rt(u).counters.keys()]) if (k.endsWith(":round")) rt(u).counters.delete(k);
  }
}

// speed effect (EStat 4) — tính từ baseSpeed lưu sẵn, tránh cộng dồn lên trường đã ghi đè
function syncSpeed(u: Unit): void {
  const r = rt(u);
  if (r.baseSpeed === null) r.baseSpeed = u.speed;
  let rate = 0, flat = 0;
  for (const e of r.effects) {
    const es = RATE_FOLD[e.stat] ?? e.stat;
    if (es !== EStat.Speed) continue;
    const s = e.cls === "buff" ? e.value : -e.value;
    if (e.flat) flat += s;
    else rate += s;
  }
  u.speed = Math.max(1, Math.floor((r.baseSpeed + flat) * (1 + rate)));
}

// cuối round: note death (DoT tick trong playTurn không tự ghi) → timing 5 → HoT + expire → timing 6 → 7
export function endRoundPhase(t0: Unit[], t1: Unit[], ctx: SkillCtx, prevAlive: Set<Unit>): void {
  for (const u of [...t0, ...t1]) {
    if (u.hp <= 0) noteDeath(u, ctx.round);
  }
  runTeamTiming(t0, t1, 5, ctx);
  runTeamTiming(t1, t0, 5, ctx);

  const all = [...t0, ...t1];
  for (const u of all) {
    const r = rt(u);
    const keep: Effect[] = [];
    for (const e of r.effects) {
      if (e.cls === "hot" && e.healPerTurn && u.hp > 0) {
        const healed = Math.min(Math.floor(e.healPerTurn), u.maxHp - u.hp);
        if (healed > 0) {
          u.hp += healed;
          pushLog(ctx, u, "heal", u, healed, "healed", "hot");
        }
      }
      if (e.turnsLeft > 0) {
        e.turnsLeft--;
        if (e.turnsLeft <= 0) continue;
      }
      keep.push(e);
    }
    r.effects = keep;
  }

  const deadThisRound = new Set<Unit>(all.filter((u) => u.hp <= 0 && prevAlive.has(u)));
  // revive delay tới hạn cũng mở phase timing 6 (dead unit có row 103)
  const pendingRevive = all.some((u) => u.hp <= 0 && !!getHeroScript(u.mst, u.skillLevel)?.rows.some((r) => r.timing === 6 && r.hasRevive));
  if (deadThisRound.size > 0 || pendingRevive) {
    runTeamTiming(t0, t1, 6, ctx, { includeDead: true, deadThisRound });
    runTeamTiming(t1, t0, 6, ctx, { includeDead: true, deadThisRound });
  }

  runTeamTiming(t0, t1, 7, ctx);
  runTeamTiming(t1, t0, 7, ctx);
}
