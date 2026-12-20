"""Private WYX bridge pilot. Only the pinned bot can import for its own owner."""
import logging
import re
import threading
import time
import uuid
from pathlib import Path

from django.conf import settings
from django.core.cache import cache
from django.db import close_old_connections, transaction
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from .bot_auth import BotTokenAuthentication
from .models import StickerPack, Sticker, UserStickerPack
from .vk_assets import ID, fetch_animation, fetch_png, to_tgs

BRIDGE = uuid.UUID('f8bcc048-c6d1-40b0-ae33-881dc3c2864f')
log = logging.getLogger(__name__)


def owner_for(bot):
    if not (bot and bot.id == BRIDGE and bot.is_bot and bot.bot_private and bot.bot_owner_id):
        raise PermissionDenied()
    return bot.bot_owner_id


def validate_items(data):
    items = data.get('stickers')
    if not isinstance(items, list) or not 1 <= len(items) <= 250:
        raise ValidationError('Неверный размер набора')
    result = {}
    for item in items:
        if not isinstance(item, dict):
            raise ValidationError('Ожидался стикер')
        sid = str(item.get('id'))
        if not re.fullmatch(ID, sid) or sid in result or type(item.get('animated')) is not bool:
            raise ValidationError('Неверный ID, тип или повтор стикера')
        result[sid] = item['animated']
    if str(data.get('sticker_id')) not in result:
        raise ValidationError('В наборе нет отправленного стикера')
    return result


def import_pack(owner, pack_id, title, items):
    directory = Path(settings.MEDIA_ROOT) / 'stickers'
    directory.mkdir(parents=True, exist_ok=True)
    files = []
    total = 0
    deadline = time.monotonic() + 300
    try:
        for index, (sid, animated) in enumerate(items.items()):
            if time.monotonic() > deadline:
                raise TimeoutError()
            if index:
                time.sleep(0.25)
            data = to_tgs(fetch_animation(sid)) if animated else fetch_png(sid)
            total += len(data)
            if total > 64 * 1024 * 1024:
                raise ValueError('Pack too large')
            target = directory / (uuid.uuid4().hex + ('.tgs' if animated else '.png'))
            with target.open('xb') as dest:
                files.append(target)
                dest.write(data)
        with transaction.atomic():
            pack, created = StickerPack.objects.select_for_update().get_or_create(
                id=pack_id, author_id=owner, defaults=dict(name=title, is_public=False,
                                                           open_add=False, kind='sticker'))
            if pack.is_public or pack.open_add or pack.kind != 'sticker':
                raise PermissionDenied()
            last = pack.stickers.order_by('-order').values_list('order', flat=True).first()
            offset = 0 if last is None else last + 1
            if pack.stickers.count() + len(files) > 250:
                raise ValidationError('Набор заполнен')
            Sticker.objects.bulk_create([
                Sticker(id=uuid.uuid5(pack_id, sid), pack=pack, file_url='/media/stickers/' + f.name,
                        file_name=f.name, order=offset + i)
                for i, (sid, f) in enumerate(zip(items, files))
            ])
            if not created:
                pack.save(update_fields=['updated_at'])
            UserStickerPack.objects.get_or_create(user_id=owner, pack=pack)
    except Exception:
        for path in files:
            path.unlink(missing_ok=True)
        raise


def worker(owner, pack_id, title, items, key, lock):
    close_old_connections()
    try:
        import_pack(owner, pack_id, title, items)
    except Exception as exc:
        log.warning('VK sticker import failed (%s)', type(exc).__name__)
        cache.set(key, 'failed', 600)
    else:
        cache.set(key, 'done', 3600)
    finally:
        close_old_connections()
        cache.delete(lock)


class VkStickerImport(APIView):
    authentication_classes = [BotTokenAuthentication]

    def post(self, request):
        owner = owner_for(getattr(request.user, 'profile', None))
        if str(owner) != request.data.get('user_id'):
            raise PermissionDenied()
        items = validate_items(request.data)
        title = str(request.data.get('title') or '').strip()[:100] or 'Стикеры ВК'
        product = str(request.data.get('product_id'))
        if not re.fullmatch(ID, product):
            raise ValidationError('Неверный набор')
        pack_id = uuid.uuid5(BRIDGE, f'{owner}:{product}')
        key = f'vk:pack:{owner}:{pack_id}'
        lock = f'vk:busy:{owner}'
        if not cache.add(lock, str(pack_id), 420):
            return Response({'error': 'Дождитесь окончания переноса'}, status=409)
        try:
            pack = StickerPack.objects.filter(pk=pack_id, author_id=owner).first()
            if pack:
                existing = set(pack.stickers.values_list('id', flat=True))
                # Before incremental imports only complete packs were created, with random IDs.
                legacy = len(items) > 1 and len(existing) == len(items) and all(i.version == 4 for i in existing)
                items = {sid: flag for sid, flag in items.items()
                         if uuid.uuid5(pack_id, sid) not in existing}
                if legacy or not items:
                    cache.delete(lock)
                    return Response({'id': str(pack_id), 'status': 'done', 'duplicate': True})
                if pack.is_public or pack.open_add or pack.kind != 'sticker':
                    raise PermissionDenied()
        except Exception:
            cache.delete(lock)
            raise
        cache.set(key, 'working', 420)
        threading.Thread(target=worker, args=(owner, pack_id, title, items, key, lock), daemon=True).start()
        return Response({'id': str(pack_id), 'status': 'working'}, status=202)

    def get(self, request, pk):
        owner = owner_for(getattr(request.user, 'profile', None))
        state = cache.get(f'vk:pack:{owner}:{pk}')
        if state is None:
            state = 'done' if StickerPack.objects.filter(pk=pk, author_id=owner).exists() else 'failed'
        return Response({'status': state})
