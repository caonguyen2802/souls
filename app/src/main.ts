// main.ts — formation chiefchief: mỗi team 3 hàng [3,2,3] = 8 hero slot + 1 pet slot
// ở hàng giữa. Ally top→bottom [0,1,2]/[3,4]+pet/[5,6,7], enemy đảo ngược.
// Sim Monte Carlo qua engine (winRate); Unit dựng đúng pattern heroFromData (engine.test.ts).

import { Unit } from "../../engine/types";
import { winRate } from "../../engine/sim";
import { getHeroScript } from "../../engine/skills";
import {
  catalogByMst,
  heroByMst,
  heroPortraitUrl,
  petPortraitUrl,
  raceColor,
  raceLabel,
  type HeroInfo,
  type PetInfo,
} from "./data";
import { onSidebarPick, setMode } from "./picker";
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

// 8 hero slot/team — engine Unit.pos = slotIdx + 1 (1..8). Engine decode pos≤3 = front,
// nên với 8 slot full, front row (pos 1-3) là hàng đầu của ally và hàng cuối của enemy.
const ALLY_ROWS = [
  [0, 1, 2],
  [3, 4],
  [5, 6, 7],
];
const ENEMY_ROWS = [...ALLY_ROWS].reverse();

const HERO_SLOTS = 8;
const DECK_MAX = 5; // 1 deck battle tối đa 5 hero + 1 pet (validate theo game)

const slots: [SlotState[], SlotState[]] = [
  Array.from({ length: HERO_SLOTS }, emptySlot),
  Array.from({ length: HERO_SLOTS }, emptySlot),
];
const pets: [PetInfo | null, PetInfo | null] = [null, null];
const petLevels: [number, number] = [1, 1];

// slot đang được sidebar gán vào (chiefchief style) — mặc định hero đầu của Ally
type Selection = { team: 0 | 1; target: number | "pet" };
let selected: Selection = { team: 0, target: 0 };

function selectSlot(next: Selection): void {
  const changed = selected.team !== next.team || selected.target !== next.target;
  selected = next;
  if (changed) renderAll();
  setMode(next.target === "pet" ? "pet" : "hero");
}

const grids: [HTMLElement, HTMLElement] = [
  document.getElementById("slots-a") as HTMLElement,
  document.getElementById("slots-b") as HTMLElement,
];
const counts: [HTMLElement, HTMLElement] = [
  document.getElementById("count-a") as HTMLElement,
  document.getElementById("count-b") as HTMLElement,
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

function hexFace(imgUrl: string | null, hint: string, label: string): HTMLButtonElement {
  const hex = document.createElement("button");
  hex.type = "button";
  hex.className = "hex";
  hex.setAttribute("aria-label", label);
  const face = document.createElement("span");
  face.className = "slot-face";
  face.setAttribute("aria-hidden", "true");
  if (imgUrl) {
    const img = document.createElement("img");
    img.src = imgUrl;
    img.alt = "";
    img.draggable = false;
    face.append(img);
  } else {
    hex.classList.add("empty");
    const hintEl = document.createElement("span");
    hintEl.className = "slot-hint";
    hintEl.textContent = hint;
    face.append(hintEl);
  }
  hex.append(face);
  return hex;
}

function renderHeroSlot(team: 0 | 1, idx: number): HTMLElement {
  const s = slots[team][idx];
  const isSelected = selected.team === team && selected.target === idx;
  const el = document.createElement("div");
  el.className = "slot"
    + (s.mst != null ? " filled" : "")
    + (isSelected ? " slot-selected" : "");
  const entry = s.mst != null ? catalogByMst.get(s.mst) : undefined;
  const h = s.mst != null ? heroByMst.get(s.mst) : undefined;

  const top = document.createElement("div");
  top.className = "slot-top";

  const selLabel = isSelected ? ", selected" : "";
  const hex = hexFace(
    entry ? heroPortraitUrl(entry) : null,
    "Add hero",
    entry ? `${entry.name}, ${raceLabel(entry.race)} — position ${idx + 1}${selLabel}, tap to change`
      : `Add hero — position ${idx + 1}${selLabel}`,
  );
  hex.setAttribute("aria-pressed", String(isSelected));
  hex.addEventListener("click", () => selectSlot({ team, target: idx }));
  if (entry) {
    hex.classList.add("filled");
    hex.style.setProperty("--tc", raceColor(entry.race));
  }

  const clear = document.createElement("button");
  clear.type = "button";
  clear.className = "slot-clear";
  clear.title = "Remove hero";
  clear.setAttribute("aria-label", `Remove ${entry ? entry.name : "hero"} — position ${idx + 1}`);
  clear.textContent = "✕";
  clear.style.display = entry ? "" : "none";
  clear.addEventListener("click", (e) => {
    e.stopPropagation();
    slots[team][idx] = emptySlot();
    renderAll();
  });

  top.append(hex, clear);

  const posTag = document.createElement("span");
  posTag.className = "pos-tag";
  posTag.textContent = `pos ${idx + 1}`;

  if (!entry || !h) {
    el.append(top, posTag);
    return el;
  }

  const hasScript = getHeroScript(h.mst, 1) !== null;

  const meta = document.createElement("div");
  meta.className = "slot-meta";
  const name = document.createElement("span");
  name.className = "hero-name";
  name.textContent = entry.name;
  const badge = document.createElement("span");
  badge.className = "race-badge";
  badge.textContent = raceLabel(entry.race);
  badge.style.setProperty("--tc", raceColor(entry.race));
  meta.append(name, badge);
  if (!hasScript) {
    const fb = document.createElement("span");
    fb.className = "fallback-badge";
    fb.title = "No skill script — engine uses fan-data fallback";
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

  el.append(top, meta, stats);
  return el;
}

function renderPetSlot(team: 0 | 1): HTMLElement {
  const pet = pets[team];
  const isSelected = selected.team === team && selected.target === "pet";
  const el = document.createElement("div");
  el.className = "slot pet-slot"
    + (pet ? " filled" : "")
    + (isSelected ? " slot-selected" : "");
  const selLabel = isSelected ? ", selected" : "";

  const hex = hexFace(
    pet ? petPortraitUrl(pet) : null,
    "Add pet",
    pet ? `${pet.name}, pet${selLabel} — tap to change` : `Add pet${selLabel}`,
  );
  hex.classList.add("pet-hex");
  if (pet) hex.classList.add("filled");
  hex.setAttribute("aria-pressed", String(isSelected));
  hex.addEventListener("click", () => selectSlot({ team, target: "pet" }));

  const clear = document.createElement("button");
  clear.type = "button";
  clear.className = "slot-clear";
  clear.title = "Remove pet";
  clear.setAttribute("aria-label", `Remove ${pet ? pet.name : "pet"}`);
  clear.textContent = "✕";
  clear.addEventListener("click", (e) => {
    e.stopPropagation();
    pets[team] = null;
    renderAll();
  });
  clear.style.display = pet ? "" : "none";

  const top = document.createElement("div");
  top.className = "slot-top";
  top.append(hex, clear);

  const meta = document.createElement("div");
  meta.className = "slot-meta";
  if (pet) {
    const name = document.createElement("span");
    name.className = "hero-name";
    name.textContent = pet.name;
    const badge = document.createElement("span");
    badge.className = "not-sim-badge";
    badge.title = "Engine does not simulate pets yet";
    badge.textContent = "not in sim";
    meta.append(name, badge);
    // display-only — pet level không vào sim
    meta.append(statInput("Lv", petLevels[team], (v) => { petLevels[team] = v; }));
  }

  el.append(top, meta);
  return el;
}

function renderFormation(team: 0 | 1): void {
  const host = grids[team];
  host.replaceChildren();
  const rows = team === 0 ? ALLY_ROWS : ENEMY_ROWS;
  rows.forEach((idxs, r) => {
    const minPos = Math.min(...idxs) + 1;
    const label = document.createElement("div");
    label.className = "row-label";
    label.textContent = minPos <= 3 ? "Front row" : minPos <= 5 ? "Middle" : "Back row";
    host.append(label);
    const row = document.createElement("div");
    row.className = "formation-row";
    const petFirst = team === 1;
    if (r === 1 && petFirst) row.append(renderPetSlot(team));
    for (const i of idxs) row.append(renderHeroSlot(team, i));
    if (r === 1 && !petFirst) row.append(renderPetSlot(team));
    host.append(row);
  });
  const filled = deckFilled(team);
  counts[team].textContent = `${filled}/${DECK_MAX} heroes · ${pets[team] ? "1" : "0"}/1 pet`;
}

function renderAll(): void {
  renderFormation(0);
  renderFormation(1);
}

function deckFilled(team: 0 | 1): number {
  return slots[team].filter((s) => s.mst != null).length;
}

let warnTimer: number | undefined;
function deckWarn(msg: string): void {
  errEl.textContent = msg;
  errEl.classList.remove("hidden");
  clearTimeout(warnTimer);
  warnTimer = window.setTimeout(() => errEl.classList.add("hidden"), 2500);
}

function assignHero(team: 0 | 1, idx: number, h: HeroInfo): void {
  const s = slots[team][idx];
  if (s.mst == null && deckFilled(team) >= DECK_MAX) {
    deckWarn(`${team === 0 ? "Ally" : "Enemy"} deck is full — max ${DECK_MAX} heroes. Remove one first.`);
    return;
  }
  s.mst = h.mst;
  s.atk = h.atk;
  s.def = h.def;
  s.hp = h.hp;
  s.spd = h.spd;
  renderAll();
}

function assignPet(team: 0 | 1, p: PetInfo): void {
  if (pets[team]?.id !== p.id) petLevels[team] = 1;
  pets[team] = p;
  renderAll();
}

onSidebarPick((pick) => {
  if (pick.kind === "pet") {
    assignPet(selected.team, pick.pet);
    return;
  }
  let { team, target } = selected;
  if (target === "pet") {
    // tab Heroes mở trong khi pet slot đang chọn → rơi vào slot hero trống đầu tiên
    const empty = slots[team].findIndex((s) => s.mst == null);
    target = empty >= 0 ? empty : 0;
    selected = { team, target };
  }
  assignHero(team, target, pick.hero);
});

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
  label.textContent = "Win chance — Ally";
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
  nums.textContent = `Ally wins ${wins} · Enemy wins ${n - wins} (of ${n})`;
  resultEl.append(big, label, bar, nums);
}

function runSim(): void {
  const t0 = buildTeam(slots[0]);
  const t1 = buildTeam(slots[1]);
  if (t0.length === 0 || t1.length === 0) {
    flashError("Each team needs at least 1 hero before SIM.");
    return;
  }
  const n = Number(simCount.value);
  simBtn.disabled = true;
  const old = simBtn.textContent;
  simBtn.textContent = "Simulating...";
  errEl.classList.add("hidden");
  // nhường frame cho browser cập nhật label trước khi chạy sync
  setTimeout(() => {
    try {
      const seed = Date.now() & 0x7fffffff;
      const { wr, wins } = winRate({ team0: t0, team1: t1, seed }, n);
      renderResult(wr, wins, n);
    } catch (e) {
      flashError(`Sim error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      simBtn.disabled = false;
      simBtn.textContent = old;
    }
  }, 30);
}

simBtn.addEventListener("click", runSim);
simCount.addEventListener("change", () => {
  simBtn.textContent = `SIM ${simCount.value} battles`;
});

renderAll();
