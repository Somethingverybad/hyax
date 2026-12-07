// Сборка расширения в dist/: скрипты — esbuild (общий код субтитров берём
// прямо из приложения, sux-chat-app/src/lib/live), остальное — копией.
import { build, context } from "esbuild";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const watch = process.argv.includes("--watch");
rmSync("dist", { recursive: true, force: true });
mkdirSync("dist/icons", { recursive: true });
cpSync("static", "dist", { recursive: true });
for (const size of [16, 32, 48, 128]) cpSync(`../sux-chat-app/assets/icons/${size}x${size}.png`, `dist/icons/${size}.png`);

// Разработка: WYX_API — свой сервер вместо боевого; WYX_TEST_PAGES=1 — ещё и
// субтитры на страницах localhost (проверочный звонок, scripts/e2e).
const apiOverride = process.env.WYX_API || "";
if (apiOverride || process.env.WYX_TEST_PAGES) {
  const manifest = JSON.parse(readFileSync("dist/manifest.json", "utf8"));
  if (apiOverride) manifest.host_permissions.push(`${new URL(apiOverride).origin}/*`);
  if (process.env.WYX_TEST_PAGES) for (const cs of manifest.content_scripts) cs.matches.push("http://localhost/*");
  writeFileSync("dist/manifest.json", JSON.stringify(manifest, null, 2));
}

const options = {
  entryPoints: ["background", "hook", "page", "tab-overlay", "offscreen", "popup"].map((n) => `src/${n}.ts`),
  outdir: "dist",
  bundle: true,
  format: "iife",
  target: "chrome110",
  legalComments: "none",
  define: { "process.env.WYX_API": JSON.stringify(apiOverride) },
  logLevel: "info",
};
if (watch) await (await context(options)).watch();
else await build(options);
