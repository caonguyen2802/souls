// picker.ts — modal chọn hero (chỉ hero epic trong catalog chiefchief, filter 6 race
// theo catalog + search) hoặc pet (15 pets chiefchief). Tất cả label tiếng Anh.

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

type Team = 0 | 1;

export type PickerRequest =
  | { mode: "hero"; idx: number; cb: (h: HeroInfo) => void }
  | { mode: "pet"; cb: (p: PetInfo) => void };

let onPickHero: ((h: HeroInfo) => void) | null = null;
let onPickPet: ((p: PetInfo) => void) | null = null;
let mode: "hero" | "pet" = "hero";
let filter: "all" | Race = "all";
let query = "";
let lastFocused: HTMLElement | null = null;

// chỉ hero epic match được với catalog chiefchief — NPC/monster + hero thường bị ẩn hẳn
const PICKABLE = HEROES.filter((h) => catalogByMst.has(h.mst));

const overlay = document.getElementById("picker") as HTMLDivElement;
const titleEl = document.getElementById("picker-title") as HTMLHeadingElement;
const searchEl = document.getElementById("picker-search") as HTMLInputElement;
const chipsEl = document.getElementById("picker-tribes") as HTMLDivElement;
const listEl = document.getElementById("picker-list") as HTMLDivElement;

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
      row.addEventListener("click", () => {
        const cb = onPickPet;
        close();
        cb?.(p);
      });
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
    row.addEventListener("click", () => {
      const cb = onPickHero;
      close();
      cb?.(h);
    });
    listEl.append(row);
  }
  if (rows.length === 0) {
    const empty = document.createElement("p");
    empty.className = "pick-empty";
    empty.textContent = "No heroes match.";
    listEl.append(empty);
  }
}

function close(): void {
  overlay.classList.add("hidden");
  onPickHero = null;
  onPickPet = null;
  const el = lastFocused;
  lastFocused = null;
  el?.focus();
}

// Tab wrap trong modal — không thoát focus ra background
function trapTab(e: KeyboardEvent): void {
  if (e.key !== "Tab") return;
  const focusables = overlay.querySelectorAll<HTMLElement>(
    'button, input, select, [tabindex]:not([tabindex="-1"])',
  );
  if (focusables.length === 0) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    last.focus();
    e.preventDefault();
  } else if (!e.shiftKey && document.activeElement === last) {
    first.focus();
    e.preventDefault();
  }
}

export function openPicker(team: Team, req: PickerRequest): void {
  mode = req.mode;
  filter = "all";
  query = "";
  searchEl.value = "";
  lastFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  searchEl.placeholder = req.mode === "hero" ? "Search hero by name or mst..." : "Search pet by name...";
  if (req.mode === "hero") {
    onPickHero = req.cb;
    titleEl.textContent = `Select hero — ${team === 0 ? "Ally" : "Enemy"} · Slot ${req.idx + 1}`;
  } else {
    onPickPet = req.cb;
    titleEl.textContent = `Select pet — ${team === 0 ? "Ally" : "Enemy"}`;
  }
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
overlay.addEventListener("keydown", trapTab);
