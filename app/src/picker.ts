// picker.ts — modal chọn hero: search theo tên/mst, filter tribe theo legend 6 hệ, sort theo mst.

import { HEROES, tribeColor, tribeLabel, type HeroInfo } from "./data";

type Filter = "all" | "other" | string;

let onPick: ((h: HeroInfo) => void) | null = null;
let activeTeam: 0 | 1 = 0;
let activeIdx = 0;
let filter: Filter = "all";
let query = "";

const overlay = document.getElementById("picker") as HTMLDivElement;
const titleEl = document.getElementById("picker-title") as HTMLHeadingElement;
const searchEl = document.getElementById("picker-search") as HTMLInputElement;
const chipsEl = document.getElementById("picker-tribes") as HTMLDivElement;
const listEl = document.getElementById("picker-list") as HTMLDivElement;

function chip(label: string, value: Filter, color?: string): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "chip";
  b.textContent = label;
  if (color) b.style.setProperty("--tc", color);
  b.dataset.value = value;
  b.addEventListener("click", () => {
    filter = value;
    renderChips();
    renderList();
  });
  return b;
}

function renderChips(): void {
  chipsEl.replaceChildren();
  chipsEl.append(chip("Tất cả", "all"));
  for (const d of ["1", "10", "100", "1000", "10000", "100000"] as const) {
    chipsEl.append(chip(tribeLabel(d), d, tribeColor(d)));
  }
  chipsEl.append(chip("Khác", "other"));
  for (const c of Array.from(chipsEl.children)) {
    if ((c as HTMLElement).dataset.value === String(filter)) c.classList.add("active");
  }
}

function matches(h: HeroInfo): boolean {
  if (filter === "other" && h.csvDigit !== "") return false;
  if (filter !== "all" && filter !== "other" && h.csvDigit !== filter) return false;
  if (!query) return true;
  const q = query.toLowerCase();
  return h.name.toLowerCase().includes(q) || String(h.mst).includes(q);
}

function renderList(): void {
  listEl.replaceChildren();
  const rows = HEROES.filter(matches);
  for (const h of rows) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "pick-row";
    const name = document.createElement("span");
    name.className = "pick-name";
    name.textContent = h.npc ? `${h.mst} (NPC/monster)` : h.name;
    const badge = document.createElement("span");
    badge.className = "pick-tribe";
    const display = h.tribeFan || h.tribe || "—";
    badge.textContent = display;
    badge.style.setProperty("--tc", tribeColor(h.csvDigit));
    const mst = document.createElement("span");
    mst.className = "pick-mst";
    mst.textContent = String(h.mst);
    row.append(name, badge, mst);
    row.addEventListener("click", () => {
      const cb = onPick;
      close();
      cb?.(h);
    });
    listEl.append(row);
  }
  if (rows.length === 0) {
    const empty = document.createElement("p");
    empty.className = "pick-empty";
    empty.textContent = "Không có hero khớp.";
    listEl.append(empty);
  }
}

function close(): void {
  overlay.classList.add("hidden");
  onPick = null;
}

export function openPicker(team: 0 | 1, idx: number, cb: (h: HeroInfo) => void): void {
  onPick = cb;
  activeTeam = team;
  activeIdx = idx;
  filter = "all";
  query = "";
  searchEl.value = "";
  titleEl.textContent = `Chọn hero — Đội ${team === 0 ? "A" : "B"} · ô ${idx + 1}`;
  renderChips();
  renderList();
  overlay.classList.remove("hidden");
  searchEl.focus();
}

searchEl.addEventListener("input", () => {
  query = searchEl.value.trim();
  renderList();
});
document.getElementById("picker-close")?.addEventListener("click", close);
overlay.addEventListener("click", (e) => {
  if (e.target === overlay) close();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !overlay.classList.contains("hidden")) close();
});
