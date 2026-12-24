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

export const dropTime = (scene: Scene) => scene === "mog" ? 900 : scene === "gigachad" ? 2000 : 1200;
