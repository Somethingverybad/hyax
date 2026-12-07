/**
 * Окно расширения: вход в WYX, языки, субтитры (в Meet/Zoom — переключатель,
 * для любой вкладки — захват её звука) и перевод вставленного текста.
 */
import { LIVE_LANGS, langName } from "../../sux-chat-app/src/lib/live/languages";
import { ask, getSettings, saveSettings, type State, type TextResult } from "./shared";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function fillLangs(select: HTMLSelectElement, auto: boolean) {
  if (auto) select.append(new Option("Автоматически", ""));
  for (const [code, name] of LIVE_LANGS) select.append(new Option(name, code));
}

function showError(id: string, message: string | null) {
  const el = $(id);
  el.hidden = !message;
  el.textContent = message || "";
}

async function activeTab(): Promise<chrome.tabs.Tab | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function render() {
  const state = await ask<State>({ type: "state" });
  $("login").hidden = !!state.username;
  $("main").hidden = !state.username;
  $("user").textContent = state.username ? `@${state.username}` : "";
  if (!state.username) return;

  const s = await getSettings();
  $<HTMLSelectElement>("myLang").value = s.myLang;
  $<HTMLSelectElement>("peerLang").value = s.peerLang;
  $<HTMLInputElement>("captions").checked = s.captions;
  const tab = await activeTab();
  const capturing = state.captureTab !== null && state.captureTab === tab?.id;
  $("tabBtn").textContent = capturing ? "Остановить субтитры вкладки" : "Субтитры для этой вкладки";
  $("tabBtn").dataset.capturing = capturing ? "1" : "";
}

$("login").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $<HTMLButtonElement>("loginBtn");
  btn.disabled = true;
  showError("loginError", null);
  try {
    await ask({ type: "login", username: $<HTMLInputElement>("username").value, password: $<HTMLInputElement>("password").value });
    $<HTMLInputElement>("password").value = "";
    await render();
  } catch (err) {
    showError("loginError", err instanceof Error ? err.message : String(err));
  } finally {
    btn.disabled = false;
  }
});

$("logoutBtn").addEventListener("click", async () => {
  await ask({ type: "logout" });
  await render();
});

$("myLang").addEventListener("change", (e) => void saveSettings({ myLang: (e.target as HTMLSelectElement).value }));
$("peerLang").addEventListener("change", (e) => void saveSettings({ peerLang: (e.target as HTMLSelectElement).value }));
$("captions").addEventListener("change", (e) => void saveSettings({ captions: (e.target as HTMLInputElement).checked }));

$("tabBtn").addEventListener("click", async () => {
  const btn = $<HTMLButtonElement>("tabBtn");
  btn.disabled = true;
  showError("tabError", null);
  try {
    if (btn.dataset.capturing) {
      await ask({ type: "tab-stop" });
    } else {
      const tab = await activeTab();
      if (!tab?.id) throw new Error("Нет активной вкладки");
      await ask({ type: "tab-start", tabId: tab.id });
    }
    await render();
  } catch (err) {
    showError("tabError", err instanceof Error ? err.message : String(err));
  } finally {
    btn.disabled = false;
  }
});

async function translate() {
  const text = $<HTMLTextAreaElement>("text").value.trim();
  if (!text) return;
  const btn = $<HTMLButtonElement>("translateBtn");
  btn.disabled = true;
  btn.textContent = "Перевожу…";
  showError("textError", null);
  try {
    const s = await getSettings();
    const r = await ask<TextResult>({ type: "text", text, to: s.myLang, other: s.peerLang || undefined });
    $("dir").textContent = `${langName(r.from)} → ${langName(r.to)}`;
    $("translation").textContent = r.translation;
    $("result").hidden = false;
  } catch (err) {
    $("result").hidden = true;
    showError("textError", err instanceof Error ? err.message : String(err));
  } finally {
    btn.disabled = false;
    btn.textContent = "Перевести";
  }
}

$("translateBtn").addEventListener("click", () => void translate());
$("text").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    void translate();
  }
});
// Вставили в пустое поле — переводим сразу.
$("text").addEventListener("paste", () => {
  if (!$<HTMLTextAreaElement>("text").value.trim()) setTimeout(() => void translate(), 0);
});
$("copyBtn").addEventListener("click", async () => {
  await navigator.clipboard.writeText($("translation").textContent || "");
  $("copyBtn").textContent = "Скопировано";
  setTimeout(() => { $("copyBtn").textContent = "Копировать"; }, 1500);
});

fillLangs($("myLang"), false);
fillLangs($("peerLang"), true);
void render();
