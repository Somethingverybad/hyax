import uuid
from django.db import models
from django.contrib.auth.models import User
from django.utils import timezone

# Профиль пользователя
# Вайб того, кто выключил звук входящих сообщений (Profile.notify_silent).
VIBE_SILENT = -99999
# Каждая жалоба на человека снимает столько вайба (ReportView).
VIBE_REPORT_PENALTY = 100
# Лайк чужого плейлиста — столько вайба его создателю; сняли лайк — обратно.
PLAYLIST_LIKE_VIBE = 5


class Profile(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.OneToOneField(User, on_delete=models.CASCADE)
    username = models.CharField(max_length=150, unique=True)
    avatar_url = models.TextField(blank=True, null=True)
    # Обложка профиля — широкий баннер за аватаром (см. ProfileImageUploadView).
    # Пусто — на экране профиля рисуется однотонная подложка.
    cover_url = models.TextField(blank=True, null=True)
    # Фон строки в списке чатов (Premium): пресет ("sky", "retrowave", …) или /media/...
    chat_row_bg = models.TextField(blank=True, default="")
    status = models.CharField(max_length=20, default="online")  # Статус онлайн/оффлайн
    call_status = models.CharField(max_length=20, default="idle")  # idle, calling, in_call
    bio = models.TextField(blank=True, null=True, max_length=500)  # Пользовательский статус/описание
    # Показывать текст сообщения в уведомлении. Выключено — в пуше только «Новое сообщение».
    push_preview = models.BooleanField(default=True)
    # Р.Ё.В: принимать ли вибрацию от собеседника (см. consumers.handle_rov).
    rov_enabled = models.BooleanField(default=True)
    # Статус «Скрыт»: собеседники видят «не в сети», даже когда человек в
    # приложении (см. presence.shown_online).
    hide_online = models.BooleanField(default=False)
    # Аура — свечение вокруг аватара, пока человек в сети (как статусы ICQ):
    # цвет «#rrggbb» и своё значение («работаю», «злой»…). Пусто — свечение
    # цвета по умолчанию без подписи. aura_presets — сохранённые ауры для
    # быстрого выбора, видны только владельцу: [{"color": "#ff6a00", "text": "…"}].
    aura_color = models.CharField(max_length=7, blank=True, default="")
    aura_text = models.CharField(max_length=60, blank=True, default="")
    # Рисунок ауры: обычный для всех, пиксельные варианты — Premium.
    aura_style = models.CharField(max_length=16, default="classic")
    aura_presets = models.JSONField(default=list, blank=True)
    # Анимация ауры (пламя / статичный ореол) — настройка аккаунта, а не
    # устройства: выключил на телефоне — на компьютере тоже выключено.
    aura_anim = models.BooleanField(default=True)
    # «Больше не показывать» у предложения привязать почту (после входа, у кого
    # её нет): настройка аккаунта — не всплывёт и на другом устройстве.
    email_prompt_off = models.BooleanField(default=False, db_default=False)
    # Онбординг показывается один раз сразу после регистрации (у всех уже
    # существующих аккаунтов True, у новых в register_user ставится False).
    onboarding_done = models.BooleanField(default=True, db_default=True)
    # Короткий персональный реферальный код (ссылки работают и по коду, и по @username).
    referral_code = models.CharField(max_length=16, unique=True, null=True, blank=True, db_index=True)
    # Быстрая реакция (двойной тап по сообщению) — тоже настройка аккаунта:
    # {"key": "🔥"} или свой эмодзи {"key": "ce:<id>", "emoji": "…", "custom": {"url": …}}.
    # None — сердце по умолчанию (клиент: lib/reactions).
    quick_reaction = models.JSONField(null=True, blank=True)
    # Вайбометр: +1 от каждого, кто «поднял вайб» в профиле (раз на человека),
    # +5 за голос за идею, +10 автору за каждый лайк его идеи (chat/ideabox.py).
    vibe = models.IntegerField(default=0)
    # Уникальный стилизованный титул вайба (например, «Первенец») и вариант стиля.
    vibe_title = models.CharField(max_length=40, blank=True, default="")
    vibe_badge_style = models.CharField(max_length=16, blank=True, default="")
    # Внутриприложенческая валюта PZD (аналог звёзд в Telegram).
    pzd_balance = models.IntegerField(default=0)
    pzd_vibe_claimed = models.IntegerField(default=0)
    # Когда человек последний раз был на связи. Показывается собеседникам как
    # «в сети 5 минут назад», если он это не выключил и не скрыл сам статус.
    last_seen = models.DateTimeField(null=True, blank=True)
    show_last_seen = models.BooleanField(default=True)
    # «Не показывать меня в поиске»: по нику находят только те, с кем уже есть
    # общий чат (личка или группа); по ссылке /u/<ник> — как и раньше.
    hide_from_search = models.BooleanField(default=False)
    # «Подтверждать новые чаты»: новый собеседник сначала присылает запрос
    # (Chat.pending_for), писать и звонить можно после принятия.
    confirm_chats = models.BooleanField(default=False)
    # Кто видит «сохранёнки» в профиле: all — все, selected — только те, кого
    # владелец добавил (SavedViewer), none — никто, кроме него самого.
    SAVED_VISIBILITY = [("all", "Все"), ("selected", "Избранные"), ("none", "Никто")]
    saved_visibility = models.CharField(max_length=10, choices=SAVED_VISIBILITY, default="all")
    # Сколько разных реакций человек может поставить на одно сообщение.
    # Поле, а не константа: «премиум» — это просто другое число у профиля.
    reaction_limit = models.PositiveSmallIntegerField(default=3)
    # Показывать паки звуков и стикеров с пометкой 18+. По умолчанию выключено:
    # такие паки не попадают в пикер и не открываются по ссылке, пока человек
    # сам не включит настройку и не подтвердит возраст.
    allow_adult = models.BooleanField(default=False)
    # «Стена» (chat/wall.py) в списке чатов. «Удалить» Стену из списка —
    # выключить её здесь; включается обратно в настройках.
    wall_enabled = models.BooleanField(default=True)
    # Нижнее меню, как док на iPhone: вкладки по порядку (chat, wall, saved,
    # music, profile). Пусто — порядок темы по умолчанию. Чаты и профиль есть
    # всегда; что убрано из меню — строкой в списке чатов.
    nav_tabs = models.JSONField(null=True, blank=True, default=None)
    # Пуш, когда собеседник (живая личка) написал на Стене (chat/wall_notify.py).
    # Отдельных авторов глушат в меню поста — WallNotifyMute.
    notify_wall = models.BooleanField(default=True, db_default=True)
    # Напоминания питомца: «скучает, загляните» — если хозяин сутки не ухаживал (chat/pets.py).
    notify_pet = models.BooleanField(default=True, db_default=True)
    # «Долгий ящик» в списке чатов: скрыл — строки нет и пушей от бота нет;
    # возвращается в настройках («Внешний вид» → «Разделы»).
    ideabox_enabled = models.BooleanField(default=True)
    # Звук входящего звонка: "" — стандартный, "classic" — прежний, "sound:<id>"
    # — звук из каталога. Проигрывает клиент (пока только веб/десктоп).
    ringtone = models.CharField(max_length=80, blank=True, default="")
    # Когда менялись ник или аватар: клиенты по since-синхронизации получают
    # список таких авторов и обновляют подписи у закэшированных сообщений.
    identity_updated_at = models.DateTimeField(default=timezone.now)
    # Когда человек последний раз открывал Стену — по нему считаем «новые посты».
    wall_seen_at = models.DateTimeField(null=True, blank=True)
    # Когда человек принял правила и политику конфиденциальности. Пусто у тех,
    # кто регистрировался до появления правил, — клиент покажет им экран согласия.
    terms_accepted_at = models.DateTimeField(blank=True, null=True)
    # Почта для восстановления пароля. Привязывается кодом из письма
    # (chat/account.py); пока email_verified_at пуст — почта не считается
    # привязанной и для восстановления не годится.
    email = models.EmailField(blank=True, default="")
    email_verified_at = models.DateTimeField(blank=True, null=True)
    # Мягкое отключение аккаунта (по запросу владельца или модератора).
    # Личные чаты скрываются у собеседников; вход по паролю или его сброс
    # возвращает профиль. Через 30 дней purge_deactivated_accounts сносит всё.
    deactivated_at = models.DateTimeField(null=True, blank=True, db_index=True)
    # «Выйти со всех устройств»: токены, выданные раньше этого момента,
    # не принимаются (chat/devices.py) — в том числе старые, без device_id.
    sessions_valid_from = models.DateTimeField(blank=True, null=True)
    # Язык интерфейса и переводов: ru | en | ko (chat/translate.py). Пусто —
    # клиент не сообщил, считаем русским.
    language = models.CharField(max_length=5, blank=True, default="")
    # Автоперевод по умолчанию для всех личек (Профиль → Язык); в чате можно
    # переопределить (ChatParticipant.translate_in/out, None = «как в профиле»).
    translate_in_default = models.BooleanField(default=False)
    translate_out_default = models.BooleanField(default=False)
    # Стена: переводить чужие посты на мой язык (None — как translate_in_default).
    translate_wall = models.BooleanField(null=True, blank=True, default=None)
    # Уведомления без звука: обычные сообщения приходят беззвучно, звук,
    # который мне отправили специально (аудио-стикер), играет (chat/fcm.py).
    notify_silent = models.BooleanField(default=False)
    # Выключил звук входящих — вайб уходит в VIBE_SILENT, настоящий хранится
    # здесь; включил обратно — вайб возвращается (с тем, что набежало за это время).
    vibe_saved = models.IntegerField(null=True, blank=True)

    @property
    def email_verified(self):
        return bool(self.email and self.email_verified_at)
    # Выбранная тема оформления: dark | light | neo либо uuid темы из Theme.
    # Хранится на сервере, чтобы выбор переезжал между устройствами; на самом
    # устройстве лежит копия (см. клиент, src/lib/theme.ts).
    active_theme = models.CharField(max_length=64, blank=True, default="")
    # «Мой звук»: с ним приходят пуши о моих сообщениях у собеседников, если у
    # самого сообщения нет аудио-стикера. Из каталога NotificationSound —
    # его caf/канал уже есть на устройствах получателей (syncNotificationSounds).
    notify_sound = models.ForeignKey('NotificationSound', on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    created_at = models.DateTimeField(default=timezone.now)
    # Роль. Права смотрим по ней, а не по флагам Django: is_staff/is_superuser
    # живут на User и открывают админку, а роль — это про поведение самого
    # мессенджера (кто видит системный чат жалоб). Премиум пока заготовка и от
    # обычного пользователя ничем не отличается.
    ROLE_USER = "user"
    ROLE_PREMIUM = "premium"
    ROLE_SUPPORT = "support"
    ROLE_ADMIN = "admin"
    ROLES = [
        (ROLE_USER, "Пользователь"),
        (ROLE_PREMIUM, "Премиум"),
        (ROLE_SUPPORT, "Поддержка"),
        (ROLE_ADMIN, "Администратор"),
    ]
    role = models.CharField(max_length=16, choices=ROLES, default=ROLE_USER, db_index=True)
    # Оплаченная подписка WYX Premium (chat/premium.py, lava.top). Живёт отдельно
    # от role, чтобы не затирать роли admin/support при оплате и продлении.
    premium_until = models.DateTimeField(null=True, blank=True, db_index=True)
    # Личная почта @wyx.su (chat/wyx_mail.py): ручная выдача доступа из админки
    # без Premium, режим отображения модуля и флаг прохождения онбординга почты.
    WYX_MAIL_MODES = [
        ("settings", "Только в настройках"),
        ("dock", "Только в доке"),
        ("chats", "Только сверху чатов"),
        ("both", "В доке и сверху чатов"),
    ]
    wyx_mail_granted = models.BooleanField(
        default=False,
        verbose_name="Почта @wyx.su без Premium",
        help_text="Разрешить пользователю создать и использовать почтовый ящик @wyx.su без подписки Premium.",
    )
    wyx_mail_mode = models.CharField(
        max_length=16,
        choices=WYX_MAIL_MODES,
        default="settings",
        blank=True,
        verbose_name="Где показывать Почту @wyx.su",
    )
    wyx_mail_onboarded = models.BooleanField(
        default=False,
        verbose_name="Онбординг Почты @wyx.su пройден",
    )
    wyx_mail_max_boxes = models.PositiveSmallIntegerField(
        default=1,
        verbose_name="Лимит ящиков @wyx.su",
        help_text="Сколько точных почтовых ящиков @wyx.su пользователь может создать самостоятельно (по умолчанию 1).",
    )

    @property
    def is_staff_role(self):
        """Видит системные чаты поддержки."""
        return self.role in (self.ROLE_SUPPORT, self.ROLE_ADMIN)

    # Боты — отдельный класс пользователей: не логинятся паролем, ходят в API
    # по bot_token, у каждого есть владелец-создатель.
    is_bot = models.BooleanField(default=False)
    # Бот «только чтение»: ему нельзя писать — это канал объявлений
    # (Обновлямбус рассылает заметки о релизах, см. announce_update).
    readonly_bot = models.BooleanField(default=False)
    bot_owner = models.ForeignKey('self', on_delete=models.CASCADE, blank=True, null=True, related_name='bots')
    bot_token = models.CharField(max_length=64, blank=True, default="", db_index=True)
    # Мини-приложение бота: веб-страница, которая открывается внутри WYX
    # кнопкой в чате с ботом и в его карточке (chat/webapp.py). Пусто — нет.
    webapp_url = models.TextField(blank=True, default="")
    webapp_title = models.CharField(max_length=32, blank=True, default="")
    # Приватный бот (студия): доступен только владельцу — не открывается по
    # ссылке, нет в каталоге и поиске, нельзя начать чат и написать, сам бот
    # пишет только владельцу. Проверка — bot_closed_to().
    bot_private = models.BooleanField(default=False)
    # Ключ трансляции звонка в OBS (источник «Браузер», chat/obs.py): по нему
    # страница /obs.html получает звук звонка с компьютера владельца. Пусто — нет.
    obs_key = models.CharField(max_length=48, blank=True, default="", db_index=True)

    def bot_closed_to(self, viewer) -> bool:
        """Для закрытого моста дополнительно разрешены тестировщики."""
        from .vk_access import allowed
        return bool(self.is_bot and self.bot_private and (viewer is None or getattr(viewer, "id", None) not in allowed(self)))

    def __str__(self):
        return f"🤖 {self.username}" if self.is_bot else self.username

# Друзья
class Friendship(models.Model):
    STATUS_CHOICES = [
        ("pending", "Pending"),
        ("accepted", "Accepted"),
        ("rejected", "Rejected"),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(Profile, related_name="friendships", on_delete=models.CASCADE)
    friend = models.ForeignKey(Profile, related_name="friends_with", on_delete=models.CASCADE)
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default="pending")
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        unique_together = ("user", "friend")


class Story(models.Model):
    """История Premium для собеседников 18+."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    author = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="stories")
    channel = models.ForeignKey('Chat', on_delete=models.CASCADE, null=True, blank=True, related_name="stories")
    media_url = models.TextField()
    kind = models.CharField(max_length=5, choices=[("image", "Image"), ("video", "Video")])
    created_at = models.DateTimeField(default=timezone.now, db_index=True)
    expires_at = models.DateTimeField(db_index=True)
    caption = models.CharField(max_length=2048, blank=True, default="")
    # NULL оставляет аудиторию открытой для всех подходящих собеседников.
    audience = models.JSONField(null=True, blank=True, default=None)
    mentions = models.JSONField(default=list, blank=True)

    class Meta:
        ordering = ["author_id", "created_at"]


class StorySeen(models.Model):
    story = models.ForeignKey(Story, on_delete=models.CASCADE, related_name="views")
    viewer = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="story_views")
    viewed_at = models.DateTimeField(default=timezone.now)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["story", "viewer"], name="unique_story_view")]


class StoryLike(models.Model):
    story = models.ForeignKey(Story, on_delete=models.CASCADE, related_name="likes")
    user = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="story_likes")
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["story", "user"], name="unique_story_like")]


class StoryComment(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    story = models.ForeignKey(Story, on_delete=models.CASCADE, related_name="comments")
    author = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="story_comments")
    text = models.CharField(max_length=500)
    created_at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        ordering = ["created_at", "id"]

# Чаты
class Chat(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    participants = models.ManyToManyField(Profile, through='ChatParticipant', related_name="chats")
    # Название есть только у групп; в личной переписке заголовок — имя
    # собеседника, и хранить его незачем.
    name = models.CharField(max_length=100, blank=True, default="")
    is_group = models.BooleanField(default=False)
    # Тип чата: direct (личка) · group (группа) · channel (канал-вещание) ·
    # saved («Избранное» — личный чат без собеседника, один на пользователя).
    # is_group оставлен для обратной совместимости, kind — источник истины.
    kind = models.CharField(max_length=10, default="direct")
    # Аватар группы (URL загруженного файла) и создатель-админ: только он
    # переименовывает группу, меняет аватар и добавляет участников.
    avatar_url = models.TextField(blank=True, null=True)
    creator = models.ForeignKey(Profile, on_delete=models.SET_NULL, blank=True, null=True, related_name="created_chats")
    # Запрос на переписку: личка ждёт, когда этот участник её примет (у него
    # включено «Подтверждать новые чаты»). Пока задано — писать и звонить
    # нельзя никому; отказ удаляет чат у обоих.
    pending_for = models.ForeignKey(Profile, on_delete=models.CASCADE, blank=True, null=True, related_name="+")
    # Поля канала (для kind=channel):
    username = models.CharField(max_length=32, unique=True, null=True, blank=True)  # публичный @хэндл
    description = models.TextField(blank=True, default="")
    is_public = models.BooleanField(default=True)   # в MVP всегда True (в общем поиске)
    sign_posts = models.BooleanField(default=False)  # показывать автора поста
    # Комментарии к постам канала; у Стены всегда включены (chat/wall.py).
    comments_enabled = models.BooleanField(default=True)
    # Личка с ботом: человек нажал «Начать» (ушла команда /start). До этого
    # бот в эту личку писать не может — первым он не пишет.
    bot_started = models.BooleanField(default=False)
    subscribers_count = models.IntegerField(default=0)
    # Обои чата — общие для всех участников (ставит любой участник, в канале —
    # админ). kind: image | video; у видео есть постер для тех, кто выключил
    # анимацию. Личная замена — в ChatParticipant.
    wallpaper_url = models.TextField(blank=True, null=True)
    wallpaper_kind = models.CharField(max_length=8, blank=True, default="")
    wallpaper_poster = models.TextField(blank=True, null=True)
    # Анимированный WebP того же видео: картинка не подчиняется запрету
    # автозапуска WebKit (iOS в энергосбережении не пускает <video>).
    wallpaper_anim = models.TextField(blank=True, null=True)
    default_sound = models.ForeignKey('NotificationSound', on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    # Звук уведомлений канала: с ним подписчики получают пуши о новых постах,
    # если у самого поста нет аудио-стикера (см. _notify_new_message).
    notify_sound = models.ForeignKey('NotificationSound', on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    # Сколько питомцев может быть в группе одновременно (chat/pets.py move);
    # 0 — питомцы в группе выключены. Меняет владелец группы.
    pet_limit = models.PositiveSmallIntegerField(default=3, db_default=3)
    # Зеркало публичного Telegram-канала (chat/telegram_mirror.py, команда
    # tg_mirror): tg_username — @канал в Telegram, tg_peer_id — его id для
    # сверки входящих обновлений, tg_state — pending → active | error.
    # Постить в такой канал нельзя никому: у него нет владельца.
    tg_username = models.CharField(max_length=64, unique=True, null=True, blank=True)
    tg_peer_id = models.BigIntegerField(null=True, blank=True)
    tg_state = models.CharField(max_length=10, blank=True, default="")
    tg_error = models.CharField(max_length=300, blank=True, default="")
    # Закреплённое сообщение — одно на чат, показывается полосой под шапкой.
    # SET_NULL: удалили сообщение — открепилось само.
    pinned_message = models.ForeignKey('Message', on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        # Для админки и ссылок на чат в других разделах (сообщения, участники).
        title = self.name or (f"@{self.username}" if self.username else "")
        return f"{title or self.kind} · {str(self.id)[:8]}"


class Channel(Chat):
    """Каналы — отдельным разделом админки: те же строки Chat с kind=channel,
    своей таблицы нет (proxy)."""
    class Meta:
        proxy = True
        verbose_name = "Канал"
        verbose_name_plural = "Каналы"


class TgLeave(models.Model):
    """Выйти нашим Telegram-аккаунтом из канала. Запись появляется сама, когда
    удаляют зеркало (chat/signals.py), или её добавляют в админке вручную —
    для канала, зеркала которого уже нет. Выполняет воркер tg_mirror: сессия
    Telegram только у него."""
    MAX_ATTEMPTS = 5
    tg_username = models.CharField(max_length=64)
    tg_peer_id = models.BigIntegerField(null=True, blank=True)
    title = models.CharField(max_length=100, blank=True, default="")
    created_at = models.DateTimeField(default=timezone.now)
    done_at = models.DateTimeField(null=True, blank=True)
    attempts = models.IntegerField(default=0)
    error = models.CharField(max_length=300, blank=True, default="")

    class Meta:
        ordering = ["-created_at"]
        verbose_name = "Отписка в Telegram"
        verbose_name_plural = "Отписки в Telegram"

    def __str__(self):
        return f"@{self.tg_username}"


# Участники чата
class ChatParticipant(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    chat = models.ForeignKey(Chat, on_delete=models.CASCADE)
    user = models.ForeignKey(Profile, on_delete=models.CASCADE)
    joined_at = models.DateTimeField(default=timezone.now)
    # Закрепление чата — у каждого своё: список сортируется по времени
    # последнего сообщения, а закреплённые всегда сверху, позже закреплённый
    # выше. Пусто — чат не закреплён.
    pinned_at = models.DateTimeField(blank=True, null=True)
    # Роль: owner · admin · subscriber (каналы) / member (группы, личка).
    # Постить в канал могут только owner/admin. В группе владелец — её
    # создатель (Chat.creator), admin — назначенный админ с правами rights.
    role = models.CharField(max_length=12, default="member")
    # Права админа группы (chat/grouprights.py): info, add, remove, delete, admins.
    rights = models.JSONField(default=list, blank=True)
    # Уведомления чата выключены у меня (как в Telegram): muted — навсегда,
    # muted_until — до этого времени (на 1, 4, 8 часов). Сообщения приходят,
    # в открытом чате звучат, но пушей и системных уведомлений нет.
    muted = models.BooleanField(default=False)
    muted_until = models.DateTimeField(blank=True, null=True)
    # Автоперевод в личке (chat/translate.py): translate_out — мои сообщения
    # переводить на язык собеседника, translate_in — его сообщения на мой.
    translate_in = models.BooleanField(null=True, blank=True, default=None)
    translate_out = models.BooleanField(null=True, blank=True, default=None)
    # Свои обои только для себя: kind "" — как у чата, "none" — без обоев,
    # image/video — свой файл.
    wallpaper_url = models.TextField(blank=True, null=True)
    wallpaper_kind = models.CharField(max_length=8, blank=True, default="")
    wallpaper_poster = models.TextField(blank=True, null=True)
    wallpaper_anim = models.TextField(blank=True, null=True)
    # «Мой звук в этом чате»: с ним собеседники этого чата слышат МОИ
    # сообщения (пуш и звук в приложении) — Лере один, другому другой. Пусто —
    # как в профиле (Profile.notify_sound). Звук группы от админа важнее.
    notify_sound = models.ForeignKey('NotificationSound', on_delete=models.SET_NULL, null=True, blank=True, related_name='+')

    class Meta:
        unique_together = ("chat", "user")



# Также добавим поле в модель Message для быстрого доступа
# Эффекты получения сообщения (Message.effect) — тот же список в клиенте (lib/effects).
MESSAGE_EFFECTS = ("burst", "rain", "scream", "rage")
# Длиннее — эффект у текста не сохраняем: в анимации пузырь целиком не влезет
# (клиент — lib/effects EFFECT_TEXT_MAX, считает символы так же).
EFFECT_TEXT_MAX = 100


class Message(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    chat = models.ForeignKey(Chat, on_delete=models.CASCADE, related_name="messages")
    sender = models.ForeignKey(Profile, on_delete=models.CASCADE, blank=True, null=True)
    content = models.TextField(blank=True, null=True)
    file_url = models.TextField(blank=True, null=True)
    file_name = models.TextField(blank=True, null=True)
    created_at = models.DateTimeField(default=timezone.now)
    file_size = models.BigIntegerField(blank=True, null=True)  # Добавляем это поле
    sticker = models.ForeignKey('Sticker', on_delete=models.SET_NULL, blank=True, null=True, related_name="messages")  # Ссылка на стикер
    # Файл стикера на момент отправки. Автор может удалить стикер или весь
    # набор — ссылка выше обнулится, а у получателей останется пустой пузырь.
    # По этому адресу отправленный стикер показывается и дальше (файл не
    # удаляется, пока он есть в переписке, см. StickerPackViewSet.destroy).
    sticker_file = models.TextField(blank=True, default="")
    # Размеры картинки/видео, снятые ffprobe при загрузке: клиент резервирует
    # место под медиа до загрузки, и лента не «схлопывается».
    # Кадр-превью видео (jpg рядом с файлом): лента показывает его сразу, а не
    # ждёт, пока плеер декодирует первый кадр. Делает сервер при загрузке.
    poster_url = models.TextField(blank=True, null=True)
    file_width = models.IntegerField(blank=True, null=True)
    file_height = models.IntegerField(blank=True, null=True)
    # Микропревью картинки (data:image/jpeg;base64, ~24 px по ширине, до 2 КБ):
    # лента показывает размытую копию, пока грузится сама картинка, а не серый
    # скелетон. Считает выгрузка (views.FileUploadView → _make_preview).
    file_preview = models.TextField(blank=True, default="")
    # Альбом: несколько фото/видео, отправленных разом, — отдельные сообщения
    # с общим album_id; клиент склеивает соседние в одну сетку (как в Telegram).
    album_id = models.UUIDField(blank=True, null=True, db_index=True)
    voice_url = models.TextField(blank=True, null=True)  # URL голосового сообщения
    voice_duration = models.IntegerField(blank=True, null=True)  # Длительность в секундах
    # Расшифровка голосового (faster-whisper, см. chat/transcribe.py): текст и
    # состояние — '', 'pending', 'done', 'error'. По требованию, кнопкой в чате.
    voice_transcript = models.TextField(blank=True, null=True)
    transcript_status = models.CharField(max_length=10, blank=True, default='')
    # Кто просил расшифровку (id профилей): текст видят только они. Распознаём
    # один раз — следующий попросивший получает готовое сразу.
    transcript_for = models.JSONField(default=list, blank=True)
    # Язык речи, который определил whisper, и переводы расшифровки на языки
    # попросивших (chat/translate.py, schedule_transcript) — если в личке
    # включён автоперевод и языки разные.
    transcript_lang = models.CharField(max_length=8, blank=True, default='')
    transcript_translations = models.JSONField(default=dict, blank=True)
    # Видео-сообщение — наш ответ «кружкам»: короткое видео с фронтальной
    # камеры, которое в переписке показывается треугольником.
    video_url = models.TextField(blank=True, null=True)
    video_duration = models.IntegerField(blank=True, null=True)
    sound = models.ForeignKey('NotificationSound', on_delete=models.SET_NULL, blank=True, null=True, related_name="messages")  # Аудио-стикер: звук пуша у получателя
    # Реплай: на какое сообщение отвечаем. SET_NULL — если оригинал удалят,
    # ответ остаётся, просто теряет цитату.
    reply_to = models.ForeignKey('self', on_delete=models.SET_NULL, blank=True, null=True, related_name='replies')
    # Цитата: выделенный кусок сообщения, на которое отвечаем (или его
    # перевода) — показывается в ответе вместо начала оригинала. NULL, а не
    # пустая строка по умолчанию: процессы со старой моделью (зеркало
    # Telegram) вставляют строки без этой колонки и не должны падать.
    reply_quote = models.TextField(blank=True, null=True)
    # Вложение отправлено как «Файл» (без обработки): показывать строкой со
    # скачиванием, а не инлайн-превью — даже если это картинка/видео.
    download_only = models.BooleanField(default=False)
    # Видео-заметка снята фронтальной камерой: воспроизводить зеркально,
    # чтобы совпадало с тем, что автор видел в превью (iOS зеркалит превью).
    video_mirror = models.BooleanField(default=False)
    # Видео-сообщение — перевёрнутый треугольник (вершиной вниз).
    video_flip = models.BooleanField(default=False)
    # Третий вариант формы видео-сообщения, доступный автору с Premium.
    video_parallelogram = models.BooleanField(default=False)
    # Пересылка: от кого пришло сообщение изначально. Заголовок хранится
    # строкой отдельно — у поста канала без подписи автора «от кого» — это
    # сам канал, а профиль там ни при чём.
    forwarded_from = models.ForeignKey(Profile, on_delete=models.SET_NULL, blank=True, null=True, related_name="+")
    forwarded_title = models.CharField(max_length=120, blank=True, default="")
    # Канал-первоисточник, если пост переслан из канала: клиент открывает его
    # по тапу на «Переслано от». Для личных сообщений пусто.
    forwarded_chat = models.ForeignKey(Chat, on_delete=models.SET_NULL, blank=True, null=True, related_name="+")
    # Копия, которую сервер сам переносит между чатами «Долгого ящика»
    # (chat/ideabox.py): идея в «Идеях» помнит сообщение автора, ответ
    # поддержки в ящике автора — свой оригинал в «Идеях». По этой связи реплай
    # на идею доходит автору, а правка и удаление ответа — следом.
    origin_message = models.ForeignKey('self', on_delete=models.SET_NULL, blank=True, null=True, related_name='+')
    # Inline-режим: сообщение отправил человек, но содержимое дал бот
    # («@ytbot mp3 …» → выбранный результат). Заполняет его бот, см. chat/inline.py.
    via_bot = models.ForeignKey(Profile, on_delete=models.SET_NULL, blank=True, null=True, related_name="+")
    # Редактирование и удаление.
    is_edited = models.BooleanField(default=False)
    # Кнопки под сообщением: [[{"text": "...", "data": "..."}], ...] — строки
    # по рядам. Ставит только бот (см. MessageSerializer.validate_buttons):
    # иначе любой мог бы подделать вид сообщения от бота.
    buttons = models.JSONField(default=list, blank=True)
    # Эффект при получении (MESSAGE_EFFECTS): "" — нет; "burst" — стикер или
    # текст «высыпается» по экрану получателя, "rain" — падает сверху и
    # собирается в кучу внизу, "scream" — выскакивает во весь экран, "rage" —
    # трясётся и краснеет. Выбирают в меню по удержанию стикера или кнопки
    # «Отправить».
    effect = models.CharField(max_length=16, blank=True, default="")
    # «Отправить без звука» (меню по удержанию «Отправить»): пуш у получателей
    # приходит без звука — у всех и даже с приложенным аудио-стикером, —
    # приложение у них тоже не звенит.
    silent = models.BooleanField(default=False, db_default=False)
    # Оформление текста: [{"type": "bold", "offset": 0, "length": 5}, …],
    # offset/length в UTF-16 (как в JS). Текст в content остаётся чистым.
    # Типы и проверка — chat/formatting.py.
    entities = models.JSONField(default=list, blank=True)
    # Упоминания участников группы: [{"id", "offset", "length"}] — см. chat/mentions.py.
    mentions = models.JSONField(default=list, blank=True)
    # Геопозиция: точка на карте. content при этом — «📍 Геопозиция» и ссылка
    # на карту: старые версии приложения покажут хотя бы её.
    geo_lat = models.FloatField(null=True, blank=True)
    geo_lng = models.FloatField(null=True, blank=True)
    # Секретный чат (chat/secret.py): base64(iv ‖ шифротекст AES-GCM) с
    # {"t": текст, "e": оформление} внутри. content при этом пустой —
    # сервер текста не видит и расшифровать не может.
    cipher = models.TextField(blank=True, null=True)
    # Переводы текста по языкам: {"ko": "...", "en": "..."} — chat/translate.py.
    translations = models.JSONField(default=dict, blank=True)
    deleted_for_all = models.BooleanField(default=False)  # удалено у всех
    # Стена (chat/wall.py): автор подтвердил, что пост годится всем («Контент
    # 4+»). Без отметки пост считается 18+ и виден только тем, кто включил
    # «Показывать 18+». wall_hidden — скрыт админом (виден только админам и автору).
    wall_safe = models.BooleanField(default=False)
    wall_hidden = models.BooleanField(default=False)
    # Действие («подмигивает») и его адресат — сообщение-жест (ChatAction).
    action = models.ForeignKey('ChatAction', on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    action_target = models.ForeignKey(Profile, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    # Опрос в посте (chat/polls.py): вопрос — сам текст сообщения. Ссылка
    # здесь, а не в Poll, чтобы сериализатору хватало poll_id без запроса.
    poll = models.OneToOneField('Poll', on_delete=models.SET_NULL, null=True, blank=True, related_name='message')
    # Момент последнего изменения (текст, удаление у всех). По нему клиент
    # синхронизирует свой кэш: GET /messages/sync/?since=… отдаёт только то,
    # что менялось. auto_now срабатывает на save(); при save(update_fields=…)
    # поле нужно перечислять явно.
    updated_at = models.DateTimeField(auto_now=True, db_index=True)
    deleted_for = models.ManyToManyField(Profile, blank=True, related_name="hidden_messages")  # удалено «у себя»
    # id поста в Telegram для зеркал каналов: по нему не дублируем при
    # повторной выборке и находим пост при правке или удалении там.
    tg_id = models.BigIntegerField(null=True, blank=True)
    # Идемпотентность и точный порядок при параллельной отправке с клиента:
    # client_id не даёт повторам сети создать дубль, client_sent_at фиксирует
    # момент нажатия «Отправить», чтобы медленный запрос не оказался ниже быстрого.
    client_id = models.CharField(max_length=64, blank=True, null=True)
    client_sent_at = models.DateTimeField(blank=True, null=True)

    class Meta:
        # Лента читается всегда одинаково: сообщения одного чата по времени.
        # Без составного индекса база перебирала таблицу целиком и сортировала
        # — окно вокруг закреплённого сообщения открывалось полторы секунды.
        indexes = [
            models.Index(fields=["chat", "-created_at"], name="msg_chat_created_idx"),
            models.Index(fields=["chat", "tg_id"], name="msg_chat_tg_idx"),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=["chat", "sender", "client_id"],
                condition=models.Q(client_id__isnull=False),
                name="msg_chat_sender_client_id_uniq",
            ),
        ]

    
    # Добавляем свойство для удобства
    @property
    def is_read_by_current_user(self):
        # Это свойство будет использоваться в сериализаторе
        # Реальная логика будет в сериализаторе
        return False

# models.py
class MessageReadStatus(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    message = models.ForeignKey(Message, on_delete=models.CASCADE, related_name="read_statuses")
    user = models.ForeignKey(Profile, on_delete=models.CASCADE)
    read_at = models.DateTimeField(default=timezone.now)
    
    class Meta:
        unique_together = ['message', 'user']  # Один статус на сообщение для каждого пользователя


class ScheduledMessage(models.Model):
    """Отложенное сообщение («Отложенная отправка» по удержанию «Отправить»).

    payload — тело POST /api/messages/ (content, entities, reply_to_id, effect,
    silent). В send_at фоновый цикл (chat/scheduled.py) отправляет его от
    имени автора обычным путём — с пушами, упоминаниями и проверкой прав на
    тот момент. Ушло — строка удаляется; не ушло — остаётся с error, автор
    видит это в списке отложенных и решает сам."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    chat = models.ForeignKey(Chat, on_delete=models.CASCADE, related_name="scheduled")
    sender = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="scheduled")
    send_at = models.DateTimeField(db_index=True)
    payload = models.JSONField(default=dict)
    created_at = models.DateTimeField(default=timezone.now)
    # Взято на отправку (одним из процессов api) — второй не возьмёт.
    claimed_at = models.DateTimeField(null=True, blank=True)
    error = models.CharField(max_length=300, blank=True, default="")

    class Meta:
        ordering = ["send_at"]


class MessageEffectSeen(models.Model):
    """Эффект получения (глюк-стикер, Message.effect) уже разыгран у этого
    пользователя — на любом его устройстве. Раньше память была только в
    localStorage, и после переустановки старые глюки высыпались заново."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    message = models.ForeignKey(Message, on_delete=models.CASCADE, related_name="effect_seen")
    user = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="+")
    seen_at = models.DateTimeField(default=timezone.now)

    class Meta:
        unique_together = ['message', 'user']


# Добавьте в models.py
class PushToken(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="push_tokens")
    token = models.TextField(unique=True)  # Уникальный токен устройства
    platform = models.CharField(max_length=10, choices=[('ios', 'iOS'), ('android', 'Android'), ('ios_voip', 'iOS VoIP (PushKit)')])
    device_id = models.CharField(max_length=255, blank=True, null=True)
    # Ключ шифрования пушей (32 байта, base64), сгенерирован устройством и
    # хранится у него в Keychain/Keystore. Пуш с текстом уходит через
    # Apple/Google зашифрованным этим ключом (AES-256-GCM), расшифровывает уже
    # само устройство — см. fcm.py. Пусто — старый клиент, пуш открытым текстом.
    secret = models.CharField(max_length=64, blank=True, default="")
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        # Одно устройство — по токену каждого вида: у iPhone их два (обычные
        # пуши и VoIP для звонков). С уникальностью (user, device_id)
        # регистрация одного стирала другой — iPhone переставал звонить.
        unique_together = ('user', 'device_id', 'platform')


class CallSession(models.Model):
    CALL_TYPE_CHOICES = [
        ("audio", "Audio"),
        ("video", "Video"),
    ]

    STATUS_CHOICES = [
        ("initiated", "Initiated"),
        ("ringing", "Ringing"),
        ("active", "Active"),
        ("rejected", "Rejected"),
        ("ended", "Ended"),
        ("missed", "Missed"),
        ("failed", "Failed"),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    chat = models.ForeignKey(Chat, on_delete=models.CASCADE, related_name="call_sessions")
    initiator = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="initiated_call_sessions")
    call_type = models.CharField(max_length=10, choices=CALL_TYPE_CHOICES, default="audio")
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default="initiated")
    created_at = models.DateTimeField(default=timezone.now)
    started_at = models.DateTimeField(blank=True, null=True)
    ended_at = models.DateTimeField(blank=True, null=True)
    ended_by = models.ForeignKey(
        Profile,
        on_delete=models.SET_NULL,
        blank=True,
        null=True,
        related_name="ended_call_sessions",
    )


class CallParticipant(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    call = models.ForeignKey(CallSession, on_delete=models.CASCADE, related_name="participants")
    user = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="call_participations")
    joined_at = models.DateTimeField(blank=True, null=True)
    left_at = models.DateTimeField(blank=True, null=True)

    class Meta:
        unique_together = ("call", "user")



# Стикерпаки
# Каталог звуков уведомлений («аудио-стикеры»). Файлы живут на сервере,
# клиенты докачивают их в рантайме (iOS — в Library/Sounds), поэтому новые
# звуки добавляются через админку без пересборки приложений.
class SoundPack(models.Model):
    """Пак аудио-стикеров: группирует звуки в пикере (как стикерпак)."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=64)
    order = models.IntegerField(default=0)
    created_at = models.DateTimeField(default=timezone.now)
    creator = models.ForeignKey(Profile, on_delete=models.SET_NULL, blank=True, null=True, related_name="created_sound_packs")  # владелец: правит/удаляет через студию
    # Публичный пак открывается по ссылке /sp/<id> любому; приватный — только
    # владельцу.
    is_public = models.BooleanField(default=True)
    # Стандартный пак: есть у всех без подписки. Ставится галочкой в админке;
    # таких паков может быть несколько. Раньше «стандартным» считался пак без
    # владельца — это не давало ни завести несколько наборов, ни снять
    # стандартность у старого, не удаляя его.
    is_default = models.BooleanField(default=False, db_index=True)
    # Пак 18+: виден только тем, кто включил «Показывать 18+» (Profile.allow_adult).
    # Ставит автор в студии или модератор в админке.
    is_adult = models.BooleanField(default=False, db_index=True)
    # Обложка пака (URL загруженного файла). Пусто — клиент рисует свою
    # картинку по теме оформления (см. src/assets/pack-cover-*).
    cover_url = models.TextField(blank=True, default="")

    class Meta:
        ordering = ["order", "name"]

    def __str__(self):
        return self.name

    @property
    def is_base(self):
        return self.is_default


class NotificationSound(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    slug = models.SlugField(max_length=40, unique=True)  # имя файла: <slug>.caf
    name = models.CharField(max_length=64)
    pack = models.ForeignKey(SoundPack, on_delete=models.SET_NULL, blank=True, null=True, related_name="sounds")
    file = models.FileField(upload_to="sounds/")  # исходник (mp3/wav), играет в приложении
    caf_url = models.TextField(blank=True, default="")  # авто-конверсия для APNs
    is_active = models.BooleanField(default=True)
    order = models.IntegerField(default=0)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["order", "slug"]

    def __str__(self):
        return self.name

    def save(self, *args, **kwargs):
        super().save(*args, **kwargs)
        self._ensure_caf()

    def _ensure_caf(self):
        """APNs принимает только caf/wav/aiff из бандла или Library/Sounds —
        конвертируем исходник ffmpeg-ом. -t 29: дольше 30 с iOS молча
        подменяет звук системным. Без ffmpeg каталог живёт, пуши откатываются
        на стандартный звук."""
        import logging
        import subprocess
        from pathlib import Path

        from django.conf import settings

        if not self.file:
            return
        src = Path(self.file.path)
        dst = src.parent / f"{self.slug}.caf"
        if dst.exists() and dst.stat().st_mtime >= src.stat().st_mtime:
            return
        try:
            subprocess.run(
                ["ffmpeg", "-y", "-i", str(src), "-t", "29",
                 "-ar", "44100", "-ac", "1", "-c:a", "pcm_s16le", str(dst)],
                check=True, capture_output=True, timeout=60,
            )
            caf_url = f"{settings.MEDIA_URL}sounds/{self.slug}.caf"
            if self.caf_url != caf_url:
                NotificationSound.objects.filter(pk=self.pk).update(caf_url=caf_url)
                self.caf_url = caf_url
        except Exception:
            logging.getLogger(__name__).exception(
                "Конвертация звука %s в caf не удалась", self.slug
            )


class StickerPack(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=100)
    description = models.TextField(blank=True, null=True)
    author = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="created_sticker_packs")
    is_public = models.BooleanField(default=True)  # Публичный или приватный стикерпак
    # Пак 18+ — см. SoundPack.is_adult.
    is_adult = models.BooleanField(default=False, db_index=True)
    # Совместный набор: стикеры добавляет не только автор, а все, кто его
    # сохранил. Менять и удалять стикеры — по-прежнему только автор.
    open_add = models.BooleanField(default=False)
    # sticker — стикеры (отдельным сообщением), emoji — свои эмодзи из картинок:
    # вставляются в текст и рисуются в строке (Message.entities, custom_emoji).
    kind = models.CharField(max_length=8, default="sticker", db_index=True)
    # «Мои граффити» (chat/graffiti.py): закрытый пак, который заводится сам
    # с первым нарисованным граффити, по одному на человека.
    is_graffiti = models.BooleanField(default=False, db_index=True)
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)
    
    def __str__(self):
        return self.name


# Стикеры
class Sticker(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    pack = models.ForeignKey(StickerPack, on_delete=models.CASCADE, related_name="stickers")
    file_url = models.TextField()  # URL файла стикера
    file_name = models.CharField(max_length=255)
    emoji = models.CharField(max_length=10, blank=True, null=True)  # Эмодзи-ассоциация
    # Макрос: слово, эмодзи или символ. Набрал его в поле ввода — над полем
    # всплывает плашка с подходящими стикерами (подбор на клиенте, по началу
    # слова, с опечатками и склонениями). Пусто — стикер не подсказывается.
    keyword = models.CharField(max_length=40, blank=True, default="")
    # Эмодзи из Telegram с needs_repainting: одноцветный значок, который
    # рисуется цветом текста (белый на тёмной теме, тёмный на светлой).
    repaint = models.BooleanField(default=False)
    order = models.IntegerField(default=0)  # Порядок в паке
    created_at = models.DateTimeField(default=timezone.now)
    
    class Meta:
        ordering = ['order', 'created_at']
    
    def __str__(self):
        return f"{self.pack.name} - {self.file_name}"


# Сохраненные стикерпаки пользователя
class UserStickerPack(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="saved_sticker_packs")
    pack = models.ForeignKey(StickerPack, on_delete=models.CASCADE, related_name="saved_by_users")
    added_at = models.DateTimeField(default=timezone.now)
    
    class Meta:
        unique_together = ('user', 'pack')
        ordering = ['added_at']
    
    def __str__(self):
        return f"{self.user.username} - {self.pack.name}"


class CallSession(models.Model):
    CALL_TYPE_CHOICES = [
        ("audio", "Audio"),
        ("video", "Video"),
    ]

    STATUS_CHOICES = [
        ("initiated", "Initiated"),
        ("ringing", "Ringing"),
        ("active", "Active"),
        ("rejected", "Rejected"),
        ("ended", "Ended"),
        ("missed", "Missed"),
        ("failed", "Failed"),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    chat = models.ForeignKey(Chat, on_delete=models.CASCADE, related_name="call_sessions")
    initiator = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="initiated_call_sessions")
    call_type = models.CharField(max_length=10, choices=CALL_TYPE_CHOICES, default="audio")
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default="initiated")
    created_at = models.DateTimeField(default=timezone.now)
    started_at = models.DateTimeField(blank=True, null=True)
    ended_at = models.DateTimeField(blank=True, null=True)
    ended_by = models.ForeignKey(
        Profile,
        on_delete=models.SET_NULL,
        blank=True,
        null=True,
        related_name="ended_call_sessions",
    )


class CallParticipant(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    call = models.ForeignKey(CallSession, on_delete=models.CASCADE, related_name="participants")
    user = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="call_participations")
    joined_at = models.DateTimeField(blank=True, null=True)
    left_at = models.DateTimeField(blank=True, null=True)

    class Meta:
        unique_together = ("call", "user")


class PostReaction(models.Model):
    """Реакция на сообщение — и на пост канала, и на обычное сообщение:
    пост это тоже Message, и правила у них одни.

    Разных реакций от одного человека — не больше Profile.reaction_limit
    (по умолчанию три), поэтому уникальность по тройке post+user+value,
    а не по паре: повторное нажатие на то же эмодзи снимает реакцию.
    kind: emoji — value это символ из закрытого набора (chat/reactions.py);
    custom — свой эмодзи из набора эмодзи, value «ce:<id>», а в custom —
    картинка и обычный эмодзи-двойник ({url, glyph, repaint?}): набор могут
    удалить, реакция должна остаться."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    post = models.ForeignKey('Message', on_delete=models.CASCADE, related_name="reactions")
    user = models.ForeignKey('Profile', on_delete=models.CASCADE, related_name="post_reactions")
    kind = models.CharField(max_length=10, default="emoji")
    value = models.CharField(max_length=64)
    custom = models.JSONField(null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        unique_together = ("post", "user", "value")
        indexes = [models.Index(fields=["post"], name="chat_reaction_post_idx")]


class Poll(models.Model):
    """Опрос в посте (пока — на Стене, chat/polls.py). Вопрос — текст самого
    сообщения (Message.content): его видят старые клиенты, пуши, поиск и
    перевод. anonymous — кто как голосовал, не узнает никто, даже автор;
    голос всё равно привязан к человеку, иначе не удержать «один голос»."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    anonymous = models.BooleanField(default=True)
    created_at = models.DateTimeField(default=timezone.now)

    def __str__(self):
        return f"Опрос {self.id}"


class PollOption(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    poll = models.ForeignKey(Poll, on_delete=models.CASCADE, related_name="options")
    text = models.CharField(max_length=100)
    order = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ["order"]

    def __str__(self):
        return self.text


class PollVote(models.Model):
    """Голос: один на человека в опросе (переголосовать — заменить)."""
    poll = models.ForeignKey(Poll, on_delete=models.CASCADE, related_name="votes")
    option = models.ForeignKey(PollOption, on_delete=models.CASCADE, related_name="votes")
    user = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="poll_votes")
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        unique_together = ("poll", "user")


class PostComment(models.Model):
    """Комментарий к посту канала — прямо на посте (без отдельной группы).
    parent — ответ на другой комментарий (одноуровневые ветки)."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    post = models.ForeignKey('Message', on_delete=models.CASCADE, related_name="comments")
    author = models.ForeignKey('Profile', on_delete=models.CASCADE, related_name="post_comments")
    parent = models.ForeignKey('self', on_delete=models.CASCADE, null=True, blank=True, related_name="replies")
    content = models.TextField(blank=True, default="")
    # Вложение: фото (image) или музыка (audio) — один файл на комментарий,
    # загружен тем же /api/upload/, что и вложения сообщений (s3:// или /media/).
    file_url = models.TextField(blank=True, default="")
    file_name = models.CharField(max_length=255, blank=True, default="")
    file_kind = models.CharField(max_length=8, blank=True, default="")
    file_size = models.BigIntegerField(null=True, blank=True)
    file_width = models.PositiveIntegerField(null=True, blank=True)
    file_height = models.PositiveIntegerField(null=True, blank=True)
    # Свои эмодзи из наборов в тексте — как Message.entities, только custom_emoji.
    entities = models.JSONField(default=list, blank=True)
    deleted = models.BooleanField(default=False)
    edited_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["created_at"]


class PostView(models.Model):
    """Уникальный просмотр поста (unique post+user). Гость публичного канала
    тоже считается."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    post = models.ForeignKey('Message', on_delete=models.CASCADE, related_name="views")
    user = models.ForeignKey('Profile', on_delete=models.CASCADE, related_name="post_views")
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        unique_together = ("post", "user")


class SavedImage(models.Model):
    """«Сохранёнки»: картинки из переписки, которые пользователь сохранил себе.
    Видны в профиле (и другим тоже, как в референсе), удалять может только
    владелец. Храним ссылку на файл, а не на сообщение: удаление сообщения
    сохранёнку не трогает."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    owner = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="saved_images")
    file_url = models.TextField()
    file_name = models.TextField(blank=True, default="")
    source_message = models.ForeignKey(Message, on_delete=models.SET_NULL, blank=True, null=True, related_name="+")
    created_at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        ordering = ["-created_at"]
        constraints = [models.UniqueConstraint(fields=["owner", "file_url"], name="uniq_saved_image_per_owner")]


class SavedImageVibe(models.Model):
    """«Поднять вайб» за чужую сохранёнку (двойной тап или сердечко в
    просмотре): +1 к вайбометру владельца, один раз от человека на картинку."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    image = models.ForeignKey(SavedImage, on_delete=models.CASCADE, related_name="vibes")
    voter = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="+")
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["image", "voter"], name="saved_vibe_once")]


class MusicTrack(models.Model):
    """Музыка в Creative Space: общая библиотека, каждый загружает своё,
    удалить может только владелец. Длительность считает ffprobe при загрузке."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    owner = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="music_tracks")
    title = models.CharField(max_length=120)
    artist = models.CharField(max_length=120, blank=True, default="")
    file = models.FileField(upload_to="music/")
    duration = models.IntegerField(default=0)  # секунды
    created_at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.artist} — {self.title}" if self.artist else self.title


class Playlist(models.Model):
    """Плейлист пользователя. У каждого есть «Моя музыка» — он создаётся
    при первом обращении и не удаляется (is_default)."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    owner = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="playlists")
    name = models.CharField(max_length=60)
    is_default = models.BooleanField(default=False)
    # Ключ ссылки: пусто — плейлист личный. Появляется, когда владелец нажал
    # «Поделиться», и пропадает, если он закрыл доступ. Не id: по id нельзя
    # было бы отозвать ссылку, не удаляя плейлист.
    share_token = models.CharField(max_length=32, blank=True, default="", db_index=True)
    # Общедоступный: виден во вкладке «Музыка» у собеседников владельца (по
    # личке), их можно слушать и сохранить себе. Ссылка (share_token) — другое:
    # по ней открывает любой, кому её дали.
    is_public = models.BooleanField(default=False)
    # Сколько раз плейлист слушали другие (не владелец): со страницы
    # плейлиста, по ссылке, из карточки в чате, в эфире. Повтор одним
    # человеком в течение получаса не считается (chat/playlist_stats.py).
    plays = models.PositiveIntegerField(default=0, db_default=0)
    # Обложка — картинка владельца (/media/playlists/…, PlaylistCoverView);
    # пусто — клиент рисует плитку сам.
    CONTRIBUTE_CHOICES = [
        ("owner", "Только владелец"),
        ("contacts", "Контакты"),
        ("link", "Все по ссылке"),
    ]
    contribute_policy = models.CharField(max_length=16, choices=CONTRIBUTE_CHOICES, default="owner")
    cover_url = models.TextField(blank=True, default="")
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-is_default", "created_at"]

    def __str__(self):
        return f"{self.owner.username}: {self.name}"


class PlaylistTrack(models.Model):
    """Трек в плейлисте — музыка из переписки.

    Ссылку на файл храним у себя, а не только ссылкой на сообщение:
    сообщение могут удалить, а плейлист от этого рассыпаться не должен
    (то же решение, что в сохранёнках). source — для перехода к
    сообщению, пока оно живо.
    """
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    playlist = models.ForeignKey(Playlist, on_delete=models.CASCADE, related_name="tracks")
    source = models.ForeignKey(Message, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    file_url = models.TextField()
    title = models.CharField(max_length=200)
    artist = models.CharField(max_length=200, blank=True, default="")
    duration = models.FloatField(null=True, blank=True)
    # Метка загрузки с устройства (очередь src/lib/trackUploads.ts): повтор
    # после оборванного ответа не создаёт второй такой же трек.
    client_id = models.CharField(max_length=64, blank=True, default="", db_index=True)
    added_by = models.ForeignKey("Profile", null=True, blank=True, on_delete=models.SET_NULL, related_name="added_playlist_tracks")
    position = models.IntegerField(default=0)
    added_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["position", "added_at"]
        constraints = [
            models.UniqueConstraint(fields=["playlist", "file_url"], name="uniq_track_per_playlist"),
        ]

    def __str__(self):
        return self.title


class Station(models.Model):
    """Радиостанция: плейлист в эфире, который собеседники слушают вместе.

    Звук не транслируется: каждый слушатель играет тот же файл с той же
    секунды. Сервер хранит только расписание — «трек anchor_track начался в
    anchor_at», дальше треки идут по порядку плейлиста по кругу. Поэтому эфир
    идёт и без владельца в сети, а новый слушатель подключается с нужного места.

    Якорь при каждом чтении переезжает на текущий трек (chat/radio.py): правка
    плейлиста меняет только то, что дальше, — играющий трек не перескакивает.

    Станция существует — значит, эфир идёт; остановить эфир = удалить станцию.
    """
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    owner = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="stations")
    # Эфир от имени канала: его видят подписчики, ведут админы канала.
    channel = models.ForeignKey(Chat, on_delete=models.CASCADE, null=True, blank=True, related_name="stations")
    playlist = models.ForeignKey(Playlist, on_delete=models.CASCADE, related_name="stations")
    anchor_track = models.ForeignKey(PlaylistTrack, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    # Место якоря в плейлисте — если сам трек удалили, эфир идёт со следующего.
    anchor_position = models.IntegerField(default=0)
    anchor_at = models.DateTimeField(default=timezone.now)
    # На паузе: эфир застыл в этот момент, слушатели стоят.
    paused_at = models.DateTimeField(null=True, blank=True)
    # Вперемешку: треки идут в порядке shuffle_order (id треков), каждый круг —
    # новый порядок (chat/radio.py). Порядок у всех слушателей один.
    shuffle = models.BooleanField(db_default=False)
    shuffle_order = models.JSONField(null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        constraints = [
            # Один личный эфир на человека и один эфир на канал.
            models.UniqueConstraint(fields=["owner"], condition=models.Q(channel__isnull=True), name="uniq_station_per_owner"),
            models.UniqueConstraint(fields=["channel"], condition=models.Q(channel__isnull=False), name="uniq_station_per_channel"),
        ]

    def __str__(self):
        return f"📻 {self.owner.username}: {self.playlist.name}"


class PlaylistListen(models.Model):
    """Когда человек последний раз запускал чужой плейлист — чтобы повтор
    в течение получаса не накручивал счётчик (Playlist.plays)."""
    playlist = models.ForeignKey(Playlist, on_delete=models.CASCADE, related_name="listens")
    profile = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="+")
    last_at = models.DateTimeField(default=timezone.now)

    class Meta:
        unique_together = ("playlist", "profile")


class PlaylistProgress(models.Model):
    """Где человек остановился в плейлисте (своём или чужом): трек и секунда.
    Включил его снова — продолжаем отсюда (src/lib/playlistResume.ts)."""
    playlist = models.ForeignKey(Playlist, on_delete=models.CASCADE, related_name="progress")
    profile = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="+")
    track = models.ForeignKey("PlaylistTrack", on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    position = models.FloatField(default=0)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        unique_together = ("playlist", "profile")


class PlaylistLike(models.Model):
    """Лайк чужого плейлиста: +PLAYLIST_LIKE_VIBE к вайбометру создателя."""
    playlist = models.ForeignKey(Playlist, on_delete=models.CASCADE, related_name="likes")
    profile = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="playlist_likes")
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        unique_together = ("playlist", "profile")


class Pet(models.Model):
    """Питомец пользователя (пока по одному): вид — пак клиента (public/pets/<вид>/),
    кличку даёт хозяин. Шкала состояния хранится значением на момент level_at и
    убывает со временем (pets.current_level) — фоновые задачи не нужны.
    Хозяин и гости ухаживают раз в сутки (PetCare), за уход — +1 к вайбу."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    owner = models.OneToOneField(Profile, on_delete=models.CASCADE, related_name="pet")
    species = models.CharField(max_length=24, default="cat")
    name = models.CharField(max_length=40, blank=True, default="")
    level = models.FloatField(default=80)
    level_at = models.DateTimeField(default=timezone.now)
    last_fed_at = models.DateTimeField(null=True, blank=True)
    last_petted_at = models.DateTimeField(null=True, blank=True)
    # Когда ухаживал сам хозяин: от этого — напоминания (раз в сутки, не больше REMIND_MAX подряд).
    owner_cared_at = models.DateTimeField(null=True, blank=True)
    reminded_at = models.DateTimeField(null=True, blank=True)
    reminders = models.PositiveSmallIntegerField(default=0)
    # Показывать в переписке хозяина (его чаты, у собеседников тоже).
    show_in_chats = models.BooleanField(default=True)
    # Где питомец сейчас: в одном чате хозяина (зовут из меню чата) или дома — только в профиле.
    chat = models.ForeignKey("Chat", null=True, blank=True, on_delete=models.SET_NULL, related_name="pets_here")
    chat_at = models.DateTimeField(null=True, blank=True)
    # Окрас из пака вида (manifest.coats на клиенте); пусто — как нарисован.
    color = models.CharField(max_length=24, blank=True, default="")
    # Пол: m / f — украшения, фразы, позже и анимации (пак, формат 2).
    sex = models.CharField(max_length=1, default="m", db_default="m")
    # Надетые украшения (ключи manifest.accessories); null — по умолчанию для пола.
    accessories = models.JSONField(null=True, blank=True, default=None)
    # Свой звук на нажатие: либо звук из паков уведомлений, либо загруженный файл.
    tap_sound = models.ForeignKey("NotificationSound", null=True, blank=True, on_delete=models.SET_NULL, related_name="pets")
    custom_tap_sound = models.FileField(upload_to="pet_sounds/", null=True, blank=True)
    # Режим поведения (Zero-RPG): True — ходит за хозяином по открытым чатам,
    # False — самовыгул (может заглядывать в чат и уходить в автономные походы).
    follow_owner = models.BooleanField(default=False, db_default=False)
    # Последний активный чат хозяина (для заметок о перевоплощении и визитов на самовыгуле).
    last_chat = models.ForeignKey("Chat", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    last_chat_at = models.DateTimeField(null=True, blank=True)
    # Общий Zero-RPG прогресс аккаунта (сохраняется при смене вида, сброс при удалении питомца).
    rpg_level = models.PositiveIntegerField(default=1, db_default=1)
    xp = models.PositiveIntegerField(default=0, db_default=0)
    bag_tier = models.PositiveSmallIntegerField(default=0, db_default=0)
    # Содержимое карманов/рюкзака: свои вещи питомца + невыданные трофеи текущего похода.
    pockets = models.JSONField(default=list, blank=True)
    # Задел под будущую экипировку (визуальную броню пока не рисуем).
    equipment = models.JSONField(default=dict, blank=True)
    # Бесплатная шкала «Внимание / Связь» (0..100), копится от ухода и общения.
    bond = models.PositiveSmallIntegerField(default=40, db_default=40)
    expeditions_completed = models.PositiveIntegerField(default=0, db_default=0)
    auto_expeditions_day = models.CharField(max_length=8, blank=True, default="")
    auto_expeditions_count = models.PositiveSmallIntegerField(default=0, db_default=0)
    manual_expeditions_day = models.CharField(max_length=8, blank=True, default="")
    manual_expeditions_count = models.PositiveSmallIntegerField(default=0, db_default=0)
    last_hunger_raid_at = models.DateTimeField(null=True, blank=True)
    pzd_week_key = models.CharField(max_length=10, blank=True, default="")
    pzd_week_earned = models.PositiveSmallIntegerField(default=0, db_default=0)
    rpg_push_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now)


class PetExpedition(models.Model):
    """Автономная вылазка питомца (Zero-RPG): обычная (1,5–3 ч) или голодный промысел (4–6 ч)."""
    KIND_NORMAL = "normal"
    KIND_HUNGER = "hunger"
    KIND_CHOICES = [
        (KIND_NORMAL, "Обычный поход"),
        (KIND_HUNGER, "Голодный промысел"),
    ]
    STATUS_ACTIVE = "active"
    STATUS_COMPLETED = "completed"
    STATUS_RECALLED = "recalled"
    STATUS_CHOICES = [
        (STATUS_ACTIVE, "В пути"),
        (STATUS_COMPLETED, "Завершён"),
        (STATUS_RECALLED, "Отозван хозяином"),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    pet = models.ForeignKey(Pet, on_delete=models.CASCADE, related_name="expeditions")
    kind = models.CharField(max_length=16, choices=KIND_CHOICES, default=KIND_NORMAL, db_index=True)
    trigger = models.CharField(max_length=16, default="auto")  # auto | manual | hunger
    status = models.CharField(max_length=16, choices=STATUS_CHOICES, default=STATUS_ACTIVE, db_index=True)
    location_id = models.CharField(max_length=32, default="dump")
    started_at = models.DateTimeField(default=timezone.now, db_index=True)
    ends_at = models.DateTimeField(db_index=True)
    finished_at = models.DateTimeField(null=True, blank=True)
    next_step_at = models.DateTimeField(default=timezone.now, db_index=True)
    steps_done = models.PositiveSmallIntegerField(default=0)
    had_battle = models.BooleanField(db_default=False, default=False)
    luck_bonus = models.FloatField(default=0.0)
    parcel_count = models.PositiveSmallIntegerField(default=0)
    letter_count = models.PositiveSmallIntegerField(default=0)
    xp_earned = models.PositiveIntegerField(default=0)
    encountered_pets = models.JSONField(default=list, blank=True)
    loot_summary = models.JSONField(default=list, blank=True)
    hunger_found_food = models.BooleanField(default=False)

    class Meta:
        ordering = ("-started_at",)
        indexes = [
            models.Index(fields=["pet", "status", "-started_at"], name="petexp_pet_status_idx"),
            models.Index(fields=["status", "ends_at"], name="petexp_status_ends_idx"),
        ]

    def __str__(self):
        return f"{self.pet.name or self.pet.species} · {self.kind} ({self.status})"


class PetDiaryEntry(models.Model):
    """Запись в дневнике питомца (Zero-RPG, RU / EN / KO)."""
    in_history = models.BooleanField(db_default=False, default=False)
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    pet = models.ForeignKey(Pet, on_delete=models.CASCADE, related_name="diary_entries")
    expedition = models.ForeignKey(PetExpedition, on_delete=models.SET_NULL, null=True, blank=True, related_name="entries")
    kind = models.CharField(max_length=24, default="event", db_index=True)
    species = models.CharField(max_length=24, default="cat")
    location_id = models.CharField(max_length=32, blank=True, default="")
    text = models.TextField()
    texts = models.JSONField(default=dict, blank=True)
    meta = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        ordering = ("-created_at",)
        indexes = [
            models.Index(fields=["pet", "-created_at"], name="petdiary_pet_created_idx"),
        ]

    def __str__(self):
        return f"[{self.kind}] {self.species}: {self.text[:60]}"


class PetRpgPoolEntry(models.Model):
    """Ручной словарь Zero-RPG из Студии (локации, мысли, монстры, события, предметы)."""
    KIND_REACTION = "reaction"
    KIND_ENCOUNTER = "encounter"
    KIND_THOUGHT = "thought"
    KIND_MONSTER = "monster"
    KIND_EVENT = "event"
    KIND_LOCATION = "location"
    KIND_ITEM = "item"
    KINDS = (
        (KIND_REACTION, "Реплика"),
        (KIND_ENCOUNTER, "Встреча"),
        (KIND_THOUGHT, "Мысль"),
        (KIND_LOCATION, "Локация"),
        (KIND_MONSTER, "Монстр"),
        (KIND_EVENT, "Событие"),
        (KIND_ITEM, "Предмет"),
    )

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kind = models.CharField(max_length=16, choices=KINDS, db_index=True)
    code = models.CharField(max_length=64, unique=True)
    payload = models.JSONField(default=dict)
    source = models.CharField(max_length=24, default="studio")
    created_at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        ordering = ("-created_at",)
        indexes = [
            models.Index(fields=["kind", "-created_at"], name="petrpgpool_kind_created_idx"),
        ]

    def __str__(self):
        return f"[{self.kind}] {self.code}"


class PetCare(models.Model):
    """Уход за питомцем: покормил (feed) или погладил (pet). Один раз в сутки от
    человека на питомца — это и есть его +1 к вайбу (pets.care)."""
    pet = models.ForeignKey(Pet, on_delete=models.CASCADE, related_name="cares")
    carer = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="pet_cares")
    action = models.CharField(max_length=8)
    created_at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        indexes = [models.Index(fields=["pet", "carer", "-created_at"], name="petcare_pet_carer")]


class StationListener(models.Model):
    """Кто слушает эфир: клиент отмечается раз в 15 секунд, слушателем
    считается тот, кто отмечался недавно (chat/radio.py, LISTENER_TTL)."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    station = models.ForeignKey(Station, on_delete=models.CASCADE, related_name="listeners")
    profile = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="+")
    seen_at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        unique_together = ("station", "profile")


class SavedViewer(models.Model):
    """Кому владелец открыл свои сохранёнки при настройке «избранные люди».
    Список-разрешение, зеркало Block: тот же смысл, обратный знак."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    owner = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="saved_viewers")
    viewer = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="can_see_saved_of")
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        unique_together = ("owner", "viewer")
        indexes = [models.Index(fields=["owner", "viewer"], name="chat_savedviewer_idx")]

    def __str__(self):
        return f"{self.owner.username} → {self.viewer.username}"


class Block(models.Model):
    """Чёрный список: blocker больше не получает ничего от blocked.

    Требование App Store 1.2 для приложений с пользовательским контентом —
    возможность заблокировать того, кто злоупотребляет. Блокировка
    односторонняя и невидимая для заблокированного: он по-прежнему может
    писать, но до адресата это не доходит (см. фильтры в views).
    """
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    blocker = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="blocks")
    blocked = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="blocked_by")
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        unique_together = ("blocker", "blocked")
        # Имя задано явно, чтобы совпадать с 0036: без него Django генерирует своё.
        indexes = [models.Index(fields=["blocker", "blocked"], name="chat_block_blocker_idx")]

    def __str__(self):
        return f"{self.blocker} ⛔ {self.blocked}"


class Report(models.Model):
    """Жалоба на контент или пользователя.

    Хранит СНИМОК того, на что жаловались: автор может удалить сообщение или
    переименовать пак сразу после жалобы, и без снимка модератору осталось бы
    пустое место. Снимок — обычный текст, чтобы не зависеть от того, жива ли
    исходная запись.
    """
    TARGETS = [
        ("user", "Пользователь"),
        ("message", "Сообщение"),
        ("chat", "Чат или канал"),
        ("sound_pack", "Пак звуков"),
        ("sticker_pack", "Пак стикеров"),
        ("theme", "Тема оформления"),
        ("track", "Трек в плейлисте или эфире"),
    ]
    REASONS = [
        ("sexual", "Сексуальный контент"),
        ("violence", "Насилие или угрозы"),
        ("abuse", "Оскорбления, травля"),
        ("spam", "Спам или мошенничество"),
        ("illegal", "Противозаконное"),
        # Правообладатель или кто угодно сообщает о чужой музыке, фото, видео.
        ("copyright", "Нарушение авторских прав"),
        ("other", "Другое"),
    ]
    STATUSES = [
        ("new", "Новая"),
        ("reviewed", "Рассмотрена"),
        ("actioned", "Приняты меры"),
        ("rejected", "Отклонена"),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    reporter = models.ForeignKey(Profile, on_delete=models.SET_NULL, null=True, related_name="reports_sent")
    target_type = models.CharField(max_length=16, choices=TARGETS)
    target_id = models.CharField(max_length=64)
    # На кого жалуются, если это удалось определить: автор сообщения, владелец
    # пака. Нужно, чтобы модератор видел повторные жалобы на одного человека.
    target_profile = models.ForeignKey(Profile, on_delete=models.SET_NULL, null=True, blank=True, related_name="reports_received")
    reason = models.CharField(max_length=16, choices=REASONS)
    comment = models.TextField(blank=True, default="")
    snapshot = models.TextField(blank=True, default="")
    status = models.CharField(max_length=16, choices=STATUSES, default="new", db_index=True)
    created_at = models.DateTimeField(default=timezone.now, db_index=True)
    handled_at = models.DateTimeField(null=True, blank=True)
    moderator_note = models.TextField(blank=True, default="")

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.get_target_type_display()} · {self.get_reason_display()} · {self.status}"


class BugReport(models.Model):
    """Сообщение о проблеме от пользователя: описание, скриншот и лог
    приложения за текущую сессию (см. sux-chat-app/src/lib/applog.ts).

    Лог — текст без переписки и токенов, это гарантирует клиент. Хранится как
    файл, а не в поле: типичный лог — сотни строк, в списке админки ему не
    место, а модератор открывает его по ссылке.
    """
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    reporter = models.ForeignKey(Profile, on_delete=models.SET_NULL, null=True, related_name="bug_reports")
    description = models.TextField(blank=True, default="")
    screenshot_url = models.TextField(blank=True, default="")
    log_url = models.TextField(blank=True, default="")
    # Откуда пришло: версия, сборка, платформа, устройство — то, что клиент
    # знает о себе. JSON, потому что набор полей у платформ разный.
    meta = models.JSONField(default=dict, blank=True)
    status = models.CharField(max_length=16, choices=[("new", "Новый"), ("seen", "Просмотрен"), ("fixed", "Исправлен"), ("wontfix", "Не будем")], default="new", db_index=True)
    created_at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.created_at:%d.%m %H:%M} · {self.reporter} · {self.status}"


class UserSoundPack(models.Model):
    """Подписка на пак звуков — как UserStickerPack у стикеров.

    Раньше /api/sounds/ отдавал все активные звуки всем: чужой пак попадал в
    пикер каждому сразу после загрузки. Теперь человек видит базовые паки, свои
    и те, что добавил сам по ссылке.
    """
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="added_sound_packs")
    pack = models.ForeignKey(SoundPack, on_delete=models.CASCADE, related_name="added_by_users")
    added_at = models.DateTimeField(default=timezone.now)

    class Meta:
        unique_together = ("user", "pack")
        ordering = ["added_at"]


class Theme(models.Model):
    """Тема оформления, сделанная пользователем. data — объект по схеме
    chat/themes.py (цвета hex и параметры формы); произвольного CSS в теме нет.
    Делятся ссылкой /t/<id>, как паками."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=40)
    # SET_NULL: удалил аккаунт — тема остаётся у тех, кто её установил.
    author = models.ForeignKey(Profile, on_delete=models.SET_NULL, blank=True, null=True, related_name="themes")
    data = models.JSONField()
    # Приватная тема по ссылке не открывается; автору видна всегда.
    is_public = models.BooleanField(default=True)
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-updated_at"]

    def __str__(self):
        return self.name


class UserTheme(models.Model):
    """Установленная тема — как UserStickerPack у стикеров."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="installed_themes")
    theme = models.ForeignKey(Theme, on_delete=models.CASCADE, related_name="installed_by")
    added_at = models.DateTimeField(default=timezone.now)

    class Meta:
        unique_together = ("user", "theme")
        ordering = ["added_at"]


class MetricSample(models.Model):
    """Снимок раз в минуту для панели мониторинга (chat/metrics.py).

    Только то, что задним числом не восстановить: онлайн по сокетам и
    нагрузку хоста. Сообщения, регистрации и прочее считаются из базы.
    """
    ts = models.DateTimeField(db_index=True)
    online = models.PositiveIntegerField(default=0)      # приложение на экране
    connected = models.PositiveIntegerField(default=0)   # сокет открыт (в т.ч. в фоне)
    sockets = models.PositiveIntegerField(default=0)
    cpu = models.FloatField(null=True, blank=True)       # % хоста за минуту
    mem = models.FloatField(null=True, blank=True)       # % памяти хоста
    load1 = models.FloatField(null=True, blank=True)

    class Meta:
        ordering = ["ts"]


class UserActivityHour(models.Model):
    """Почасовая активность пользователя для панели мониторинга (chat/metrics.py).

    Обновляется минутным сэмплером поверх presence.conn_snapshot():
    active_minutes — минут с открытым экраном приложения в этот UTC-час (0..60),
    connected_minutes — минут с живым сокетом (в т.ч. в фоне).
    """
    profile = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="activity_hours")
    hour = models.DateTimeField(db_index=True)
    active_minutes = models.PositiveSmallIntegerField(default=0)
    connected_minutes = models.PositiveSmallIntegerField(default=0)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["profile", "hour"], name="user_activity_hour_uniq"),
        ]
        indexes = [
            models.Index(fields=["profile", "hour"], name="user_act_prof_hour_idx"),
        ]


class SecretChat(models.Model):
    """Рукопожатие секретного чата (Chat.kind == "secret").

    Ключ шифрования знают только два устройства: каждое делает пару ECDH
    P-256, сюда кладёт открытую половину, общий ключ AES-256-GCM вычисляет
    у себя (ECDH → HKDF, соль — id чата). Сервер хранит только открытые ключи
    и шифротекст. Чат привязан к устройствам: на других устройствах тех же
    людей переписку не прочитать (как секретные чаты Telegram).
    """
    STATE_PENDING = "pending"
    STATE_ACTIVE = "active"
    STATE_DECLINED = "declined"

    chat = models.OneToOneField(Chat, on_delete=models.CASCADE, related_name="secret")
    initiator = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="+")
    initiator_device = models.CharField(max_length=64)
    initiator_pub = models.TextField()
    responder_device = models.CharField(max_length=64, blank=True, default="")
    responder_pub = models.TextField(blank=True, default="")
    state = models.CharField(max_length=10, default=STATE_PENDING)
    created_at = models.DateTimeField(default=timezone.now)
    accepted_at = models.DateTimeField(null=True, blank=True)


class VibeVote(models.Model):
    """«Поднять вайб» в чужом профиле: один раз от одного человека."""
    voter = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="+")
    target = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="vibe_votes")
    created_at = models.DateTimeField(default=timezone.now)
    # «Анонимно»: в уведомлении и в истории вайба (VibeHistoryView) без имени.
    # Голоса до 0106 флаг не хранили — они анонимные: кто какой выбрал, неизвестно.
    anonymous = models.BooleanField(default=False)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["voter", "target"], name="vibe_vote_once")]


class Idea(models.Model):
    """Идея из «Долгого ящика»: текст сообщения человека боту. Список общий,
    авторы в нём не показываются. status: "" — открыта, done — реализована,
    hidden — убрана админом."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    author = models.ForeignKey(Profile, on_delete=models.SET_NULL, null=True, blank=True, related_name="ideas")
    message = models.ForeignKey(Message, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    text = models.TextField()
    # NULL — обычная идея, список (включая пустой) — предложение в Бестиарии.
    pet_media = models.JSONField(null=True, blank=True)
    likes = models.IntegerField(default=0)
    dislikes = models.IntegerField(default=0)
    status = models.CharField(max_length=8, blank=True, default="")
    created_at = models.DateTimeField(default=timezone.now, db_index=True)
    done_at = models.DateTimeField(null=True, blank=True)


class IdeaVote(models.Model):
    """Голос за идею: +1 или -1, один раз и без смены."""
    idea = models.ForeignKey(Idea, on_delete=models.CASCADE, related_name="votes")
    voter = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="+")
    value = models.SmallIntegerField()
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["idea", "voter"], name="idea_vote_once")]


class VibeLevel(models.Model):
    """Уровень вайбометра: с min_vibe баллов шкала и число красятся в color
    («Бронза» с 10, «Серебро» с 20…). glow — шкала светится. Настраивает
    админ в приложении (Профиль → Уровни вайбометра)."""
    min_vibe = models.IntegerField(unique=True)
    name = models.CharField(max_length=40)
    color = models.CharField(max_length=9, default="#cd7f32")
    glow = models.BooleanField(default=True)

    class Meta:
        ordering = ["min_vibe"]


class VibeConfig(models.Model):
    """Одна запись (pk=1): bar_length — сколько баллов заполняют шкалу на
    последнем уровне (и до первого, если уровней нет)."""
    bar_length = models.PositiveIntegerField(default=10)

    @classmethod
    def get(cls):
        return cls.objects.get_or_create(pk=1)[0]


class VibeReason(models.Model):
    """Шаблон начисления вайба админом: «За приведённого тестировщика» +100.
    Админ выбирает из списка в карточке профиля (VibeAdjustView)."""
    name = models.CharField(max_length=80)
    points = models.IntegerField()
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["-points", "name"]


class VibeAdjustment(models.Model):
    """Начисление или снятие вайба админом — с причиной, в истории вайбометра
    (VibeHistoryView, kind=admin). По этой истории потом раздаются подарки и значки."""
    admin = models.ForeignKey(Profile, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    target = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="vibe_adjustments")
    points = models.IntegerField()
    reason = models.CharField(max_length=160)
    template = models.ForeignKey(VibeReason, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    created_at = models.DateTimeField(default=timezone.now, db_index=True)


class WallMute(models.Model):
    """Стена: «скрыть автора» — его постов этот человек больше не видит."""
    user = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="wall_mutes")
    author = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="+")
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        unique_together = ("user", "author")


class WallNotifyMute(models.Model):
    """Стена: «не уведомлять о постах автора» — посты видны, пушей о них нет."""
    user = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="wall_notify_mutes")
    author = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="+")
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        unique_together = ("user", "author")


class WallBan(models.Model):
    """Стена: запрет постить и комментировать. until пусто — навсегда."""
    user = models.OneToOneField(Profile, on_delete=models.CASCADE, related_name="wall_ban")
    until = models.DateTimeField(null=True, blank=True)
    reason = models.CharField(max_length=200, blank=True, default="")
    created_by = models.ForeignKey(Profile, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    created_at = models.DateTimeField(default=timezone.now)

    @property
    def active(self):
        return self.until is None or self.until > timezone.now()


class ChatAction(models.Model):
    """«Действие» в чате: «подмигнуть», «обнять» — сообщение-жест с адресатом.
    Каталог правится в админке; premium — для платных аккаунтов (пока не
    ограничивается)."""
    slug = models.SlugField(max_length=40, unique=True)
    name = models.CharField(max_length=40)        # кнопка: «Подмигнуть»
    verb = models.CharField(max_length=60)        # в сообщении: «подмигивает»
    emoji = models.CharField(max_length=8, default="✨")
    order = models.PositiveSmallIntegerField(default=100)
    is_active = models.BooleanField(default=True)
    premium = models.BooleanField(default=False)
    # 18+: видно только тем, кто подтвердил возраст (Profile.allow_adult).
    adult = models.BooleanField(default=False)
    # «Про себя» — без адресата: «Вы запомнили это» / «{who} запомнил это».
    # В группе кому адресовано не спрашиваем, фразы для «вам» нет.
    solo = models.BooleanField(default=False)
    # Переводы: кнопка и фраза-шаблон с {who} и {whom} (порядок слов в языках
    # разный, поэтому не глагол, а вся фраза). Пусто — показываем по-русски.
    name_en = models.CharField(max_length=40, blank=True, default="")
    name_ko = models.CharField(max_length=40, blank=True, default="")
    phrase_en = models.CharField(max_length=120, blank=True, default="")
    phrase_ko = models.CharField(max_length=120, blank=True, default="")
    # Фраза зависит от того, кто читает: отправителю — «Вы подмигиваете
    # {whom}», адресату — «Вам подмигивает {who}», остальным — «{who}
    # подмигивает {whom}» (verb / phrase_<lang>). Пусто — собирается само
    # (chat/action_text.py), en/ko — переводчиком.
    phrase_ru_self = models.CharField(max_length=120, blank=True, default="")
    phrase_ru_you = models.CharField(max_length=120, blank=True, default="")
    phrase_en_self = models.CharField(max_length=120, blank=True, default="")
    phrase_en_you = models.CharField(max_length=120, blank=True, default="")
    phrase_ko_self = models.CharField(max_length=120, blank=True, default="")
    phrase_ko_you = models.CharField(max_length=120, blank=True, default="")
    # Эффект у получателя (клиент — components/chat/ActionEffect): шаблон на
    # выбор, новому действию — любой из готовых.
    FX_CHOICES = [
        ("pop", "Плашка: качается, вокруг копии эмодзи"),
        ("throw", "Бросок: эмодзи летит в экран и сползает по стеклу"),
        ("hug", "Объятие: плашку сжимает с боков"),
        ("wink", "Подмигивание: плашка становится глазом и подмигивает"),
    ]
    fx = models.CharField(max_length=12, choices=FX_CHOICES, default="pop")

    class Meta:
        ordering = ["order", "name"]

    def phrase(self, lang, who, whom, view="third"):
        """Текст действия на языке lang для того, кто читает: view="self" —
        отправителю («Вы подмигиваете Пете»), "you" — адресату («Вам
        подмигивает Вася»), "third" — остальным («Вася подмигивает Пете»)."""
        from .action_text import ru_self, ru_you
        lang = lang if lang in ("en", "ko") else "ru"
        if self.solo and view == "you":
            view = "third"  # адресата нет — остальным
        suffix = {"self": "_self", "you": "_you"}.get(view, "")
        tpl = getattr(self, f"phrase_{lang}{suffix}", "") if (lang != "ru" or suffix) else ""
        if not tpl and lang == "ru":
            tpl = ru_self(self.verb, self.solo) if view == "self" else ru_you(self.verb) if view == "you" else (f"{{who}} {self.verb}" if self.solo else "")
        if not tpl:
            # Нет перевода для этого лица — фраза «со стороны» на том же языке или по-русски.
            tpl = getattr(self, f"phrase_{lang}", "") if lang != "ru" else ""
        if tpl:
            return tpl.replace("{who}", who).replace("{whom}", whom)
        return f"{who} {self.verb} {whom}"

    def __str__(self):
        return f"{self.emoji} {self.name}"


class EmailCode(models.Model):
    """Одноразовый код из письма: привязка почты (verify) или сброс пароля
    (reset). Живёт 15 минут, 5 попыток ввода, повторная отправка не чаще
    раза в минуту (chat/account.py). Удаляется после использования и при отвязке
    почты (так обещает политика конфиденциальности); коды старше суток стираются
    при выдаче следующего."""
    profile = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="email_codes")
    email = models.EmailField()
    code = models.CharField(max_length=8)
    purpose = models.CharField(max_length=10)  # verify | reset
    created_at = models.DateTimeField(auto_now_add=True)
    attempts = models.PositiveSmallIntegerField(default=0)
    used_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        indexes = [models.Index(fields=["profile", "purpose", "created_at"], name="emailcode_lookup_idx")]


class KeyTransfer(models.Model):
    """Сеанс переноса ключей секретных чатов на другое устройство
    (chat/keytransfer.py). Живёт 10 минут, блоб выдаётся один раз."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    owner = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="key_transfers")
    code = models.CharField(max_length=6)
    new_pub = models.TextField()                 # открытый ключ нового устройства
    old_pub = models.TextField(blank=True, default="")  # открытый ключ старого (для ECDH на новом)
    blob = models.TextField(blank=True, default="")     # запечатанные ключи чатов
    created_at = models.DateTimeField(auto_now_add=True)
    sent_at = models.DateTimeField(null=True, blank=True)


class Device(models.Model):
    """Устройство, с которого выполнен вход (chat/devices.py). device_id
    придумывает клиент и кладёт в токены (claim did); revoked_at — сеанс
    завершён из «Конфиденциальность → Устройства», токены с этим did больше
    не принимаются, а само устройство получает по сокету команду выйти и
    стереть кэш."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    profile = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="devices")
    device_id = models.CharField(max_length=64)
    name = models.CharField(max_length=120, blank=True, default="")
    platform = models.CharField(max_length=16, blank=True, default="")  # ios | android | desktop | web
    app_version = models.CharField(max_length=32, blank=True, default="")
    app_build = models.PositiveIntegerField(default=0, db_index=True)
    native_build = models.CharField(max_length=32, blank=True, default="")
    ota_channel = models.CharField(max_length=16, blank=True, default="")
    build_reported_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    last_seen = models.DateTimeField(default=timezone.now)
    revoked_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        unique_together = ("profile", "device_id")


class FileBlob(models.Model):
    """Загруженный файл по содержимому: один и тот же файл (по sha256) кладём в
    хранилище один раз, повторные загрузки получают тот же адрес (views._blob_*).
    variant — как файл обработан: "" как есть, "video" — пережат ffmpeg."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    sha256 = models.CharField(max_length=64, db_index=True)
    variant = models.CharField(max_length=8, blank=True, default="")
    size = models.BigIntegerField()
    file_url = models.TextField()
    poster_url = models.TextField(blank=True, null=True)
    width = models.IntegerField(blank=True, null=True)
    height = models.IntegerField(blank=True, null=True)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        unique_together = ("sha256", "variant")

    def __str__(self):
        return f"{self.sha256[:12]}… {self.file_url}"


# ---------------------------------------------------------------------------
# «Сеть WYX» — свой VPN-клиент для друзей (chat/vpn.py): узлы, доступ, отчёты.
# ---------------------------------------------------------------------------

class VpnNode(models.Model):
    """Узел, к которому подключается клиент. Сам сервер xray живёт отдельно
    (crystal, панель 3x-ui); здесь — что отдавать клиенту и жив ли путь из России.

    kind: reality — VLESS+Reality (TCP, SNI чужого сайта); xhttp — VLESS+XHTTP
    за TLS (через мост или CDN). host — куда подключаться (имя или IP), sni —
    имя в рукопожатии. Пробник (manage.py vpn_probe) из Москвы раз в минуту
    обновляет ok/rtt_ms; клиентам отдаются все включённые узлы, живые первыми."""
    KIND_REALITY = "reality"
    KIND_XHTTP = "xhttp"
    KINDS = [(KIND_REALITY, "VLESS + Reality"), (KIND_XHTTP, "VLESS + XHTTP (TLS)")]

    slug = models.SlugField(max_length=48, unique=True)
    name = models.CharField(max_length=80)
    kind = models.CharField(max_length=16, choices=KINDS, default=KIND_REALITY)
    host = models.CharField(max_length=200)
    port = models.PositiveIntegerField(default=443)
    sni = models.CharField(max_length=200, blank=True, default="")
    # Reality
    public_key = models.CharField(max_length=120, blank=True, default="")
    short_id = models.CharField(max_length=32, blank=True, default="")
    fingerprint = models.CharField(max_length=32, blank=True, default="chrome")
    flow = models.CharField(max_length=40, blank=True, default="")
    # XHTTP
    path = models.CharField(max_length=200, blank=True, default="")
    mode = models.CharField(max_length=16, blank=True, default="auto")
    alpn = models.CharField(max_length=40, blank=True, default="h2", help_text="через запятую")
    # Доп. параметры XHTTP как есть в xhttpSettings клиента (packet-up через CDN:
    # {"uplinkHTTPMethod": "OPTIONS", "xPaddingBytes": "100-1000", ...}) — меняются без новой версии.
    xhttp_extra = models.JSONField(default=dict, blank=True)
    # Узел только для клиентов не старше этой сборки (по X-WYX-App: «ios 0.1.0 (25)» → 25,
    # «windows 0.1.25» → 25); 0 — всем. Старые клиенты не знают новых параметров XHTTP.
    min_build = models.PositiveIntegerField(default=0)
    # Чем проверять живость для xhttp: адрес, который должен ответить HTTP (любой код < 500)
    probe_url = models.CharField(max_length=300, blank=True, default="")
    # В каких inbound'ах панели 3x-ui заводить клиента (id через запятую)
    xui_inbounds = models.CharField(max_length=60, blank=True, default="")
    weight = models.IntegerField(default=10, help_text="больше — предпочтительнее")
    enabled = models.BooleanField(default=True)
    note = models.CharField(max_length=300, blank=True, default="")
    # Состояние от пробника
    ok = models.BooleanField(default=False)
    rtt_ms = models.IntegerField(null=True, blank=True)
    checked_at = models.DateTimeField(null=True, blank=True)
    last_ok_at = models.DateTimeField(null=True, blank=True)
    last_error = models.CharField(max_length=300, blank=True, default="")
    # Адреса host по DNS из Москвы (пробник, через запятую): клиент ходит по IP,
    # чтобы внутри туннеля не зависеть от своего DNS
    ips = models.CharField(max_length=300, blank=True, default="")
    # Агент Docker-узла (backend/chat/vpn_agent.py): URL вида https://ip:8445,
    # индивидуальный токен (пустой → берётся VPN_NODE_AGENT_TOKEN из .env),
    # последняя телеметрия /stats и статус синхронизации UUID.
    agent_url = models.CharField(max_length=250, blank=True, default="")
    agent_token = models.CharField(max_length=128, blank=True, default="")
    agent_stats = models.JSONField(default=dict, blank=True)
    last_sync_at = models.DateTimeField(null=True, blank=True)
    last_sync_error = models.CharField(max_length=300, blank=True, default="")
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ("-weight", "slug")

    def __str__(self):
        return f"{self.name} ({self.kind})"


class VpnNodeSample(models.Model):
    """Минутный снимок доступности и нагрузки узла Бупеня (для графика и аптайма)."""
    node = models.ForeignKey(VpnNode, on_delete=models.CASCADE, related_name="samples")
    at = models.DateTimeField(default=timezone.now, db_index=True)
    ok = models.BooleanField()
    rtt_ms = models.IntegerField(null=True, blank=True)
    active_users = models.PositiveIntegerField(default=0)
    rx_bytes = models.BigIntegerField(default=0)
    tx_bytes = models.BigIntegerField(default=0)
    disk_pct = models.PositiveSmallIntegerField(null=True, blank=True)

    class Meta:
        ordering = ("-at",)
        indexes = [models.Index(fields=["node", "-at"])]

    def __str__(self):
        return f"{self.node.slug} {'ok' if self.ok else 'ERR'} @ {self.at:%Y-%m-%d %H:%M}"


class VpnAccess(models.Model):
    """Кому выдан доступ: свой UUID в xray на каждого человека, чтобы отзывать по одному."""
    profile = models.OneToOneField(Profile, on_delete=models.CASCADE, related_name="vpn_access")
    uuid = models.UUIDField(default=uuid.uuid4, unique=True)
    enabled = models.BooleanField(default=True)
    # Старые доступы сохраняются после перехода Бупеня на Premium.
    legacy_grant = models.BooleanField(default=False)
    note = models.CharField(max_length=200, blank=True, default="")
    # Клиент заведён в панели 3x-ui (manage.py vpn_xui_sync)
    xui_synced_at = models.DateTimeField(null=True, blank=True)
    last_seen_at = models.DateTimeField(null=True, blank=True)
    last_app = models.CharField(max_length=80, blank=True, default="")
    # Мимо туннеля (chat/vpn.py direct_for): российские сайты и свои адреса — в профиле,
    # одни на все устройства человека.
    direct_ru = models.BooleanField(default=True)
    direct_custom = models.JSONField(default=list, blank=True)
    created_by = models.ForeignKey(Profile, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    created_at = models.DateTimeField(default=timezone.now)

    @property
    def email(self):
        """Имя клиента в панели: по нику, чтобы в статистике было видно, кто это."""
        return f"wyx-{self.profile.username}"

    def __str__(self):
        return f"VPN {self.profile.username}"


class VpnReport(models.Model):
    """Отчёт клиента о подключении: только здоровье (узел, задержка, ошибка), без трафика."""
    access = models.ForeignKey(VpnAccess, on_delete=models.CASCADE, related_name="reports")
    node = models.ForeignKey(VpnNode, on_delete=models.CASCADE, related_name="reports", null=True, blank=True)
    ok = models.BooleanField()
    rtt_ms = models.IntegerField(null=True, blank=True)
    error = models.CharField(max_length=200, blank=True, default="")
    net = models.CharField(max_length=16, blank=True, default="", help_text="wifi / cell / …")
    app = models.CharField(max_length=80, blank=True, default="")
    at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        ordering = ("-at",)


class VpnDirectShare(models.Model):
    """«Поделиться» настройками «напрямую» (chat/vpn.py): снимок настроек отправителя ждёт,
    пока получатель нажмёт «Принять»/«Отклонить» под сообщением бота «Бупень»."""
    PENDING, ACCEPTED, DECLINED = "pending", "accepted", "declined"
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    sender = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="+")
    recipient = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="+")
    ru = models.BooleanField(default=True)
    custom = models.JSONField(default=list, blank=True)
    status = models.CharField(max_length=10, default=PENDING, db_index=True)
    message = models.ForeignKey("Message", on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    created_at = models.DateTimeField(default=timezone.now, db_index=True)
    decided_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("-created_at",)


class VpnLogin(models.Model):
    """Вход в Бупень без пароля (chat/bypen_login.py): клиент называет ник, бот
    «Бупень» спрашивает в WYX «Подтвердить вход?», клиент ждёт ответа по
    секрету, который знает только он (храним его sha256)."""
    PENDING, APPROVED, DENIED, EXPIRED, USED = "pending", "approved", "denied", "expired", "used"
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    profile = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="vpn_logins")
    secret_hash = models.CharField(max_length=64)
    status = models.CharField(max_length=10, default=PENDING, db_index=True)
    device_id = models.CharField(max_length=64, blank=True, default="")
    device_name = models.CharField(max_length=120, blank=True, default="")
    platform = models.CharField(max_length=16, blank=True, default="")
    app_version = models.CharField(max_length=32, blank=True, default="")
    ip = models.CharField(max_length=64, blank=True, default="")
    message = models.ForeignKey("Message", on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    created_at = models.DateTimeField(default=timezone.now, db_index=True)
    expires_at = models.DateTimeField()
    decided_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("-created_at",)

    def __str__(self):
        return f"Вход в Бупень {self.profile.username} · {self.device_name} · {self.status}"


class PremiumOrder(models.Model):
    """Заказ и подписка WYX Premium через lava.top (chat/premium.py).

    При создании счёта (POST /api/v3/invoice) запоминаем contract_id и профиль,
    чтобы вебхук payment.success / subscription.recurring.payment.success
    автоматически продлевал подписку без привязки к совпадению почты.
    applied_events хранит обработанные события (идемпотентность при ретраях).
    """
    PENDING, PAID, FAILED, CANCELLED, REFUNDED = "pending", "paid", "failed", "cancelled", "refunded"
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    profile = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="premium_orders")
    buyer = models.ForeignKey(Profile, on_delete=models.SET_NULL, null=True, blank=True, related_name="premium_orders_bought")
    gift_vibe_awarded = models.BooleanField(default=False)
    provider = models.CharField(max_length=16, default="lava")
    contract_id = models.CharField(max_length=128, unique=True, db_index=True)
    parent_contract_id = models.CharField(max_length=128, blank=True, default="", db_index=True)
    offer_id = models.CharField(max_length=128, blank=True, default="")
    periodicity = models.CharField(max_length=32, default="MONTHLY")
    currency = models.CharField(max_length=8, default="RUB")
    amount = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    buyer_email = models.EmailField(blank=True, default="")
    status = models.CharField(max_length=24, default=PENDING, db_index=True)
    payment_url = models.TextField(blank=True, default="")
    applied_events = models.JSONField(default=list, blank=True)
    last_event = models.CharField(max_length=64, blank=True, default="")
    raw_webhook = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(default=timezone.now, db_index=True)
    updated_at = models.DateTimeField(auto_now=True)
    paid_at = models.DateTimeField(null=True, blank=True)
    entitlement_until = models.DateTimeField(null=True, blank=True)
    purchase_notified_at = models.DateTimeField(null=True, blank=True)
    reminder_sent_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("-created_at",)

    def __str__(self):
        return f"Premium {self.profile.username} · {self.periodicity} · {self.status}"


class CollectibleSeries(models.Model):
    """Авторская карточка и конечный тираж. После первой выдачи рисунок и
    параметры не меняются, чтобы экземпляр #1 и #N были одной серией."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    creator = models.ForeignKey(Profile, on_delete=models.SET_NULL, null=True, related_name="created_card_series")
    title = models.CharField(max_length=60)
    subtitle = models.CharField(max_length=100, blank=True, default="")
    description = models.CharField(max_length=300, blank=True, default="")
    back_content = models.TextField(max_length=2000, blank=True, default="")
    artwork_ref = models.CharField(max_length=240)
    back_artwork_ref = models.CharField(max_length=240, blank=True, default="")
    font_ref = models.CharField(max_length=240, blank=True, default="")
    effect = models.CharField(max_length=16, default="prism")
    rarity = models.CharField(max_length=16, default="rare")
    accent = models.CharField(max_length=7, default="#a78bfa")
    edition_size = models.PositiveIntegerField(default=25)
    issued_count = models.PositiveIntegerField(default=0)
    auto = models.CharField(max_length=16, default="manual")
    issue_until = models.DateTimeField(null=True, blank=True)
    holo_watermark = models.BooleanField(default=False)
    design = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ("-created_at",)


class CollectibleCard(models.Model):
    """Один пронумерованный экземпляр серии, принадлежащий получателю."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    series = models.ForeignKey(CollectibleSeries, on_delete=models.PROTECT, related_name="copies")
    owner = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="collectible_cards")
    gifted_by = models.ForeignKey(Profile, on_delete=models.SET_NULL, null=True, blank=True, related_name="card_gifts_sent")
    serial = models.PositiveIntegerField()
    note = models.CharField(max_length=500, blank=True, default="")
    reveal_revision = models.PositiveIntegerField(default=0)
    seen_revision = models.PositiveIntegerField(null=True, blank=True)
    issued_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ("-issued_at",)
        constraints = [
            models.UniqueConstraint(fields=("series", "serial"), name="unique_collectible_serial"),
        ]


class PetEdition(models.Model):
    """Лимитированный вид питомца (chat/pet_editions.py): тираж и способ выдачи.
    auto: premium — сам приходит подписчикам WYX Premium, all — всем, manual —
    только выдачей (админ, позже — достижения). Тираж 0 — без лимита."""
    species = models.CharField(max_length=24, unique=True)
    edition_size = models.PositiveIntegerField(default=100)
    issued_count = models.PositiveIntegerField(default=0)
    price_pzd = models.PositiveIntegerField(default=0)
    auto = models.CharField(max_length=16, default="manual")
    active = models.BooleanField(default=True)
    created_at = models.DateTimeField(default=timezone.now)

    def __str__(self):
        return f"{self.species} {self.issued_count}/{self.edition_size or '∞'} · {self.auto}"


class PetUnlock(models.Model):
    """Экземпляр лимитированного питомца у человека: номер в тираже, откуда и за что.
    Остаётся навсегда (и после конца премиума). seen_at — окно подарка показано."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    edition = models.ForeignKey(PetEdition, on_delete=models.PROTECT, related_name="copies")
    owner = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="pet_unlocks")
    gifted_by = models.ForeignKey(Profile, on_delete=models.SET_NULL, null=True, blank=True, related_name="pet_gifts_sent")
    serial = models.PositiveIntegerField()
    source = models.CharField(max_length=16, default="grant")
    note = models.CharField(max_length=300, blank=True, default="")
    issued_at = models.DateTimeField(default=timezone.now)
    seen_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("-issued_at",)
        constraints = [
            models.UniqueConstraint(fields=("edition", "owner"), name="unique_pet_unlock_owner"),
            models.UniqueConstraint(fields=("edition", "serial"), name="unique_pet_unlock_serial"),
        ]



class AuraGift(models.Model):
    """Аура в подарок (chat/aura_gifts.py): стиль ауры у человека навсегда.
    Не лимитка — без тиража и номеров. seen_at — окно подарка показано."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    owner = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="aura_gifts")
    gifted_by = models.ForeignKey(Profile, on_delete=models.SET_NULL, null=True, blank=True, related_name="aura_gifts_sent")
    style = models.CharField(max_length=16)
    source = models.CharField(max_length=16, default="grant")
    note = models.CharField(max_length=300, blank=True, default="")
    issued_at = models.DateTimeField(default=timezone.now)
    seen_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("-issued_at",)
        constraints = [models.UniqueConstraint(fields=("owner", "style"), name="unique_aura_gift_owner_style")]


class AppIconEdition(models.Model):
    """Подарочная иконка приложения (chat/icon_gifts.py): способ выдачи, цена в PZD и опциональный тираж.
    auto: premium — автоматически подписчикам WYX Premium, all — всем, manual — выдачей/подарком."""
    icon_id = models.CharField(max_length=32, unique=True)
    title = models.CharField(max_length=64, default="")
    edition_size = models.PositiveIntegerField(default=0)
    issued_count = models.PositiveIntegerField(default=0)
    price_pzd = models.PositiveIntegerField(default=0)
    auto = models.CharField(max_length=16, default="manual")
    active = models.BooleanField(default=True)
    created_at = models.DateTimeField(default=timezone.now)

    def __str__(self):
        return f"{self.icon_id} ({self.title}) {self.issued_count}/{self.edition_size or '∞'} · {self.auto}"


class AppIconGift(models.Model):
    """Выданная или подаренная иконка приложения у пользователя (навсегда, в том числе после конца премиума)."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    edition = models.ForeignKey(AppIconEdition, on_delete=models.PROTECT, related_name="gifts")
    owner = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="icon_gifts")
    gifted_by = models.ForeignKey(Profile, on_delete=models.SET_NULL, null=True, blank=True, related_name="icon_gifts_sent")
    serial = models.PositiveIntegerField(default=0)
    source = models.CharField(max_length=16, default="grant")
    note = models.CharField(max_length=300, blank=True, default="")
    issued_at = models.DateTimeField(default=timezone.now)
    seen_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("-issued_at",)
        constraints = [
            models.UniqueConstraint(fields=("edition", "owner"), name="unique_app_icon_gift_owner"),
        ]


class ReferralClick(models.Model):
    """Клик по реферальной ссылке wyx.su/r/<ref> для Deferred Deep Link (сопоставление IP + семейство ОС)."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    inviter = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="referral_clicks")
    ip = models.CharField(max_length=64, db_index=True)
    os_family = models.CharField(max_length=16, db_index=True, default="")
    ua_hint = models.CharField(max_length=200, blank=True, default="")
    created_at = models.DateTimeField(default=timezone.now, db_index=True)
    expires_at = models.DateTimeField(db_index=True)
    consumed_at = models.DateTimeField(null=True, blank=True)
    consumed_by = models.ForeignKey(Profile, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")

    class Meta:
        ordering = ("-created_at",)


class Referral(models.Model):
    """Приглашённый пользователь и бонус вайба (+500 после проверки устройства и 3 активных чатов)."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    inviter = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="referrals_sent")
    invitee = models.OneToOneField(Profile, on_delete=models.CASCADE, related_name="referral_received")
    source = models.CharField(max_length=16, default="link")
    points = models.PositiveIntegerField(default=0)
    ip = models.CharField(max_length=64, blank=True, default="")
    created_at = models.DateTimeField(default=timezone.now, db_index=True)
    rewarded_at = models.DateTimeField(null=True, blank=True)
    reject_reason = models.CharField(max_length=32, blank=True, default="")

    class Meta:
        ordering = ("-created_at",)


class PromoStoryView(models.Model):
    """Уникальный просмотр системной промо-истории (например, WYX Premium)."""
    slug = models.CharField(max_length=64, db_index=True)
    viewer = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="promo_story_views")
    viewed_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ("-viewed_at",)
        constraints = [models.UniqueConstraint(fields=("slug", "viewer"), name="unique_promo_story_view")]


class UserEvent(models.Model):
    """Скрытый канал системных событий пользователя (подарки, уведомления и т.д.) с синхронизацией прочтения между устройствами."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="system_events", db_index=True)
    kind = models.CharField(max_length=40, db_index=True)
    payload = models.JSONField(default=dict, blank=True)
    seen_devices = models.JSONField(default=list, blank=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    acked_at = models.DateTimeField(null=True, blank=True, db_index=True)
    acked_device = models.CharField(max_length=120, blank=True, default="")

    class Meta:
        ordering = ("created_at",)


class PzdTransaction(models.Model):
    """История операций с валютой PZD."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="pzd_transactions", db_index=True)
    amount = models.IntegerField()
    kind = models.CharField(max_length=32, db_index=True)
    meta = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ("-created_at",)


class Room(models.Model):
    """Комната для совместного прослушивания музыки или синхронного просмотра видео."""
    VISIBILITY_CHOICES = [
        ("public", "Для всех"),
        ("contacts", "Для контактов"),
        ("link", "По ссылке"),
    ]
    MODE_CHOICES = [
        ("idle", "Ожидание"),
        ("music", "Музыка"),
        ("video", "Видео"),
        ("memes", "Мемы"),
    ]
    GUEST_POLICY_CHOICES = [
        ("listen", "Только слушать"),
        ("suggest", "Предлагать"),
        ("add", "Добавлять сразу"),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    owner = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="rooms")
    group_chat = models.OneToOneField(Chat, on_delete=models.CASCADE, null=True, blank=True, related_name="group_room")
    channel = models.ForeignKey(Chat, on_delete=models.CASCADE, null=True, blank=True, related_name="rooms")
    name = models.CharField(max_length=120)
    cover_url = models.CharField(max_length=500, blank=True, default="")
    visibility = models.CharField(max_length=16, choices=VISIBILITY_CHOICES, default="contacts")
    guest_policy = models.CharField(max_length=16, choices=GUEST_POLICY_CHOICES, default="suggest")
    password_hash = models.CharField(max_length=255, blank=True, default="")
    password_version = models.PositiveIntegerField(default=1)

    mode = models.CharField(max_length=16, choices=MODE_CHOICES, default="idle")

    playlist = models.ForeignKey(Playlist, on_delete=models.SET_NULL, null=True, blank=True, related_name="rooms")
    anchor_track = models.ForeignKey(PlaylistTrack, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    anchor_position = models.IntegerField(default=0)
    anchor_at = models.DateTimeField(default=timezone.now)
    paused_at = models.DateTimeField(null=True, blank=True)
    shuffle = models.BooleanField(default=False)
    shuffle_order = models.JSONField(null=True, blank=True)

    video_url = models.CharField(max_length=500, blank=True, default="")
    video_name = models.CharField(max_length=255, blank=True, default="")
    video_size = models.BigIntegerField(default=0)
    video_duration = models.FloatField(default=0.0)
    video_position = models.FloatField(default=0.0)
    video_playing = models.BooleanField(default=False)
    video_updated_at = models.DateTimeField(default=timezone.now)
    video_last_played_at = models.DateTimeField(null=True, blank=True)
    video_subtitle_url = models.TextField(blank=True, default="")

    meme_index = models.PositiveIntegerField(default=0)
    meme_interval = models.PositiveSmallIntegerField(default=8)
    meme_playing = models.BooleanField(default=True)
    meme_updated_at = models.DateTimeField(default=timezone.now)

    legacy_station_id = models.UUIDField(null=True, blank=True, db_index=True)

    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)

    @property
    def has_password(self):
        return bool(self.password_hash)

    def __str__(self):
        return f"🚪 {self.name} ({self.mode})"


class RoomAccess(models.Model):
    """Запомненный вход в комнату с паролем (сбрасывается при росте password_version)."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    room = models.ForeignKey(Room, on_delete=models.CASCADE, related_name="accesses")
    profile = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="room_accesses")
    password_version = models.PositiveIntegerField(default=1)
    unlocked_at = models.DateTimeField(default=timezone.now)

    class Meta:
        unique_together = ("room", "profile")


class RoomBan(models.Model):
    """Запрет на вход в конкретную комнату (кик/бан владельцем)."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    room = models.ForeignKey(Room, on_delete=models.CASCADE, related_name="bans")
    profile = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="room_bans")
    banned_by = models.ForeignKey(Profile, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        unique_together = ("room", "profile")


class RoomParticipant(models.Model):
    """Текущие участники комнаты в сети (TTL по seen_at)."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    room = models.ForeignKey(Room, on_delete=models.CASCADE, related_name="participants")
    profile = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="+")
    video_ready = models.BooleanField(default=False)
    video_file_name = models.CharField(max_length=255, blank=True, default="")
    video_file_size = models.BigIntegerField(default=0)
    seen_at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        unique_together = ("room", "profile")


class RoomMessage(models.Model):
    """Эфемерный мини-чат комнаты (до 100 последних сообщений)."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    room = models.ForeignKey(Room, on_delete=models.CASCADE, related_name="messages")
    sender = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="+")
    text = models.CharField(max_length=500)
    created_at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        ordering = ("created_at",)


class PzdOrder(models.Model):
    """Заказ на пополнение монет PZD через lava.top (chat/pzd.py)."""
    PENDING, PAID, FAILED, CANCELLED, REFUNDED = "pending", "paid", "failed", "cancelled", "refunded"
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    profile = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="pzd_orders")
    pack_id = models.CharField(max_length=32)
    pzd_amount = models.PositiveIntegerField()
    provider = models.CharField(max_length=16, default="lava")
    contract_id = models.CharField(max_length=128, unique=True, db_index=True)
    offer_id = models.CharField(max_length=128, blank=True, default="")
    currency = models.CharField(max_length=8, default="RUB")
    amount = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    buyer_email = models.EmailField(blank=True, default="")
    status = models.CharField(max_length=24, default=PENDING, db_index=True)
    payment_url = models.TextField(blank=True, default="")
    applied_events = models.JSONField(default=list, blank=True)
    raw_webhook = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(default=timezone.now, db_index=True)
    updated_at = models.DateTimeField(auto_now=True)
    paid_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("-created_at",)

    def __str__(self):
        return f"PZD {self.profile.username} · +{self.pzd_amount} · {self.status}"


class PlaylistCollaborator(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    playlist = models.ForeignKey(Playlist, on_delete=models.CASCADE, related_name="collaborators")
    profile = models.ForeignKey("Profile", on_delete=models.CASCADE, related_name="collab_playlists")
    added_by = models.ForeignKey("Profile", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        unique_together = [("playlist", "profile")]
        ordering = ["created_at"]


class RoomMember(models.Model):
    ROLE_CHOICES = [
        ("moderator", "Модератор"),
        ("dj", "DJ"),
    ]
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    room = models.ForeignKey(Room, on_delete=models.CASCADE, related_name="members")
    profile = models.ForeignKey("Profile", on_delete=models.CASCADE, related_name="room_memberships")
    role = models.CharField(max_length=16, choices=ROLE_CHOICES, default="dj")
    assigned_by = models.ForeignKey("Profile", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        unique_together = [("room", "profile")]
        ordering = ["created_at"]


class RoomVideoItem(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    room = models.ForeignKey(Room, on_delete=models.CASCADE, related_name="video_queue")
    url = models.TextField()
    subtitle_url = models.TextField(blank=True, default="")
    title = models.CharField(max_length=240, blank=True, default="")
    duration = models.IntegerField(default=0)
    position = models.IntegerField(default=0)
    added_by = models.ForeignKey("Profile", null=True, blank=True, on_delete=models.SET_NULL, related_name="room_video_items")
    created_at = models.DateTimeField(default=timezone.now)
    last_played_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["position", "created_at"]


class RoomMemeItem(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    room = models.ForeignKey(Room, on_delete=models.CASCADE, related_name="memes")
    url = models.TextField()
    caption = models.CharField(max_length=300, blank=True, default="")
    position = models.IntegerField(default=0)
    added_by = models.ForeignKey("Profile", null=True, blank=True, on_delete=models.SET_NULL, related_name="room_meme_items")
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["position", "created_at"]


class RoomSuggestion(models.Model):
    KIND_CHOICES = [
        ("track", "Трек"),
        ("video", "Видео"),
        ("meme", "Мем"),
    ]
    STATUS_CHOICES = [
        ("pending", "На рассмотрении"),
        ("approved", "Принято"),
        ("rejected", "Отклонено"),
    ]
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    room = models.ForeignKey(Room, on_delete=models.CASCADE, related_name="suggestions")
    kind = models.CharField(max_length=16, choices=KIND_CHOICES)
    url = models.TextField()
    title = models.CharField(max_length=240, blank=True, default="")
    artist = models.CharField(max_length=160, blank=True, default="")
    duration = models.IntegerField(default=0)
    caption = models.CharField(max_length=300, blank=True, default="")
    source_message_id = models.UUIDField(null=True, blank=True)
    submitted_by = models.ForeignKey("Profile", on_delete=models.CASCADE, related_name="room_suggestions")
    status = models.CharField(max_length=16, choices=STATUS_CHOICES, default="pending", db_index=True)
    reviewed_by = models.ForeignKey("Profile", null=True, blank=True, on_delete=models.SET_NULL, related_name="reviewed_room_suggestions")
    reviewed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["-created_at"]


class StorageNode(models.Model):
    node_id = models.CharField(max_length=128, primary_key=True)
    platform = models.CharField(max_length=32, blank=True, default="")
    free_bytes = models.BigIntegerField(default=0)
    total_bytes = models.BigIntegerField(default=0)
    has_libtorrent = models.BooleanField(default=False)
    has_ytdlp = models.BooleanField(default=False)
    has_s3 = models.BooleanField(default=False)
    active_jobs = models.PositiveSmallIntegerField(default=0)
    updated_at = models.DateTimeField(default=timezone.now, db_index=True)


class RoomTorrentJob(models.Model):
    SOURCE_CHOICES = [
        ("torrent", "Торрент-файл"),
        ("magnet", "Magnet-ссылка"),
        ("url", "Ссылка на видео"),
    ]
    STATUS_CHOICES = [
        ("awaiting_approval", "Ожидает одобрения"),
        ("queued", "В очереди"),
        ("fetching_meta", "Получение метаданных"),
        ("downloading", "Скачивание"),
        ("verifying", "Проверка видео"),
        ("uploading", "Загрузка в хранилище"),
        ("ready", "Готово"),
        ("failed", "Ошибка"),
        ("cancelled", "Отменено"),
    ]
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    room = models.ForeignKey(Room, on_delete=models.CASCADE, related_name="torrent_jobs")
    submitted_by = models.ForeignKey("Profile", on_delete=models.CASCADE, related_name="room_torrent_jobs")
    approved_by = models.ForeignKey("Profile", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    source_kind = models.CharField(max_length=16, choices=SOURCE_CHOICES, default="torrent")
    magnet_uri = models.TextField(blank=True, default="")
    source_url = models.TextField(blank=True, default="")
    torrent_b64 = models.TextField(blank=True, default="")
    info_hash = models.CharField(max_length=64, blank=True, default="", db_index=True)
    title = models.CharField(max_length=240, blank=True, default="")
    selected_file_index = models.IntegerField(null=True, blank=True)
    selected_file_name = models.CharField(max_length=260, blank=True, default="")
    total_bytes = models.BigIntegerField(default=0)
    downloaded_bytes = models.BigIntegerField(default=0)
    progress = models.FloatField(default=0.0)
    download_rate = models.BigIntegerField(default=0)
    peers = models.PositiveIntegerField(default=0)
    status = models.CharField(max_length=24, choices=STATUS_CHOICES, default="queued", db_index=True)
    error = models.CharField(max_length=400, blank=True, default="")
    play_now = models.BooleanField(default=False)
    assigned_node = models.CharField(max_length=128, blank=True, default="", db_index=True)
    worker_node = models.CharField(max_length=128, blank=True, default="")
    video_item = models.ForeignKey(RoomVideoItem, null=True, blank=True, on_delete=models.SET_NULL, related_name="torrent_jobs")
    heartbeat_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]


class WyxMailbox(models.Model):
    """Личный почтовый ящик @wyx.su, привязанный к профилю WYX (chat/wyx_mail.py).
    Для catch-all ящика local_part='*' и is_catch_all=True."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    profile = models.ForeignKey("Profile", on_delete=models.CASCADE, related_name="wyx_mailboxes")
    local_part = models.CharField(max_length=128, db_index=True)
    domain = models.CharField(max_length=128, default="wyx.su")
    display_name = models.CharField(max_length=120, blank=True, default="")
    is_catch_all = models.BooleanField(default=False, db_index=True)
    is_default_from = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True, db_index=True)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["-is_default_from", "is_catch_all", "local_part"]
        constraints = [
            models.UniqueConstraint(fields=["local_part", "domain"], name="uniq_wyx_mailbox_addr"),
        ]

    @property
    def address(self) -> str:
        return f"{self.local_part}@{self.domain}"

    def __str__(self) -> str:
        return f"{self.address} -> {self.profile_id}"


class WyxMailMessage(models.Model):
    """Входящее или исходящее письмо @wyx.su в почтовом модуле WYX."""

    DIRECTION_IN = "in"
    DIRECTION_OUT = "out"
    DIRECTION_CHOICES = [
        (DIRECTION_IN, "Входящее"),
        (DIRECTION_OUT, "Исходящее"),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    profile = models.ForeignKey("Profile", on_delete=models.CASCADE, related_name="wyx_mail_messages")
    mailbox = models.ForeignKey(WyxMailbox, null=True, blank=True, on_delete=models.SET_NULL, related_name="messages")
    direction = models.CharField(max_length=8, choices=DIRECTION_CHOICES, db_index=True)
    correspondent = models.CharField(max_length=254, blank=True, default="", db_index=True)
    correspondent_name = models.CharField(max_length=160, blank=True, default="")
    otp_code = models.CharField(max_length=32, blank=True, default="", db_index=True)
    is_read = models.BooleanField(default=False, db_index=True)
    is_archived = models.BooleanField(default=False, db_index=True)
    resend_id = models.CharField(max_length=128, blank=True, default="", db_index=True)
    rfc_message_id = models.CharField(max_length=512, blank=True, default="", db_index=True)
    in_reply_to = models.CharField(max_length=512, blank=True, default="")
    references_hdr = models.TextField(blank=True, default="")
    from_email = models.CharField(max_length=320, blank=True, default="")
    from_address = models.CharField(max_length=254, blank=True, default="", db_index=True)
    reply_to_address = models.CharField(max_length=254, blank=True, default="")
    delivered_to = models.CharField(max_length=254, blank=True, default="")
    to_addresses = models.JSONField(default=list, blank=True)
    cc_addresses = models.JSONField(default=list, blank=True)
    subject = models.CharField(max_length=998, blank=True, default="")
    text_body = models.TextField(blank=True, default="")
    html_body = models.TextField(blank=True, default="")
    attachments_meta = models.JSONField(default=list, blank=True)
    auth_results = models.JSONField(default=dict, blank=True)
    chat_message = models.ForeignKey(
        "Message", null=True, blank=True, on_delete=models.SET_NULL, related_name="wyx_mail_entries"
    )
    chat_messages = models.JSONField(default=list, blank=True)
    created_at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        ordering = ["-created_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["direction", "resend_id", "profile"],
                condition=~models.Q(resend_id=""),
                name="uniq_wyx_mail_resend_per_profile",
            ),
        ]

    def __str__(self) -> str:
        return f"[{self.direction}] {self.from_address} -> {self.delivered_to or self.to_addresses}: {self.subject[:40]}"


class PremiumGrant(models.Model):
    """Отдельное право на Premium, не платёж и не роль пользователя."""
    class Source(models.TextChoices):
        ADMIN = "admin", "Администратор"
        PZD = "pzd", "Покупка за PZD"
        PET = "pet", "Находка питомца"

    profile = models.ForeignKey(Profile, on_delete=models.CASCADE, related_name="premium_grants", verbose_name="Профиль")
    source = models.CharField("Источник", max_length=12, choices=Source.choices, default=Source.ADMIN, editable=False)
    reference = models.CharField("ID события", max_length=128, null=True, blank=True, editable=False)
    reason = models.CharField("Основание", max_length=200)
    created_at = models.DateTimeField("Выдано", auto_now_add=True)
    expires_at = models.DateTimeField("Действует до", null=True, blank=True, help_text="Оставьте пустым для бессрочного доступа.")
    revoked_at = models.DateTimeField("Отозвано", null=True, blank=True, editable=False)
    granted_by = models.ForeignKey(User, null=True, on_delete=models.SET_NULL, editable=False, related_name="+", verbose_name="Кто выдал")
    revoked_by = models.ForeignKey(User, null=True, on_delete=models.SET_NULL, editable=False, related_name="+", verbose_name="Кто отозвал")

    class Meta:
        verbose_name = "Выдача Premium"
        verbose_name_plural = "Выдачи Premium"
        constraints = [
            models.UniqueConstraint(fields=["source", "reference"], name="premium_grant_event"),
            models.UniqueConstraint(fields=["profile"], condition=models.Q(revoked_at=None, expires_at=None),
                                    name="one_lifetime_grant_per_profile"),
        ]

    def __str__(self):
        return f"{self.profile} · {self.get_source_display()} · {self.reason}"

    def clean(self):
        from django.core.exceptions import ValidationError
        if self._state.adding and self.expires_at and self.expires_at <= timezone.now():
            raise ValidationError({"expires_at": "Укажите будущую дату."})
        if self.profile_id and self.profile.is_bot:
            raise ValidationError({"profile": "Выберите профиль человека."})
        if self._state.adding and self.profile_id and not self.expires_at and self.profile.premium_grants.filter(
                revoked_at=None, expires_at=None).exists():
            raise ValidationError({"profile": "Уже есть бессрочный доступ."})

    def active_at(self, now):
        return self.revoked_at is None and (self.expires_at is None or self.expires_at > now)


class VkBridgeGrant(models.Model):
    """One current invitation per WYX profile, with a fresh ID on reissue."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    profile = models.OneToOneField(Profile, on_delete=models.CASCADE, related_name='+')
