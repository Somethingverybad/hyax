// GIF каждой позы пака на «пузыре» — превью для человека (design/pets/PIPELINE.md, шаг 6).
//
//   PLAYWRIGHT_CORE=<…/playwright-core/index.mjs> node design/pets/tools/pose-gifs.mjs <папка пака> <папка для GIF>
//
// Нужны playwright-core (версия под установленный chromium) и ffmpeg. Имена файлов —
// «NN <подпись> (<поза>).gif»; подписи — в titles ниже, неизвестная поза подписывается ключом.
import fs from "node:fs"; import path from "node:path"; import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const [dir, out, coat = ""] = process.argv.slice(2);
const { chromium } = await import(process.env.PLAYWRIGHT_CORE || "playwright-core");
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const man = JSON.parse(fs.readFileSync(`${dir}/manifest.json`, "utf8"));
const lottie = fs.readFileSync(`${repo}/sux-chat-app/node_modules/lottie-web/build/player/lottie.min.js`, "utf8");
const look = fs.readFileSync(`${repo}/design/pets/tools/look.js`, "utf8");
fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch();
const page = await b.newPage({ viewport: { width: 300, height: 320 }, deviceScaleFactor: 1 });
await page.setContent(`<html><body style="margin:0;background:#EFEBE4"><div id=st style="position:relative;width:300px;height:320px">
<div style="position:absolute;left:30px;right:30px;top:240px;height:60px;border-radius:18px;background:#2F6B57"></div>
<div id=pet style="position:absolute;left:30px;top:0;width:240px;height:288px"></div></div></body></html>`);
await page.addScriptTag({ content: lottie }); await page.addScriptTag({ content: look });
const titles = { lie: "сидит на краю (скучает)", belly: "танцует", sit: "стоит", purr: "радуется (тап)", walk: "идёт боком", scratch: "капризничает (голодна)", eat: "ест", sick: "болеет", bury: "дразнится (обижена, прикол)", sleep: "спит", sad: "грустит", dizzy: "голова кругом (прикол)" };
let i = 0;
for (const [k, p] of Object.entries(man.poses)) {
  i++;
  let data = JSON.parse(fs.readFileSync(`${dir}/${p.file}`, "utf8"));
  const n = await page.evaluate(({ data, man, coat }) => {
    const d = (typeof recolorForLook === "function" && coat) ? recolorForLook(data, man, coat) : data;
    document.getElementById("pet").innerHTML = "";
    window.anim = lottie.loadAnimation({ container: document.getElementById("pet"), renderer: "svg", loop: false, autoplay: false, animationData: d });
    return d.op - d.ip;
  }, { data, man, coat });
  const tmp = fs.mkdtempSync(path.join(out, ".f-"));
  const step = 2; // 15 к/с
  for (let f = 0, j = 0; f < n; f += step, j++) {
    await page.evaluate((f) => window.anim.goToAndStop(f, true), f);
    await page.screenshot({ path: `${tmp}/${String(j).padStart(3, "0")}.png`, clip: { x: 0, y: 0, width: 300, height: 320 } });
  }
  const name = `${String(i).padStart(2, "0")} ${titles[k] || k} (${k}).gif`;
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", "15", "-i", `${tmp}/%03d.png`, "-vf",
    "split[a][b];[a]palettegen=reserve_transparent=0[p];[b][p]paletteuse", "-loop", "0", path.join(out, name)]);
  fs.rmSync(tmp, { recursive: true });
  console.log(name);
}
await b.close();
