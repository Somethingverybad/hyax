/**
 * Фоновый скрипт: всё общение с WYX (токен живёт только здесь), пункт
 * контекстного меню «Перевести» для выделенного текста и захват звука
 * вкладки (offscreen.ts) для сайтов, где перехват звонка не работает.
 */
import * as api from "./api";
import { langName } from "../../sux-chat-app/src/lib/live/languages";
import { base64ToBlob, getSettings, type State, type ToBackground, type ToOffscreen, type ToTab } from "./shared";

const MENU_ID = "wyx-translate";

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: MENU_ID, title: "Перевести в WYX: «%s»", contexts: ["selection"] });
});

// Выделенный текст → перевод всплывашкой прямо на странице.
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== MENU_ID || !tab?.id || !info.selectionText) return;
  let payload: { title: string; text: string; error?: boolean };
  try {
    const s = await getSettings();
    const r = await api.text({ text: info.selectionText, to: s.myLang, other: s.peerLang || undefined });
    payload = { title: `${langName(r.from)} → ${langName(r.to)}`, text: r.translation };
  } catch (e) {
    payload = { title: "WYX Переводчик", text: e instanceof Error ? e.message : String(e), error: true };
  }
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: showToast, args: [payload] }).catch(() => {});
});

/** Всплывашка на странице. Выполняется во вкладке — только своё, без замыканий. */
function showToast(p: { title: string; text: string; error?: boolean }) {
  document.querySelector("[data-wyx-toast]")?.remove();
  const host = document.createElement("div");
  host.setAttribute("data-wyx-toast", "");
  const root = host.attachShadow({ mode: "closed" });
  root.innerHTML = `<style>
    .t { position: fixed; top: 16px; right: 16px; z-index: 2147483647; max-width: min(420px, calc(100vw - 32px));
      background: #16161a; color: #fff; border-radius: 12px; padding: 12px 14px; box-shadow: 0 8px 28px rgba(0,0,0,.35);
      font: 15px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; }
    .h { display: flex; gap: 8px; align-items: center; color: rgba(255,255,255,.6); font-size: 12px; margin-bottom: 6px; }
    .h span { flex: 1; }
    .b { white-space: pre-wrap; word-break: break-word; user-select: text; }
    .b.err { color: #ffb4ab; }
    button { border: 0; background: rgba(255,255,255,.12); color: #fff; border-radius: 8px; padding: 4px 10px; cursor: pointer; font: inherit; font-size: 12px; }
  </style><div class="t"><div class="h"><span></span><button class="c">Копировать</button><button class="x">✕</button></div><div class="b"></div></div>`;
  root.querySelector(".h span")!.textContent = p.title;
  const body = root.querySelector(".b")!;
  body.textContent = p.text;
  if (p.error) {
    body.classList.add("err");
    (root.querySelector(".c") as HTMLElement).style.display = "none";
  }
  const close = () => host.remove();
  root.querySelector(".x")!.addEventListener("click", close);
  root.querySelector(".c")!.addEventListener("click", () => {
    void navigator.clipboard.writeText(p.text).then(() => { (root.querySelector(".c") as HTMLElement).textContent = "Скопировано"; });
  });
  document.documentElement.appendChild(host);
  setTimeout(close, 20000);
}

// --- Захват звука вкладки ---------------------------------------------------

async function captureTab(): Promise<number | null> {
  const { captureTab: id } = await chrome.storage.session.get("captureTab");
  return typeof id === "number" ? id : null;
}

async function ensureOffscreen() {
  const has = await chrome.offscreen.hasDocument?.();
  if (has) return;
  await chrome.offscreen.createDocument({
    url: "offscreen.html",
    reasons: [chrome.offscreen.Reason.USER_MEDIA],
    justification: "Звук вкладки для субтитров с переводом",
  });
}

async function tabStart(tabId: number) {
  await tabStop();
  // Окно расширения открыто кнопкой на панели — это и есть разрешение
  // пользователя (activeTab) на захват этой вкладки.
  const streamId = await new Promise<string>((resolve, reject) =>
    chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }, (id) => {
      const err = chrome.runtime.lastError;
      if (err || !id) reject(new Error(err?.message || "Не удалось захватить звук вкладки"));
      else resolve(id);
    }));
  await ensureOffscreen();
  await chrome.scripting.executeScript({ target: { tabId }, files: ["tab-overlay.js"] });
  const s = await getSettings();
  const r = await chrome.runtime.sendMessage({
    target: "offscreen", type: "capture", streamId, to: s.myLang, lang: s.peerLang || undefined,
  } satisfies ToOffscreen);
  if (r?.error) throw new Error(r.error);
  await chrome.storage.session.set({ captureTab: tabId });
}

async function tabStop() {
  const id = await captureTab();
  await chrome.storage.session.remove("captureTab");
  if (await chrome.offscreen.hasDocument?.()) {
    await chrome.runtime.sendMessage({ target: "offscreen", type: "capture-stop" } satisfies ToOffscreen).catch(() => {});
    await chrome.offscreen.closeDocument().catch(() => {});
  }
  if (id !== null) await chrome.tabs.sendMessage(id, { type: "tab-stopped" } satisfies ToTab).catch(() => {});
}

chrome.tabs.onRemoved.addListener((id) => { void captureTab().then((c) => (c === id ? tabStop() : undefined)); });

// --- Сообщения от окна расширения, страниц и offscreen ----------------------

/** Только из окна расширения: со страниц (наших же скриптов во вкладках) — нельзя. */
const POPUP_ONLY = new Set<ToBackground["type"]>(["login", "logout", "tab-start"]);

async function handle(msg: ToBackground, sender: chrome.runtime.MessageSender): Promise<unknown> {
  if (sender.tab && POPUP_ONLY.has(msg.type)) throw new Error("Недоступно со страницы");
  switch (msg.type) {
    case "login":
      return { username: await api.login(msg.username, msg.password) };
    case "logout":
      await tabStop();
      await api.logout();
      return { ok: true };
    case "state":
      return { username: await api.currentUser(), captureTab: await captureTab() } satisfies State;
    case "phrase":
      return api.speech(base64ToBlob(msg.audio, "audio/wav"), msg.to, msg.lang);
    case "text":
      return api.text({ text: msg.text, to: msg.to, other: msg.other, from: msg.from });
    case "tab-start":
      await tabStart(msg.tabId);
      return { ok: true };
    case "tab-stop":
      await tabStop();
      return { ok: true };
    case "tab-lines": {
      // Только от нашего offscreen-документа, не от страниц.
      if (sender.tab) return { ok: false };
      const id = await captureTab();
      if (id !== null) await chrome.tabs.sendMessage(id, { type: "lines", lines: msg.lines, error: msg.error } satisfies ToTab).catch(() => {});
      return { ok: true };
    }
  }
}

chrome.runtime.onMessage.addListener((msg: ToBackground & { target?: string }, sender, reply) => {
  if (msg?.target === "offscreen") return;
  handle(msg, sender).then(reply, (e) => reply({ error: e instanceof Error ? e.message : String(e) }));
  return true;
});
