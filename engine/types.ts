// types.ts — model units/scripts theo dump.cs 4.6.x (research/battle-logic.md)
// Mọi offset/đơn vị dẫn chứng trong battle-logic.md — không đoán khi sửa.

// EStat index (dump.cs; Speed base = 4 theo ResortingList GetStat(4))
export enum EStat {
  Attack = 1,
  Defend = 2,
  Health = 3,
  Speed = 4,
  CriticalPer = 5,
  CriticalDmg = 6,
  Precision = 10,
  Penetration = 11,
  Recovery = 12,
  BloodSucking = 13,
  AttackRate = 51,
  DefendRate = 52,
  HealthRate = 53,
  SpeedRate = 54,
}

// ETribe index 1..6 (bitflag game: Tribe1=32..Tribe6=1)
export type Tribe = 1 | 2 | 3 | 4 | 5 | 6;

export type Role = "tanker" | "dealer" | "supporter" | "healer";

// 1 unit battle (hero hoặc pet) — tương đương BattleLogHero side data
export interface Unit {
  mst: number;            // mst_character_id (pet: InfoPet._index)
  heroId?: string;        // mapping fan data (jack...)
  kind: "hero" | "pet";
  tribe: Tribe;           // Character.character_attr / InfoPet._attribute
  pos: number;            // PositionIndexNo (pet có thể đặc biệt)
  level: number;
  grade: number;
  // base stats SAU gear/engraving/talent/mastery/excl (stat pipeline điền)
  atk: number;
  def: number;
  hp: number;
  speed: number;
  critRate: number;       // 0..1
  critDmg: number;        // multiplier extra (1.0 base)
  penetration: number;    // 0..1
  critDef: number;        // resist crit dmg
  // battle runtime state (BattleLogHero tương đương)
  maxHp: number;          // _maximumHealth
  currentAnger: number;   // _currentAnger @0x44 (hero)
  maximumAnger: number;   // @0xAC
  isPet: boolean;
  // pet energy riêng (InfoPet @0xF0-F4)
  petEnergy?: { active: number; current: number; atkAdd: number; hitAdd: number };
  // skill script thật (dump InfoHero.ListNewSkill / pet DataKey) — null = chưa có data
  skills?: DataNewSkill[];
  // interpreter skills.ts: mốc level delta skill + flag coverage khi gặp type chưa hỗ trợ
  skillLevel?: number;
  unhandledSeen?: string[];
  // runtime target tracking cho team_type 5/6 (TimingLastTarget/TimingTarget)
  lastHitBy?: Unit;
  lastHitTargets?: Unit[];
  // rate buff/debuff ATK mà damage.ts đọc trực tiếp
  buffAtkRate?: number;
  debuffAtkRate?: number;
}

// --- Script types (DataNewSkill family) — schema dump.cs ---

export interface DataBattleAction {
  index: number;
  number: number;
  level: number;
  action_type: number;
  action_prob: number;         // 0..1
  action_value1: number;
  action_value2: number;
  action_value3: number;
  action_value4: number;
  action_value5: number;
  action_value1_list?: number[];
  action_key: number;
  find_id: number;
  find_no: number;
  bundle_key: number;
  // fields change khi level-up
  change_enable: boolean;
  effect_stack_value: number;
  // getters dùng trong GetDamage2
  attack_action_penetration?: number;
  attack_action_penetration_rate?: number;
  attack_action_ignore_defend?: boolean;
  attack_action_ignore_defend_rate?: number;
  attack_action_cri_ignore_defend?: boolean;
  attack_action_cri_ignore_defend_rate?: number;
  attack_action_distance_min?: number;
  attack_action_distance_max?: number;
  attack_action_distance_logic?: number;
  attack_action_ignore_all?: boolean;
}

export interface DataBattleTarget {
  // find_id/find_no semantics — decode khi có scripts dump
  find_id?: number;
  find_no?: number;
  [k: string]: unknown;
}

export interface DataBattleRound {
  // cấu trúc round trong script — decode khi có dump
  [k: string]: unknown;
}

export interface DataNewSkill {
  id: string;
  changed_round_list?: DataBattleRound[];
  changed_target_list?: DataBattleTarget[];
  changed_action_list?: DataBattleAction[];
  all_round_list?: DataBattleRound[];
  all_target_list?: DataBattleTarget[];
  all_action_list?: DataBattleAction[];
}

// --- Damage calculation state (BattleLogic.CalculationData @0x10) ---
export class CalculationData {
  type = 0;
  formulaType = 0;
  value1 = 0;
  value2 = 0;
  value3 = 0;
  valueLast = 0;
  valueType = 0;
  valueCalcList: number[] = [];
}

// Kết quả 1 trận
export interface BattleResult {
  win: boolean;             // team0 thắng?
  rounds: number;
  log: BattleLogEntry[];    // optional cho debug
}

export interface BattleLogEntry {
  round: number;
  turn: number;
  actor: string;
  kind: "normal" | "active" | "dot" | "heal" | "join" | "effect";
  target: string;
  damage?: number;
  healed?: number;
  note?: string;
}

// 1 đòn hit ra ngoài cho golden calibration (SimInput.onHit)
export interface HitEvent {
  actor: number; // mst
  target: number; // mst
  damage: number;
  crit: boolean;
  kind: "normal" | "active" | "effect";
}
