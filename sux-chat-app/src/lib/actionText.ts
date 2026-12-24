/**
 * Фраза действия зависит от того, кто читает: отправителю — «Вы подмигиваете
 * {whom}», адресату — «Вам подмигивает {who}», остальным — «{who} подмигивает
 * {whom}». Русские формы сервер хранит (phrase_ru_self/_you), а если их нет —
 * собирает тем же алгоритмом, что здесь (backend/chat/action_text.py): глагол
 * — по первому слову, предлог в конце фразы ставит «вас»/«вам»/«вами» после себя.
 */
import { sceneFor } from "./actionScenes.ts";
import { sceneJoke } from "./sceneJokes.ts";
import type { ChatActionInfo } from "@/api/client";

export type ActionView = "self" | "you" | "third";

const ENDINGS: [string, string][] = [
  ["ется", "етесь"], ["ётся", "ётесь"], ["ится", "итесь"], ["ался", "ались"], ["ялся", "ялись"], ["ился", "ились"],
  ["ёт", "ёте"], ["ет", "ете"], ["ит", "ите"], ["ут", "ете"], ["ют", "ете"], ["ат", "ите"], ["ят", "ите"],
  ["ла", "ли"], ["ло", "ли"], ["л", "ли"],
];

const PREP: Record<string, string> = {
  в: "вас", во: "вас", на: "вас", за: "вас", про: "вас", через: "вас", сквозь: "вас",
  "из-за": "вас", у: "вас", для: "вас", от: "вас", без: "вас", около: "вас", возле: "вас", из: "вас", до: "вас",
  к: "вам", ко: "вам", по: "вам",
  с: "вами", со: "вами", над: "вами", под: "вами", перед: "вами", между: "вами",
  о: "вас", об: "вас", обо: "вас", при: "вас",
};

export function verbYou(verb: string): string {
  const v = verb.trim();
  const i = v.indexOf(" ");
  let head = i < 0 ? v : v.slice(0, i);
  const rest = i < 0 ? "" : v.slice(i);
  const low = head.toLowerCase();
  for (const [end, rep] of ENDINGS) {
    if (low.endsWith(end)) { head = head.slice(0, head.length - end.length) + rep; break; }
  }
  return head + rest;
}

export const trailingPrep = (verb: string) => {
  const last = verb.trim().split(" ").pop()?.toLowerCase().replace(/,$/, "") || "";
  return PREP[last] ? last : "";
};

/** Отправителю: «Вы подмигиваете {whom}»; без адресата (solo) — «Вы запомнили это». */
export const ruSelf = (verb: string, solo = false) => (solo ? `Вы ${verbYou(verb)}` : `Вы ${verbYou(verb)} {whom}`);

export function ruYou(verb: string, acc = false): string {
  const v = verb.trim();
  const p = trailingPrep(v);
  return p ? `{who} ${v} ${PREP[p]}` : `${acc ? "Вас" : "Вам"} ${v} {who}`;
}

const mogTemplates = {
  ru: "@{who} могает @{whom}",
  en: "@{who} mogs @{whom}",
  ko: "@{who} 님이 @{whom} 님을 압도해요",
};

export function sceneCaption(action: ChatActionInfo, lang: string, who: string, whom: string, key?: string): string {
  return actionTemplate(action, lang, "self", key)
    .replace(/\{who(m)?\}/g, (_, target) => target ? whom : who);
}

/** Шаблон с {who}/{whom} для языка и того, кто читает. */
export function actionTemplate(a: ChatActionInfo, lang: string, view: ActionView, key?: string): string {
  const scene = key && sceneFor(a.slug);
  if (scene && key) return sceneJoke(scene, lang, key);
  const l = lang === "en" || lang === "ko" ? lang : "ru";
  // Older cached Mog messages contain second-person phrases without both handles.
  if (a.slug === "mog") return mogTemplates[l];
  if (a.slug?.startsWith("edit-") && l === "ru" && a.phrase_ru_self) return a.phrase_ru_self;
  if (a.solo && view === "you") view = "third"; // адресата нет — читаем как остальные
  const suffix = view === "self" ? "_self" : view === "you" ? "_you" : "";
  const get = (k: string) => ((a as unknown as Record<string, string | undefined>)[k] || "").trim();
  let tpl = l === "ru" && !suffix ? "" : get(`phrase_${l}${suffix}`);
  if (!tpl && l === "ru") tpl = view === "self" ? ruSelf(a.verb, !!a.solo) : view === "you" ? ruYou(a.verb) : "";
  if (!tpl && l !== "ru") tpl = get(`phrase_${l}`);
  return tpl || (a.solo ? `{who} ${a.verb}` : `{who} ${a.verb} {whom}`);
}
