// DevTools в ВК. Выберите заголовок нужного набора в Elements, затем выполните в Console.
// Сохраняет только название и ID. Не читает переписку и не отправляет данные.
(async (selected) => {
  const header = selected?.closest('[data-index]');
  const isHeader = el => !!el?.querySelector('[data-header="true"]');
  const list = header?.parentElement;
  const scroll = list?.closest('[class*="StickersKeyboard__scroll"]');
  if (!scroll || !isHeader(header)) throw Error('Выберите название набора в Elements');
  const start = Number(header.dataset.index);
  const title = header.textContent.trim();
  const old = scroll.scrollTop;
  const rows = new Map();
  let end = Infinity;
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  function read() {
    if (!list.isConnected) throw Error('Клавиатура закрыта');
    for (const el of list.children) {
      const i = Number(el.dataset.index);
      if (!Number.isInteger(i) || i < start) continue;
      if (i === start) {
        if (!isHeader(el) || el.textContent.trim() !== title) throw Error('Список изменился');
        continue;
      }
      if (isHeader(el)) { end = Math.min(end, i); continue; }
      if (i >= end) continue;
      const tiles = el.querySelectorAll('[class*="StickersKeyboardRow__sticker--"]');
      const ids = Array.from(tiles, tile => {
        const test = tile.dataset.testid || tile.querySelector('[data-testid^="sticker-"]')?.dataset.testid;
        const id = test?.match(/^sticker-(?:animated-)?([1-9]\d{0,11})$/)?.[1];
        const src = tile.querySelector('img[src*="/sticker/"]')?.src;
        return Number(id || src?.match(/^https:\/\/vk\.(?:ru|com)\/sticker\/1-([1-9]\d{0,11})-\d+b?(?:\?|$)/)?.[1]);
      });
      if (ids.length && ids.every(Boolean)) rows.set(i, ids);
    }
  }
  async function step(direction) {
    const before = scroll.scrollTop;
    scroll.scrollTop += direction * Math.max(50, Math.floor(scroll.clientHeight / 2));
    await wait(240);
    read();
    return Math.abs(before - scroll.scrollTop) > 1;
  }
  try {
    await wait(300);
    read();
    for (let n = 0; n < 100 && !rows.has(start + 1); n++) {
      if (!(await step(-1))) break;
    }
    if (!rows.has(start + 1)) throw Error('Не видна первая строка. Выберите заголовок в начале набора.');
    for (let n = 0; n < 100; n++) {
      if (Number.isFinite(end) && Array.from({length: end-start-1}, (_,k) => rows.has(start+k+1)).every(Boolean)) break;
      if (!(await step(1))) break;
    }
    if (!Number.isFinite(end)) throw Error('Не найден следующий заголовок. Граница набора неизвестна.');
    const ids = [];
    for (let i = start+1; i < end; i++) {
      if (!rows.has(i)) throw Error('Не удалось прочитать строку ' + i);
      ids.push(...rows.get(i));
    }
    if (!ids.length || ids.length > 250 || new Set(ids).size !== ids.length) throw Error('Проверьте размер набора и повторы');
    const blob = new Blob([JSON.stringify({title, ids}, null, 2)], {type:'application/json'});
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'vk-pack-' + ids[0] + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
    return {title, rows: end-start-1, count: ids.length};
  } finally { scroll.scrollTop = old; }
})($0)
