from django import forms
from django.contrib import admin
from django.utils import timezone

from django.urls import reverse
from django.utils.html import format_html, format_html_join

from django.db.models import Count, Q

from .models import (
    AppIconEdition, AppIconGift, ChatAction, CollectibleSeries,
    Block, BugReport, Channel, Chat, ChatParticipant, Friendship, Message, NotificationSound,
    Pet, PetDiaryEntry, PetEdition, PetExpedition, PetRpgPoolEntry,
    PremiumGrant, PremiumOrder, Profile, Referral, ReferralClick, Report, SoundPack, StickerPack, TgLeave, Theme,
    WyxMailbox, WyxMailMessage,
)


class AdultFilter(admin.SimpleListFilter):
    """Возраст 18+ (Profile.allow_adult): кто подтвердил, а кто ещё нет."""
    title = "возраст 18+"
    parameter_name = "adult"

    def lookups(self, request, model_admin):
        return (("no", "Не подтверждён"), ("yes", "Подтверждён"))

    def queryset(self, request, queryset):
        if self.value() == "no":
            return queryset.filter(allow_adult=False)
        if self.value() == "yes":
            return queryset.filter(allow_adult=True)
        return queryset


class MailAccessFilter(admin.SimpleListFilter):
    """Почта @wyx.su: у кого есть ящик или выдан ручной доступ без Premium."""
    title = "почта @wyx.su"
    parameter_name = "wyx_mail"

    def lookups(self, request, model_admin):
        return (
            ("box", "Есть активный ящик"),
            ("granted", "Выдан доступ без Premium"),
            ("none", "Нет ящика"),
        )

    def queryset(self, request, queryset):
        if self.value() == "box":
            return queryset.filter(wyx_mailboxes__is_active=True).distinct()
        if self.value() == "granted":
            return queryset.filter(wyx_mail_granted=True)
        if self.value() == "none":
            return queryset.exclude(wyx_mailboxes__is_active=True)
        return queryset


class WyxMailboxInline(admin.TabularInline):
    """Почтовые ящики @wyx.su прямо в карточке пользователя."""
    model = WyxMailbox
    extra = 0
    fields = ("local_part", "domain", "display_name", "is_default_from", "is_catch_all", "is_active", "created_at")
    readonly_fields = ("created_at",)
    verbose_name = "Почтовый ящик @wyx.su"
    verbose_name_plural = "Почтовые ящики @wyx.su"


@admin.register(Profile)
class ProfileAdmin(admin.ModelAdmin):
    """Профили и роли.

    Роль и доступ к Почте @wyx.su без Premium меняются прямо в списке. После
    сохранения состав системного чата «Жалобы» пересобирается: выдал роль support —
    человек сразу видит чат, забрал — чат у него пропадает.
    """
    list_display = ("username", "role", "premium_until", "wyx_mail_granted", "wyx_mail_max_boxes", "wyx_mailbox_addr", "adult", "is_bot", "status", "created_at")
    list_editable = ("role", "wyx_mail_granted", "wyx_mail_max_boxes")
    list_filter = ("role", MailAccessFilter, AdultFilter, "is_bot")
    search_fields = ("username", "user__username")
    ordering = ("-created_at",)
    inlines = (WyxMailboxInline,)
    actions = ("make_support", "make_user", "grant_wyx_mail", "revoke_wyx_mail")

    def get_queryset(self, request):
        return super().get_queryset(request).prefetch_related("wyx_mailboxes")

    @admin.display(description="Ящик @wyx.su")
    def wyx_mailbox_addr(self, obj):
        boxes = [b for b in obj.wyx_mailboxes.all() if b.is_active]
        if not boxes:
            return "—"
        return ", ".join(b.address for b in boxes)

    @admin.display(description="18+", boolean=True, ordering="allow_adult")
    def adult(self, obj):
        return obj.allow_adult

    def _resync(self):
        from .moderation import sync_staff_membership
        try:
            sync_staff_membership()
        except Exception:
            # Чат жалоб может ещё не существовать — это не повод ломать сохранение.
            pass

    def save_model(self, request, obj, form, change):
        super().save_model(request, obj, form, change)
        self._resync()

    def save_related(self, request, form, formsets, change):
        super().save_related(request, form, formsets, change)
        self._resync()

    @admin.action(description="Назначить роль «Поддержка»")
    def make_support(self, request, queryset):
        n = queryset.update(role=Profile.ROLE_SUPPORT)
        self._resync()
        self.message_user(request, f"Поддержка: {n}")

    @admin.action(description="Вернуть роль «Пользователь»")
    def make_user(self, request, queryset):
        n = queryset.update(role=Profile.ROLE_USER)
        self._resync()
        self.message_user(request, f"Пользователи: {n}")

    @admin.action(description="Выдать доступ к Почте @wyx.su (без Premium)")
    def grant_wyx_mail(self, request, queryset):
        n = queryset.update(wyx_mail_granted=True)
        self.message_user(request, f"Доступ к Почте @wyx.su выдан: {n}")

    @admin.action(description="Отозвать ручной доступ к Почте @wyx.su")
    def revoke_wyx_mail(self, request, queryset):
        n = queryset.update(wyx_mail_granted=False)
        self.message_user(request, f"Ручной доступ к Почте @wyx.su снят: {n}")


@admin.register(Report)
class ReportAdmin(admin.ModelAdmin):
    """Жалобы. Разбирают их в чате «Жалобы», здесь — архив и статусы."""
    list_display = ("created_at", "reason", "target_type", "target_preview", "target_profile", "reporter", "status")
    list_editable = ("status",)
    list_filter = ("status", "reason", "target_type")
    search_fields = ("target_id", "comment", "snapshot", "reporter__username", "target_profile__username")
    readonly_fields = ("created_at", "reporter", "target_type", "target_preview", "target_id", "target_profile", "reason", "comment", "snapshot")
    ordering = ("-created_at",)
    actions = ("mark_actioned", "mark_rejected")

    @admin.display(description="На что пожаловались")
    def target_preview(self, obj):
        from .moderation import report_target_path
        preview = " ".join(obj.snapshot.split()) or f"Нет снимка · {obj.target_id}"
        if len(preview) > 200:
            preview = preview[:199] + "…"
        path = report_target_path(obj)
        return format_html('<a href="{}">{}</a>', path, preview) if path else preview

    @admin.action(description="Приняты меры")
    def mark_actioned(self, request, queryset):
        queryset.update(status="actioned", handled_at=timezone.now())

    @admin.action(description="Отклонить")
    def mark_rejected(self, request, queryset):
        queryset.update(status="rejected", handled_at=timezone.now())


@admin.register(BugReport)
class BugReportAdmin(admin.ModelAdmin):
    """Архив баг-репортов. Разбирают в чате «Баг-репорты», здесь — статусы
    и ссылки на скриншот и лог."""
    list_display = ("created_at", "reporter", "platform", "version", "short", "links", "status")
    list_editable = ("status",)
    list_filter = ("status",)
    search_fields = ("description", "reporter__username")
    readonly_fields = ("created_at", "reporter", "description", "screenshot_url", "log_url", "meta")
    ordering = ("-created_at",)

    @admin.display(description="Платформа")
    def platform(self, obj):
        return (obj.meta or {}).get("platform", "")

    @admin.display(description="Версия")
    def version(self, obj):
        m = obj.meta or {}
        return f"{m.get('app_version', '')} ({m.get('app_build', '')})"

    @admin.display(description="Описание")
    def short(self, obj):
        return (obj.description or "")[:80]

    @admin.display(description="Файлы")
    def links(self, obj):
        parts = []
        if obj.screenshot_url:
            parts.append(format_html('<a href="{}" target="_blank">скриншот</a>', obj.screenshot_url))
        if obj.log_url:
            parts.append(format_html('<a href="{}" target="_blank">лог</a>', obj.log_url))
        return format_html(" · ".join(["{}"] * len(parts)), *parts) if parts else "—"


@admin.register(Block)
class BlockAdmin(admin.ModelAdmin):
    list_display = ("blocker", "blocked", "created_at")
    search_fields = ("blocker__username", "blocked__username")
    ordering = ("-created_at",)


admin.site.register(Friendship)
@admin.register(Chat)
class ChatAdmin(admin.ModelAdmin):
    """Все чаты подряд: лички, группы, каналы, «Избранное», Стена. Каналы
    удобнее смотреть в своём разделе «Каналы»."""
    list_display = ("__str__", "kind", "created_at")
    list_filter = ("kind",)
    search_fields = ("name", "username")
    ordering = ("-created_at",)
    raw_id_fields = ("creator", "pending_for", "pinned_message", "default_sound", "notify_sound")


class ChannelStaffInline(admin.TabularInline):
    """Владелец и админы канала (подписчиков бывают тысячи — их здесь нет)."""
    model = ChatParticipant
    fk_name = "chat"
    fields = ("user", "role", "joined_at")
    readonly_fields = ("user", "joined_at")
    extra = 0
    can_delete = False
    verbose_name = "Владелец или админ"
    verbose_name_plural = "Владелец и админы"

    def get_queryset(self, request):
        return super().get_queryset(request).filter(role__in=("owner", "admin")).select_related("user")

    def has_add_permission(self, request, obj=None):
        return False


class MirrorFilter(admin.SimpleListFilter):
    title = "Зеркало Telegram"
    parameter_name = "mirror"

    def lookups(self, request, model_admin):
        return (("yes", "Да"), ("no", "Нет"))

    def queryset(self, request, queryset):
        if self.value() == "yes":
            return queryset.exclude(tg_username=None)
        if self.value() == "no":
            return queryset.filter(tg_username=None)
        return queryset


@admin.register(Channel)
class ChannelAdmin(admin.ModelAdmin):
    """Каналы: поиск по названию, @нику, описанию и владельцу; сколько
    подписчиков и постов; ссылка, чтобы открыть канал. Создают каналы в
    приложении, здесь — посмотреть, поправить, удалить (вместе с постами)."""
    list_display = ("title", "handle", "members", "posts", "is_public", "comments_enabled", "creator", "mirror", "created_at", "link")
    list_filter = (MirrorFilter, "is_public", "comments_enabled", "sign_posts")
    search_fields = ("name", "username", "description", "creator__username", "tg_username")
    actions = ("leave_and_delete",)
    ordering = ("-subscribers_count", "-created_at")
    list_select_related = ("creator",)
    fields = ("name", "username", "description", "avatar_url", "is_public", "sign_posts", "comments_enabled",
              "creator", "subscribers_count", "members_list", "tg_username", "tg_state", "tg_error", "id", "created_at", "updated_at")
    readonly_fields = ("id", "subscribers_count", "members_list", "tg_username", "tg_state", "tg_error", "created_at", "updated_at")
    raw_id_fields = ("creator",)
    inlines = (ChannelStaffInline,)

    def get_queryset(self, request):
        return (super().get_queryset(request).filter(kind="channel")
                .annotate(_posts=Count("messages", filter=Q(messages__deleted_for_all=False))))

    def has_add_permission(self, request):
        return False

    @admin.display(description="Название", ordering="name")
    def title(self, obj):
        return obj.name or "—"

    @admin.display(description="Ник", ordering="username")
    def handle(self, obj):
        return f"@{obj.username}" if obj.username else "—"

    @admin.display(description="Подписчиков", ordering="subscribers_count")
    def members(self, obj):
        return format_html('<a href="{}?chat__id__exact={}">{}</a>',
                           reverse("admin:chat_chatparticipant_changelist"), obj.id, obj.subscribers_count)

    #: Сколько последних участников показывать прямо в карточке; остальные —
    #: по ссылке, в постраничном списке с поиском (каналы бывают на тысячи).
    PARTICIPANTS_SHOWN = 50

    # Не «participants»: так называется поле модели (M2M), и админка взяла бы его.
    @admin.display(description="Участники")
    def members_list(self, obj):
        if not obj.pk:
            return "—"
        qs = ChatParticipant.objects.filter(chat=obj).select_related("user")
        total = qs.count()
        rows = qs.order_by("-joined_at")[:self.PARTICIPANTS_SHOWN]
        roles = {"owner": "владелец", "admin": "админ", "subscriber": "подписчик", "member": "участник"}
        table = format_html_join("", '<tr><td><a href="{}">{}</a></td><td>{}</td><td>{}</td><td>{}</td></tr>', (
            (reverse("admin:chat_profile_change", args=[p.user_id]), p.user.username, roles.get(p.role, p.role),
             timezone.localtime(p.joined_at).strftime("%d.%m.%Y %H:%M"), "без уведомлений" if p.muted else "")
            for p in rows))
        more = reverse("admin:chat_chatparticipant_changelist")
        return format_html(
            '<p><a href="{}?chat__id__exact={}">Все участники ({}) — поиск, роли →</a></p>'
            '<table><thead><tr><th>Ник</th><th>Роль</th><th>Вступил</th><th></th></tr></thead><tbody>{}</tbody></table>'
            '<p class="help">{}</p>',
            more, obj.id, total, table,
            f"Последние {len(rows)} из {total}, новые сверху." if total > len(rows) else "Новые сверху.")

    @admin.display(description="Постов", ordering="_posts")
    def posts(self, obj):
        return obj._posts

    @admin.display(description="Telegram", ordering="tg_username")
    def mirror(self, obj):
        if not obj.tg_username:
            return ""
        return f"@{obj.tg_username} · {obj.tg_state or '—'}"

    # Удаление зеркала любым способом ставит отписку в очередь (chat/signals.py);
    # здесь — только подсказать, где за ней следить.
    def _leave_note(self, request, n):
        if n:
            self.message_user(request, f"Зеркал удалено: {n}. Аккаунт выйдет из каналов-источников в течение минуты — "
                                       "смотрите «Отписки в Telegram».")

    def delete_model(self, request, obj):
        mirror = bool(obj.tg_username)
        super().delete_model(request, obj)
        self._leave_note(request, int(mirror))

    def delete_queryset(self, request, queryset):
        n = queryset.exclude(tg_username=None).count()
        super().delete_queryset(request, queryset)
        self._leave_note(request, n)

    @admin.action(description="Отписаться в Telegram и удалить зеркала")
    def leave_and_delete(self, request, queryset):
        mirrors = queryset.exclude(tg_username=None)
        skipped = queryset.count() - mirrors.count()
        n = mirrors.count()
        for ch in mirrors:
            ch.delete()  # сигнал ставит отписку в очередь
        self._leave_note(request, n)
        if skipped:
            self.message_user(request, f"Не зеркал — пропущено: {skipped}. Обычные каналы удаляйте действием «Удалить».", level="warning")

    @admin.display(description="Ссылка")
    def link(self, obj):
        return format_html('<a href="https://wyx.su/c/{}" target="_blank" rel="noopener">открыть</a>', obj.username or obj.id)
class TgLeaveForm(forms.ModelForm):
    class Meta:
        model = TgLeave
        fields = ("tg_username", "title")

    def clean_tg_username(self):
        from .telegram_mirror import parse_channel_ref
        name = parse_channel_ref(self.cleaned_data.get("tg_username") or "")
        if not name:
            raise forms.ValidationError("Нужен ник канала, @ник или ссылка t.me/…")
        return name


@admin.register(TgLeave)
class TgLeaveAdmin(admin.ModelAdmin):
    form = TgLeaveForm
    """Очередь отписок нашего Telegram-аккаунта. Записи появляются сами при
    удалении зеркала; вручную — для канала, зеркала которого уже нет (ник,
    @ник или ссылка t.me/…). Выполняет воркер tg_mirror раз в ~15 секунд."""
    list_display = ("tg_username", "title", "created_at", "state", "attempts", "error")
    list_filter = (("done_at", admin.EmptyFieldListFilter),)
    search_fields = ("tg_username", "title")
    fields = ("tg_username", "title", "tg_peer_id", "created_at", "done_at", "attempts", "error")
    readonly_fields = ("tg_peer_id", "created_at", "done_at", "attempts", "error")
    actions = ("retry",)

    def get_readonly_fields(self, request, obj=None):
        # Ник задаётся при добавлении; у существующей записи его не правят.
        return self.readonly_fields + (("tg_username",) if obj else ())

    @admin.display(description="Состояние")
    def state(self, obj):
        if not obj.done_at:
            return "ждёт" if obj.attempts < obj.MAX_ATTEMPTS else "не вышло"
        return "не выполнено" if obj.error else "вышли"

    @admin.action(description="Повторить")
    def retry(self, request, queryset):
        n = queryset.update(done_at=None, attempts=0, error="")
        self.message_user(request, f"Снова в очереди: {n}")


@admin.register(ChatParticipant)
class ChatParticipantAdmin(admin.ModelAdmin):
    """Участники чатов. Список участников одного канала — из его карточки
    («Все участники») или фильтром ?chat__id__exact=<id>."""
    list_display = ("user", "chat", "role", "muted", "joined_at")
    list_filter = ("role", "chat__kind")
    search_fields = ("user__username", "chat__name", "chat__username")
    ordering = ("-joined_at",)
    list_select_related = ("user", "chat")
    raw_id_fields = ("user", "chat")
    list_per_page = 100


admin.site.register(Message)


@admin.register(SoundPack)
class SoundPackAdmin(admin.ModelAdmin):
    """Стандартный пак (галочка «По умолчанию») есть у всех без подписки;
    таких может быть несколько. Остальные — по ссылке."""
    list_display = ("name", "is_default", "is_adult", "creator", "is_public", "order", "created_at")
    list_editable = ("is_default", "is_adult", "is_public", "order")
    list_filter = ("is_default", "is_adult", "is_public")
    search_fields = ("name", "creator__username")


@admin.register(StickerPack)
class StickerPackAdmin(admin.ModelAdmin):
    """Пометка 18+ прячет пак от тех, кто не включил «Показывать 18+»."""
    list_display = ("name", "is_adult", "author", "is_public", "created_at")
    list_editable = ("is_adult", "is_public")
    list_filter = ("is_adult", "is_public")
    search_fields = ("name", "author__username")


@admin.register(NotificationSound)
class NotificationSoundAdmin(admin.ModelAdmin):
    list_display = ("name", "slug", "pack", "is_active", "order", "caf_url", "updated_at")
    list_editable = ("pack", "is_active", "order")
    list_filter = ("pack", "is_active")
    prepopulated_fields = {"slug": ("name",)}
    readonly_fields = ("caf_url", "updated_at")


@admin.register(Theme)
class ThemeAdmin(admin.ModelAdmin):
    """Темы пользователей. Снять галочку «is_public» — тема перестаёт открываться
    по ссылке; удалить — пропадёт и у установивших."""
    list_display = ("name", "author", "is_public", "updated_at")
    list_editable = ("is_public",)
    list_filter = ("is_public",)
    search_fields = ("name", "author__username")


@admin.register(ChatAction)
class ChatActionAdmin(admin.ModelAdmin):
    """Действия в чате («подмигнуть», «обнять»). Добавить новое — строкой здесь;
    verb — форма в сообщении: «<эмодзи> <ник> <verb> <ник адресата>»."""
    list_display = ("emoji", "name", "verb", "slug", "fx", "order", "is_active", "premium")
    list_editable = ("fx", "order", "is_active", "premium")
    prepopulated_fields = {"slug": ("name",)}
    ordering = ("order",)


# ---- «Сеть WYX» (chat/vpn.py) ----
from .models import VpnAccess, VpnLogin, VpnNode, VpnNodeSample, VpnReport  # noqa: E402


@admin.register(VpnNode)
class VpnNodeAdmin(admin.ModelAdmin):
    list_display = ("slug", "name", "kind", "host", "port", "sni", "weight", "enabled", "ok", "rtt_ms", "checked_at", "last_sync_at", "last_error")
    list_editable = ("weight", "enabled")
    readonly_fields = ("ok", "rtt_ms", "checked_at", "last_ok_at", "last_error", "last_sync_at", "last_sync_error", "agent_stats")
    search_fields = ("slug", "name", "host", "agent_url")


@admin.register(VpnNodeSample)
class VpnNodeSampleAdmin(admin.ModelAdmin):
    list_display = ("at", "node", "ok", "rtt_ms", "active_users", "disk_pct")
    list_filter = ("ok", "node")
    date_hierarchy = "at"


@admin.register(VpnAccess)
class VpnAccessAdmin(admin.ModelAdmin):
    list_display = ("profile", "uuid", "enabled", "xui_synced_at", "last_seen_at", "last_app", "created_at")
    list_editable = ("enabled",)
    raw_id_fields = ("profile", "created_by")
    search_fields = ("profile__username",)
    readonly_fields = ("uuid", "xui_synced_at", "last_seen_at", "last_app")


@admin.register(VpnReport)
class VpnReportAdmin(admin.ModelAdmin):
    list_display = ("at", "access", "node", "ok", "rtt_ms", "net", "app", "error")
    list_filter = ("ok", "node", "net")
    raw_id_fields = ("access",)
    date_hierarchy = "at"


@admin.register(VpnLogin)
class VpnLoginAdmin(admin.ModelAdmin):
    list_display = ("created_at", "profile", "status", "device_name", "platform", "app_version", "ip")
    list_filter = ("status", "platform")
    raw_id_fields = ("profile", "message")
    exclude = ("secret_hash",)
    date_hierarchy = "created_at"


@admin.register(PremiumOrder)
class PremiumOrderAdmin(admin.ModelAdmin):
    list_display = ("created_at", "profile", "periodicity", "amount", "currency", "status", "last_event", "paid_at")
    list_filter = ("status", "periodicity", "currency", "provider")
    search_fields = ("profile__username", "buyer_email", "contract_id", "parent_contract_id")
    raw_id_fields = ("profile",)
    readonly_fields = ("contract_id", "parent_contract_id", "applied_events", "raw_webhook", "created_at", "updated_at", "paid_at")
    date_hierarchy = "created_at"


@admin.register(AppIconEdition)
class AppIconEditionAdmin(admin.ModelAdmin):
    list_display = ("icon_id", "title", "auto", "price_pzd", "issued_count", "edition_size", "active", "created_at")
    list_editable = ("title", "auto", "price_pzd", "edition_size", "active")
    search_fields = ("icon_id", "title")


@admin.register(AppIconGift)
class AppIconGiftAdmin(admin.ModelAdmin):
    list_display = ("issued_at", "owner", "edition", "serial", "source", "gifted_by", "seen_at", "note")
    list_filter = ("edition", "source")
    search_fields = ("owner__username", "gifted_by__username", "note")
    raw_id_fields = ("owner", "gifted_by")
    date_hierarchy = "issued_at"


@admin.register(Referral)
class ReferralAdmin(admin.ModelAdmin):
    list_display = ("created_at", "inviter", "invitee", "points", "rewarded_at", "reject_reason", "source", "ip")
    list_filter = ("source", "reject_reason")
    search_fields = ("inviter__username", "invitee__username", "ip")
    raw_id_fields = ("inviter", "invitee")
    date_hierarchy = "created_at"


@admin.register(ReferralClick)
class ReferralClickAdmin(admin.ModelAdmin):
    list_display = ("created_at", "inviter", "ip", "os_family", "expires_at", "consumed_at", "consumed_by")
    list_filter = ("os_family",)
    search_fields = ("inviter__username", "ip", "ua_hint")
    raw_id_fields = ("inviter", "consumed_by")
    date_hierarchy = "created_at"


@admin.register(WyxMailbox)
class WyxMailboxAdmin(admin.ModelAdmin):
    list_display = ("local_part", "domain", "profile", "display_name", "is_default_from", "is_catch_all", "is_active", "created_at")
    list_editable = ("is_default_from", "is_active")
    list_filter = ("domain", "is_catch_all", "is_default_from", "is_active")
    search_fields = ("local_part", "profile__username", "display_name")
    autocomplete_fields = ("profile",)


@admin.register(WyxMailMessage)
class WyxMailMessageAdmin(admin.ModelAdmin):
    list_display = ("created_at", "direction", "profile", "correspondent", "delivered_to", "otp_code", "is_read", "is_archived", "subject")
    list_filter = ("direction", "is_read", "is_archived")
    search_fields = ("profile__username", "correspondent", "from_address", "delivered_to", "subject", "otp_code", "resend_id", "rfc_message_id")
    raw_id_fields = ("profile", "mailbox", "chat_message")
    date_hierarchy = "created_at"


@admin.register(CollectibleSeries)
class CollectibleSeriesAdmin(admin.ModelAdmin):
    list_display = ("title", "rarity", "auto", "issued_count", "edition_size", "creator", "created_at")
    list_editable = ("auto", "edition_size")
    list_filter = ("auto", "rarity", "effect")
    search_fields = ("title", "subtitle", "creator__username")


@admin.register(PetEdition)
class PetEditionAdmin(admin.ModelAdmin):
    list_display = ("species", "auto", "price_pzd", "issued_count", "edition_size", "active", "created_at")
    list_editable = ("auto", "price_pzd", "edition_size", "active")
    list_filter = ("auto", "active")
    search_fields = ("species",)


@admin.register(Pet)
class PetAdmin(admin.ModelAdmin):
    list_display = ("owner", "species", "name", "follow_owner", "rpg_level", "xp", "bag_tier", "bond", "level", "expeditions_completed")
    list_filter = ("species", "follow_owner", "bag_tier")
    search_fields = ("owner__username", "name")
    raw_id_fields = ("owner", "chat", "last_chat")


@admin.register(PetExpedition)
class PetExpeditionAdmin(admin.ModelAdmin):
    list_display = ("pet", "kind", "trigger", "status", "location_id", "started_at", "ends_at", "steps_done", "xp_earned")
    list_filter = ("kind", "status", "trigger")
    search_fields = ("pet__name", "pet__owner__username", "location_id")
    raw_id_fields = ("pet",)
    date_hierarchy = "started_at"


@admin.register(PetDiaryEntry)
class PetDiaryEntryAdmin(admin.ModelAdmin):
    list_display = ("created_at", "pet", "kind", "species", "location_id", "text")
    list_filter = ("kind", "species")
    search_fields = ("pet__name", "pet__owner__username", "text")
    raw_id_fields = ("pet", "expedition")
    date_hierarchy = "created_at"


@admin.register(PetRpgPoolEntry)
class PetRpgPoolEntryAdmin(admin.ModelAdmin):
    list_display = ("created_at", "kind", "code", "source")
    list_filter = ("kind", "source")
    search_fields = ("code",)
    date_hierarchy = "created_at"


@admin.register(PremiumGrant)
class PremiumGrantAdmin(admin.ModelAdmin):
    """Выдача отдельной записью. Ошибочную выдачу отзываем, оставляя историю."""
    list_display = ("profile", "source", "term", "active", "reason", "created_at", "granted_by", "revoked_at")
    list_select_related = ("profile", "granted_by", "revoked_by")
    list_filter = ("source", "created_at", "revoked_at")
    search_fields = ("profile__username", "profile__user__username", "reason", "reference")
    autocomplete_fields = ("profile",)
    ordering = ("-created_at",)
    actions = ("revoke",)

    def get_fields(self, request, obj=None):
        if obj is None:
            return ("profile", "expires_at", "reason")
        return ("profile", "source", "reason", "expires_at", "created_at", "granted_by", "reference", "revoked_at", "revoked_by")

    def get_readonly_fields(self, request, obj=None):
        return self.get_fields(request, obj) if obj else ()

    def has_delete_permission(self, request, obj=None):
        return False

    @admin.display(description="Срок")
    def term(self, obj):
        return obj.expires_at or "Бессрочно"

    @admin.display(description="Активно", boolean=True)
    def active(self, obj):
        return obj.active_at(timezone.now())

    @staticmethod
    def notify_after_commit(profile_id):
        from django.db import transaction
        from .premium import _notify_premium_change
        transaction.on_commit(lambda: _notify_premium_change(Profile.objects.get(pk=profile_id)), robust=True)

    def save_model(self, request, obj, form, change):
        if not change:
            obj.granted_by = request.user
            super().save_model(request, obj, form, change)
            self.notify_after_commit(obj.profile_id)

    @admin.action(description="Отозвать выбранные выдачи Premium", permissions=["change"])
    def revoke(self, request, queryset):
        from django.db import transaction
        now = timezone.now()
        with transaction.atomic():
            grants = list(queryset.select_for_update(of=("self",)).filter(
                Q(expires_at=None) | Q(expires_at__gt=now), revoked_at=None))
            PremiumGrant.objects.filter(pk__in=[g.pk for g in grants]).update(revoked_at=now, revoked_by=request.user)
            for grant in grants:
                self.log_change(request, grant, "Выдача Premium отозвана")
            for profile_id in {g.profile_id for g in grants}:
                self.notify_after_commit(profile_id)
        self.message_user(request, f"Отозвано выдач: {len(grants)}")
