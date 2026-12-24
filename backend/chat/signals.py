"""Сигналы приложения chat (подключаются в ChatConfig.ready)."""
from django.db import transaction
from django.db.models.signals import pre_delete, post_delete
from django.dispatch import receiver

from .models import Chat, TgLeave, ChatParticipant, Room, RoomMember, RoomParticipant


@receiver(pre_delete)
def queue_tg_leave(sender, instance, **kwargs):
    """Удалили зеркало Telegram-канала — как угодно: кнопкой в админке, пачкой,
    из приложения — ставим в очередь отписку нашего аккаунта от источника.
    Без отправителя: у прокси Channel он свой, а не Chat."""
    if isinstance(instance, Chat) and instance.tg_username:
        TgLeave.objects.create(tg_username=instance.tg_username, tg_peer_id=instance.tg_peer_id,
                               title=(instance.name or "")[:100])


# Group membership is the only access grant, including for former hosts.
@receiver(post_delete, sender=ChatParticipant)
def revoke_group_room(sender, instance, **kwargs):
    room_id = Room.objects.filter(group_chat_id=instance.chat_id).values_list("id", flat=True).first()
    if not room_id:
        return
    profile_id = instance.user_id
    RoomMember.objects.filter(room_id=room_id, profile_id=profile_id).delete()
    RoomParticipant.objects.filter(room_id=room_id, profile_id=profile_id).delete()
    from .rooms import _broadcast_event
    transaction.on_commit(lambda: _broadcast_event(room_id, "room_kicked_event", {"user_id": str(profile_id)}))


@receiver(post_delete, sender=Room)
def close_group_room(sender, instance, **kwargs):
    if instance.group_chat_id:
        from .rooms import _broadcast_event
        room_id = instance.pk
        transaction.on_commit(lambda: _broadcast_event(room_id, "room_closed_event", {}))
