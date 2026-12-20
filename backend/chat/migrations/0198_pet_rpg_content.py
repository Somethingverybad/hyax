"""Новый словарь дневника. После импорта записи живут только в Студии."""
import hashlib

from django.db import migrations, models


# Вид, режим, RU, EN, KO
THOUGHTS = [
    ("all", "all", "Кто-то печатает уже семь минут. Надеюсь, пряник.", "Someone's been typing for seven minutes. Hope it's a recipe.", "누가 7분째 입력 중이야. 레시피였으면 좋겠다."),
    ("all", "all", "В чате тишина. Слышно, как у кого-то остывает чай.", "The chat is so quiet I can hear someone's tea cooling.", "채팅방이 어찌나 조용한지 누군가의 차가 식는 소리까지 들려."),
    ("all", "all", "У меня два плана на вечер. Оба на одном боку.", "Two plans for tonight. Both on my left side.", "오늘 저녁 계획이 두 개야. 둘 다 왼쪽으로 누워서 할 거야."),
    ("all", "all", "Интересно, за сколько шагов можно дойти до «скоро»?", "How many steps does it take to get to ‘soon’?", "‘곧’까지는 몇 걸음이나 걸릴까?"),
    ("all", "all", "{Отправил|Отправила} себе сердечко. Чего-то сижу, жду ответа.", "Sent myself a heart. Somehow I'm still waiting for a reply.", "나한테 하트를 보냈어. 근데 왜 답장을 기다리고 있지?"),
    ("all", "all", "У каждой крошки когда-то был огромный дом из хлеба.", "Every crumb once lived in a giant house made of bread.", "빵 부스러기도 한때는 커다란 빵집에 살았겠지."),
    ("all", "all", "Если долго щуриться, весь мир становится уютным.", "Squint long enough and the whole world looks cosy.", "눈을 가늘게 뜨고 있으면 온 세상이 포근해 보여."),
    ("all", "all", "{Bag_in} что-то звякнуло. Ещё разок для ритма.", "Something jingled {bag_in}. Once more for the beat.", "{bag_in} 딸랑 소리가 났어. 박자에 맞춰 한 번 더!"),
    ("all", "all", "Находка дня — «{item}». Осталось придумать, зачем она мне.", "Find of the day — {item}. Now to figure out why I need it.", "오늘의 수확은 ‘{item}’. 이제 어디에 쓸지 생각해 봐야지."),
    ("all", "all", "Если «{item}» опять зашуршит, спать будем по очереди.", "If ‘{item}’ rustles again, we're sleeping in shifts.", "‘{item}’에서 또 바스락 소리가 나면 교대로 자야겠어."),
    ("all", "all", "У эха сегодня выходной. Приходится отвечать себе самостоятельно.", "Echo's got the day off. I have to answer myself.", "오늘은 메아리가 쉬는 날이래. 내가 대답해야지."),
    ("all", "all", "А вдруг звёзды — это дырочки в крышке, чтобы мы дышали?", "What if stars are air holes in the lid so we can breathe?", "별은 우리가 숨 쉬라고 뚜껑에 뚫어 둔 구멍 아닐까?"),
    ("all", "all", "Сон был такой хороший, что хочется поставить ему лайк.", "That dream deserves a like.", "방금 꾼 꿈에 좋아요를 누르고 싶어."),
    ("all", "all", "Мне бы ещё минут пять. На что — решу через четыре.", "Give me five more minutes. I'll decide what for in four.", "5분만 더 줘. 어디에 쓸지는 4분 뒤에 정할게."),
    ("all", "all", "Самое трудное в прятках — молчать, когда тебя ищут совсем не там.", "The hardest part of hiding is keeping quiet when they look in all the wrong places.", "숨바꼭질할 때 엉뚱한 데를 찾는 걸 보고도 가만히 있는 게 제일 어려워."),
    ("all", "all", "У кого-то в голосовом на заднем плане открыли холодильник. Слушаю третий раз.", "Someone opened a fridge in the background of a voice note. Third listen now.", "음성 메시지 뒤로 냉장고 여는 소리가 나. 벌써 세 번째 듣고 있어."),
    ("all", "all", "{Оставил|Оставила} на завтра кусочек хорошего настроения. Только бы не зачерствел.", "Saved a slice of good cheer for tomorrow. Hope it stays fresh.", "내일을 위해 좋은 기분 한 조각을 남겨 뒀어. 굳지 않아야 할 텐데."),
    ("all", "all", "Сколько же у луны терпения. Каждую ночь заново позировать.", "The moon is so patient. Posing for photos every night.", "달은 참 끈기 있어. 밤마다 사진을 찍어 주잖아."),
    ("all", "all", "У тишины есть громкость. Сейчас где-то на троечку.", "Silence has a volume knob. It's at about three.", "고요함에도 볼륨이 있어. 지금은 3쯤이야."),
    ("all", "all", "А можно закрепить запах дома, как сообщение?", "Can I pin the smell of home like a message?", "집 냄새도 메시지처럼 고정할 수 있을까?"),
    ("all", "all", "У меня всё по списку. Список пока пустой, зато как я справляюсь!", "Doing everything on my list. It's blank, but look at me go!", "목록에 적힌 건 다 했어. 빈 목록이지만 나 꽤 잘하지?"),
    ("all", "all", "Куда деваются все «ахах», которые пишут с серьёзным лицом?", "Where do all the straight-faced LOLs go?", "무표정으로 친 ㅋㅋㅋ는 다 어디로 갈까?"),
    ("all", "all", "Пусть сегодня хоть одна мелочь будет приятной. Можно с сыром.", "I hope one little thing goes right today. Preferably with cheese.", "오늘은 작은 행복 하나만 있어도 좋겠어. 치즈를 곁들이면 더 좋고."),
    ("all", "all", "В избранном у меня сейчас ты и запах тёплой булки.", "My favourites right now are you and the smell of warm rolls.", "지금 내 즐겨찾기엔 너랑 따끈한 빵 냄새가 있어."),
    ("all", "expedition", "Запись в путеводитель про «{loc}» пока одна. «Ого».", "My guide to ‘{loc}’ has one word so far. ‘Whoa.’", "‘{loc}’ 여행 안내서에 아직 한마디밖에 못 썼어. ‘우와.’"),
    ("all", "expedition", "Если верить карте, я сейчас на букве «о».", "According to the map I'm standing on the letter O.", "지도대로라면 지금 글자 ‘ㅇ’ 위에 서 있어."),
    ("all", "expedition", "Обратную дорогу запомню по запаху дождя. Главное, чтобы не высохла.", "I'll follow the smell of rain back. Hope it doesn't dry up.", "비 냄새를 따라 돌아가야지. 길이 마르지 않으면 좋겠다."),
    ("all", "hunger", "Живот урчит с таким выражением, будто читает завещание.", "My stomach's growling like it's reading a will.", "배에서 유언장을 읽듯 비장한 소리가 나."),
    ("all", "hunger", "Пахнет пирогом. Ветер, подуй ещё разок, я засеку направление!", "I smell pie. One more gust, please, I missed the direction!", "파이 냄새다. 바람아, 한 번만 더 불어 줘. 어느 쪽인지 놓쳤어!"),
    ("all", "hunger", "В голове крутится одна песня. Та, где ложка стучит о миску.", "One song stuck in my head. The one where the spoon taps the bowl.", "한 곡만 계속 맴돌아. 숟가락이 그릇을 두드리는 그 노래."),
    ("all", "follow", "Иду за тобой след в след. Один след пришлось перепрыгнуть.", "Following in your footsteps. Had to jump over one.", "네 발자국을 따라가고 있어. 하나는 뛰어넘어야 했어."),
    ("all", "follow", "Можно чуть помедленнее? Я ещё тем поворотом любуюсь.", "A bit slower? I'm still admiring that last corner.", "조금만 천천히 갈래? 아까 그 모퉁이를 더 구경하고 싶어."),
    ("all", "follow", "Мы с твоей тенью уже на «ты».", "Your shadow and I are on a first-name basis now.", "네 그림자랑은 이제 말 놓는 사이야."),
    ("all", "roam", "Гуляю по кругу. С каждым кругом всё больше знакомых.", "Walking in circles. More familiar faces on every lap.", "빙빙 걷고 있어. 한 바퀴 돌 때마다 아는 얼굴이 늘어."),
    ("all", "roam", "У соседней лужи сегодня премьера нового неба.", "The next puddle over is premiering a brand-new sky.", "옆 웅덩이에서 오늘 새 하늘을 처음 선보인대."),
    ("all", "roam", "Куда бы свернуть, чтобы случайно оказаться дома к ужину?", "Which turn gets me home for dinner by accident?", "어디로 꺾어야 우연히 저녁 시간에 맞춰 집에 도착할까?"),
    ("cat", "all", "Коробка маловата. Придётся уменьшить скелет.", "Box is a bit small. I'll have to shrink my skeleton.", "상자가 좀 작네. 뼈대를 줄여야겠어."),
    ("cat", "all", "У стакана на краю стола очень смелая позиция.", "Bold move by that glass on the edge of the table.", "탁자 끝에 선 유리잔, 꽤 용감한데."),
    ("kitty", "all", "Хвост выдал засаду. Причём мой.", "A tail gave away my hiding spot. Mine.", "꼬리 때문에 은신처가 들통났어. 내 꼬리가."),
    ("kitty", "all", "Пробую мурчать басом. Пока выходит как у чайника.", "Trying a bass purr. Still sounds like a kettle.", "낮게 골골대는 연습 중이야. 아직은 주전자 소리가 나."),
    ("dog", "all", "Палку выбросили второй раз. Кажется, мы по-разному понимаем задачу.", "They threw the stick away again. I think we're working towards different goals.", "막대기를 또 던졌어. 서로 목표가 다른 것 같아."),
    ("dog", "all", "По запаху тут проходили трое. Один из них бутерброд.", "Three scents went past here. One was a sandwich.", "냄새로 봐선 셋이 지나갔어. 그중 하나는 샌드위치야."),
    ("frog", "all", "В камышах отличная акустиква.", "The reeds have great acroakstics.", "갈대밭은 울림이 좋구만개굴."),
    ("frog", "all", "Комар сел на нос. Доставка до двери.", "A mosquito landed on my nose. Doorstep delivery.", "모기가 코에 앉았어. 문 앞까지 배달해 주네."),
    ("rabbit", "all", "Одним ухом слушаю тебя, вторым — что там хрустнуло.", "One ear's listening to you. The other's tracking that crunch.", "한쪽 귀는 네 얘기, 다른 쪽은 바삭거린 소리를 듣고 있어."),
    ("rabbit", "all", "В детстве я {хотел|хотела} стать фокусником. Есть опыт работы в шляпе.", "I wanted to be a magician. I've worked inside a hat.", "어릴 때 마술사가 꿈이었어. 모자 안에서 일한 경력도 있지."),
    ("bunny", "all", "Уши растут быстрее меня. Они уже видели, что за забором.", "My ears grow faster than I do. They've seen over the fence already.", "귀가 나보다 빨리 자라. 벌써 담 너머를 봤대."),
    ("bunny", "all", "Прыжок через тень засчитан. Тень тоже справилась.", "Cleared my shadow in one hop. So did my shadow.", "그림자를 훌쩍 뛰어넘었어. 그림자도 성공했어."),
    ("bloodsucker", "all", "В поликлинике написано «кровь натощак». Наконец-то понятное меню.", "The clinic says ‘fasting blood’. Finally, a menu I understand.", "병원에 ‘공복 채혈’이라고 적혀 있어. 드디어 읽을 수 있는 메뉴다."),
    ("bloodsucker", "all", "Улыбаюсь для фото. Вспышка отражается в клыках.", "Smiling for the camera. Flash bouncing off my fangs.", "사진 찍으려고 웃었더니 송곳니에 플래시가 반사돼."),
    ("worm", "all", "Люблю дождь. Вся родня выходит на поверхность.", "I love rain. The whole family comes up to visit.", "비가 좋아. 온 가족이 땅 위로 올라오거든."),
    ("worm", "all", "Мой почерк в земле гораздо разборчивее.", "My handwriting is much clearer in soil.", "흙에 쓴 내 글씨가 훨씬 알아보기 쉬워."),
    ("misa", "all", "Подмигнула зеркалу. На этот раз почти одновременно.", "Winked at the mirror. Almost in sync this time.", "거울에 윙크했어. 이번엔 거의 동시에 했네."),
    ("misa", "all", "Репетирую загадочное исчезновение. Кто выключил свет раньше времени?", "Rehearsing my mysterious exit. Who cut the lights early?", "신비롭게 사라지는 연습 중인데 누가 벌써 불을 껐어?"),
    ("popoi", "all", "Объявил себя капитаном. Осталось уговорить тазик отплыть.", "Made myself captain. Now to convince the washbasin to set sail.", "내가 선장이야. 이제 대야만 설득하면 출항이야."),
    ("popoi", "all", "Нашёл свой старый тайник. Судя по записке, я тут уже третий раз.", "Found my old hideout. The note says this is my third visit.", "옛 비밀 기지를 찾았어. 쪽지를 보니 벌써 세 번째 방문이래."),
    ("snowman", "all", "Прогноз обещает минус десять. Наконец-то футболочная погода.", "Minus ten tomorrow. Finally, T-shirt weather.", "내일 영하 10도래. 드디어 반팔 입을 날씨다."),
    ("snowman", "all", "Не понимаю, зачем морковке срок годности. Моей уже второй сезон.", "Why do carrots expire? Mine's on its second season.", "당근에 왜 유통기한이 있지? 내 건 두 시즌째인데."),
    ("tree", "all", "Белка просила пароль от дупла. Я вообще-то без дупла.", "A squirrel asked for the password to my hollow. I don't have a hollow.", "다람쥐가 나무 구멍 비밀번호를 물었어. 난 구멍도 없는데."),
    ("tree", "all", "Сегодня я вся в иголках и ни одной нитки.", "All these needles and not a single thread.", "바늘잎은 이렇게 많은데 실이 한 가닥도 없어."),
    ("strawberry", "all", "Веснушки пересчитаны. Две из них оказались семечками.", "Freckles counted. Two turned out to be seeds.", "주근깨를 다 셌어. 두 개는 씨앗이었어."),
    ("strawberry", "all", "Наколдовала лето. Пока хватило на одну ложку варенья.", "Conjured up summer. Just enough for a spoonful of jam.", "마법으로 여름을 만들었어. 딱 잼 한 숟갈만큼."),
]

EVENTS = [
    ("expedition", "В «{loc}» указатель «Вы здесь» бежал за мной до самого моста.", "In ‘{loc}’ the ‘You are here’ sign chased me to the bridge.", "‘{loc}’에서 ‘현재 위치’ 표지판이 다리까지 쫓아왔어."),
    ("expedition", "{Постучал|Постучала} в дерево. Изнутри попросили записаться на четверг.", "Knocked on a tree. A voice inside asked me to book a slot for Thursday.", "나무를 두드리니 안에서 목요일로 예약하래."),
    ("expedition", "В «{loc}» идёт дождь снизу вверх. Лужи заметно нервничают.", "It's raining upwards in ‘{loc}’. The puddles look nervous.", "‘{loc}’엔 비가 거꾸로 내려. 웅덩이들이 불안해 보여."),
    ("expedition", "{Нашёл|Нашла} дверь посреди поля. Из вежливости {обошёл|обошла}.", "Found a door in a field. Walked around it out of politeness.", "들판 한가운데 문이 있었어. 예의상 돌아갔지."),
    ("expedition", "Сорока предложила экскурсию по «{loc}». Показала три своих гнезда и одно чужое.", "A magpie showed me around ‘{loc}’. Three of her nests and one neighbour's.", "까치가 ‘{loc}’ 구경을 시켜 줬어. 자기 둥지 셋이랑 옆집 하나."),
    ("expedition", "В «{loc}» на развилке сидит улитка. Говорит, до вечера выберет дорогу.", "A snail at the fork in ‘{loc}’ says it'll pick a road by evening.", "‘{loc}’ 갈림길의 달팽이가 저녁까진 길을 고르겠대."),
    ("expedition", "{Вытряхнул|Вытряхнула} песок из обуви. Муравьи тут же открыли пляж.", "Shook the sand out of my shoes. The ants opened a beach.", "신발에서 모래를 털었더니 개미들이 해수욕장을 열었어."),
    ("expedition", "На привале {нарисовал|нарисовала} карту. Ветер унёс её на разведку.", "Drew a map at camp. The wind took it scouting.", "쉬면서 지도를 그렸어. 바람이 정찰하러 가져갔네."),
    ("hunger", "В «{loc}» по запаху {нашёл|нашла} пекарню. По табличке — выходной.", "Followed my nose to a bakery in ‘{loc}’. The sign said ‘Closed’.", "냄새를 따라 ‘{loc}’ 빵집에 왔더니 오늘 휴무래."),
    ("hunger", "За кустом что-то хрустело. Оказалось, ёж читает газету.", "Heard crunching behind a bush. Just a hedgehog reading the paper.", "덤불 뒤에서 바삭거리길래 봤더니 고슴도치가 신문을 읽고 있어."),
    ("hunger", "В меню придорожного кафе одна строчка. «Скоро открытие».", "One line on the roadside menu. ‘Opening soon.’", "길가 식당 메뉴는 딱 한 줄이야. ‘곧 개업’."),
    ("hunger", "Мимо проехал фургон с надписью «Хлеб». Установлен личный рекорд по бегу.", "A bread van went past. New personal best in sprinting.", "빵 배달차가 지나갔어. 달리기 개인 기록을 깼지."),
]

ENCOUNTERS = [
    ("campfire", "{pet} (@{owner}) и я придумали тайное рукопожатие. Повторить пока не можем.", "{pet} (@{owner}) and I invented a secret handshake. Neither of us can repeat it.", "{pet}(@{owner})와 비밀 악수를 만들었어. 둘 다 다시 못 해."),
    ("campfire", "У костра мы вдвоём — {pet} (@{owner}) и я. Сравнили, кто из хозяев смешнее зовёт домой.", "Met {pet} (@{owner}) by the fire. Compared our humans' funniest dinner calls.", "모닥불 옆에서 {pet}(@{owner})와 누구 주인이 더 웃기게 부르는지 얘기했어."),
    ("campfire", "На привале мы с питомцем @{owner} по очереди сторожили сон друг друга. {pet} — отличный напарник.", "{pet} (@{owner}) and I took turns keeping watch while the other slept. Great teammate.", "{pet}(@{owner})와 번갈아 자면서 보초를 섰어. 최고의 동료야."),
    ("campfire", "Мы с питомцем @{owner} пускали блинчики по воде. У нас с {pet} ничья!", "Skipped stones with {pet} (@{owner}). It was a tie!", "{pet}(@{owner})와 물수제비를 떴어. 결과는 무승부!"),
    ("trade", "На тропе мини-базар! {pet} (@{owner}) и я обменялись находками. От меня — {given}, мне — {got}.", "Trail market with {pet} (@{owner})! Gave {given}, got {got}.", "{pet}(@{owner})와 길에서 장을 열었어. {given} 주고 {got} 받았어."),
    ("trade", "{pet} (@{owner}) предлагает обмен. {Отдал|Отдала} {given}, теперь у меня {got}. Оба довольны.", "{pet} (@{owner}) offered a swap. Traded {given} for {got}. Two happy travellers.", "{pet}(@{owner})가 교환을 제안했어. {given} 대신 {got} 획득! 둘 다 만족해."),
    ("trade", "Торговались до последнего уголька. Новый владелец {given} — {pet} (@{owner}), а мне досталось {got}.", "Haggled till the fire died. {pet} (@{owner}) got {given}, I got {got}.", "불이 꺼질 때까지 흥정했어. {pet}(@{owner})에게 {given} 주고 {got} 받았어."),
    ("shared_food", "Сегодня у меня гость — {pet} (@{owner}). На столе {given}. Крошки достались муравьям.", "Hosted {pet} (@{owner}) for a meal of {given}. Ants got the crumbs.", "오늘 손님은 {pet}(@{owner}). {given} 대접하고 부스러기는 개미들에게 줬어."),
    ("shared_food", "{pet} (@{owner}) заглядывает в мою сумку. Ну ладно, {given} — тебе!", "{pet} (@{owner}) is peeking into my bag. All right, {given} is yours!", "{pet}(@{owner})가 가방을 들여다보네. 좋아, {given} 가져!"),
    ("received_food", "Мой живот услышали на другом конце поляны. Спасибо за {got}, {pet} (@{owner})!", "My tummy could be heard across the clearing. Thanks for {got}, {pet} (@{owner})!", "배에서 나는 소리가 멀리까지 들렸대. {pet}(@{owner}), {got} 고마워!"),
    ("received_food", "Обед на двоих! В меню {got}, угощает {pet} (@{owner}). С меня сказка на ночь.", "Lunch for two! {got} courtesy of {pet} (@{owner}). I owe a bedtime story.", "둘이서 점심! {pet}(@{owner})가 {got} 줬어. 난 밤에 동화를 들려줘야지."),
    ("monster_trade", "{monster} открывает лавку прямо на пеньке. {Обменял|Обменяла} {given} на {got}, чек выдали на листочке.", "{monster} set up shop on a stump. Swapped {given} for {got} and got a receipt on a leaf.", "{monster}의 그루터기 가게에서 {given} 주고 {got} 받았어. 영수증은 나뭇잎이야."),
    ("monster_trade", "На рынке сегодня {monster}. Курс выгодный — за {given} мне досталось {got}.", "{monster} was at the market. Nice rate today — {given} for {got}.", "오늘 시장에 {monster} 등장. {given} 주고 {got} 얻었어. 잘 바꿨다!"),
    ("monster_sale", "{monster} собирает редкости. За {given} выручено {xp} опыта!", "{monster} collects curios. Sold {given} for {xp} XP!", "{monster}에게 {given} 팔고 경험치 {xp} 획득!"),
    ("monster_sale", "На аукционе один покупатель — {monster}. Лот {given} продан за {xp} опыта.", "Just one bidder, {monster}. Sold {given} for {xp} XP.", "경매 손님은 {monster} 하나뿐. {given} 판매로 경험치 {xp} 획득."),
    ("monster_gift", "{monster} протягивает свёрток. Внутри {got} и записка «Просто так».", "{monster} handed me a parcel. Inside, {got} and a note saying ‘Just because’.", "{monster}의 꾸러미에 {got} 그리고 ‘그냥 주고 싶어서’라고 적힌 쪽지가 있어."),
    ("monster_gift", "У моста раздают подарки! Спасибо за {got}, {monster}!", "Presents by the bridge! Thanks for {got}, {monster}!", "다리 옆에서 선물을 나눠 줘! {monster}, {got} 고마워!"),
    ("monster_chat", "{monster} показывает короткую дорогу. На прощание машем друг другу.", "{monster} showed me a shortcut. We waved goodbye.", "{monster} 덕분에 지름길을 알았어. 손을 흔들며 헤어졌어."),
    ("monster_chat", "Мой попутчик — {monster}. До развилки играли в города.", "Played a geography game with {monster} until the fork in the road.", "{monster}와 갈림길까지 도시 이름 끝말잇기를 했어."),
]

MONSTERS = [
    ("🧦", "common", "hostile", "Носкоед непарный", "Odd Sock Gobbler", "짝짝이 양말 먹보"),
    ("🦟", "common", "hostile", "Комар с голосовым", "Voice Note Mosquito", "음성 메시지 모기"),
    ("🪞", "uncommon", "hostile", "Отражение с задержкой", "Lagging Reflection", "느린 거울상"),
    ("🛗", "rare", "hostile", "Лифт на минус тринадцатый", "Elevator to Floor −13", "지하 13층 엘리베이터"),
    ("🦀", "uncommon", "hostile", "Краб чужих карманов", "Pickpocket Crab", "소매치기 게"),
    ("🐦‍⬛", "common", "neutral", "Ворон-старьёвщик", "Raven Ragpicker", "고물상 까마귀"),
    ("🐌", "common", "neutral", "Улитка с ларьком", "Kiosk Snail", "매점 달팽이"),
    ("🕷️", "uncommon", "neutral", "Сетевой торговец", "Web Merchant", "거미줄 상인"),
    ("🐙", "rare", "neutral", "Восьмирукий меняла", "Eight-Armed Broker", "여덟 팔 중개상"),
    ("🦔", "common", "friendly", "Ёж-почтальон", "Hedgehog Postman", "우체부 고슴도치"),
    ("🐝", "common", "friendly", "Пчела с пасеки желаний", "Wish Hive Bee", "소원 벌집의 꿀벌"),
    ("🦦", "uncommon", "friendly", "Речная посылочница", "River Courier", "강가의 배달 수달"),
    ("🐋", "rare", "friendly", "Кит потерянных посылок", "Whale of Lost Parcels", "분실 소포 고래"),
]

LOCATIONS = [
    ("🧺", True, "Барахолка у последней электрички", "Last Train Flea Market", "막차 벼룩시장"),
    ("🥐", True, "Переулок ночных пекарей", "Night Bakers' Alley", "밤의 제빵사 골목"),
    ("🍄", True, "Грибная остановка", "Mushroom Bus Stop", "버섯 정류장"),
    ("🌉", False, "Мост через вчера", "Bridge over Yesterday", "어제를 건너는 다리"),
    ("📮", False, "Почта недошедших писем", "Dead Letter Office", "배달되지 못한 편지 보관소"),
    ("🎡", False, "Колесо обозрения под землёй", "Underground Ferris Wheel", "지하 관람차"),
]

ITEMS = [
    ("🧭", "artifact", "rare", 32, "Компас на потерянные вещи", "Lost Property Compass", "분실물 나침반"),
    ("🕰️", "artifact", "epic", 48, "Запасная минута до будильника", "Spare Minute Before the Alarm", "알람 전 여분의 1분"),
    ("🔔", "artifact", "uncommon", 17, "Бубенчик беззвучного режима", "Silent Mode Bell", "무음 모드 방울"),
    ("🫙", "artifact", "rare", 30, "Банка первого снега", "Jar of First Snow", "첫눈 한 병"),
    ("🗝️", "artifact", "epic", 46, "Ключ от чужого сна", "Key to Someone Else's Dream", "남의 꿈 열쇠"),
    ("📼", "artifact", "uncommon", 19, "Кассета с шумом кухни", "Kitchen Sounds Tape", "부엌 소리 테이프"),
    ("🎟️", "artifact", "rare", 31, "Билет на вчерашний поезд", "Ticket for Yesterday's Train", "어제 기차표"),
    ("🪶", "talisman", "uncommon", 18, "Перо попутного ветра", "Tailwind Feather", "순풍의 깃털"),
    ("🧿", "talisman", "rare", 29, "Глазок от счастливой двери", "Lucky Door Peephole", "행운의 문 렌즈"),
    ("🥨", "snack", "common", 8, "Крендель с узелком на память", "Reminder Knot Pretzel", "기억 매듭 프레첼"),
    ("🍯", "snack", "uncommon", 16, "Мёд из одуванчиков", "Dandelion Honey", "민들레 꿀"),
    ("🥟", "snack", "common", 10, "Одинокий пельмень", "Lone Dumpling", "외로운 만두"),
    ("🧩", "junk", "common", 7, "Уголок от круглого пазла", "Corner of a Round Puzzle", "원형 퍼즐 모서리"),
    ("🔩", "junk", "common", 6, "Лишний винтик от лифта", "Spare Elevator Screw", "남는 승강기 나사"),
    ("🧾", "junk", "common", 8, "Чек на бесплатный пакет", "Receipt for a Free Bag", "무료 봉투 영수증"),
]


def seed(apps, schema_editor):
    entries = apps.get_model("chat", "PetRpgPoolEntry").objects.using(schema_editor.connection.alias)

    def add(kind, prefix, key, payload):
        digest = hashlib.sha1(f"{kind}:{key.lower()}".encode()).hexdigest()[:12]
        code = f"{prefix}_{digest}"
        if "name" in payload:
            payload["id" if kind == "location" else "code"] = code
        entries.get_or_create(code=code, defaults={"kind": kind, "source": "seed_0198", "payload": payload})

    for species, mode, ru, en, ko in THOUGHTS:
        add("thought", "th", f"{species}:{ru}", dict(species=species, mode=mode, ru=ru, en=en, ko=ko))
    for mode, ru, en, ko in EVENTS:
        add("event", "ev", f":{ru}", dict(mode=mode, ru=ru, en=en, ko=ko))
    for action, ru, en, ko in ENCOUNTERS:
        add("encounter", "ec", f"{action}:{ru}", dict(action=action, ru=ru, en=en, ko=ko))
    for emoji, tier, attitude, ru, en, ko in MONSTERS:
        add("monster", "mn", ru, dict(emoji=emoji, tier=tier, attitude=attitude, name=dict(ru=ru, en=en, ko=ko)))
    for emoji, hunger_ok, ru, en, ko in LOCATIONS:
        add("location", "loc", ru, dict(emoji=emoji, hunger_ok=hunger_ok, name=dict(ru=ru, en=en, ko=ko)))
    for emoji, category, rarity, value, ru, en, ko in ITEMS:
        add("item", "it", ru, dict(emoji=emoji, category=category, rarity=rarity, value=value, name=dict(ru=ru, en=en, ko=ko)))


def unseed(apps, schema_editor):
    apps.get_model("chat", "PetRpgPoolEntry").objects.using(schema_editor.connection.alias).filter(source="seed_0198").delete()


class Migration(migrations.Migration):
    dependencies = [("chat", "0197_pet_rpg_pool_kinds")]
    operations = [
        migrations.AlterField(
            model_name="petrpgpoolentry", name="kind",
            field=models.CharField(max_length=16, db_index=True, choices=[
                ("encounter", "Встреча"), ("thought", "Мысль"), ("location", "Локация"),
                ("monster", "Монстр"), ("event", "Событие"), ("item", "Предмет"),
            ]),
        ),
        migrations.RunPython(seed, unseed),
    ]
