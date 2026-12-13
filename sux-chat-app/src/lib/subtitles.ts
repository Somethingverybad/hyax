/** Конвертация локальных субтитров (.srt / .vtt) в Blob URL формата WebVTT
 *  для нативного <track> в видеоплеере комнаты. */

export function srtToVtt(raw: string): string {
  const normalized = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  if (/^WEBVTT/i.test(normalized)) return normalized;
  const blocks = normalized.split(/\n{2,}/);
  const out: string[] = ["WEBVTT", ""];
  for (const block of blocks) {
    const lines = block.split("\n").map((l) => l.trimEnd());
    if (!lines.length) continue;
    let startIdx = 0;
    if (/^\d+$/.test(lines[0].trim()) && lines.length > 1 && lines[1].includes("-->")) {
      startIdx = 1;
    }
    const timeLine = lines[startIdx];
    if (!timeLine || !timeLine.includes("-->")) continue;
    const vttTime = timeLine.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2");
    out.push(vttTime, ...lines.slice(startIdx + 1), "");
  }
  return out.join("\n");
}

export async function createSubtitleBlobUrl(file: File): Promise<string> {
  const text = await file.text();
  const isVtt = /\.vtt$/i.test(file.name) || /^WEBVTT/i.test(text.trimStart());
  const vtt = isVtt ? text : srtToVtt(text);
  const blob = new Blob([vtt], { type: "text/vtt;charset=utf-8" });
  return URL.createObjectURL(blob);
}
