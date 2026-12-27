// picker.ts — sidebar luôn mở bên phải arena: chọn hero (chỉ hero epic trong catalog
// chiefchief, filter 6 race theo catalog + search) hoặc pet (15 pets chiefchief).
// Click row là gán thẳng vào slot đang selected qua callback onSidebarPick — không còn
// modal. Tab hero/pet do slot click điều khiển (main.ts gọi setMode). Label tiếng Anh.

import {
  HEROES,
  PETS,
  catalogByMst,
  heroPortraitUrl,
  petPortraitUrl,
  raceColor,
  raceLabel,
  RACES,
  type HeroInfo,
  type PetInfo,
  type Race,
} from "./data";

export type PickMode = "hero" | "pet";

export type SidebarPick =
  | { kind: "hero"; hero: HeroInfo }
  | { kind: "pet"; pet: PetInfo };

let mode: PickMode = "hero";
let filter: "all" | Race = "all";
let query = "";
let onPick: ((pick: SidebarPick) => void) | null = null;

// chỉ hero epic match được với catalog chiefchief — NPC/monster + hero thường bị ẩn hẳn
const PICKABLE = HEROES.filter((h) => catalogByMst.has(h.mst));

const tabsEl = document.getElementById("side-tabs") as HTMLDivElement;
const searchEl = document.getElementById("picker-search") as HTMLInputElement;
const chipsEl = document.getElementById("picker-tribes") as HTMLDivElement;
const listEl = document.getElementById("picker-list") as HTMLDivElement;

const HERO_PLACEHOLDER = "Search hero by name or mst...";
const PET_PLACEHOLDER = "Search pet by name...";

function chip(label: string, value: "all" | Race, color?: string): HTMLButtonElement {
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
  if (mode === "pet") return;
  chipsEl.append(chip("All", "all"));
  for (const r of RACES) {
    chipsEl.append(chip(raceLabel(r), r, raceColor(r)));
  }
  for (const c of Array.from(chipsEl.children)) {
    if ((c as HTMLElement).dataset.value === String(filter)) c.classList.add("active");
  }
}

function setTabUi(): void {
  for (const el of Array.from(tabsEl.children)) {
    const btn = el as HTMLButtonElement;
    const active = btn.dataset.mode === mode;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
  }
}

export function setMode(next: PickMode): void {
  if (mode !== next) {
    mode = next;
    filter = "all";
    query = "";
    searchEl.value = "";
    searchEl.placeholder = next === "hero" ? HERO_PLACEHOLDER : PET_PLACEHOLDER;
    renderChips();
    renderList();
  }
  setTabUi();
}

export function onSidebarPick(cb: ((pick: SidebarPick) => void) | null): void {
  onPick = cb;
}

function heroMatches(h: HeroInfo): boolean {
  const entry = catalogByMst.get(h.mst)!;
  if (filter !== "all" && entry.race !== filter) return false;
  if (!query) return true;
  const q = query.toLowerCase();
  return h.name.toLowerCase().includes(q) || String(h.mst).includes(q);
}

function petMatches(p: PetInfo): boolean {
  if (!query) return true;
  return p.name.toLowerCase().includes(query.toLowerCase());
}

function hexThumb(url: string): HTMLElement {
  const t = document.createElement("span");
  t.className = "pick-thumb";
  const img = document.createElement("img");
  img.src = url;
  img.alt = "";
  img.loading = "lazy";
  img.draggable = false;
  t.append(img);
  return t;
}

function renderList(): void {
  listEl.replaceChildren();
  if (mode === "pet") {
    const rows = PETS.filter(petMatches);
    for (const p of rows) {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "pick-row";
      row.append(hexThumb(petPortraitUrl(p)));
      const name = document.createElement("span");
      name.className = "pick-name";
      name.textContent = p.name;
      const note = document.createElement("span");
      note.className = "pick-note";
      note.textContent = "not in sim";
      row.append(name, note);
      row.addEventListener("click", () => onPick?.({ kind: "pet", pet: p }));
      listEl.append(row);
    }
    if (rows.length === 0) {
      const empty = document.createElement("p");
      empty.className = "pick-empty";
      empty.textContent = "No pets match.";
      listEl.append(empty);
    }
    return;
  }

  const rows = PICKABLE.filter(heroMatches);
  for (const h of rows) {
    const entry = catalogByMst.get(h.mst)!;
    const row = document.createElement("button");
    row.type = "button";
    row.className = "pick-row";
    row.append(hexThumb(heroPortraitUrl(entry)));
    const name = document.createElement("span");
    name.className = "pick-name";
    name.textContent = h.name;
    const badge = document.createElement("span");
    badge.className = "pick-race";
    badge.textContent = raceLabel(entry.race);
    badge.style.setProperty("--tc", raceColor(entry.race));
    const mst = document.createElement("span");
    mst.className = "pick-mst";
    mst.textContent = String(h.mst);
    row.append(name, badge, mst);
    row.addEventListener("click", () => onPick?.({ kind: "hero", hero: h }));
    listEl.append(row);
  }
  if (rows.length === 0) {
    const empty = document.createElement("p");
    empty.className = "pick-empty";
    empty.textContent = "No heroes match.";
    listEl.append(empty);
  }
}

for (const el of Array.from(tabsEl.children)) {
  (el as HTMLElement).addEventListener("click", () =>
    setMode(((el as HTMLElement).dataset.mode ?? "hero") as PickMode),
  );
}
searchEl.addEventListener("input", () => {
  query = searchEl.value.trim();
  renderList();
});

setTabUi();
renderChips();
renderList();
