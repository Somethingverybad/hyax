import { Capacitor } from "@capacitor/core";
import { toast } from "sonner";
import { api } from "@/api/client";
import { markerForSignedUrl } from "@/hooks/use-media-url";
import { applog, safePath } from "./applog";
import { t } from "./i18n";

/**
 * Сохранить файл (трек, документ, картинку) на устройство.
 *
 * Телефон: раньше ссылка уходила в системный браузер — Safari открывал mp3
 * своим плеером, и сохранить файл было негде. Теперь качаем нативно во
 * временную папку и показываем системное окно «Поделиться»: в нём есть
 * «Сохранить в Файлы» с выбором папки, AirDrop, другие приложения. Файл во
 * временной папке удаляем, когда окно закрыто.
 *
 * Десктоп (Electron) — диалог сохранения; веб — обычная загрузка браузера.
 */
async function blobUrlToBase64(url: string): Promise<string> {
  const res = await fetch(url);
  const blob = await res.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const s = String(reader.result || "");
      const idx = s.indexOf(",");
      resolve(idx >= 0 ? s.slice(idx + 1) : s);
    };
    reader.onerror = () => reject(reader.error || new Error("read failed"));
    reader.readAsDataURL(blob);
  });
}

export async function saveFileToDevice(url: string, fileName: string): Promise<void> {
  const isLocalUrl = url.startsWith("blob:") || url.startsWith("data:");
  if (!isLocalUrl) {
    const marker = markerForSignedUrl(url);
    if (marker) {
      url = await api.signMedia(marker).catch(() => url);
    }
  }
  const click = (href: string) => {
    const link = document.createElement("a");
    link.href = href;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };
  const w = window as unknown as { electronAPI?: { saveFile?: (u: string, n: string) => Promise<{ success?: boolean; canceled?: boolean; error?: string }> } };
  if (w.electronAPI?.saveFile && !isLocalUrl) {
    try {
      const r = await w.electronAPI.saveFile(url, fileName);
      if (r.success) toast.success(t("Файл сохранён"));
      else if (!r.canceled) {
        applog.warn(`file save electron failed: ${r.error || "unknown"} ${safePath(url)}`);
        toast.error(t("Не удалось сохранить: {error}", { error: r.error || t("неизвестная ошибка") }));
      }
    } catch (e) {
      applog.warn(`file save electron error: ${String((e as { message?: string })?.message || e)} ${safePath(url)}`);
      toast.error(t("Не удалось сохранить файл"));
    }
    return;
  }

  if (Capacitor.isNativePlatform()) {
    applog.info(`file save native ${safePath(url)} ${fileName}`);
    const id = `save-${Date.now()}`;
    toast.loading(t("Скачиваю…"), { id });
    // Имя — как у файла в сообщении, но без символов, которые не переживут
    // файловую систему; расширение сохраняем, по нему Файлы поймут тип.
    const safeName = (fileName || "file").replace(/[/\\:*?"<>|]+/g, "_").slice(0, 120);
    const path = `share/${Date.now()}-${safeName}`;
    // Android: окно «Поделиться» там без пункта «Сохранить» — только приложения
    // и облака, и люди не понимали, как сохранить (баг-репорт bd323172).
    // Кладём файл в общую папку Документы/WYX; не вышло (старый Android без
    // разрешения) — прежний путь через «Поделиться».
    if (Capacitor.getPlatform() === "android") {
      try {
        const { Filesystem, Directory } = await import("@capacitor/filesystem");
        try { await Filesystem.requestPermissions(); } catch { /* на Android 11+ разрешение не нужно */ }
        await Filesystem.mkdir({ path: "WYX", directory: Directory.Documents, recursive: true }).catch(() => {});
        // Такой файл уже есть — не затираем: «имя (2).ext».
        let target = `WYX/${safeName}`;
        for (let n = 2; n < 100; n++) {
          try { await Filesystem.stat({ path: target, directory: Directory.Documents }); }
          catch { break; }
          target = `WYX/${safeName.replace(/(\.[^.]{1,8})?$/, ` (${n})$1`)}`;
        }
        if (isLocalUrl) {
          await Filesystem.writeFile({ path: target, data: await blobUrlToBase64(url), directory: Directory.Documents, recursive: true });
        } else {
          await Filesystem.downloadFile({ url, path: target, directory: Directory.Documents, recursive: true });
        }
        toast.dismiss(id);
        toast.success(t("Сохранено: Документы/{name}", { name: target }), { duration: 6000 });
        return;
      } catch (e) {
        applog.warn(`file save documents failed: ${String((e as { message?: string })?.message || e)}`);
      }
    }
    try {
      const { Filesystem, Directory } = await import("@capacitor/filesystem");
      const { Share } = await import("@capacitor/share");
      // Папки share/ в кэше может не быть (система чистит кэш) — без неё
      // запись падала с ENOENT (баг-репорты 553367b8, 2064575c). recursive у
      // downloadFile на Android папку не создаёт — делаем сами; «уже есть» — не ошибка.
      await Filesystem.mkdir({ path: "share", directory: Directory.Cache, recursive: true }).catch(() => {});
      let uri: string | null = null;
      if (isLocalUrl) {
        const wr = await Filesystem.writeFile({ path, data: await blobUrlToBase64(url), directory: Directory.Cache, recursive: true });
        uri = wr.uri || (await Filesystem.getUri({ path, directory: Directory.Cache })).uri;
      } else {
        const res = await Filesystem.downloadFile({ url, path, directory: Directory.Cache, recursive: true });
        uri = res.path ? (await Filesystem.getUri({ path, directory: Directory.Cache })).uri : null;
      }
      toast.dismiss(id);
      if (!uri) throw new Error("no path");
      try {
        await Share.share({ files: [uri], title: safeName });
      } catch (e: unknown) {
        // Закрыли окно, ничего не выбрав — это не ошибка.
        const msg = String((e as { message?: string })?.message || e);
        // «Sharing is in progress» — второй тап, пока открыто первое окно.
        if (!/cancel|in progress/i.test(msg)) throw e;
      } finally {
        Filesystem.deleteFile({ path, directory: Directory.Cache }).catch(() => {});
      }
    } catch (e) {
      toast.dismiss(id);
      applog.warn(`file save native failed: ${String((e as { message?: string })?.message || e)}`);
      // В браузер больше не уводим: файл из хранилища открывался там вместо сохранения.
      toast.error(t("Не удалось скачать файл"));
    }
    return;
  }

  if (isLocalUrl) {
    applog.info(`file save local ${fileName}`);
    click(url);
    return;
  }

  // Веб: ссылка на хранилище — другой домен, и браузер игнорирует у неё
  // download: открывал файл во вкладке. Качаем сами и отдаём как свой файл.
  applog.info(`file save web ${safePath(url)} ${fileName}`);
  const id = `save-${Date.now()}`;
  toast.loading(t("Скачиваю…"), { id });
  try {
    const r = await fetch(url, { mode: "cors", credentials: "omit" });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const obj = URL.createObjectURL(await r.blob());
    toast.dismiss(id);
    click(obj);
    window.setTimeout(() => URL.revokeObjectURL(obj), 60_000);
  } catch (e) {
    toast.dismiss(id);
    applog.warn(`file save web failed: ${String((e as { message?: string })?.message || e)}`);
    click(url); // хранилище не пустило — обычная загрузка браузера
  }
}
