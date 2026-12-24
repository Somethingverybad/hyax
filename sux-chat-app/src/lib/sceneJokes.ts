import type { Scene } from "./actionScenes";

// Each row is the same joke in Russian, English and Korean. Keep row order stable.
const jokes: Record<Scene, [string, string, string][]> = {
  mewing: [
    ["@{who} отвечает @{whom} подбородком", "@{who} replies to @{whom} in jawline", "@{who} 님이 @{whom} 님에게 턱선으로 답해요"],
    ["@{whom} ждёт ответ. У @{who} 47-й день мьюинга", "@{whom} waits for a reply. @{who} is on day 47 of mewing", "@{whom} 님은 답장 대기 중. @{who} 님은 뮤잉 47일째"],
    ["@{who} режет пиццу для @{whom} линией челюсти", "@{who} slices pizza for @{whom} with a jawline", "@{who} 님이 턱선으로 @{whom} 님의 피자를 잘라요"],
    ["@{who} шлёт @{whom} голосовое на 0 секунд", "@{who} sends @{whom} a 0-second voice note", "@{who} 님이 @{whom} 님에게 0초짜리 음성 메시지를 보내요"],
    ["@{who} молчит. @{whom} включает субтитры", "@{who} goes silent. @{whom} turns on subtitles", "@{who} 님이 침묵하자 @{whom} 님이 자막을 켜요"],
  ],
  mog: [
    ["@{who} могает @{whom} даже на фото в паспорте", "@{who} mogs @{whom} even in a passport photo", "@{who} 님이 여권 사진으로도 @{whom} 님을 압도해요"],
    ["@{who} могает @{whom}. Фронталка просит пощады", "@{who} mogs @{whom}. The selfie cam begs for mercy", "@{who} 님이 @{whom} 님을 압도하자 전면 카메라가 살려 달래요"],
    ["@{who} могает @{whom} на минималках", "@{who} mogs @{whom} on low settings", "@{who} 님이 최저 사양으로 @{whom} 님을 압도해요"],
  ],
  gigachad: [
    ["@{who} открывает дверь для @{whom}. Вместе со стеной", "@{who} holds the door for @{whom}. Wall included", "@{who} 님이 @{whom} 님에게 문을 열어 줘요. 벽까지 통째로"],
    ["@{who} несёт все пакеты @{whom} за один заход", "@{who} carries all of @{whom}’s groceries in one trip", "@{who} 님이 @{whom} 님의 장바구니를 한 번에 다 들어요"],
    ["@{who} страхует @{whom} в жиме лёжа. Одной бровью", "@{who} spots @{whom} on bench press with one eyebrow", "@{who} 님이 눈썹 하나로 @{whom} 님의 벤치프레스를 보조해요"],
  ],
  sigma: [
    ["@{who} оставляет @{whom} на прочитано вживую", "@{who} leaves @{whom} on read in person", "@{who} 님이 눈앞에 있는 @{whom} 님을 읽씹해요"],
    ["@{who} выходит из чата @{whom} под свой саундтрек", "@{who} exits @{whom}’s chat to a personal theme song", "@{who} 님이 전용 BGM과 함께 @{whom} 님의 채팅방을 나가요"],
    ["@{who} кивает @{whom} и уходит в закат. Сейчас утро", "@{who} nods at @{whom} and rides into the sunset at 8 AM", "@{who} 님이 @{whom} 님에게 끄덕이고 노을 속으로 떠나요. 아침 8시에"],
  ],
  farm: [
    ["@{who} начисляет @{whom} +9999 ауры за «спасибо» водителю", "@{who} gives @{whom} +9999 aura for thanking the bus driver", "@{who} 님이 기사님께 인사한 @{whom} 님에게 아우라 +9999 지급"],
    ["@{who} поливает @{whom}. Выросло 9999 ауры", "@{who} waters @{whom}. 9999 aura sprouts", "@{who} 님이 @{whom} 님에게 물을 주니 아우라 9999가 자라요"],
    ["@{who} выдаёт @{whom} +9999 ауры за выход без опоздания", "@{who} awards @{whom} +9999 aura for being on time", "@{who} 님이 제시간에 온 @{whom} 님에게 아우라 +9999 지급"],
  ],
  minus: [
    ["@{who} списывает у @{whom} 9999 ауры за «и вам» официанту", "@{who} docks @{whom} 9999 aura for telling the waiter “you too”", "@{who} 님이 식사 맛있게 하란 말에 “그쪽도요” 한 @{whom} 님의 아우라 9999 차감"],
    ["@{who} видит, как @{whom} тянет дверь «от себя». −9999 ауры", "@{who} sees @{whom} pull a push door. −9999 aura", "@{who} 님이 미는 문을 당긴 @{whom} 님을 봤어요. 아우라 −9999"],
    ["@{who} ловит @{whom} на лайке своей авы. −9999 ауры", "@{who} catches @{whom} liking their own selfie. −9999 aura", "@{who} 님이 자기 셀카에 좋아요 누른 @{whom} 님을 발견. 아우라 −9999"],
  ],
  overdrive: [
    ["@{who} разгоняет @{whom} до трёх «ахах» в секунду", "@{who} boosts @{whom} to three LOLs per second", "@{who} 님이 @{whom} 님을 초당 ㅋㅋㅋ 세 번으로 가속해요"],
    ["@{who} включает турбо. @{whom} уже отвечает на завтра", "@{who} hits turbo. @{whom} replies to tomorrow’s texts", "@{who} 님이 터보를 켜자 @{whom} 님이 내일 메시지에 답해요"],
    ["@{who} разгоняет @{whom}. Кулер взлетает первым", "@{who} overclocks @{whom}. The fan takes off first", "@{who} 님이 @{whom} 님을 오버클럭하자 쿨러가 먼저 날아가요"],
  ],
  cold: [
    ["@{who} пишет «ок». У @{whom} выпадает снег", "@{who} texts “k”. It starts snowing at @{whom}’s place", "@{who} 님이 “ㅇ”을 보내자 @{whom} 님 집에 눈이 내려요"],
    ["@{who} ставит диалог с @{whom} на режим «пельмени»", "@{who} puts the chat with @{whom} in the frozen food aisle", "@{who} 님이 @{whom} 님과의 대화를 냉동 만두 옆에 넣어요"],
    ["@{who} отвечает так сухо, что у @{whom} сухой лёд", "@{who} replies so dry that @{whom} gets dry ice", "@{who} 님의 건조한 답장에 @{whom} 님은 드라이아이스를 받아요"],
  ],
  nuke: [
    ["@{who} жмёт красную кнопку. У @{whom} готов попкорн", "@{who} hits the red button. @{whom}’s popcorn is ready", "@{who} 님이 빨간 버튼을 누르자 @{whom} 님의 팝콘이 완성돼요"],
    ["@{who} сносит базу @{whom}. Даже в «Заметках»", "@{who} nukes @{whom}’s base. Even the backup in Notes", "@{who} 님이 메모장 백업까지 @{whom} 님의 기지를 날려요"],
    ["@{who} кидает атомку в @{whom}. Пинг спасает", "@{who} nukes @{whom}. Saved by lag", "@{who} 님이 핵을 쐈지만 렉이 @{whom} 님을 살려요"],
  ],
  check: [
    ["@{who} проверяет @{whom} на чада. Тест просит автограф", "@{who} gives @{whom} a Chad test. The test asks for an autograph", "@{who} 님이 @{whom} 님을 테스트하자 시험지가 사인을 요청해요"],
    ["@{who} сканирует @{whom}. Бицепс не влезает", "@{who} scans @{whom}. Biceps out of frame", "@{who} 님이 @{whom} 님을 스캔해요. 이두근이 화면 밖으로 나가요"],
    ["@{who} просит @{whom} пройти капчу «Я не качок»", "@{who} asks @{whom} to prove they’re not a bodybuilder", "@{who} 님이 @{whom} 님에게 헬창이 아님을 증명하래요"],
  ],
  cooked: [
    ["@{who} жарит @{whom}. Гордон Рамзи молча кивает", "@{who} roasts @{whom}. Gordon Ramsay nods silently", "@{who} 님이 @{whom} 님을 굽자 고든 램지가 조용히 끄덕여요"],
    ["@{who} готовит @{whom} до корочки. Чат просит рецепт", "@{who} cooks @{whom} until crispy. Chat wants the recipe", "@{who} 님이 @{whom} 님을 바삭하게 굽자 다들 레시피를 물어봐요"],
    ["@{who} ставит таймер. @{whom} уже готов", "@{who} sets a timer. @{whom} is already cooked", "@{who} 님이 타이머를 맞추기도 전에 @{whom} 님은 이미 다 익었어요"],
  ],
  ascend: [
    ["@{who} возносит @{whom} выше зоны покрытия", "@{who} lifts @{whom} beyond cell coverage", "@{who} 님이 @{whom} 님을 통신권 밖까지 띄워요"],
    ["@{who} отправляет @{whom} в облако. Места нет", "@{who} uploads @{whom} to the cloud. Storage full", "@{who} 님이 @{whom} 님을 클라우드에 올려요. 용량 부족"],
    ["@{who} запускает @{whom} на орбиту без обратного билета", "@{who} launches @{whom} into orbit on a one-way ticket", "@{who} 님이 편도 티켓으로 @{whom} 님을 궤도에 올려요"],
  ],
  cinema: [
    ["@{who} вручает @{whom} «Оскар» за роль занятого человека", "@{who} gives @{whom} an Oscar for pretending to be busy", "@{who} 님이 바쁜 척 연기로 @{whom} 님에게 오스카상을 줘요"],
    ["@{who} хлопает стоя. @{whom} просто ставит точку", "@{who} gives @{whom} a standing ovation for a full stop", "@{who} 님이 마침표 하나 찍은 @{whom} 님에게 기립 박수를 보내요"],
    ["@{who} ждёт сцену после титров. @{whom} всё ещё печатает", "@{who} waits for the post-credits scene. @{whom} is still typing", "@{who} 님은 쿠키 영상 대기 중. @{whom} 님은 아직 입력 중"],
  ],
};

export function sceneJoke(scene: Scene, lang: string, key: string): string {
  // The same message must keep its punchline across viewers, renders and locales.
  let hash = 0;
  for (const ch of key) hash = (Math.imul(hash, 31) + ch.charCodeAt(0)) >>> 0;
  const rows = jokes[scene];
  return rows[hash % rows.length][lang === "ko" ? 2 : lang === "en" ? 1 : 0];
}
