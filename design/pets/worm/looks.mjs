// Превью украшений и окрасов червяка: каждая строка — набор надетого, колонки — позы.
//   node design/pets/worm/looks.mjs <out.png> [coats|acc]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");
const { chromium } = await import(process.env.PLAYWRIGHT_CORE || "/Users/andrejcerenev/.npm/_npx/e41f203b7505f1fb/node_modules/playwright-core/index.mjs");
const dir = path.join(repo, "sux-chat-app/public/pets/worm");
const man = JSON.parse(fs.readFileSync(`${dir}/manifest.json`, "utf8"));
const [out, mode = "acc"] = process.argv.slice(2);
const poseNames = mode === "coats" ? ["sit", "walk", "sleep"] : ["sit", "walk", "sulk"];
const poses = Object.fromEntries(poseNames.map((p) => [p, JSON.parse(fs.readFileSync(`${dir}/${man.poses[p].file}`, "utf8"))]));
const rows = mode === "coats"
  ? Object.keys(man.coats).map((c) => ({ label: c, coat: c, acc: null, sex: "m" }))
  : [
      { label: "по умолч.", acc: null, sex: "m" },
      { label: "девочка", acc: null, sex: "f" },
      { label: "наушники+$", acc: ["headphones", "bling"], sex: "m" },
      { label: "бандана+очки", acc: ["bandana", "chain", "shades"], sex: "m" },
      { label: "корона+$", acc: ["crown", "bling"], sex: "m" },
      { label: "ничего", acc: [], sex: "m" },
      { label: "всё сразу", acc: ["cap", "bling", "shades"], sex: "f" },
    ];
const lottie = fs.readFileSync(path.join(repo, "sux-chat-app/node_modules/lottie-web/build/player/lottie.min.js"), "utf8");
const look = fs.readFileSync(path.join(repo, "design/pets/tools/look.js"), "utf8");
const b = await chromium.launch();
const page = await b.newPage({ viewport: { width: 130 + 3 * 180, height: 200 }, deviceScaleFactor: 2 });
await page.setContent(`<html><body style="margin:0;background:#EFEBE4;font:14px -apple-system,sans-serif"><div id=g></div></body></html>`);
await page.addScriptTag({ content: lottie });
await page.addScriptTag({ content: look });
await page.evaluate(({ poses, man, rows }) => {
  const g = document.getElementById("g");
  for (const r of rows) {
    const row = document.createElement("div");
    row.style.cssText = "display:flex;align-items:center;border-bottom:1px solid #d8d2c8";
    const lab = document.createElement("div");
    lab.textContent = r.label;
    lab.style.cssText = "width:130px;padding-left:8px;font-weight:600";
    row.appendChild(lab);
    for (const [name, data] of Object.entries(poses)) {
      const cell = document.createElement("div");
      cell.style.cssText = "position:relative;width:180px;height:216px";
      const bub = document.createElement("div");
      bub.style.cssText = "position:absolute;left:12px;right:12px;top:180px;bottom:0;border-radius:14px 14px 0 0;background:#2F6B57";
      const box = document.createElement("div");
      box.style.cssText = "position:absolute;inset:0";
      cell.append(bub, box);
      row.appendChild(cell);
      const shaped = PetLook.shapePet(JSON.parse(JSON.stringify(data)), man, { sex: r.sex, coat: r.coat || null, acc: r.acc });
      const a = lottie.loadAnimation({ container: box, renderer: "svg", loop: false, autoplay: false, animationData: shaped });
      a.goToAndStop(0, true);
    }
    g.appendChild(row);
  }
}, { poses, man, rows });
await page.waitForTimeout(600);
await page.screenshot({ path: out, fullPage: true });
await b.close();
console.log("ok", out);
