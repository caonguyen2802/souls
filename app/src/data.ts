// data.ts — nạp characters.json + hero_meta.json thành danh sách hero cho engine,
// kèm catalog chiefchief (heroes_catalog.json: chỉ hero epic match được qua tên English)
// và pets_catalog.json cho pet slot.
// attr (character_attr) là tribe battle cho engine — theo heroFromData trong engine.test.ts.

import charactersJson from "../../data/json/characters.json";
import heroMetaJson from "../../data/json/hero_meta.json";
import catalogJson from "./heroes_catalog.json";
import petsJson from "./pets_catalog.json";
import type { Tribe } from "../../engine/types";

interface CharRow {
  mst_character_id: number;
  character_attr: number | "";
  stat_atk: number;
  stat_def: number;
  stat_hp: number;
  stat_spd: number;
  stat_cri_rate: number | "";
  stat_cri_power: number | "";
  stat_def_pierce_rate: number | "";
  stat_cri_def_rate: number | "";
  character_energy_activeskill: number | "";
}

interface MetaRow {
  name?: string;
}

const CHARS = charactersJson as unknown as Record<string, CharRow>;
const META = heroMetaJson as unknown as { _tribe_legend: Record<string, string> } & Record<string, MetaRow>;

const num = (v: number | "" | undefined | null, dflt = 0): number =>
  v === "" || v === undefined || v === null ? dflt : Number(v);

export type Race = "darkness" | "light" | "undead" | "elf" | "horde" | "human";

export interface CatalogEntry {
  fan_id: string;
  name: string;
  rarity: string;
  race: Race;
  role: string;
}

export interface PetInfo {
  id: string;
  name: string;
}

export const catalogByMst: Map<number, CatalogEntry> = new Map(
  Object.entries(catalogJson as Record<string, CatalogEntry>).map(([k, v]) => [Number(k), v]),
);

export const PETS: PetInfo[] = petsJson as PetInfo[];

export const RACES: Race[] = ["darkness", "light", "undead", "elf", "horde", "human"];

export function raceLabel(race: Race): string {
  return race.charAt(0).toUpperCase() + race.slice(1);
}

export function raceColor(race: Race): string {
  switch (race) {
    case "darkness": return "#a78bfa";
    case "light": return "#fde68a";
    case "undead": return "#2dd4bf";
    case "elf": return "#86efac";
    case "horde": return "#fb923c";
    case "human": return "#93c5fd";
  }
}

export function heroPortraitUrl(e: CatalogEntry): string {
  return `${import.meta.env.BASE_URL}heroes/${e.race}/${e.fan_id}/formation.png`;
}

export function petPortraitUrl(p: PetInfo): string {
  return `${import.meta.env.BASE_URL}pets/${p.id}/formation.png`;
}

export interface HeroInfo {
  mst: number;
  name: string;
  attr: Tribe;         // tribe battle cho engine (counter hệ)
  atk: number;
  def: number;
  hp: number;
  spd: number;
  critRate: number;
  critDmg: number;
  pen: number;
  critDef: number;
  maxAnger: number;
}

function buildHero(mstKey: string): HeroInfo {
  const c = CHARS[mstKey];
  const meta = META[mstKey] ?? {};
  return {
    mst: Number(mstKey),
    name: meta.name ?? "",
    attr: (c.character_attr || 1) as Tribe,
    atk: num(c.stat_atk),
    def: num(c.stat_def),
    hp: num(c.stat_hp),
    spd: num(c.stat_spd),
    critRate: num(c.stat_cri_rate, 0.1),
    critDmg: 1 + num(c.stat_cri_power),
    pen: num(c.stat_def_pierce_rate),
    critDef: num(c.stat_cri_def_rate),
    maxAnger: num(c.character_energy_activeskill, 100),
  };
}

export const HEROES: HeroInfo[] = Object.keys(CHARS)
  .sort((a, b) => Number(a) - Number(b))
  .map(buildHero);

export const heroByMst: Map<number, HeroInfo> = new Map(HEROES.map((h) => [h.mst, h]));
