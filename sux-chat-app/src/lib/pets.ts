import { useEffect, useState, useSyncExternalStore } from "react";
import { api, mediaUrl, type Pet, type PetBrief, type PetDiaryEntryInfo, type PetMood, type PetRpgState, type PetTrophyEventPayload } from "@/api/client";
import { ACCOUNT_CHANGED_EVENT, accountKey } from "@/lib/accounts";
import { t } from "@/lib/i18n";
import { sfxOutput, playSfx, onBeforeAudioCapture } from "@/lib/sfx";
import { onUserMessage } from "@/lib/userSocket";
import { Capacitor } from "@capacitor/core";
import { Haptics, ImpactStyle } from "@capacitor/haptics";

/**
 * Питомцы на клиенте: пак вида (рисунки и поведение) и состояние с сервера.
 *
 * Пак — public/pets/<вид>/manifest.json + по файлу Lottie на позу (формат —
 * design/pets/README.md, пример — design/pets/cat/make_cat.py). Новое животное —
 * новый пак, код не меняется. Пак едет с веб-частью, в том числе по воздуху.
 *
 * Правила (шкала, уход раз в сутки, вайб, напоминания) — на сервере, chat/pets.py.
 */

export type PoseName = "sit" | "purr" | "walk" | "lie" | "sleep" | "belly" | "scratch" | "bury" | "eat" | "sad" | "sick" | "sulk" | (string & {});
export type PetSex = "m" | "f";

export interface PetPose {
  file: string;
  /** Своя анимация у пола (формат 2): { f: "walk-f.json" }; нет — общая file. */
  files?: Partial<Record<PetSex, string>>;
  loop?: boolean;
  /** walk: скорость в CSS-пикселях в секунду при масштабе пака. */
  speed?: number;
  /** Куда смотрит рисунок (для отражения при ходьбе влево). */
  facing?: "left" | "right";
  sound?: string;
}

export interface PetPack {
  format: number;
  species: string;
  rev?: number;
  name: Record<string, string>;
  defaultName: Record<string, string>;
  canvas: [number, number];
  /** Точка опоры на холсте: где питомец касается верхнего края пузыря. */
  anchor: [number, number];
  /** Пикселей на единицу холста в чате. */
  scale: number;
  poses: Partial<Record<PoseName, PetPose>>;
  sounds?: Record<string, string>;
  /** Слоты окраса: деталь → цвет-метка в файлах поз (#rrggbb). */
  palette?: Record<string, string>;
  /** Слоты палитры для кружка окраса: [основной цвет, точка]. Нет — угадываем (coatSwatch). */
  swatch?: [string, string];
  /** Окрасы: что поменять в палитре. Выбирает хозяин (Pet.color). */
  coats?: Record<string, PetCoat>;
  defaultCoat?: string;
  // ---- формат 2 ----
  sexes?: PetSex[];
  /** Имя по умолчанию у пола, если оно не как defaultName (тот — для «m» и старых версий). */
  defaultNameBySex?: Partial<Record<PetSex, Record<string, string>>>;
  /** Украшения: слои acc:<id> в позах; slot — одно на место; sex — кому подходит. */
  accessories?: Record<string, PetAccessory>;
  /** Фразы вида: tap — после ухода тапом («{name} мурчит — +1 к вайбу»), строка или { m, f }. */
  texts?: Record<string, Record<string, string | Partial<Record<PetSex, string>>>>;
  /** Свои «приколы» вида: дополнительные действия по настроению (к общему характеру). */
  extras?: Partial<Record<PetMood, PetAct[]>>;
}

export interface PetAccessory {
  name: Record<string, string>;
  slot: string;
  sex?: PetSex[];
  default?: boolean;
}

export interface PetAct {
  pose: PoseName;
  min: number;
  max: number;
  target: "owner" | "other" | "any";
  w: number;
}

export interface PetCoat {
  name: Record<string, string>;
  colors: Record<string, string>;
}

/** Все виды по порядку витрины (pages/PetCatalog). Новый вид — пак в public/pets и строка здесь и в SPECIES (chat/pets.py). */
export const PET_KINDS = ["strawberry", "misa", "popoi", "snowman", "tree", "worm", "bloodsucker", "cat", "kitty", "rabbit", "bunny", "dog", "frog"] as const;
/** Лимитированные: выбрать может только владелец экземпляра (chat/pet_editions.py). */
export const LIMITED_KINDS: readonly string[] = ["strawberry", "misa", "popoi", "snowman", "tree", "worm", "bloodsucker"];
/** Лимитированные украшения: надеть может только владелец подарка (acc:<id> в PetUnlock). */
export const LIMITED_ACCESSORIES: readonly string[] = ["santa_hat"];

// От корня приложения, как звуки (/sounds/…): в сборке base: "./", и адрес
// относительно страницы на /profile/pets уходил в /profile/pets/<вид>/… —
// вместо пака приходила страница, на витрине не грузился ни один питомец
// (баг-репорт 76afa590: телефон, компьютер, сайт). В профиле и чатах путь
// случайно совпадал.
const base = () => "/";
const packs = new Map<string, Promise<PetPack>>();
const poses = new Map<string, Promise<unknown>>();

// Уже загруженные паки — сразу, без ожидания промиса: карточка и рисунок
// показывают окрасы и размер с первой отрисовки.
const loadedPacks = new Map<string, PetPack>();
export const peekPack = (species?: string | null): PetPack | null => (species ? loadedPacks.get(species) ?? null : null);

// Питомец профиля — с прошлого раза, пока идёт запрос: карточка в настройках
// не пропадает и не грузится заново при каждом входе. Свой — ещё и на
// устройстве (между запусками), чужие — только в памяти.
const PET_KEY = "hyax:pet:";
const petMem = new Map<string, Pet | null>();
export function cachedPetOf(profileId: string, persist = false): Pet | null | undefined {
  if (petMem.has(profileId)) return petMem.get(profileId);
  if (!persist) return undefined;
  try {
    const v = localStorage.getItem(PET_KEY + profileId);
    if (v === null) return undefined;
    const p = JSON.parse(v) as Pet | null;
    petMem.set(profileId, p);
    return p;
  } catch { return undefined; }
}
export function storePetOf(profileId: string, pet: Pet | null, persist = false): void {
  petMem.set(profileId, pet);
  if (persist) try { localStorage.setItem(PET_KEY + profileId, JSON.stringify(pet)); } catch { /* без памяти */ }
}

export function loadPack(species: string): Promise<PetPack> {
  let p = packs.get(species);
  if (!p) {
    p = fetch(`${base()}pets/${species}/manifest.json`).then((r) => {
      if (!r.ok) throw new Error(`pet pack ${species}: ${r.status}`);
      return r.json();
    });
    p.then((v) => { loadedPacks.set(species, v); }, () => packs.delete(species));
    packs.set(species, p);
  }
  return p;
}

const hexRgb = (h: string): number[] => {
  const n = parseInt(h.replace("#", ""), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

export const CUSTOM_COAT_RE = /^c:([0-9a-fA-F]{6}):([0-9a-fA-F]{6})$/;

export function parseCustomCoat(coat?: string | null): { body: string; eye: string } | null {
  if (!coat) return null;
  const m = CUSTOM_COAT_RE.exec(coat);
  if (!m) return null;
  return { body: `#${m[1].toUpperCase()}`, eye: `#${m[2].toUpperCase()}` };
}

function shadeHex(hex: string, factor: number): string {
  const n = parseInt(hex.replace("#", ""), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const v = factor >= 0 ? c + (255 - c) * factor : c * (1 + factor);
    return Math.max(0, Math.min(255, Math.round(v)));
  });
  return "#" + ch.map((c) => c.toString(16).padStart(2, "0")).join("").toUpperCase();
}

function hexLuma(hex: string): number {
  const [r, g, b] = hexRgb(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function customPrimarySlot(pal?: Record<string, string>): string | null {
  if (!pal) return null;
  for (const key of ["fur", "hoodie", "hair", "scarf", "pine", "skin"]) {
    if (pal[key]) return key;
  }
  return null;
}

function customCoatColors(pal: Record<string, string>, body: string, eye: string): Record<string, string> {
  const colors: Record<string, string> = {};
  let recoloredBody = false;
  if (pal.fur) {
    colors.fur = body;
    if (pal.paw) colors.paw = body;
    if (pal.fur_sh) colors.fur_sh = shadeHex(body, -0.15);
    if (pal.fur_hi) colors.fur_hi = shadeHex(body, 0.12);
    recoloredBody = true;
  } else if (pal.hoodie || pal.hair) {
    if (pal.hoodie) colors.hoodie = body;
    if (pal.hoodie_dk) colors.hoodie_dk = shadeHex(body, -0.15);
    if (pal.hair) colors.hair = shadeHex(body, 0.12);
    if (pal.hair_hi) colors.hair_hi = shadeHex(body, 0.28);
    if (pal.hair_dk) colors.hair_dk = shadeHex(body, -0.15);
  } else if (pal.scarf) {
    colors.scarf = body;
    if (pal.hat) colors.hat = shadeHex(body, -0.15);
  } else if (pal.pine) {
    colors.pine = body;
  } else if (pal.skin) {
    colors.skin = body;
    recoloredBody = true;
  }
  if (pal.eye) colors.eye = eye;
  if (pal.eye_lo) colors.eye_lo = shadeHex(eye, 0.28);
  if (recoloredBody && hexLuma(body) < 0.25) {
    if (pal.ink) colors.ink = "#14161F";
    if (pal.mouth) colors.mouth = hexLuma(eye) >= 0.25 ? eye : "#E5E7EB";
  }
  return colors;
}

/**
 * Окрас: цвета-метки палитры пака меняются на цвета окраса. Остальные цвета
 * (сердечки, миска, плед) не трогаем. Метки разных деталей отличаются на 1/255 —
 * сравниваем с допуском меньше этого.
 */
export function recolor(data: unknown, pack: PetPack, coat: string | null | undefined): unknown {
  const pal = pack.palette;
  if (!pal || !coat) return data;
  const custom = parseCustomCoat(coat);
  const colorMap = custom ? customCoatColors(pal, custom.body, custom.eye) : pack.coats?.[coat]?.colors;
  if (!colorMap) return data;
  const pairs = Object.entries(colorMap).filter(([slot]) => pal[slot]).map(([slot, to]) => [hexRgb(pal[slot]), hexRgb(to)] as const);
  if (!pairs.length) return data;
  const same = (a: number[], b: number[]) => Math.abs(a[0] - b[0]) < 0.0015 && Math.abs(a[1] - b[1]) < 0.0015 && Math.abs(a[2] - b[2]) < 0.0015;
  const walk = (o: unknown): unknown => {
    if (Array.isArray(o)) return o.map(walk);
    if (!o || typeof o !== "object") return o;
    const r: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(o)) r[k] = walk(v);
    if (r.ty === "fl" || r.ty === "st") {
      const cc = r.c as { a?: number; k?: number[] } | undefined;
      if (cc && !cc.a && Array.isArray(cc.k)) {
        const hit = pairs.find(([from]) => same(cc.k!, from));
        if (hit) r.c = { ...cc, k: [...hit[1], cc.k[3] ?? 1] };
      }
    }
    return r;
  };
  return walk(data);
}

/** Как выглядит питомец: окрас, пол, надетые украшения (null — по умолчанию для пола). */
export interface PetLook {
  coat?: string | null;
  sex?: PetSex | null;
  acc?: string[] | null;
}

/** Надетые украшения: свои или те, что у пола по умолчанию; чужие полу и неизвестные — мимо. */
export function wornAccessories(pack: PetPack, look: PetLook): string[] {
  const all = pack.accessories || {};
  const sex = look.sex || "m";
  const fits = (id: string) => { const a = all[id]; return !!a && (!a.sex || a.sex.includes(sex)); };
  const list = look.acc ?? Object.keys(all).filter((id) => all[id].default);
  // Одно украшение на место: последнее выигрывает.
  const bySlot = new Map<string, string>();
  for (const id of list) if (fits(id)) bySlot.set(all[id].slot, id);
  return [...bySlot.values()];
}

/**
 * Слои по виду: acc:<id> — только надетые украшения, sex:<пол> — только своего пола.
 * Остальные группы не трогаем. Работает и для групп фигур, и для слоёв Lottie.
 */
export function filterLayers(data: unknown, worn: string[], sex: PetSex): unknown {
  const keep = (nm: unknown) => {
    if (typeof nm !== "string") return true;
    if (nm.startsWith("acc:")) return worn.includes(nm.slice(4));
    if (nm.startsWith("sex:")) return nm.slice(4) === sex;
    return true;
  };
  const walk = (o: unknown): unknown => {
    if (Array.isArray(o)) return o.filter((x) => !(x && typeof x === "object" && "nm" in x && !keep((x as { nm: unknown }).nm))).map(walk);
    if (!o || typeof o !== "object") return o;
    const r: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(o)) r[k] = walk(v);
    return r;
  };
  return walk(data);
}

/** Данные Lottie позы в нужном виде (кэш на весь сеанс). Нет такой позы в паке — «сидит». */
export async function loadPose(species: string, pose: PoseName, look: PetLook = {}): Promise<{ data: unknown; pose: PetPose; pack: PetPack }> {
  const pack = await loadPack(species);
  const meta = pack.poses[pose] || pack.poses.sit!;
  const sex: PetSex = look.sex || "m";
  const file = meta.files?.[sex] || meta.file;
  const key = `${species}/${file}`;
  let d = poses.get(key);
  if (!d) {
    d = fetch(`${base()}pets/${species}/${file}${pack.rev ? `?r=${pack.rev}` : ""}`).then((r) => r.json());
    d.catch(() => poses.delete(key));
    poses.set(key, d);
  }
  const coat = look.coat && (CUSTOM_COAT_RE.test(look.coat) || (pack.coats?.[look.coat] && look.coat !== pack.defaultCoat)) ? look.coat : "";
  const worn = wornAccessories(pack, look);
  const layered = (pack.format ?? 1) >= 2;
  const ck = `${key}#${coat}#${layered ? `${sex}:${worn.join(",")}` : ""}`;
  let cd = poses.get(ck);
  if (!cd) {
    cd = d.then((raw) => {
      const shaped = layered ? filterLayers(raw, worn, sex) : raw;
      return coat ? recolor(shaped, pack, coat) : shaped;
    });
    poses.set(ck, cd);
  }
  return { data: await cd, pose: meta, pack };
}

/** Род во фразах: «накормлен / накормлена». */
export const bySex = (sex: string | null | undefined, m: string, f: string) => (sex === "f" ? f : m);

/** Фраза вида из пака (texts[key]) на языке и для пола; нет — запасная. */
export function packText(pack: PetPack | null | undefined, key: string, lang: string, sex: string | null | undefined, fallback: string): string {
  const byLang = pack?.texts?.[key];
  const v = byLang?.[lang] ?? byLang?.ru;
  if (!v) return fallback;
  if (typeof v === "string") return v;
  return v[(sex as PetSex) || "m"] || v.m || fallback;
}

/** Цвет меха окраса — для кружков выбора. */
/** Какие слоты палитры показывать в кружке окраса. У кота это fur и tip, но у
 *  жабы — skin и spot, у пса — fur и spot: раньше брались только fur/tip, и у
 *  жабы все кружки были одинаково белыми. Можно задать в манифесте (swatch),
 *  иначе основной — fur или skin, а точка — tip или слот, который окрасы
 *  меняют чаще всего (контур, глаза и блики не в счёт). */
const SWATCH_SKIP = new Set(["ink", "eye", "glint", "mouth", "teeth"]);
function swatchSlots(pack: PetPack): [string, string] {
  if (pack.swatch?.length === 2) return pack.swatch;
  const pal = Object.keys(pack.palette || {});
  const used: Record<string, number> = {};
  for (const c of Object.values(pack.coats || {})) for (const k of Object.keys(c.colors || {})) used[k] = (used[k] || 0) + 1;
  const ranked = pal.filter((k) => !SWATCH_SKIP.has(k)).sort((a, b) => (used[b] || 0) - (used[a] || 0));
  const main = pal.includes("fur") ? "fur" : pal.includes("skin") ? "skin" : ranked[0] || "fur";
  const dot = pal.includes("tip") ? "tip" : ranked.find((k) => k !== main && used[k]) || "tip";
  return [main, dot];
}

export function coatSwatch(pack: PetPack, coat: string): { fur: string; tip: string } {
  const pal = pack.palette || {};
  const c = pack.coats?.[coat]?.colors || {};
  const [main, dot] = swatchSlots(pack);
  return { fur: c[main] || pal[main] || "#FFFFFF", tip: c[dot] || pal[dot] || "#1E1E1E" };
}

export function petDisplayName(pet: { name?: string | null; sex?: string | null }, pack?: PetPack | null, lang = "ru"): string {
  const bySexName = pet.sex === "f" ? pack?.defaultNameBySex?.f : undefined;
  return pet.name || bySexName?.[lang] || bySexName?.ru || pack?.defaultName?.[lang] || pack?.defaultName?.ru || t("Питомец");
}

/** Подпись и цвет настроения. */
export function moodInfo(m: PetMood, sex?: string | null): { label: string; color: string } {
  const g = (mm: string, f: string) => t(bySex(sex, mm, f));
  switch (m) {
    // Хорошее настроение — цвет темы «Питомец» (у «Мяты» прежний зелёный);
    // плохие остаются своими: по цвету видно, что питомцу худо.
    case "happy": return { label: g("Счастлив", "Счастлива"), color: "hsl(var(--pet))" };
    case "content": return { label: g("Доволен", "Довольна"), color: "hsl(var(--pet))" };
    case "bored": return { label: t("Скучает"), color: "#C9A227" };
    case "hungry": return { label: g("Голоден", "Голодна"), color: "#E08A2E" };
    case "lonely": return { label: g("Обиделся", "Обиделась"), color: "#D9733B" };
    case "sad": return { label: t("Грустит"), color: "#C8553D" };
    case "sick": return { label: g("Приболел", "Приболела"), color: "#B23A48" };
    case "overfed": return { label: g("Объелся", "Объелась"), color: "#8E7CC3" };
  }
}

/** Ночь у смотрящего — питомец больше спит (часового пояса хозяина сервер не знает). */
export const isNight = (d = new Date()) => d.getHours() >= 23 || d.getHours() < 7;

/** Поза для карточки профиля по настроению. */
export function profilePose(m: PetMood): PoseName {
  if (isNight() && (m === "happy" || m === "content" || m === "bored")) return "sleep";
  switch (m) {
    case "happy": return "purr";
    case "content": return "sit";
    case "bored": return "lie";
    case "hungry": return "sad";
    case "lonely": return "sulk";
    case "sad": return "sad";
    case "sick": return "sick";
    case "overfed": return "belly";
  }
}

// ---------- где питомцы: у каждого один чат (chat/pets.py move) ----------
// Один запрос на все мои чаты (/api/pets/here/), дальше — события сокета:
// pet_moved (позвали, ушёл домой) и pet (покормили — шкала и настроение).
type Brief = PetBrief;
const inChats = new Map<string, Brief>(); // id питомца → он в одном из моих чатов
let hereAt = 0;
let hereLoading: Promise<void> | null = null;
let myPet: Brief | Pet | null | undefined; // undefined — ещё не спрашивали
let myPetFor = "";
const listeners = new Set<() => void>();
const TTL = 5 * 60_000;
const emit = () => listeners.forEach((f) => f());

export function rememberPet(pet: Brief | Pet): void {
  if (pet.chat_id) inChats.set(pet.id, { ...inChats.get(pet.id), ...pet });
  else inChats.delete(pet.id);
  if (myPet && myPet.id === pet.id) {
    myPet = { ...myPet, ...pet };
    if (typeof pet.follow_owner === "boolean") syncPetFollowFromServer(pet.follow_owner);
  }
  emit();
}

/** Завёл питомца (витрина): он и есть «мой питомец». */
export function rememberMyPet(pet: Pet): void {
  myPet = pet;
  if (typeof pet.follow_owner === "boolean") syncPetFollowFromServer(pet.follow_owner);
  rememberPet(pet);
}

/** Питомца удалили: убрать из чатов и из «моего питомца». */
export function forgetPet(id: string): void {
  inChats.delete(id);
  if (myPet && myPet.id === id) {
    myPet = null;
    clearPetDiaryChannel();
  }
  emit();
}

/** Сброс кэша питомцев в чатах при переключении аккаунта. */
export function resetPets(): void {
  inChats.clear();
  petMem.clear();
  hereAt = 0;
  hereLoading = null;
  myPet = undefined;
  myPetFor = "";
  lastActiveChatId = null;
  resetPetDiaryMemory();
  emit();
}

/** Фокус питомца: { petId, trick } — из сокета (собеседник встряхнул телефон) или свой. */
export const PET_TRICK_EVENT = "hyax:pet-trick";
/** Обновление Zero-RPG состояния питомца по WebSocket. */
export const PET_RPG_EVENT = "hyax:pet-rpg";

let socketBound = false;
function bindSocket() {
  if (socketBound) return;
  socketBound = true;
  onUserMessage((msg: { type?: string; data?: { type?: string; pet?: Brief | Pet; gone?: boolean; pet_id?: string; trick?: string; event?: string } }) => {
    // Фокус питомца (встряхнули телефон) — играет его анимация в ленте (ChatPets).
    if (msg?.type === "notification" && msg.data?.type === "pet_trick" && msg.data.pet_id) {
      window.dispatchEvent(new CustomEvent(PET_TRICK_EVENT, { detail: { petId: msg.data.pet_id, trick: msg.data.trick } }));
      return;
    }
    if (msg?.type !== "notification" || !msg.data?.pet) return;
    if (msg.data.type === "pet_moved" && msg.data.gone) forgetPet(msg.data.pet.id);
    else if (msg.data.type === "pet_rpg") {
      rememberPet(msg.data.pet);
      window.dispatchEvent(new CustomEvent(PET_RPG_EVENT, { detail: msg.data }));
      void refreshPetDiaryChannel(true);
    } else if (msg.data.type === "pet" || msg.data.type === "pet_moved") rememberPet(msg.data.pet);
  });
}

function loadHere(force = false): void {
  if (hereLoading || (!force && Date.now() - hereAt < TTL)) return;
  hereLoading = api.getPetsHere().then((list) => {
    hereAt = Date.now();
    inChats.clear();
    for (const p of list) if (p.chat_id) inChats.set(p.id, p);
    emit();
  }).catch(() => {}).finally(() => { hereLoading = null; });
}

function useStore(): void {
  const [, bump] = useState(0);
  useEffect(() => {
    bindSocket();
    const f = () => bump((n) => n + 1);
    listeners.add(f);
    loadHere();
    return () => { listeners.delete(f); };
  }, []);
}

/** Питомцы, которые сейчас в этом чате. */
export function useChatPets(chatId: string | null | undefined): Brief[] {
  useStore();
  if (!chatId) return [];
  return [...inChats.values()].filter((p) => p.chat_id === chatId);
}

/** Чаты, где сейчас есть питомец — лапка в списке чатов. */
export function usePetChats(): Set<string> {
  useStore();
  return new Set([...inChats.values()].map((p) => p.chat_id!).filter(Boolean));
}

/** Мой питомец (null — нет). */
export function useMyPet(userId: string | null | undefined): Brief | Pet | null {
  useStore();
  useEffect(() => {
    if (!userId || (myPet !== undefined && myPetFor === userId)) return;
    myPetFor = userId;
    api.getPetOf(userId).then((p) => {
      myPet = p;
      if (p) {
        // Однократная миграция старого флага «Ходит со мной» из localStorage на сервер.
        try {
          const migKey = accountKey("pet_follow_migrated");
          const legacyOn = localStorage.getItem(accountKey("pet_follow")) === "1";
          if (!localStorage.getItem(migKey)) {
            localStorage.setItem(migKey, "1");
            if (legacyOn && p.follow_owner === false) {
              void api.updateMyPet({ follow_owner: true }).then((u) => rememberMyPet(u)).catch(() => {});
            }
          }
        } catch { /* приватный режим */ }
        rememberMyPet(p);
      } else {
        emit();
      }
    }).catch(() => {});
  }, [userId]);
  return myPetFor === userId ? myPet ?? null : null;
}

// ---------- «Питомцы в чатах» у смотрящего (своя настройка, на этом устройстве) ----------
const HIDE_KEY = "hyax:pets-hidden";
/**
 * Питомцы есть везде, где есть веб-часть, в том числе на iPhone по воздуху:
 * правила Apple (DPLA 3.3.1(B)) разрешают загружать JS, если не меняется
 * назначение приложения. Сначала на iPhone они ждали сборки 197, по
 * решению пользователя ограничение снято. Выключатель оставлен: понадобится
 * спрятать питомцев на какой-то платформе — достаточно поменять здесь.
 */
export const petsAvailable = () => true;
export function usePetsAvailable(): boolean {
  return petsAvailable();
}

export const petsHidden = () => { try { return localStorage.getItem(HIDE_KEY) === "1"; } catch { return false; } };
export function setPetsHidden(on: boolean) {
  try { localStorage.setItem(HIDE_KEY, on ? "1" : "0"); } catch { /* без памяти */ }
  window.dispatchEvent(new CustomEvent("hyax:pets-hidden"));
}
export function usePetsHidden(): boolean {
  const [v, setV] = useState(petsHidden);
  useEffect(() => {
    const f = () => setV(petsHidden());
    window.addEventListener("hyax:pets-hidden", f);
    return () => window.removeEventListener("hyax:pets-hidden", f);
  }, []);
  return v;
}

// ---------- мурчание: синтез, без звуковых файлов ----------
let actx: AudioContext | null = null;
let purring = 0;
let actxSuspendTimer = 0;

function schedulePetAudioSuspend(ms = 1800): void {
  window.clearTimeout(actxSuspendTimer);
  actxSuspendTimer = window.setTimeout(() => {
    if (actx && actx.state === "running") {
      void actx.suspend().catch(() => {});
    }
  }, ms);
}

onBeforeAudioCapture(() => {
  window.clearTimeout(actxSuspendTimer);
  if (actx && actx.state === "running") {
    void actx.suspend().catch(() => {});
  }
});

/** Мурлыканье ~1,6 с: шум в низких частотах, «пульс» ~26 раз в секунду. Тихо. */
/**
 * Звук — заранее, в простое, когда питомец показался. Первый new AudioContext
 * будит звуковое устройство и держит страницу сотни миллисекунд (на стенде —
 * 340 мс): на тапе это и тормозило, и съедало двойной тап. Созданный без жеста
 * контекст стоит на паузе — purr будит его resume() уже в обработчике тапа.
 */
export function warmPurr(): void {
  if (actx) return;
  const run = () => {
    if (actx) return;
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AC) actx = new AC();
    } catch { /* без звука */ }
  };
  const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
  if (ric) ric(run, { timeout: 4000 }); else window.setTimeout(run, 1500);
}

/** Лёгкий «тык» на каждое нажатие, как у вкладок внизу. */
function tapHaptic(): void {
  if (Capacitor.isNativePlatform()) { Haptics.impact({ style: ImpactStyle.Light }).catch(() => {}); return; }
  try { navigator.vibrate?.(12); } catch { /* нет вибрации */ }
}

/** Вибрация под мурчание: те же лёгкие толчки, что на нажатие, чередой всё
 *  время звука — «тр-тр-тр», как мурчит кот. Раньше был непрерывный гул
 *  softRumble силой 0,2 — рукой его почти не было слышно. */
let purrPulses = 0;
function purrHaptic(ms: number, every = 95): void {
  window.clearInterval(purrPulses);
  if (!Capacitor.isNativePlatform()) {
    try { navigator.vibrate?.(Array.from({ length: Math.round(ms / every) * 2 }, (_, i) => (i % 2 ? every - 12 : 12))); } catch { /* нет вибрации */ }
    return;
  }
  const until = Date.now() + ms;
  purrPulses = window.setInterval(() => {
    if (Date.now() >= until) { window.clearInterval(purrPulses); return; }
    Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
  }, every);
}

/**
 * Звук на тап по виду (manifest.sounds.tap): synth:purr — мурчание кота,
 * synth:chatter — довольный скрип зубами кролика, synth:croak — «ква-ква»
 * жабы, synth:pant — дыхание пса. Иначе — имя файла в паке (червяк: tap.mp3).
 * Вибрация — во всех случаях. Пак без звука — только вибрация, а не чужое мурчание; пак ещё не
 * загрузился — мурчание, как раньше.
 */
export function tapSound(pack: PetPack | null | undefined, customUrl?: string | null): void {
  tapHaptic();
  if (customUrl) {
    void playSfx(mediaUrl(customUrl), { volume: 0.75 }).catch(() => {});
    return;
  }
  const s = pack?.sounds?.tap || pack?.sounds?.purr || (pack ? "" : "synth:purr");
  if (s === "synth:chatter") chatter();
  else if (s === "synth:purr") purr();
  else if (s === "synth:croak") croak();
  else if (s === "synth:pant") pant();
  else if (s && pack && !s.startsWith("synth:")) packSound(pack, s);
  else purrHaptic(500);
}

/** Звук-файл из пака (public/pets/<вид>/<файл>): через Web Audio, как UI-звуки (sfx),
 *  с пометкой tap — играет и в тихом режиме iPhone, раз включён нажатием. */
function packSound(pack: PetPack, file: string): void {
  if (Date.now() - purring < 700) return;
  purring = Date.now();
  purrHaptic(600, 120);
  void playSfx(`${base()}pets/${pack.species}/${file}${pack.rev ? `?r=${pack.rev}` : ""}`, { volume: 0.6, tap: true }).catch(() => {});
}

/** Кролик доволен — мелко «скрипит» зубами: частые мягкие щелчки около 2 кГц. */
/** «Ква-ква» жабы: два низких кваканья — пила с падающим тоном (210 → 150 Гц),
 *  хрип от частой модуляции (~38 Гц) и «горловая» полоса около 700 Гц.
 *  Контекст параметром — так же пишется в файл для прослушивания. */
export function croakAt(ctx: BaseAudioContext, t0: number, volume = 0.2): void {
  for (let k = 0; k < 2; k++) {
    const at = t0 + k * 0.26, dur = 0.17;
    const osc = ctx.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(210 - k * 15, at);
    osc.frequency.exponentialRampToValueAtTime(150 - k * 10, at + dur);
    const am = ctx.createGain();
    am.gain.value = 0.55;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 38;
    const depth = ctx.createGain();
    depth.gain.value = 0.45;
    lfo.connect(depth).connect(am.gain);
    const band = ctx.createBiquadFilter();
    band.type = "bandpass"; band.frequency.value = 700; band.Q.value = 2.5;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(volume, at + 0.015);
    g.gain.setValueAtTime(volume, at + dur * 0.55);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    osc.connect(am).connect(band).connect(g).connect(sfxOutput(ctx));
    osc.start(at); lfo.start(at); osc.stop(at + dur + 0.02); lfo.stop(at + dur + 0.02);
  }
}

/** Дыхание пса с открытой пастью: «хх-хх» четыре раза — выдох (шум в полосе
 *  ~1,4 кГц) и короткий тихий вдох повыше (~2,4 кГц). */
export function pantAt(ctx: BaseAudioContext, t0: number, volume = 0.18): void {
  const len = 0.2;
  const buf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * len), ctx.sampleRate);
  const ch = buf.getChannelData(0);
  for (let j = 0; j < ch.length; j++) ch[j] = Math.random() * 2 - 1;
  const breath = (at: number, dur: number, freq: number, vol: number) => {
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const band = ctx.createBiquadFilter();
    band.type = "bandpass"; band.frequency.value = freq; band.Q.value = 0.9;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(vol, at + dur * 0.3);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    src.connect(band).connect(g).connect(sfxOutput(ctx));
    src.start(at); src.stop(at + dur);
  };
  for (let i = 0; i < 4; i++) {
    const at = t0 + i * 0.3 + Math.random() * 0.015;
    breath(at, 0.15, 1400 + Math.random() * 200, volume);
    breath(at + 0.17, 0.1, 2400, volume * 0.45);
  }
}

function withCtx(play: (ctx: AudioContext, t0: number) => void): void {
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    actx ??= new AC();
    void actx.resume().catch(() => {});
    play(actx, actx.currentTime);
    schedulePetAudioSuspend(1800);
  } catch { /* без звука */ }
}

/** Жаба квакнула — звук и толчки на каждое «ква». */
export function croak(): void {
  if (Date.now() - purring < 700) return;
  purring = Date.now();
  purrHaptic(450, 75);
  withCtx((ctx, t0) => croakAt(ctx, t0));
}

/** Пёс дышит — звук и лёгкий толчок на каждый выдох и вдох. */
export function pant(): void {
  if (Date.now() - purring < 1300) return;
  purring = Date.now();
  purrHaptic(1200, 150);
  withCtx((ctx, t0) => pantAt(ctx, t0));
}

export function chatter(volume = 0.16): void {
  if (Date.now() - purring < 1100) return;
  purring = Date.now();
  purrHaptic(700, 70);
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    actx ??= new AC();
    const ctx = actx;
    void ctx.resume().catch(() => {});
    const t0 = ctx.currentTime;
    const n = 11;
    for (let i = 0; i < n; i++) {
      const at = t0 + i * 0.075 + (Math.random() * 0.02);
      const len = 0.018;
      const buf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * len), ctx.sampleRate);
      const ch = buf.getChannelData(0);
      for (let j = 0; j < ch.length; j++) ch[j] = (Math.random() * 2 - 1) * (1 - j / ch.length);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const band = ctx.createBiquadFilter();
      band.type = "bandpass";
      band.frequency.value = 1800 + Math.random() * 600;
      band.Q.value = 4;
      const g = ctx.createGain();
      g.gain.value = volume * (0.7 + Math.random() * 0.3) * (i < 2 || i > n - 3 ? 0.6 : 1);
      src.connect(band).connect(g).connect(sfxOutput(ctx));
      src.start(at); src.stop(at + len);
    }
    schedulePetAudioSuspend(1400);
  } catch { /* без звука */ }
}

export function purr(volume = 0.22): void {
  if (Date.now() - purring < 1400) return;
  purring = Date.now();
  purrHaptic(1300);
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    actx ??= new AC();
    const ctx = actx;
    void ctx.resume().catch(() => {});
    const dur = 1.6;
    const buf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * dur), ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const band = ctx.createBiquadFilter();
    band.type = "lowpass";
    band.frequency.value = 340;
    const pulse = ctx.createGain();
    pulse.gain.value = 0.5;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 26;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.5;
    lfoGain.connect(pulse.gain);
    lfo.connect(lfoGain);
    const env = ctx.createGain();
    const t0 = ctx.currentTime;
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.exponentialRampToValueAtTime(volume, t0 + 0.18);
    env.gain.setValueAtTime(volume, t0 + dur - 0.45);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(band).connect(pulse).connect(env).connect(sfxOutput(ctx));
    lfo.start(t0); src.start(t0);
    lfo.stop(t0 + dur); src.stop(t0 + dur);
    schedulePetAudioSuspend(2000);
  } catch { /* без звука */ }
}

const petFollowSubs = new Set<() => void>();
const notifyPetFollow = () => petFollowSubs.forEach((f) => f());

/** Синхронизировать кэш «Ходит со мной» с серверным значением Pet.follow_owner. */
export function syncPetFollowFromServer(on: boolean): void {
  try {
    const prev = localStorage.getItem(accountKey("pet_follow")) === "1";
    localStorage.setItem(accountKey("pet_follow"), on ? "1" : "0");
    localStorage.setItem(accountKey("pet_follow_migrated"), "1");
    if (prev !== on) notifyPetFollow();
  } catch {
    notifyPetFollow();
  }
}

export function getPetFollow(): boolean {
  if (myPet && typeof myPet.follow_owner === "boolean") return myPet.follow_owner;
  try { return localStorage.getItem(accountKey("pet_follow")) === "1"; }
  catch { return false; }
}

/** Переключить «Ходит со мной» на сервере (с оптимистичным обновлением клиента). */
export async function savePetFollow(on: boolean): Promise<Pet | null> {
  syncPetFollowFromServer(on);
  try {
    const updated = await api.updateMyPet({ follow_owner: on });
    rememberMyPet(updated);
    return updated;
  } catch (e) {
    // Откатываем локальное значение при сетевой ошибке
    syncPetFollowFromServer(!on);
    throw e;
  }
}

export function setPetFollow(on: boolean): void {
  void savePetFollow(on).catch(() => {});
}

function subscribePetFollow(f: () => void) {
  petFollowSubs.add(f);
  const onAcct = () => f();
  window.addEventListener(ACCOUNT_CHANGED_EVENT, onAcct);
  return () => { petFollowSubs.delete(f); window.removeEventListener(ACCOUNT_CHANGED_EVENT, onAcct); };
}
export const usePetFollow = () => useSyncExternalStore(subscribePetFollow, getPetFollow, () => false);

let followLeaveTimer: number | null = null;
let followActiveChatId: string | null = null;
let lastActiveChatId: string | null = null;

export function setLastActiveChatId(chatId: string | null): void {
  if (chatId) lastActiveChatId = chatId;
}

export function getLastActiveChatId(): string | null {
  return lastActiveChatId;
}

export function cancelPetFollowLeave(): void {
  if (followLeaveTimer !== null) {
    window.clearTimeout(followLeaveTimer);
    followLeaveTimer = null;
  }
}

export function setPetFollowActiveChat(chatId: string | null): void {
  followActiveChatId = chatId;
  if (chatId) {
    lastActiveChatId = chatId;
    cancelPetFollowLeave();
  }
}

export function schedulePetFollowLeave(chatId: string | null | undefined, delayMs = 600): void {
  cancelPetFollowLeave();
  if (!chatId || !getPetFollow()) return;
  followLeaveTimer = window.setTimeout(() => {
    followLeaveTimer = null;
    if (!getPetFollow() || followActiveChatId === chatId) return;
    api.updateMyPet({ chat_id: null }).then((p) => rememberPet(p)).catch(() => {});
  }, delayMs);
}

const SPECIES_SHARE_NAMES: Record<string, Record<string, string>> = {
  strawberry: { ru: "Клубничная фея", en: "Strawberry Fairy", ko: "딸기 요정" },
  bloodsucker: { ru: "Кровосос", en: "Bloodsucker", ko: "블러드서커" },
  worm: { ru: "Червяк", en: "Worm", ko: "지렁이" },
  cat: { ru: "Кот", en: "Cat", ko: "고양이" },
  kitty: { ru: "Котик", en: "Kitty", ko: "아기 고양이" },
  dog: { ru: "Пёс", en: "Dog", ko: "강아지" },
  frog: { ru: "Жаба", en: "Frog", ko: "개구리" },
  rabbit: { ru: "Кролик", en: "Rabbit", ko: "토끼" },
  bunny: { ru: "Зайчик", en: "Bunny", ko: "아기 토끼" },
  misa: { ru: "Миса-Миса", en: "Misa-Misa", ko: "미사미사" },
  popoi: { ru: "Попои", en: "Popoi", ko: "포포이" },
  snowman: { ru: "Снеговик", en: "Snowman", ko: "눈사람" },
  tree: { ru: "Ёлка", en: "Christmas Tree", ko: "크리스마스 트리" },
};

export function speciesTitle(species: string, lang: string): string {
  const m = SPECIES_SHARE_NAMES[species];
  return m?.[lang] || m?.ru || species;
}

/** Живой статус питомца для PetCard и шапки питомца. */
export function petRpgStatusLine(pet: Pet, lang: string): string {
  const rpg = pet.rpg;
  if (rpg?.active_expedition) {
    const exp = rpg.active_expedition;
    const loc = exp.location_name?.[lang] || exp.location_name?.ru || exp.location_id;
    const remMs = Math.max(0, new Date(exp.ends_at).getTime() - Date.now());
    const remMin = remMs > 0 ? Math.max(1, Math.ceil(remMs / 60_000)) : 0;
    if (exp.kind === "hunger") {
      return remMin > 0
        ? t("Сбежал за едой · ещё {n} мин", { n: remMin })
        : t("Сбежал за едой");
    }
    return remMin > 0
      ? t("В походе: {loc} · ещё {n} мин", { loc, n: remMin })
      : t("В походе: {loc}", { loc });
  }
  const follow = typeof pet.follow_owner === "boolean" ? pet.follow_owner : rpg?.follow_owner;
  if (follow) {
    return pet.chat?.title
      ? t("Ходит за вами · {title}", { title: pet.chat.title })
      : t("Ходит за вами");
  }
  return t("Гуляет сам по себе");
}

/** Форматирование записи дневника для отправки в чат стилизованной карточкой (с фолбэком для старых клиентов). */
export function formatPetDiaryShareText(pet: Pet, entry: PetDiaryEntryInfo, lang: string): string {
  const petName = pet.name || speciesTitle(entry.species || pet.species, lang);
  const sp = speciesTitle(entry.species || pet.species, lang);
  const lv = pet.rpg?.rpg_level ?? pet.rpg_level ?? 1;
  const loc = entry.location_name?.[lang] || entry.location_name?.ru || "";
  const body = entry.texts?.[lang] || entry.texts?.ru || entry.text;
  const header = lang === "en"
    ? `📓 Pet Diary · ${petName} (${sp}, Lv. ${lv})`
    : lang === "ko"
      ? `📓 펫 일기 · ${petName} (${sp}, Lv. ${lv})`
      : `📓 Дневник питомца · ${petName} (${sp}, Ур. ${lv})`;
  const locLine = loc ? `\n📍 ${loc}` : "";
  return `${header}${locLine}\n«${body}»`;
}

/** Форматирование улова из похода для отправки в чат стилизованной карточкой. */
export function formatPetTrophyShareText(payload: PetTrophyEventPayload, lang: string): string {
  const sp = speciesTitle(payload.species, lang);
  const lv = payload.rpg_level || 1;
  const loc = payload.location_name?.[lang] || payload.location_name?.ru || "";
  const trophyLabels = (payload.trophies || []).map((tr) => {
    if (tr.kind === "pet") {
      const spName = tr.name?.[lang] || tr.name?.ru || tr.title || (tr.species ? speciesTitle(tr.species, lang) : "");
      return `🐾 ${spName}${tr.serial && tr.edition_size ? ` №${tr.serial}` : ""}`;
    }
    if (tr.kind === "pzd") return `+${tr.amount || 1} PZD`;
    if (tr.kind === "card") return `${tr.title || t("Карточка")}${tr.serial ? ` №${tr.serial}` : ""}`;
    if (tr.kind === "acc") return tr.title || tr.acc_id || t("Украшение");
    if (tr.kind === "bag_upgrade") return tr.name?.[lang] || tr.name?.ru || t("Новый рюкзак");
    return tr.title || "";
  }).filter(Boolean).join(", ");
  const header = lang === "en"
    ? `🏆 Pet Haul · ${payload.pet_name} (${sp}, Lv. ${lv})`
    : lang === "ko"
      ? `🏆 펫 전리품 · ${payload.pet_name} (${sp}, Lv. ${lv})`
      : `🏆 Улов питомца · ${payload.pet_name} (${sp}, Ур. ${lv})`;
  const locLine = loc ? `\n📍 ${loc}` : "";
  const lootPrefix = lang === "en" ? "🎁 Loot: " : lang === "ko" ? "🎁 획득: " : "🎁 Приволок: ";
  return `${header}${locLine}\n${lootPrefix}${trophyLabels}`;
}

// ---------- Канал дневника питомца в списке чатов ----------

export const PET_DIARY_CHAT_ID = "__pet_diary__";

export function petDiaryKindBadge(kind: string): { label: string; tone: string } {
  switch (kind) {
    case "depart":
      return { label: t("Старт"), tone: "bg-sky-500/15 text-sky-700 dark:text-sky-300" };
    case "hunger_depart":
    case "hunger_event":
    case "hunger_return":
      return { label: t("Голодный рейд"), tone: "bg-orange-500/18 text-orange-800 dark:text-orange-300" };
    case "loot":
      return { label: t("Находка"), tone: "bg-amber-500/18 text-amber-800 dark:text-amber-300" };
    case "bag_upgrade":
      return { label: t("Рюкзак+"), tone: "bg-purple-500/20 text-purple-800 dark:text-purple-300" };
    case "encounter":
      return { label: t("Встреча"), tone: "bg-emerald-500/18 text-emerald-800 dark:text-emerald-300" };
    case "parcel":
      return { label: t("Посылка"), tone: "bg-pink-500/18 text-pink-700 dark:text-pink-300" };
    case "letter":
      return { label: t("Весточка"), tone: "bg-indigo-500/18 text-indigo-700 dark:text-indigo-300" };
    case "reincarnation":
      return { label: t("Перевоплощение"), tone: "bg-fuchsia-500/18 text-fuchsia-800 dark:text-fuchsia-300" };
    case "level_up":
      return { label: t("Уровень+"), tone: "bg-yellow-500/20 text-amber-800 dark:text-yellow-300" };
    case "recall":
      return { label: t("Возврат"), tone: "bg-teal-500/18 text-teal-800 dark:text-teal-300" };
    case "return":
      return { label: t("Финиш"), tone: "bg-emerald-500/20 text-emerald-800 dark:text-emerald-300" };
    case "item_use":
      return { label: t("Карманы"), tone: "bg-surface-3 text-subtle" };
    case "thought":
      return { label: t("Мысли"), tone: "bg-violet-500/15 text-violet-800 dark:text-violet-300" };
    case "battle":
      return { label: t("Битва"), tone: "bg-rose-500/18 text-rose-800 dark:text-rose-300" };
    default:
      return { label: t("В пути"), tone: "bg-surface-3 text-subtle" };
  }
}

export interface PetDiaryChannelSnapshot {
  state: PetRpgState | null;
  pet: Pet | null;
  latestEntry: PetDiaryEntryInfo | null;
  unreadCount: number;
  pinnedAt: string | null;
  loading: boolean;
}

const diarySubs = new Set<() => void>();
let diaryStateMem: PetRpgState | null | undefined; // undefined — ещё не загружено
let diaryForUser = "";
let diaryFetchedAt = 0;
let diaryInflight: Promise<PetRpgState | null> | null = null;
let diarySnapshotCache: PetDiaryChannelSnapshot = {
  state: null,
  pet: null,
  latestEntry: null,
  unreadCount: 0,
  pinnedAt: null,
  loading: false,
};

function diaryCacheKey() {
  return accountKey("pet-diary-cache");
}
function diarySeenKey() {
  return accountKey("pet-diary-seen-at");
}
function diaryPinKey() {
  return accountKey("pet-diary-pin");
}

function readDiarySeenAt(): number {
  try {
    const raw = localStorage.getItem(diarySeenKey());
    return raw ? Date.parse(raw) || 0 : 0;
  } catch {
    return 0;
  }
}

export function getPetDiaryPinnedAt(): string | null {
  try {
    return localStorage.getItem(diaryPinKey()) || null;
  } catch {
    return null;
  }
}

export function togglePetDiaryPin(): string | null {
  const cur = getPetDiaryPinnedAt();
  const next = cur ? null : new Date().toISOString();
  try {
    if (next) localStorage.setItem(diaryPinKey(), next);
    else localStorage.removeItem(diaryPinKey());
  } catch { /* без памяти */ }
  rebuildDiarySnapshot();
  return next;
}

function readDiaryCachedState(): PetRpgState | null {
  try {
    const raw = localStorage.getItem(diaryCacheKey());
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PetRpgState;
    return parsed && parsed.pet ? parsed : null;
  } catch {
    return null;
  }
}

function writeDiaryCachedState(st: PetRpgState | null): void {
  try {
    if (!st) localStorage.removeItem(diaryCacheKey());
    else {
      // В кэш списка чатов кладём последние 20 записей — компактно и мгновенно.
      const trimmed: PetRpgState = { ...st, diary: (st.diary || []).slice(0, 20) };
      localStorage.setItem(diaryCacheKey(), JSON.stringify(trimmed));
    }
  } catch { /* без памяти */ }
}

function computeDiaryUnread(entries: PetDiaryEntryInfo[]): number {
  if (!entries.length) return 0;
  const seenMs = readDiarySeenAt();
  if (!seenMs) {
    // Первый показ канала: показываем аккуратный индикатор, если есть свежие записи за последние 24 ч.
    const cutoff = Date.now() - 24 * 3600_000;
    const recent = entries.filter((e) => (Date.parse(e.created_at) || 0) > cutoff).length;
    return Math.min(recent, 3);
  }
  return entries.filter((e) => (Date.parse(e.created_at) || 0) > seenMs).length;
}

function rebuildDiarySnapshot(): void {
  const st = diaryStateMem ?? null;
  const entries = st?.diary || [];
  const latestEntry = entries[0] ?? null;
  const fallbackPet = (myPet && "rpg" in myPet ? (myPet as Pet) : null) || null;
  const pet = st?.pet ?? fallbackPet;
  diarySnapshotCache = {
    state: st,
    pet,
    latestEntry,
    unreadCount: pet ? computeDiaryUnread(entries) : 0,
    pinnedAt: getPetDiaryPinnedAt(),
    loading: !!diaryInflight && !st,
  };
  diarySubs.forEach((f) => f());
}

function resetPetDiaryMemory(): void {
  diaryStateMem = undefined;
  diaryForUser = "";
  diaryFetchedAt = 0;
  diaryInflight = null;
  rebuildDiarySnapshot();
}

function clearPetDiaryChannel(): void {
  diaryStateMem = null;
  diaryFetchedAt = Date.now();
  writeDiaryCachedState(null);
  rebuildDiarySnapshot();
}

export function pushPetDiaryState(st: PetRpgState): void {
  diaryStateMem = st;
  diaryFetchedAt = Date.now();
  if (st.pet) {
    rememberMyPet(st.pet);
  }
  writeDiaryCachedState(st);
  rebuildDiarySnapshot();
}

export function markPetDiaryRead(iso?: string | null): void {
  const latestIso = iso || diaryStateMem?.diary?.[0]?.created_at || new Date().toISOString();
  const prevMs = readDiarySeenAt();
  const nextMs = Math.max(prevMs, Date.parse(latestIso) || Date.now());
  try {
    localStorage.setItem(diarySeenKey(), new Date(nextMs).toISOString());
  } catch { /* без памяти */ }
  rebuildDiarySnapshot();
}

export function refreshPetDiaryChannel(force = false, limit = 25): Promise<PetRpgState | null> {
  if (!force && diaryInflight) return diaryInflight;
  if (!force && diaryStateMem !== undefined && Date.now() - diaryFetchedAt < 30_000) {
    return Promise.resolve(diaryStateMem ?? null);
  }
  diaryInflight = api.getPetRpg(limit)
    .then((st) => {
      diaryStateMem = st;
      diaryFetchedAt = Date.now();
      if (st.pet) rememberMyPet(st.pet);
      writeDiaryCachedState(st);
      return st;
    })
    .catch((err: unknown) => {
      const msg = String((err as { message?: string } | null)?.message || "");
      if (msg.includes("404")) {
        diaryStateMem = null;
        diaryFetchedAt = Date.now();
        writeDiaryCachedState(null);
      }
      return diaryStateMem ?? null;
    })
    .finally(() => {
      diaryInflight = null;
      rebuildDiarySnapshot();
    });
  rebuildDiarySnapshot();
  return diaryInflight;
}

function subscribeDiary(f: () => void) {
  bindSocket();
  diarySubs.add(f);
  const onAcct = () => {
    resetPetDiaryMemory();
  };
  window.addEventListener(ACCOUNT_CHANGED_EVENT, onAcct);
  return () => {
    diarySubs.delete(f);
    window.removeEventListener(ACCOUNT_CHANGED_EVENT, onAcct);
  };
}

/** Реактивное состояние канала «Дневник питомца» для списка чатов и экрана канала. */
export function usePetDiaryChannel(userId: string | null | undefined): PetDiaryChannelSnapshot {
  const petBrief = useMyPet(userId);
  const snap = useSyncExternalStore(subscribeDiary, () => diarySnapshotCache, () => diarySnapshotCache);

  useEffect(() => {
    if (!userId) return;
    if (diaryForUser !== userId) {
      diaryForUser = userId;
      diaryFetchedAt = 0;
      const cached = readDiaryCachedState();
      diaryStateMem = cached ?? undefined;
      rebuildDiarySnapshot();
    }
    if (petBrief === null && myPetFor === userId && myPet === null) {
      // У пользователя нет питомца — не шлём лишний 404.
      if (diaryStateMem !== null) clearPetDiaryChannel();
      return;
    }
    if (petBrief) {
      void refreshPetDiaryChannel(false);
    }
  }, [userId, petBrief?.id, petBrief?.species, petBrief?.name]);

  return snap;
}
