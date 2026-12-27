// Mirror sanity: mirror comp phải ra ~50% bất kể thứ tự mảng team — bắt bias engine
// (bug 28/12: teamWeight tie-break + array order cho ally 100% khi 2 đội identical).
// Cả case "enemy thiếu front row" phải < 80% (không phải 100% như user từng thấy).
import { describe, it, expect } from "vitest";
import { winRate } from "../sim";
import { getHeroScript } from "../skills";
import type { Unit } from "../types";

function hero(mst: number, pos: number, tribe: number): Unit {
  const script = getHeroScript(mst, 1);
  return {
    mst,
    kind: "hero",
    tribe,
    pos,
    level: 935,
    grade: 20,
    atk: 1169,
    def: 476,
    hp: 5538,
    speed: 71,
    critRate: 0.1,
    critDmg: 1.5,
    penetration: 0,
    critDef: 0,
    maxHp: 5538,
    currentAnger: 0,
    maximumAnger: 100,
    isPet: false,
    skillLevel: 1,
    script: script ?? undefined,
  } as Unit;
}

const MST = [50401, 50402, 50403, 50404, 50405]; // undead deck thật

function team(posStart = 1): Unit[] {
  return MST.map((m, i) => hero(m, i + posStart, 100));
}

describe("mirror sanity", () => {
  it("đúng pos mirror → ~50% (45-55)", () => {
    const t = team();
    const { wr } = winRate({ team0: t, team1: team(), seed: 12345 }, 2000);
    console.log("mirror same-pos wr =", (wr * 100).toFixed(1) + "%");
    expect(wr).toBeGreaterThan(0.45);
    expect(wr).toBeLessThan(0.55);
  });

  it("array order enemy kiểu app + comp lệch (không symmetric) → KHÔNG 100% (0.3-0.85)", () => {
    // không phải mirror: mst xáo trộn trên pos 4-8 → không có đáp án ~50%; chỉ assert
    // không còn bias tuyệt đối (trước fix: 100.0%)
    const t0 = team();
    const t1 = [50404, 50405, 50401, 50402, 50403].map((m, i) => hero(m, i + 4, 100));
    const { wr } = winRate({ team0: t0, team1: t1, seed: 12345 }, 1000);
    console.log("app-order skewed comp wr =", (wr * 100).toFixed(1) + "%");
    expect(wr).toBeGreaterThan(0.3);
    expect(wr).toBeLessThan(0.85);
  });

  it("enemy thiếu front row (pos 1-3 trống) → ally mạnh nhưng KHÔNG 100% (< 0.85)", () => {
    const t0 = team();
    const t1 = team(4); // pos 4-8
    const { wr } = winRate({ team0: t0, team1: t1, seed: 12345 }, 1000);
    console.log("enemy no-front wr =", (wr * 100).toFixed(1) + "%");
    expect(wr).toBeGreaterThan(0.5);
    expect(wr).toBeLessThan(0.85);
  });
});
