// pet.ts — pet unit + energy model riêng (battle-logic.md §9)
// Pet = unit trong HeroList, energy riêng: default start → atkAdd/hitAdd gain → active threshold

import { Unit } from "./types";

// tạo Unit pet từ InfoPet runtime data (dylib dump)
export function makePetUnit(p: {
  mst: number;            // InfoPet._index @0xA0
  attribute: number;      // @0xD8
  level: number;          // @0xAC
  grade: number;          // @0xA4
  atk: number;            // GetBaseStat pipeline (base + addStats)
  def: number;
  hp: number;
  speed: number;
  energyActive: number;   // @0xF0
  energyDefault: number;  // @0xF4
  energyAtkAdd: number;   // @0xF8
  energyHitAdd: number;   // @0xFC
  pos: number;            // runtime log pos=1001
}): Unit {
  return {
    mst: p.mst,
    kind: "pet",
    tribe: (p.attribute || 1) as Unit["tribe"],
    pos: p.pos,
    level: p.level,
    grade: p.grade,
    atk: p.atk,
    def: p.def,
    hp: p.hp,
    speed: p.speed,
    critRate: 0.1,
    critDmg: 1.0,
    penetration: 0,
    critDef: 0,
    maxHp: p.hp,
    currentAnger: 0,
    maximumAnger: 0,
    isPet: true,
    petEnergy: {
      active: p.energyActive,
      current: p.energyDefault,
      atkAdd: p.energyAtkAdd,
      hitAdd: p.energyHitAdd,
    },
  };
}

// pet action decision: energy đủ → skill, ngược lại normal attack
export function petWantsSkill(pet: Unit): boolean {
  const e = pet.petEnergy;
  return !!e && e.current >= e.active;
}

export function petEnergyOnAttack(pet: Unit): void {
  const e = pet.petEnergy;
  if (e) e.current += e.atkAdd;
}

export function petEnergyOnHit(pet: Unit): void {
  const e = pet.petEnergy;
  if (e) e.current += e.hitAdd;
}

export function petEnergyConsume(pet: Unit): void {
  const e = pet.petEnergy;
  if (e) e.current = 0;
}
