"""Локации Студии, местные истории и тексты про питомцев и хозяев."""
import hashlib

from django.db import migrations


# Заменяем только целые строки прежнего словаря. Не трогаем историю дневников.
REPLACEMENTS = {'Где-то там наверху решают мою судьбу. Судя по паузе, забыли пароль.': 'Хозяин решает, куда мы пойдём гулять. Я пока выбираю, куда его тянуть.',
 'Someone up there decides my fate. Judging by the pause, they forgot their password.': "My human is picking a walking route. I'm picking which way to pull.",
 '위에서 누가 내 운명을 정하나 봐. 이렇게 오래 걸리다니 비밀번호를 잊었나.': '주인이 산책 코스를 고르는 중이다. 나는 어느 쪽으로 끌고 갈지 고른다.',
 'Составляю список подвигов. Начало положено. В смысле, список лежит.': 'Составляю список дел на прогулку. Первым делом надо выгулять список.',
 "Started a list of heroic deeds. It's lying down already.": 'Making a list of errands for our walk. First I need to take the list outside.',
 '위업 목록을 만들었다. 벌써 종이가 드러누웠다.': '산책할 때 할 일을 적었다. 일단 목록부터 산책시켜야지.',
 'Говорят, за мной присматривают с небес. Можно мне оттуда подсказать, где выход?': 'Хозяин следит за мной по карте. Помашу синей точкой.',
 "They say someone's watching over me. Could I get directions to the exit?": "My human is tracking me on the map. I'll wave my little blue dot.",
 '하늘에서 날 지켜본다던데 출구 좀 알려 줄래?': '주인이 지도로 날 보고 있다. 파란 점을 흔들어 인사해야지.',
 '{Отправил|Отправила} молитву. Две галочки. Ну и кто теперь кого игнорирует?': '{Отправил|Отправила} хозяину фото пустой миски. Две галочки. Наполняю миску '
                                                                                'взглядом.',
 "Sent a prayer. Two ticks. Who's ignoring whom now?": 'Sent my human a photo of the empty bowl. Two ticks. Trying to fill it by staring.',
 '기도를 보냈다. 체크 두 개. 이제 누가 누굴 무시하는 거지?': '주인에게 빈 밥그릇 사진을 보냈다. 체크 두 개. 눈빛으로 밥을 채워 보는 중.',
 'Надо бы совершить что-нибудь бессмертное. Для начала — не умереть.': 'Хочу оставить след в истории. Хозяин просит хотя бы вытереть лапы.',
 'Time for an immortal deed. First step, stay alive.': 'I want to leave my mark on history. My human wants me to wipe my paws first.',
 '불멸의 업적을 남겨야지. 일단 죽지 말자.': '역사에 발자국을 남기고 싶은데 주인은 먼저 발을 닦으란다.',
 'Хозяин, а можно сегодня подвиг совершить лёжа?': 'Хозяин, а можно сегодня гулять лёжа?',
 "Owner, can I perform today's heroic deed lying down?": 'Can we take our walk lying down today, human?',
 '주인님, 오늘 영웅적 활약은 누워서 해도 될까?': '주인님, 오늘은 누워서 산책하면 안 될까?',
 'Оракул предсказал мне встречу с оракулом. Сбылось. Оплачено.': 'Трекер велел больше двигаться. {Привязал|Привязала} его к хвосту соседского пса. Норма за '
                                                                 'май выполнена.',
 "An oracle predicted I'd meet an oracle. Correct. Paid in full.": "My tracker said to move more. Tied it to the neighbour's dog's tail. May's target reached.",
 '예언자가 예언자를 만날 거랬다. 적중. 결제 완료.': '활동량을 늘리라길래 옆집 개 꼬리에 측정기를 달았다. 5월 목표 달성.',
 'В «{loc}» открылся храм удачи. На двери записка «Сегодня вам не повезло».': 'В «{loc}» открыли бюро находок. На вопрос, чей я питомец, {показал|показала} '
                                                                              'фотографию хозяина в тапках.',
 'A temple of luck opened in ‘{loc}’. The door reads ‘Not your day’.': 'The lost property desk in ‘{loc}’ asked who I belonged to. Showed a picture of my '
                                                                       'human in slippers.',
 '‘{loc}’에 행운의 신전이 열렸다. 문에 ‘오늘은 운이 없네요’라고 적혀 있다.': '‘{loc}’ 분실물 센터에서 누구네 반려동물이냐고 물었다. 슬리퍼를 신은 주인 사진을 보여 줬다.',
 '{Спас|Спасла} принцессу из башни. Попросила вернуть на место, там лучше ловит.': '{Снял|Сняла} кота с дерева. Попросил вернуть на ветку повыше, там лучше '
                                                                                   'ловит.',
 'Rescued a princess from a tower. She asked to go back for the signal.': 'Helped a cat down from a tree. He asked for a higher branch with better reception.',
 '탑에서 공주를 구했다. 거기가 신호가 좋다며 다시 올려 달랜다.': '나무에서 고양이를 내려 줬더니 신호가 좋은 높은 가지에 다시 올려 달랜다.',
 'Сдача с великого подвига': 'Сдача с покупки корма',
 'Change from a Great Deed': 'Change from the Pet Shop',
 '위업의 거스름돈': '사료 사고 남은 잔돈',
 'Удостоверение очевидца чуда': 'Пропуск к хозяйскому дивану',
 'Miracle Witness ID': 'Sofa Access Pass',
 '기적 목격자 신분증': '주인 소파 출입증',
 'Министерство мелких чудес': 'Министерство мелких пакостей',
 'Ministry of Minor Miracles': 'Ministry of Minor Mischief',
 '작은 기적부': '소소한 장난부',
 'Дежурный по чудесам': 'Дежурный по прогулкам',
 'Miracle Clerk': 'Walks Coordinator',
 '기적 당직자': '산책 당번',
 'Демон Непрочитанных Уведомлений': 'Пожиратель уведомлений',
 'Daemon of Unread Badges': 'Notification Gobbler',
 '안 읽은 알림 악마': '알림 먹보',
 'Чудес нет, приходите вчера.': 'Прогулка отменяется. Приходите вчера.',
 'Out of miracles. Come back yesterday.': 'Walk cancelled. Come back yesterday.',
 '기적 품절입니다. 어제 오세요.': '산책이 취소됐습니다. 어제 오세요.',
 'Заявки принимаем только на коленях.': 'Заявки заверять отпечатком лапы.',
 'Applications on your knees only.': 'All requests need a paw print.',
 '신청은 무릎을 꿇고 하세요.': '신청서에 발도장을 찍으세요.',
 'Червям, говорит, можно стоя.': 'Червям, говорит, можно просто полежать на бланке.',
 'Worms may stand, apparently.': 'Worms can just lie on the form.',
 '지렁이는 서 있어도 된단다.': '지렁이는 신청서에 누워도 된단다.',
 'А вот в моё время герои были покрупнее.': 'А вот в моё время питомцы были покрупнее.',
 'Heroes were bigger in my day.': 'Pets were bigger in my day.',
 '옛날 용사들은 더 컸어.': '옛날 반려동물은 더 컸어.',
 'Подъём, герой!': 'Подъём, лежебока!',
 'Rise, hero!': 'Rise and shine, sleepyhead!',
 '일어나라, 용사여!': '일어나, 잠꾸러기!',
 'Так вот кто воскрешает меня против воли.': 'Так вот кто каждое утро будит хозяина раньше меня.',
 "So that's who's reviving me against my will.": "So that's who wakes my human before I can.",
 '내 의사와 상관없이 부활시키는 범인이었군.': '나보다 먼저 주인을 깨우는 게 너였구나.',
 'Сюжет по швам трещит. Где главный герой?': 'Сюжет по швам трещит. Где питомец?',
 "The plot's coming apart. Where's the protagonist?": "The plot is coming apart. Where's the pet?",
 '줄거리가 터지려 해. 주인공은 어디 있지?': '줄거리가 터지려 해. 반려동물은 어디 있지?',
 'За три шага до подвига здравый смысл подал признаки жизни.': 'За три шага до клюва здравый смысл подал признаки жизни.',
 'Three steps from glory, common sense stirred.': 'Three steps from the beak, common sense stirred.',
 '위업을 세 걸음 앞두고 이성이 깨어났다.': '부리까지 세 걸음 남기고 이성이 깨어났다.',
 'Чудом {удержался|удержалась} от рукопожатия.': 'Еле {удержался|удержалась} от рукопожатия.',
 '{Вспомнил|Вспомнила} все грехи, включая будущие.': '{Вспомнил|Вспомнила}, что хозяин запретил подбирать еду. Впервые вовремя.',
 'Every sin flashed before me, including future ones.': "Remembered my human's rule about eating things off the ground. For once, just in time.",
 '앞으로 지을 죄까지 전부 떠올랐다.': '떨어진 걸 주워 먹지 말라는 주인의 말이 처음으로 제때 떠올랐다.',
 'Вам на какой круг?': 'Вам на какой этаж?',
 'Which circle of hell?': 'Which floor?',
 '지옥 몇 층으로 가세요?': '몇 층으로 가세요?',
 'Незаметно {нажал|нажала} кнопку «Вызов высших сил».': 'Незаметно {нажал|нажала} кнопку «Позвать хозяина».',
 'Quietly pressed the Divine Intervention button.': 'Quietly pressed the Call My Human button.',
 '슬쩍 ‘신의 개입’ 버튼을 눌렀다.': '슬쩍 주인 호출 버튼을 눌렀다.'}


OLD_LOCATIONS = ({'id': 'dump',
  'emoji': '☢️',
  'hunger_ok': True,
  'name': {'ru': 'Свалка артефактов', 'en': 'Artifact Scrapyard', 'ko': '아티팩트 고물상'}},
 {'id': 'subway',
  'emoji': '🚇',
  'hunger_ok': False,
  'name': {'ru': 'Забытая ветка метро', 'en': 'Forgotten Subway Line', 'ko': '잊혀진 지하철 노선'}},
 {'id': 'roofs',
  'emoji': '🏙️',
  'hunger_ok': False,
  'name': {'ru': 'Крыши спящего квартала', 'en': 'Sleeping District Rooftops', 'ko': '잠든 동네 옥상'}},
 {'id': 'swamp',
  'emoji': '🌿',
  'hunger_ok': False,
  'name': {'ru': 'Туманное болото мемов', 'en': 'Misty Meme Swamp', 'ko': '안개 낀 밈 늪지대'}},
 {'id': 'market',
  'emoji': '🛒',
  'hunger_ok': True,
  'name': {'ru': 'Блошиный рынок за гаражами', 'en': 'Flea Market Behind Garages', 'ko': '차고 뒤 벼룩시장'}},
 {'id': 'forest',
  'emoji': '🍄',
  'hunger_ok': True,
  'name': {'ru': 'Грибной лес с плохим Wi-Fi', 'en': 'Mushroom Forest (No Wi-Fi)', 'ko': '와이파이 안 터지는 버섯 숲'}},
 {'id': 'cordon',
  'emoji': '🚧',
  'hunger_ok': False,
  'name': {'ru': 'Периметр у старого ларька', 'en': 'Old Kiosk Perimeter', 'ko': '낡은 매점 외곽 구역'}},
 {'id': 'fridge_alley',
  'emoji': '🍽️',
  'hunger_ok': True,
  'name': {'ru': 'Переулок открытых холодильников', 'en': 'Open-Fridge Alley', 'ko': '열린 냉장고 골목'}},
 {'id': 'basement',
  'emoji': '💾',
  'hunger_ok': False,
  'name': {'ru': 'Подвал винтажных серверов', 'en': 'Vintage Server Basement', 'ko': '빈티지 서버 지하실'}},
 {'id': 'pier',
  'emoji': '⚓',
  'hunger_ok': True,
  'name': {'ru': 'Причал потерянных носков', 'en': 'Pier of Lost Socks', 'ko': '잃어버린 양말 부두'}})

# Эмодзи, названия, обитатели, находки, две обычные истории и при наличии
# третья для голодного рейда. После импорта все связи хранятся по кодам.
PLACES = [
    ("🧦", ("Архипелаг одиноких носков", "Archipelago of Lone Socks", "외톨이 양말 군도"),
     ["Носкоед непарный", "feral_vacuum", "Речная посылочница", "Ворон-старьёвщик"],
     ["Третий носок из пары", "half_clothespin", "Клубок коротких путей", "Иголка для сшивания судеб"],
     [
         ("Хозяин просил найти второй носок. Здесь все уверяют, что они первые.", "My human asked me to find the second sock. Everyone here claims to be the first.", "주인이 두 번째 양말을 찾아 달랬는데 여기선 다들 자기가 첫 번째란다."),
         ("Сушу карту на верёвке. Судя по прищепкам, на ней прибавилось два мыса.", "Hung the map out to dry. The pegs have added two new capes.", "지도를 널어 말렸더니 빨래집게 덕에 곶이 두 개 생겼다."),
     ]),
    ("🥒", ("Заповедник запрещённой колбасы", "Forbidden Sausage Reserve", "금지된 소시지 보호 구역"),
     ["expired_yogurt", "Гусь, которого нельзя гладить", "Бабушка последнего босса", "Улитка с ларьком"],
     ["Бутерброд маслом в обе стороны", "tushonka", "Одинокий пельмень", "fridge_compass"],
     [
         ("Колбасу здесь охраняют от питомцев. Меня взяли на испытательный срок. Секунд на восемь.", "Pets must stay away from the sausages. My trial as a guard lasted eight seconds.", "반려동물한테서 소시지를 지키는 일에 지원했다. 수습 기간은 8초였다."),
         ("На табличке «Руками не трогать». Хорошо, что у меня с собой нос.", "The sign says ‘Hands off’. Good thing I brought my nose.", "‘손대지 마세요’란다. 코를 가져오길 잘했다."),
         ("У входа попросили сдать всё съестное. {Сдал|Сдала} голодный взгляд. Вернули с процентами.", "They asked for all food at the gate. I handed in a hungry look and got it back with interest.", "입구에서 먹을 걸 맡기래서 배고픈 눈빛을 맡겼다. 이자까지 붙어 돌아왔다."),
     ]),
    ("🛋️", ("Впадина между диванных подушек", "Sofa Cushion Trench", "소파 틈 해구"),
     ["feral_vacuum", "Краб чужих карманов", "Привидение с пропиской", "Штопальщик сюжетных дыр"],
     ["Сдача с покупки корма", "dead_battery", "Пропуск к хозяйскому дивану", "candy_wrapper", "pocket_crouton"],
     [
         ("На глубине двух локтей обнаружен пульт. Хозяин, поднимай меня, новости начинаются!", "Remote found two elbows down. Pull me up, the news is starting!", "팔꿈치 두 개 깊이에서 리모컨 발견. 주인아, 끌어 올려 줘. 뉴스 시작해!"),
         ("Местные крошки сложились в слово «ПОМОГИТЕ». Я уже в пути.", "The crumbs have arranged themselves into the word HELP. I'm on my way.", "부스러기들이 모여 ‘살려 줘’라고 썼다. 가는 중이다."),
         ("У сухарика на дне дивана уже есть собственный коврик и тапочки. Жалко выселять.", "The crouton down here has its own rug and slippers. I can't evict it.", "소파 밑 빵 조각엔 전용 깔개와 슬리퍼까지 있다. 내쫓기 미안하다."),
     ]),
    ("🪧", ("Аллея ещё одного кружочка", "Just One More Lap Lane", "딱 한 바퀴만 더 거리"),
     ["Инспектор случайных встреч", "evil_alarm", "Дежурный по прогулкам", "Ёж-почтальон"],
     ["Перо попутного ветра", "Клубок коротких путей", "old_ticket", "Запасная минута до будильника"],
     [
         ("Третий раз проходим мимо дома. Каждый раз хозяин удивляется всё менее убедительно.", "Third lap past home. My human's surprised face is getting less convincing.", "집 앞을 세 번째 지났다. 주인의 놀란 표정이 점점 어색해진다."),
         ("{Запомнил|Запомнила} дерево у поворота. Оно меня тоже. Уже здороваемся.", "Memorised the tree on the corner. It remembers me too. We say hello now.", "모퉁이 나무를 기억해 뒀다. 나무도 날 기억한다. 이젠 인사하는 사이다."),
     ]),
    ("📮", ("Сортировочная станция «Уже выхожу»", "On My Way Sorting Office", "‘지금 나가’ 분류소"),
     ["unread_demon", "Комар с голосовым", "Ёж-почтальон", "Черепаха срочной доставки"],
     ["Коробка из-под сюрприза", "Билет на вчерашний поезд", "Бубенчик беззвучного режима", "Справка об отсутствии справки"],
     [
         ("Хозяйское «сейчас приду» лежит на полке крупногабаритных обещаний.", "My human's ‘back in a minute’ is on the oversized promises shelf.", "주인의 ‘금방 올게’가 대형 약속 선반에 놓여 있다."),
         ("В очереди передо мной голосовое на девять минут. Пустили без прослушивания.", "There's a nine-minute voice note ahead of me. They let me through without listening.", "앞에 9분짜리 음성 메시지가 줄을 섰다. 안 듣고 통과시켜 줬다."),
     ]),
    ("🛁", ("Курорт «Кто тут грязный?»", "Who's Muddy Now Spa", "‘누가 흙투성이야?’ 온천"),
     ["Отражение с задержкой", "squeaky_chair", "Речная посылочница", "Восьмирукий меняла"],
     ["thermos_cork", "Банка первого снега", "Третий носок из пары", "Ключ от чужого сна"],
     [
         ("Сначала меня заманили словом «курорт». Потом хозяин закатал рукава.", "First they lured me in with the word ‘spa’. Then my human rolled up both sleeves.", "온천이란 말에 넘어갔다. 그다음 주인이 소매를 걷었다."),
         ("После купания меня вытерли тремя полотенцами. Хозяину хватило одной шторы.", "It took three towels to dry me. My human made do with one curtain.", "날 말리는 데 수건 세 장이 들었다. 주인은 커튼 한 장이면 됐다."),
     ]),
    ("🥣", ("Каньон гремящих мисок", "Clattering Bowl Canyon", "달그락 밥그릇 협곡"),
     ["office_cooler", "pigeon_boss", "Пчела с пасеки желаний", "Бабушка последнего босса"],
     ["Пирожок с предысторией", "Мёд из одуванчиков", "dried_shrimp", "Кассета с шумом кухни"],
     [
         ("{Стукнул|Стукнула} по миске. С другого края каньона ответили половником. Связь есть.", "Tapped a bowl. A ladle answered from across the canyon. Contact established.", "밥그릇을 두드리자 협곡 건너편에서 국자가 답했다. 통신 성공."),
         ("Эхо повторяет за мной всё, кроме «я больше не буду». Тоже не верит.", "The echo repeats everything except ‘I won't do it again’. It doesn't believe me either.", "메아리도 ‘다시는 안 그럴게’만은 따라 하지 않는다. 얘도 안 믿나 봐."),
         ("Эхо трижды позвало ужинать. {Прибежал|Прибежала} во все три места.", "The echo called me to dinner three times. I ran to all three places.", "메아리가 세 번 밥 먹으라고 불렀다. 세 군데 다 뛰어갔다."),
     ]),
    ("🖨️", ("Бюро выдачи разрешений на «нельзя»", "Forbidden Things Permit Office", "‘안 돼’ 허가 발급소"),
     ["Инспектор случайных встреч", "Глашатай мелкого шрифта", "Краб с двойной бухгалтерией", "Дежурный по прогулкам"],
     ["Справка об отсутствии справки", "Пропуск к хозяйскому дивану", "Лупа для поиска совести", "old_ticket"],
     [
         ("В графе «Причина порчи тапка» {указал|указала} «Второй начал». Дело передали в обувной отдел.", "Under ‘Reason for slipper damage’ I wrote ‘The other one started it’. Forwarded to footwear.", "슬리퍼 파손 사유에 ‘다른 한 짝이 먼저 시작함’이라고 썼다. 신발 부서로 넘어갔다."),
         ("Разрешение залезть на стол готово. Забрать можно со стола. Хитро.", "My permit to climb on the table is ready. Collection is on the table. Clever.", "식탁에 올라갈 허가증이 나왔다. 식탁 위에서 찾아가란다. 영리하군."),
     ]),
    ("🧊", ("Ледник за дальней стенкой морозилки", "Back-of-the-Freezer Glacier", "냉동실 안쪽 빙하"),
     ["expired_yogurt", "Лифт на минус тринадцатый", "Кит потерянных посылок", "Ворон-старьёвщик"],
     ["Банка первого снега", "Одинокий пельмень", "tomato_juice", "thermos_cork"],
     [
         ("Из ледника торчит ложка с хозяйскими инициалами. Экспедиция здесь уже была.", "A spoon with my human's initials sticks out of the ice. Someone got here first.", "얼음에 주인 이니셜이 새겨진 숟가락이 꽂혀 있다. 선발대가 왔었군."),
         ("Местные пельмени сбились в стаю. Поодиночке им, видите ли, холодно.", "The dumplings have formed a pack. Apparently it's cold on your own.", "만두들이 무리를 지었다. 혼자 있으면 춥다나."),
         ("В коробке от мороженого опять укроп. Хозяин, ну сколько можно попадаться на одно и то же?", "Dill in the ice cream tub again. How do we keep falling for this, human?", "아이스크림 통에 또 딜이 들어 있다. 주인아, 우리 언제까지 속을 거야?"),
     ]),
    ("🎭", ("Театр одного виноватого лица", "Theatre of One Guilty Face", "미안한 표정 하나로 극장"),
     ["Отражение с задержкой", "comment_troll", "Штопальщик сюжетных дыр", "Привидение с пропиской"],
     ["Лупа для поиска совести", "Кассета с шумом кухни", "Бубенчик беззвучного режима", "candy_wrapper"],
     [
         ("В первом ряду хозяин и погрызенный провод. Импровизировать будет сложно.", "My human and a chewed cable are in the front row. Tough crowd for improv.", "맨 앞줄에 주인과 씹힌 전선이 있다. 즉흥 연기는 어렵겠다."),
         ("Сцена раскаяния удалась. Цветами не закидали, но один тапок прилетел. Целый!", "The remorse scene went well. No flowers, but one slipper landed on stage. An intact one!", "반성 장면은 성공했다. 꽃 대신 슬리퍼가 날아왔다. 멀쩡한 거다!"),
     ]),
    ("🍗", ("Вокзал встречающих курицу-гриль", "Roast Chicken Arrivals Hall", "통닭 마중역"),
     ["pigeon_boss", "Гусь, которого нельзя гладить", "Бабушка последнего босса", "Черепаха срочной доставки"],
     ["Бутерброд маслом в обе стороны", "tushonka", "instant_noodles", "Билет на вчерашний поезд"],
     [
         ("Поезд ещё за поворотом, а встречающие уже виляют всем перроном.", "The train is still round the bend and the entire platform is wagging.", "기차는 아직 모퉁이 너머인데 승강장 전체가 꼬리를 흔든다."),
         ("Диктор попросил отойти от жёлтой линии. Она оказалась полоской сыра.", "The announcer told us to stand back from the yellow line. It's a strip of cheese.", "노란 선에서 물러나란다. 알고 보니 치즈 한 줄이었다."),
         ("Объявили посадку. Все сели. Лакомство пока никому не дали.", "They said ‘take a seat’. We all sat. Nobody's had a treat yet.", "앉으라고 해서 다들 앉았다. 아직 아무도 간식을 못 받았다."),
     ]),
    ("🧺", ("Долина только что выстиранного белья", "Fresh Laundry Valley", "갓 빤 빨래 골짜기"),
     ["bag_of_bags", "Носкоед непарный", "Пчела с пасеки желаний", "Штопальщик сюжетных дыр"],
     ["half_clothespin", "Третий носок из пары", "Иголка для сшивания судеб", "Клубок коротких путей"],
     [
         ("В долине белым-бело. За мной тянется наглядное объяснение, зачем надо мыть лапы.", "The valley is pure white. Behind me, a clear demonstration of why paws need washing.", "골짜기가 새하얗다. 뒤를 보니 왜 발을 씻어야 하는지 한눈에 알겠다."),
         ("Ветер надул пододеяльник. До дома лететь минут пять, если не отстегнут.", "The duvet cover caught the wind. Five minutes home if nobody unclips it.", "이불 커버에 바람이 찼다. 집게만 안 풀면 5분 뒤 집이다."),
     ]),
    ("🪴", ("Ботанический сад «Я не копал»", "I Didn't Dig Botanical Gardens", "‘내가 안 팠어’ 식물원"),
     ["Краб чужих карманов", "Комар с голосовым", "Ёж-почтальон", "Улитка с ларьком"],
     ["Перо попутного ветра", "thermos_cork", "Карманная яма с лестницей", "Мёд из одуванчиков"],
     [
         ("Рядом с каждой ямкой табличка с именем автора. У меня уже персональная аллея.", "Each hole has a plaque naming its creator. I have my own avenue now.", "구덩이마다 작가 이름표가 있다. 벌써 내 전용 산책로가 생겼다."),
         ("Фикус узнал меня по следам. А ведь дома мы оба делали вид, что незнакомы.", "The ficus recognised my tracks. At home we'd both pretended we'd never met.", "고무나무가 발자국을 알아봤다. 집에서는 서로 모르는 척했는데."),
     ]),
    ("🛒", ("Супермаркет за шуршащей дверью", "Beyond the Rustling Door Supermarket", "바스락문 너머 슈퍼"),
     ["bag_of_bags", "Краб чужих карманов", "Восьмирукий меняла", "Улитка с ларьком"],
     ["Чек на бесплатный пакет", "Крендель с узелком на память", "cosmic_bar", "Сдача с покупки корма"],
     [
         ("Хозяин прислал список покупок. В конце стоит «и ничего больше». Ищу отдел.", "My human's shopping list ends with ‘and nothing else’. Looking for that aisle.", "주인이 보낸 장보기 목록 끝에 ‘다른 건 안 돼’가 있다. 그 코너를 찾는 중이다."),
         ("Касса самообслуживания попросила убрать лишнее с весов. Пришлось слезть.", "Self-checkout detected an unexpected item on the scales. I got off.", "무인 계산대가 저울 위의 물건을 치우라길래 내려왔다."),
         ("На дегустации начали узнавать меня в лицо. Захожу задом.", "They know my face at the sample counter now. Going in backwards.", "시식대에서 내 얼굴을 알아보기 시작했다. 뒤로 들어간다."),
     ]),
]


def rewrite(value):
    if isinstance(value, dict):
        return {key: rewrite(v) for key, v in value.items()}
    if isinstance(value, list):
        return [rewrite(v) for v in value]
    return REPLACEMENTS.get(value, value) if isinstance(value, str) else value


def seed(apps, schema_editor):
    rows = apps.get_model("chat", "PetRpgPoolEntry").objects.using(schema_editor.connection.alias)
    for row in rows.select_for_update():
        updated = rewrite(row.payload)
        if updated != row.payload:
            row.payload = updated
            row.save(update_fields=["payload"])

    for loc in OLD_LOCATIONS:
        rows.get_or_create(code=loc["id"], defaults={"kind": "location", "source": "seed_0200", "payload": loc})

    def add(kind, key, payload):
        prefix = "ev" if kind == "event" else "loc"
        code = prefix + "_" + hashlib.sha1(f"{kind}:{key.lower()}".encode()).hexdigest()[:12]
        if kind == "location":
            payload["id"] = code
        rows.get_or_create(code=code, defaults={"kind": kind, "source": "seed_0200", "payload": payload})
        return code

    catalogues = {
        kind: {p["name"]["ru"]: code for code, p in rows.filter(kind=kind).values_list("code", "payload")}
        for kind in ("monster", "item")
    }

    def resolve(kind, keys):
        catalogue = catalogues[kind]
        return [catalogue.get(k, k) for k in keys if k in catalogue or k in catalogue.values() or (kind == "item" and k.isascii())]

    for emoji, (ru, en, ko), monsters, items, scenes in PLACES:
        events = []
        for index, (text, english, korean) in enumerate(scenes):
            mode = "hunger" if index == 2 else "expedition"
            events.append(add("event", ":" + text, dict(ru=text, en=english, ko=korean, mode=mode, location_only=True)))
        add("location", ru, dict(emoji=emoji, name=dict(ru=ru, en=en, ko=ko), hunger_ok=len(scenes) == 3,
                                 monster_codes=resolve("monster", monsters), item_codes=resolve("item", items),
                                 event_codes=events))


class Migration(migrations.Migration):
    dependencies = [("chat", "0199_monster_dialogues")]
    operations = [migrations.RunPython(seed, migrations.RunPython.noop)]
