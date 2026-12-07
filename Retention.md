Brain → hubcontent: бонусы, скидки, промокоды и персональные поп-апы
Через этот API Brain выдаёт одному пользователю бонус, скидку или промокод и показывает ему персональный поп-ап с акцией. Brain видит, что поп-ап показан, нажат или закрыт, и по этому выбирает следующий шаг удержания.

1. Подключение
Прод	https://hubcontent.ai/api/retention/v1 (после выкладки)
Дев (тесты)	https://dev.hubcontent.ai/api/retention/v1
Ключ	заголовок X-API-Key: <ключ> (или Authorization: Bearer <ключ>)
Формат	JSON, Content-Type: application/json
Лимит	120 запросов в минуту
Ключ. Его выдаёт Андрей лично, не в общий чат. В админке hubcontent (Admin → Keys → «Brain: retention») ключ можно скопировать и выпустить новый. Старый перестаёт работать сразу.
Дев закрыт basic auth. Дев-сайт под паролем: передавай basic auth в Authorization, а ключ в X-API-Key. Пароль дева тоже у Андрея.
Ответы. Успех: {"ok": true, ...}. Ошибка: {"ok": false, "error": "<код>", "message": "<текст>"}.

HTTP	error	Что делать
400	bad_params, limit_exceeded	Запрос вне правил, не повторять.
401	unauthorized	Неверный ключ, не повторять, алерт.
404	user_not_found, not_found	Нет такого пользователя или поп-апа.
409	no_stripe_subscription, duplicate	Нет подписки в Stripe (Lava или нет подписки) / такой код уже есть.
429	rate_limited	Повторить позже.
5xx	любой	Сбой у нас или в Stripe, повторить позже.
Пользователь везде передаётся одним полем: user_id (uuid в hubcontent) или email.

Повторы. Каждый запрос на запись несёт idempotency_key (8–200 символов, A-Z a-z 0-9 _ . : -). Повтор с тем же ключом ничего не выдаёт второй раз и возвращает тот же результат. Удобно собирать ключ так: <кампания>:<user_id>:<дата>.

2. Пользователь: что у него сейчас
GET /users?email=anna@example.com (или ?user_id=…)

{
  "ok": true,
  "user": {
    "user_id": "…", "email": "anna@example.com",
    "plan": "creator", "credits_balance": 420,
    "signed_up_at": "2026-09-12T…", "last_generation_at": "2026-10-20T…",
    "subscription": { "provider": "stripe", "plan": "creator", "status": "active", "renews_at": "2026-11-02T…", "stripe": true },
    "active_offers": {
      "bonus_credits": [{ "left": 300, "expires_at": "…", "campaign": "winback-oct" }],
      "pack_discounts": [{ "percent": 20, "expires_at": "…", "campaign": "low-balance" }],
      "popups": [{ "id": "…", "campaign": "winback-oct" }]
    }
  }
}

Перед новой акцией смотри active_offers, чтобы не выдать вторую поверх действующей. Скидку на подписку и персональный промокод можно дать, только если subscription.stripe = true.

3. Бонусные кредиты
POST /bonuses

{ "email": "anna@example.com", "credits": 300, "expires_days": 7, "campaign": "winback-oct", "idempotency_key": "winback-oct:anna:2026-10-24" }

До 5000 кредитов за раз, срок от 1 до 90 дней (по умолчанию 14).
Бонус тратится первым. Неиспользованный остаток сгорает после срока, раз в час.
Пользователь видит бонус и срок в настройках.
Ответ: { "ok": true, "user_id": "…", "credits": 300, "expires_at": "…", "balance": 720 }.

4. Скидки
POST /discounts

На пакет кредитов. Действует на ближайшую покупку пакета, один раз, до 50%. При покупке мы сами подставляем купон в Stripe Checkout.

{ "email": "anna@example.com", "kind": "pack", "percent": 20, "expires_days": 5, "campaign": "low-balance", "idempotency_key": "low-balance:anna:2026-10-24" }

На подписку. Только для подписок Stripe, до 30%.

duration: "once" — на ближайший счёт;
duration: "repeating" и months: 1–3 — на несколько счетов.
Не чаще раза в 180 дней на одну подписку.

{ "email": "anna@example.com", "kind": "subscription", "percent": 25, "duration": "repeating", "months": 2, "campaign": "save-cancel", "idempotency_key": "save-cancel:anna:2026-10-24" }

5. Персональный промокод Stripe
POST /promo-codes

{ "email": "anna@example.com", "percent_off": 15, "expires_hours": 72, "campaign": "comeback", "idempotency_key": "comeback:anna:2026-10-24" }

Задай одно из двух: percent_off до 30 или amount_off_usd до 50.
Срок от 1 до 168 часов (по умолчанию 72).
Код одноразовый, вида HUB-XXXXXX. Его можно задать полем code; если не задан, он строится из idempotency_key.
Если у пользователя есть клиент в Stripe, код работает только у него.
Код вводится в Stripe Checkout (поле промокода). Покажи его в поп-апе: см. promo_code ниже.
Ответ: { "ok": true, "result": { "code": "HUB-7K2QMD", "expires_at": …, … } }. В result объект промокода Stripe как есть.

6. Персональный поп-ап
POST /popups

{
  "email": "anna@example.com",
  "campaign": "comeback",
  "title": "We kept your studio warm",
  "body": "Come back this week: 15% off any credit pack with your personal code.",
  "promo_code": "HUB-7K2QMD",
  "cta": { "label": "Pick a pack", "action": "packs" },
  "starts_at": "2026-10-24T09:00:00Z",
  "ends_at": "2026-10-27T09:00:00Z",
  "frequency": "daily",
  "priority": 10,
  "idempotency_key": "comeback-popup:anna:2026-10-24"
}

Поле	Что это
title	Заголовок, до 80 символов.
body	Текст, до 400 символов, переносы строк сохраняются.
cta.action	plans — экран тарифов, packs — пакеты кредитов, url — ссылка (тогда нужен cta.url, только https://). Без cta в окне одна кнопка «Got it».
promo_code	Код с кнопкой «скопировать».
starts_at / ends_at	Окно показа (ISO 8601 с часовым поясом). По умолчанию с текущего момента и без конца.
frequency	once — один показ; daily — не чаще раза в сутки; every_visit — в каждый визит (раз за сессию браузера). Во всех случаях окно перестаёт показываться после нажатия кнопки или закрытия.
priority	От −100 до 100. Если у пользователя несколько окон, показывается одно: с наибольшим приоритетом, а при равном — самое новое.
Где и когда появляется: в приложении, через 1,5 секунды после загрузки страницы. Не показывается поверх окна «промо-период закончился».

Статистика: GET /popups?email=… возвращает все окна пользователя с полями:

status (active, cancelled);
shown_count, first_shown_at, last_shown_at;
clicked_at (нажата кнопка), dismissed_at (закрыто).
Отмена: DELETE /popups/{id}. Окно больше не покажется.

7. Типовые сценарии
Мало кредитов.
GET /users: проверить, что баланс меньше 10% от тарифа, а активных скидок нет;
POST /discounts (pack, 20%, 5 дней);
POST /popups с cta.action = "packs".
Не заходил 10+ дней.
POST /bonuses (200–300 кредитов, 7 дней);
POST /popups «Мы добавили вам 300 кредитов до …» без промокода, frequency: "once".
Собирается отменить подписку (сигнал из RA).
POST /discounts (subscription, 25%, repeating, 2 месяца);
POST /popups с текстом про скидку, cta.action = "plans".
Вернуть ушедшего.
POST /promo-codes (15%, 72 часа);
POST /popups с этим promo_code и cta.action = "plans".
Пауза подписки, переход на тариф дешевле и зачёт пилота остаются в Stripe-прокси для RA: POST /api/retivo-export/stripe, отдельный ключ, своё ТЗ.

8. Проверка подключения (на деве)
GET /users?email=<тестовый email> → ok: true.
POST /bonuses на 10 кредитов на 1 день → в GET /users виден active_offers.bonus_credits.
Тот же запрос с тем же idempotency_key → тот же ответ, кредиты не начислены второй раз.
POST /popups с frequency: "once" → зайти тестовым пользователем на dev.hubcontent.ai: окно появляется. После закрытия в GET /popups заполнены shown_count = 1 и dismissed_at.
POST /bonuses с credits: 6000 → 400 bad_params.