// data.ts — nạp characters.json + hero_meta.json thành danh sách hero cho picker.
// tribe hiển thị (faction 6 hệ) đi qua hero_meta._tribe_legend, KHÔNG dùng tribe_type trực tiếp.
// attr (character_attr) là tribe battle cho engine — theo heroFromData trong engine.test.ts.

import charactersJson from "../../data/json/characters.json";
import heroMetaJson from "../../data/json/hero_meta.json";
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
  tribe_csv?: number | "";
  tribe_fan?: string | null;
}

const CHARS = charactersJson as unknown as Record<string, CharRow>;
const META = heroMetaJson as unknown as { _tribe_legend: Record<string, string> } & Record<string, MetaRow>;

const num = (v: number | "" | undefined | null, dflt = 0): number =>
  v === "" || v === undefined || v === null ? dflt : Number(v);

export interface HeroInfo {
  mst: number;
  name: string;
  npc: boolean;        // name rỗng → label "NPC/monster"
  csvDigit: string;    // "1".."100000" hoặc "" (không thuộc 6 hệ legend)
  tribe: string;       // tên hệ từ legend ("darkness"...) hoặc ""
  tribeFan: string;    // tribe_fan từ fan repo (ưu tiên hiển thị) hoặc ""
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

export const TRIBE_DIGITS = ["1", "10", "100", "1000", "10000", "100000"] as const;

export function tribeLabel(digit: string): string {
  if (!digit) return "";
  return META._tribe_legend[digit] ?? `Tribe ${digit}`;
}

export function tribeColor(digit: string): string {
  switch (digit) {
    case "1": return "#a78bfa";      // darkness
    case "10": return "#fde68a";     // light
    case "100": return "#2dd4bf";    // undead
    case "1000": return "#86efac";   // elf
    case "10000": return "#fb923c";  // horde
    case "100000": return "#93c5fd"; // human
    default: return "#64748b";
  }
}

function buildHero(mstKey: string): HeroInfo {
  const c = CHARS[mstKey];
  const meta = META[mstKey] ?? {};
  const name = meta.name ?? "";
  // name rỗng hoặc vẫn là local_id (Char_80xxxx…) → NPC/monster
  const npc = !name || /^Char_\d+$/.test(name);
  const csvDigit = meta.tribe_csv != null && meta.tribe_csv !== "" ? String(meta.tribe_csv) : "";
  return {
    mst: Number(mstKey),
    name,
    npc,
    csvDigit,
    tribe: tribeLabel(csvDigit),
    tribeFan: meta.tribe_fan ?? "",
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
