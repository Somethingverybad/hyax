import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";
import { execSync } from "child_process";
import { APP_VERSION } from "./src/lib/appVersion";

// Номер сборки — число коммитов, то же, что versionCode у Android
// (см. android/app/build.gradle) и поле build в манифесте загрузок. Одна цифра
// на всех платформах, чтобы пользователь мог сверить приложение со страницей.
const appBuild = (() => {
  // Только для проверки обновления по воздуху в тестовом канале
  // (scripts/ota-publish.py --test-build): бандл «новее» установленного.
  if (process.env.HYAX_TEST_BUILD && process.env.VITE_OTA_CHANNEL) return process.env.HYAX_TEST_BUILD;
  try {
    return execSync("git rev-list --count HEAD", { stdio: ["ignore", "pipe", "ignore"] })
      .toString().trim() || "0";
  } catch {
    return "0";
  }
})();

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  server: {
    host: "::",
    port: 5143,
  },
  plugins: [
    react(),
    mode === "development" && componentTagger(),
    // dist/build.json — версия и сборка бандла: по нему программа для
    // компьютера знает, какой бандл встроен и какой пришёл по воздуху
    // (electron/ota.cjs).
    ({
      name: "hyax-build-info",
      generateBundle() {
        this.emitFile({ type: "asset", fileName: "build.json", source: JSON.stringify({ version: APP_VERSION, build: Number(appBuild) || 0 }) });
      },
    } satisfies Plugin),
  ].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  define: {
    __APP_BUILD__: JSON.stringify(appBuild),
  },
  // Добавляем настройки для Capacitor
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    emptyOutDir: true,
    // Важно для корректной работы роутинга в Capacitor
    rollupOptions: {
      output: {
        manualChunks: undefined,
      },
    },
  },
  // Абсолютный base ('/'): все платформы работают от корня своего origin
  // (web: https://huyax.e-tree.su/, Electron: app://hyax/, Capacitor: https://localhost/).
  // Относительный './' ломает перезагрузку на вложенных маршрутах вроде /profile/pets —
  // браузер/Electron запрашивает /profile/assets/index-*.js, получает index.html и падает
  // с MIME-ошибкой в белый экран (баг-репорт 305f7ace).
  base: '/',
}));