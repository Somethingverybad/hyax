// Local allowlist. Never resolve a media URL directly from a server-provided slug.
export const edits = {
  gigachad: ["GIGACHAD", "#d3e1fa"],
  mewing: ["MEWING", "#f8a9db"],
  sigma: ["SIGMA", "#ff364c"],
  farm: ["+9999 AURA", "#76ffcc"],
  minus: ["−9999 AURA", "#ff5978"],
  overdrive: ["OVERDRIVE", "#b38cff"],
  cold: ["COLD", "#7de6ff"],
  nuke: ["NUKE", "#ffc348"],
  check: ["CHAD CHECK", "#b7ff48"],
  cooked: ["BRO IS COOKED", "#ff6529"],
  ascend: ["ASCEND", "#b9acff"],
  cinema: ["ABSOLUTE CINEMA", "#ffda85"],
} as const;
export type Edit = keyof typeof edits;
export type Scene = Edit | "mog";

export function sceneFor(slug?: string): Scene | undefined {
  if (slug === "mog") return "mog";
  if (!slug?.startsWith("edit-")) return;
  const key = slug.slice(5);
  return Object.prototype.hasOwnProperty.call(edits, key) ? key as Edit : undefined;
}

export const sceneSound = (scene: Scene) =>
  scene === "mog" ? "/sounds/mog-808.mp3" : `/sounds/actions/${scene}.mp3`;

export const dropTime = (scene: Scene) => scene === "mog" ? 900 : scene === "gigachad" ? 2000 : 1200;

type SearchAction = {
  slug: string; name: string; name_en?: string; name_ko?: string;
  verb: string; emoji: string;
};
const normalize = (value: string) => value.toLowerCase().replace(/ё/g, "е").replace(/\uFE0F/g, "").trim();

export function searchActions<T extends SearchAction>(list: T[], query: string): T[] {
  const q = normalize(query);
  const ordinary: T[] = [], premium: T[] = [];
  for (const action of list) {
    const scene = sceneFor(action.slug);
    if (!scene && (action.slug === "mog" || action.slug.startsWith("edit-"))) continue;
    if (!q) {
      if (!scene) ordinary.push(action);
      continue;
    }
    const alias = scene && scene !== "mog" ? edits[scene][0] : scene;
    if ([action.name, action.name_en, action.name_ko, action.verb, action.emoji, alias, scene]
      .some(value => value && normalize(value).includes(q))) {
      (scene ? premium : ordinary).push(action);
    }
  }
  if (!premium.length) return ordinary;
  const results: T[] = [];
  for (let i = 0; i < Math.max(ordinary.length, premium.length); i++) {
    if (i < ordinary.length) results.push(ordinary[i]);
    if (i < premium.length) results.push(premium[i]);
  }
  return results;
}
