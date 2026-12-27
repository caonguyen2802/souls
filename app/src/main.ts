// main.ts — 2 panel đội 5 slot hex + sim Monte Carlo qua engine (winRate).
// Unit dựng đúng pattern heroFromData (engine.test.ts): tribe = character_attr,
// skillLevel = level input (engine tự resolve script qua getHeroScript).

import { Unit } from "../../engine/types";
import { winRate } from "../../engine/sim";
import { getHeroScript } from "../../engine/skills";
import { heroByMst, tribeColor, type HeroInfo } from "./data";
import { openPicker } from "./picker";
import "./style.css";

interface SlotState {
  mst: number | null;
  level: number; // skillLevel cho script (mặc định 1)
  atk: number;
  def: number;
  hp: number;
  spd: number;
}

function emptySlot(): SlotState {
  return { mst: null, level: 1, atk: 0, def: 0, hp: 0, spd: 0 };
}

const slots: [SlotState[], SlotState[]] = [
  Array.from({ length: 5 }, emptySlot),
  Array.from({ length: 5 }, emptySlot),
];

// hàng trên = pos 4,5 (back), hàng dưới = pos 1,2,3 (front) — decode pos≤3 front
const ROW_TOP = [3, 4];
const ROW_BOTTOM = [0, 1, 2];

const panels: [HTMLElement, HTMLElement] = [
  document.getElementById("slots-a") as HTMLElement,
  document.getElementById("slots-b") as HTMLElement,
];
const simBtn = document.getElementById("sim-btn") as HTMLButtonElement;
const simCount = document.getElementById("sim-count") as HTMLSelectElement;
const resultEl = document.getElementById("result") as HTMLDivElement;
const errEl = document.getElementById("sim-error") as HTMLParagraphElement;

// --- dựng Unit cho engine (pattern heroFromData, stats override từ input) ---

function buildUnit(s: SlotState, h: HeroInfo, pos: number): Unit {
  return {
    mst: h.mst,
    kind: "hero",
    heroId: undefined,
    tribe: h.attr,
    pos,
    level: 935,
    grade: 20,
    atk: s.atk,
    def: s.def,
    hp: s.hp,
    speed: s.spd,
    critRate: h.critRate,
    critDmg: h.critDmg,
    penetration: h.pen,
    critDef: h.critDef,
    maxHp: s.hp,
    currentAnger: 0,
    maximumAnger: h.maxAnger,
    isPet: false,
    skillLevel: s.level,
  };
}

function buildTeam(list: SlotState[]): Unit[] {
  const out: Unit[] = [];
  list.forEach((s, i) => {
    const h = s.mst != null ? heroByMst.get(s.mst) : undefined;
    if (h) out.push(buildUnit(s, h, i + 1));
  });
  return out;
}

// --- render slot ---

function statInput(label: string, value: number, onCommit: (v: number) => void): HTMLLabelElement {
  const wrap = document.createElement("label");
  wrap.className = "stat";
  const span = document.createElement("span");
  span.textContent = label;
  const input = document.createElement("input");
  input.type = "number";
  input.value = String(value);
  input.min = label === "Lv" ? "1" : "0";
  input.max = "99999999";
  input.addEventListener("change", () => {
    const v = Math.max(0, Math.floor(Number(input.value) || 0));
    input.value = String(label === "Lv" ? Math.max(1, v) : v);
    onCommit(label === "Lv" ? Math.max(1, v) : v);
  });
  wrap.append(span, input);
  return wrap;
}

function renderSlot(team: 0 | 1, idx: number): HTMLElement {
  const s = slots[team][idx];
  const el = document.createElement("div");
  el.className = "slot" + (s.mst != null ? " filled" : "");

  if (s.mst == null) {
    el.classList.add("empty");
    const hex = document.createElement("button");
    hex.type = "button";
    hex.className = "hex";
    hex.style.setProperty("--tc", "var(--line)");
    const hexIn = document.createElement("span");
    hexIn.className = "hex-in";
    hexIn.innerHTML = "<span class='hex-plus'>+</span>";
    hex.append(hexIn);
    hex.addEventListener("click", () => {
      openPicker(team, idx, (h) => assignHero(team, idx, h));
    });
    const posTag = document.createElement("span");
    posTag.className = "pos-tag";
    posTag.textContent = `pos ${idx + 1}`;
    el.append(hex, posTag);
    return el;
  }

  const h = heroByMst.get(s.mst)!;
  const hasScript = getHeroScript(h.mst, 1) !== null;
  const tc = tribeColor(h.csvDigit);

  const hex = document.createElement("div");
  hex.className = "hex";
  hex.style.setProperty("--tc", tc);
  const hexIn = document.createElement("span");
  hexIn.className = "hex-in";
  hexIn.textContent = h.name.slice(0, 3).toUpperCase();
  hex.append(hexIn);

  const meta = document.createElement("div");
  meta.className = "slot-meta";
  const name = document.createElement("span");
  name.className = "hero-name";
  name.textContent = h.npc ? `#${h.mst} (NPC/monster)` : h.name;
  const badge = document.createElement("span");
  badge.className = "tribe-badge";
  badge.textContent = h.tribeFan || h.tribe || "—";
  badge.style.setProperty("--tc", tc);
  meta.append(name, badge);
  if (!hasScript) {
    const fb = document.createElement("span");
    fb.className = "fallback-badge";
    fb.title = "Không có skill script — engine dùng fallback fan-data";
    fb.textContent = "fallback";
    meta.append(fb);
  }

  const stats = document.createElement("div");
  stats.className = "slot-stats";
  stats.append(
    statInput("Lv", s.level, (v) => { s.level = v; }),
    statInput("ATK", s.atk, (v) => { s.atk = v; }),
    statInput("DEF", s.def, (v) => { s.def = v; }),
    statInput("HP", s.hp, (v) => { s.hp = v; }),
    statInput("SPD", s.spd, (v) => { s.spd = v; }),
  );

  const clear = document.createElement("button");
  clear.type = "button";
  clear.className = "slot-clear";
  clear.title = "Xóa ô";
  clear.textContent = "✕";
  clear.addEventListener("click", () => {
    slots[team][idx] = emptySlot();
    renderAll();
  });

  el.addEventListener("click", (e) => {
    if ((e.target as HTMLElement).closest(".slot-clear, input")) return;
    openPicker(team, idx, (nh) => assignHero(team, idx, nh));
  });

  el.append(hex, meta, stats, clear);
  return el;
}

function renderRow(team: 0 | 1, host: HTMLElement, idxs: number[]): void {
  const row = document.createElement("div");
  row.className = "slot-row";
  for (const i of idxs) row.append(renderSlot(team, i));
  host.append(row);
}

function renderAll(): void {
  for (const team of [0, 1] as const) {
    panels[team].replaceChildren();
    renderRow(team, panels[team], ROW_TOP);
    renderRow(team, panels[team], ROW_BOTTOM);
  }
}

function assignHero(team: 0 | 1, idx: number, h: HeroInfo): void {
  const s = slots[team][idx];
  s.mst = h.mst;
  s.atk = h.atk;
  s.def = h.def;
  s.hp = h.hp;
  s.spd = h.spd;
  renderAll();
}

// --- sim ---

function flashError(msg: string): void {
  errEl.textContent = msg;
  errEl.classList.remove("hidden");
}

function renderResult(wr: number, wins: number, n: number): void {
  errEl.classList.add("hidden");
  resultEl.replaceChildren();
  resultEl.classList.remove("hidden");

  const pct = (wr * 100).toFixed(1);
  const big = document.createElement("div");
  big.className = "wr-big";
  big.textContent = `${pct}%`;
  const label = document.createElement("div");
  label.className = "wr-label";
  label.textContent = "tỉ lệ thắng Đội A";
  const bar = document.createElement("div");
  bar.className = "wr-bar";
  const a = document.createElement("div");
  a.className = "wr-a";
  a.style.width = `${pct}%`;
  const b = document.createElement("div");
  b.className = "wr-b";
  b.style.width = `${(100 - Number(pct)).toFixed(1)}%`;
  bar.append(a, b);
  const nums = document.createElement("div");
  nums.className = "wr-nums";
  nums.textContent = `Đội A thắng ${wins} · Đội B thắng ${n - wins} (tổng ${n})`;
  resultEl.append(big, label, bar, nums);
}

function runSim(): void {
  const t0 = buildTeam(slots[0]);
  const t1 = buildTeam(slots[1]);
  if (t0.length === 0 || t1.length === 0) {
    flashError("Cần ít nhất 1 hero ở mỗi đội trước khi SIM.");
    return;
  }
  const n = Number(simCount.value);
  simBtn.disabled = true;
  const old = simBtn.textContent;
  simBtn.textContent = "Đang mô phỏng...";
  errEl.classList.add("hidden");
  // nhường frame cho browser cập nhật label trước khi chạy sync
  setTimeout(() => {
    try {
      const seed = Date.now() & 0x7fffffff;
      const { wr, wins } = winRate({ team0: t0, team1: t1, seed }, n);
      renderResult(wr, wins, n);
    } catch (e) {
      flashError(`Sim lỗi: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      simBtn.disabled = false;
      simBtn.textContent = old;
    }
  }, 30);
}

simBtn.addEventListener("click", runSim);
simCount.addEventListener("change", () => {
  simBtn.textContent = `SIM ${simCount.value} trận`;
});

renderAll();
