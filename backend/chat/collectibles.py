"""Коллекционные карточки: серии автора, ограниченный тираж и экземпляры.

Студия создаёт серию и выдаёт по одному экземпляру конкретному пользователю.
После первой выдачи оформление фиксируется. Получатель видит карточку в своей
коллекции; право выдачи и остаток тиража проверяются на сервере.
"""
import os
import re
import uuid
import json
import logging
import subprocess
import tempfile
from pathlib import Path

from django.conf import settings
from django.db import IntegrityError, transaction
from django.db.models import F, Q
from django.utils import timezone
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import CollectibleCard, CollectibleSeries, Profile
from .s3 import presigned_get_cached, s3_enabled, upload_file
from .serializers import is_admin_profile

logger = logging.getLogger(__name__)

EFFECTS = {'prism', 'foil', 'cosmos', 'frost', 'none'}
RARITIES = {'common', 'rare', 'epic', 'legendary'}
AUTO_MODES = {'manual', 'all', 'premium', 'expedition'}
FONTS = {'system', 'serif', 'mono', 'display', 'rounded', 'script'}
HOLO_PATTERNS = {'none', 'wyx', 'text', 'stars', 'grid'}
ALIGNS = {'left', 'center', 'right'}
LAYER_KEYS = {'badge', 'title', 'subtitle', 'serial', 'recipient'}
HEX = re.compile(r'^#[0-9a-fA-F]{6}$')
FORMATS = {
    'jpg': (b'\xff\xd8\xff', 'mjpeg', 'image/jpeg'),
    'png': (b'\x89PNG\r\n\x1a\n', 'png', 'image/png'),
    'webp': (b'RIFF', 'webp', 'image/webp'),
}
FONT_MAGIC = {
    'woff2': (b'wOF2',),
    'woff': (b'wOFF',),
    'otf': (b'OTTO',),
    'ttf': (b'\x00\x01\x00\x00', b'true'),
}


def artwork_url(ref):
    if not ref:
        return ''
    if ref.startswith('s3://'):
        return presigned_get_cached(ref[5:])
    return settings.MEDIA_URL + ref


def _clamp_num(val, low, high, default):
    try:
        n = float(val)
    except (TypeError, ValueError):
        return default
    if n != n:  # NaN
        return default
    return round(max(low, min(high, n)), 2)


def _clean_hex(val, default):
    s = str(val or '').strip().lower()
    return s if HEX.fullmatch(s) else default


def _clean_design(raw):
    if not isinstance(raw, dict):
        return {}
    font = str(raw.get('font') or 'system')
    if font not in FONTS:
        font = 'system'
    holo_raw = raw.get('holo') if isinstance(raw.get('holo'), dict) else {}
    holo_pattern = str(holo_raw.get('pattern') or 'none')
    if holo_pattern not in HOLO_PATTERNS:
        holo_pattern = 'none'
    holo = {
        'pattern': holo_pattern,
        'text': str(holo_raw.get('text') or 'WYX').strip()[:16] or 'WYX',
        'color': _clean_hex(holo_raw.get('color'), '#facc15'),
        'intensity': _clamp_num(holo_raw.get('intensity'), 0.1, 1.0, 0.7),
    }
    layers = {}
    layers_raw = raw.get('layers') if isinstance(raw.get('layers'), dict) else {}
    for key in LAYER_KEYS:
        item = layers_raw.get(key)
        if not isinstance(item, dict):
            continue
        align = str(item.get('align') or 'left')
        if align not in ALIGNS:
            align = 'left'
        layers[key] = {
            'x': _clamp_num(item.get('x'), 0, 100, 6),
            'y': _clamp_num(item.get('y'), 0, 100, 80),
            'size': int(_clamp_num(item.get('size'), 8, 42, 14)),
            'color': _clean_hex(item.get('color'), '#ffffff'),
            'align': align,
            'hidden': bool(item.get('hidden', False)),
        }
    texts = []
    texts_raw = raw.get('texts') if isinstance(raw.get('texts'), list) else []
    for idx, t in enumerate(texts_raw[:8]):
        if not isinstance(t, dict):
            continue
        txt = str(t.get('text') or '').strip()[:80]
        if not txt:
            continue
        side = 'back' if t.get('side') == 'back' else 'front'
        weight = int(_clamp_num(t.get('weight'), 400, 900, 700))
        texts.append({
            'id': str(t.get('id') or f't{idx + 1}')[:24],
            'side': side,
            'text': txt,
            'x': _clamp_num(t.get('x'), 0, 100, 50),
            'y': _clamp_num(t.get('y'), 0, 100, 50),
            'size': int(_clamp_num(t.get('size'), 8, 42, 14)),
            'color': _clean_hex(t.get('color'), '#ffffff'),
            'weight': weight,
        })
    return {
        'font': font,
        'show_recipient': bool(raw.get('show_recipient', False)),
        'hide_shade': bool(raw.get('hide_shade', False)),
        'no_text_shadow': bool(raw.get('no_text_shadow', False)),
        'full_bleed': bool(raw.get('full_bleed', False)),
        'fit_contain': bool(raw.get('fit_contain', False)),
        'holo': holo,
        'layers': layers,
        'texts': texts,
    }


def _valid_artwork_ref(ref, creator):
    allowed = (f'cards/{creator.id}/', f's3://cards/{creator.id}/')
    if not ref.startswith(allowed) or not re.fullmatch(r'(?:s3://)?cards/[0-9a-f-]+/[0-9a-f-]+\.(?:jpg|png|webp)', ref):
        return False
    if not ref.startswith('s3://') and not (Path(settings.MEDIA_ROOT) / ref).is_file():
        return False
    return True


def _valid_font_ref(ref, creator):
    allowed = f'cards/fonts/{creator.id}/'
    if not ref.startswith(allowed) or not re.fullmatch(r'cards/fonts/[0-9a-f-]+/[0-9a-f-]+\.(?:ttf|otf|woff|woff2)', ref):
        return False
    return (Path(settings.MEDIA_ROOT) / ref).is_file()


def series_data(series, viewer=None):
    data = {
        'id': str(series.id), 'title': series.title, 'subtitle': series.subtitle,
        'description': series.description, 'back_content': series.back_content,
        'artwork_ref': series.artwork_ref,
        'artwork_url': artwork_url(series.artwork_ref),
        'back_artwork_ref': series.back_artwork_ref,
        'back_artwork_url': artwork_url(series.back_artwork_ref) if series.back_artwork_ref else '',
        'font_ref': series.font_ref,
        'font_url': (settings.MEDIA_URL + series.font_ref) if series.font_ref else '',
        'effect': series.effect, 'rarity': series.rarity, 'accent': series.accent,
        'edition_size': series.edition_size, 'issued_count': series.issued_count,
        'auto': series.auto,
        'issue_until': series.issue_until.isoformat() if series.issue_until else None,
        'holo_watermark': bool(series.holo_watermark),
        'design': series.design or {},
        'creator': series.creator.username if series.creator else None,
        'created_at': series.created_at.isoformat(),
    }
    if viewer is not None:
        data['can_manage_issued'] = bool(is_admin_profile(viewer))
    return data


def card_data(card):
    return {
        'id': str(card.id), 'serial': card.serial, 'note': card.note,
        'owner_username': card.owner.username if card.owner else None,
        'reveal_revision': card.reveal_revision,
        'seen': card.seen_revision is not None and card.seen_revision >= card.reveal_revision,
        'issued_at': card.issued_at.isoformat(), 'series': series_data(card.series),
    }


def clean_series(raw, creator, existing=None):
    title = str(raw.get('title') or '').strip()[:60]
    if len(title) < 2:
        return None, 'Название должно содержать хотя бы 2 символа'
    effect = str(raw.get('effect') or 'prism')
    rarity = str(raw.get('rarity') or 'rare')
    accent = str(raw.get('accent') or '#a78bfa').lower()
    if effect not in EFFECTS or rarity not in RARITIES or not HEX.fullmatch(accent):
        return None, 'Неизвестный тип, редкость или цвет карточки'
    try:
        edition_size = int(raw.get('edition_size', 25))
    except (TypeError, ValueError):
        return None, 'Укажите тираж числом'
    allow_zero = bool(existing and existing.edition_size == 0 and edition_size == 0)
    if (not allow_zero and not 1 <= edition_size <= 1000) or (existing and edition_size and edition_size < existing.issued_count):
        return None, 'Тираж: от 1 до 1000 и не меньше уже выданного'
    ref = str(raw.get('artwork_ref') or '').strip()
    if not ((existing and ref == existing.artwork_ref) or _valid_artwork_ref(ref, creator)):
        return None, 'Загрузите изображение карточки'
    back_ref = str(raw.get('back_artwork_ref') or '').strip()
    if back_ref and not ((existing and back_ref == existing.back_artwork_ref) or _valid_artwork_ref(back_ref, creator)):
        return None, 'Некорректное изображение оборотной стороны'
    font_ref = str(raw.get('font_ref') or '').strip()
    if font_ref and not ((existing and font_ref == existing.font_ref) or _valid_font_ref(font_ref, creator)):
        return None, 'Некорректный файл шрифта'
    auto = str(raw.get('auto') or (existing.auto if existing else 'manual')).strip().lower()
    if auto not in AUTO_MODES:
        return None, 'Неизвестный режим выдачи'
    return {
        'title': title, 'subtitle': str(raw.get('subtitle') or '').strip()[:100],
        'description': str(raw.get('description') or '').strip()[:300],
        'back_content': str(raw.get('back_content') or '').strip()[:2000],
        'artwork_ref': ref, 'back_artwork_ref': back_ref,
        'font_ref': font_ref,
        'effect': effect, 'rarity': rarity,
        'accent': accent, 'edition_size': edition_size,
        'auto': auto,
        'design': _clean_design(raw.get('design')),
    }, None


class ArtworkUploadView(APIView):
    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser]

    def post(self, request):
        if not is_admin_profile(request.user.profile):
            return Response({'error': 'Создавать карточки может только администратор'}, status=403)
        file = request.FILES.get('file')
        if not file or file.size > 10 * 1024 * 1024:
            return Response({'error': 'Нужна картинка до 10 МБ'}, status=400)
        header = file.read(16)
        file.seek(0)
        fmt = next((name for name, (magic, _, _) in FORMATS.items()
                    if header.startswith(magic) and (name != 'webp' or header[8:12] == b'WEBP')), None)
        if not fmt:
            return Response({'error': 'Нужен JPG, PNG или WebP'}, status=400)
        ref = f'cards/{request.user.profile.id}/{uuid.uuid4()}.{fmt}'
        path = Path(settings.MEDIA_ROOT) / ref
        path.parent.mkdir(parents=True, exist_ok=True)
        temp_path = None
        try:
            with tempfile.NamedTemporaryFile(dir=path.parent, suffix='.' + fmt, delete=False) as out:
                temp_path = Path(out.name)
                for chunk in file.chunks():
                    out.write(chunk)
            probe = subprocess.run(
                ['ffprobe', '-v', 'error', '-select_streams', 'v:0',
                 '-show_entries', 'stream=codec_name,width,height', '-of', 'json', str(temp_path)],
                capture_output=True, text=True, timeout=12, check=True,
            )
            streams = json.loads(probe.stdout).get('streams') or []
            meta = streams[0] if streams else {}
            width, height = int(meta.get('width') or 0), int(meta.get('height') or 0)
            if meta.get('codec_name') != FORMATS[fmt][1] or width * height > 16_000_000:
                return Response({'error': 'Нужен JPG, PNG или WebP до 16 Мп'}, status=400)
            if width < 200 or height < 280:
                return Response({'error': 'Картинка слишком маленькая: минимум 200 × 280'}, status=400)
            temp_path.replace(path)
            os.chmod(path, 0o644)
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired, OSError, ValueError, json.JSONDecodeError):
            return Response({'error': 'Не удалось прочитать картинку'}, status=400)
        finally:
            if temp_path:
                temp_path.unlink(missing_ok=True)
        if s3_enabled():
            try:
                ref = upload_file(str(path), ref, FORMATS[fmt][2])
            except Exception:
                return Response({'error': 'Хранилище недоступно, повторите загрузку'}, status=503)
        return Response({'artwork_ref': ref, 'artwork_url': artwork_url(ref)})


class FontUploadView(APIView):
    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser]

    def post(self, request):
        if not is_admin_profile(request.user.profile):
            return Response({'error': 'Создавать карточки может только администратор'}, status=403)
        file = request.FILES.get('file')
        if not file or file.size > 3 * 1024 * 1024:
            return Response({'error': 'Нужен шрифт .ttf, .otf, .woff или .woff2 до 3 МБ'}, status=400)
        header = file.read(8)
        file.seek(0)
        fmt = next((ext for ext, magics in FONT_MAGIC.items() if any(header.startswith(m) for m in magics)), None)
        if not fmt:
            return Response({'error': 'Поддерживаются только шрифты TTF, OTF, WOFF и WOFF2'}, status=400)
        ref = f'cards/fonts/{request.user.profile.id}/{uuid.uuid4()}.{fmt}'
        path = Path(settings.MEDIA_ROOT) / ref
        path.parent.mkdir(mode=0o755, parents=True, exist_ok=True)
        temp_path = None
        try:
            with tempfile.NamedTemporaryFile(dir=path.parent, suffix='.' + fmt, delete=False) as out:
                temp_path = Path(out.name)
                for chunk in file.chunks():
                    out.write(chunk)
            temp_path.replace(path)
            os.chmod(path, 0o644)
        except OSError:
            return Response({'error': 'Не удалось сохранить шрифт'}, status=400)
        finally:
            if temp_path:
                temp_path.unlink(missing_ok=True)
        return Response({'font_ref': ref, 'font_url': settings.MEDIA_URL + ref})


class MySeriesView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        if not is_admin_profile(request.user.profile):
            return Response({'error': 'Студия карточек доступна только администратору'}, status=403)
        rows = CollectibleSeries.objects.all().select_related('creator')
        if not is_admin_profile(request.user.profile):
            rows = rows.filter(creator=request.user.profile)
        rows = list(rows[:100])
        target_id = (request.query_params.get('target_id') or '').strip()
        target_have: set | None = None
        if target_id:
            try:
                target_have = set(CollectibleCard.objects.filter(owner_id=target_id).values_list('series_id', flat=True))
            except Exception:
                target_have = set()
        out = []
        for s in rows:
            item = series_data(s, request.user.profile)
            if target_have is not None:
                item['target_owned'] = s.id in target_have
            out.append(item)
        return Response({'series': out})

    def post(self, request):
        if not is_admin_profile(request.user.profile):
            return Response({'error': 'Создавать карточки может только администратор'}, status=403)
        creator = request.user.profile
        if CollectibleSeries.objects.filter(creator=creator).count() >= 100:
            return Response({'error': 'Не больше 100 серий на автора'}, status=400)
        data, error = clean_series(request.data, creator)
        if error:
            return Response({'error': error}, status=400)
        series = CollectibleSeries.objects.create(creator=creator, **data)
        return Response(series_data(series, request.user.profile), status=201)


class SeriesDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def _mine(self, request, pk):
        if not is_admin_profile(request.user.profile):
            return None
        query = CollectibleSeries.objects.filter(pk=pk).select_related('creator')
        if not is_admin_profile(request.user.profile):
            query = query.filter(creator=request.user.profile)
        return query.first()

    def get(self, request, pk):
        series = self._mine(request, pk)
        if not series:
            return Response({'error': 'Карточка не найдена'}, status=404)
        return Response(series_data(series, request.user.profile))

    def patch(self, request, pk):
        series = self._mine(request, pk)
        if not series:
            return Response({'error': 'Карточка не найдена'}, status=404)
        if series.issued_count and not is_admin_profile(request.user.profile):
            return Response({'error': 'После первой выдачи серия не меняется'}, status=409)
        data, error = clean_series({**series_data(series), 'artwork_ref': series.artwork_ref, **request.data}, request.user.profile, series)
        if error:
            return Response({'error': error}, status=400)
        for key, value in data.items():
            setattr(series, key, value)
        series.save(update_fields=list(data))
        return Response(series_data(series, request.user.profile))

    def delete(self, request, pk):
        series = self._mine(request, pk)
        if not series:
            return Response({'error': 'Карточка не найдена'}, status=404)
        if series.issued_count and not is_admin_profile(request.user.profile):
            return Response({'error': 'Выданную серию нельзя удалить'}, status=409)
        with transaction.atomic():
            if series.issued_count:
                CollectibleCard.objects.filter(series=series).delete()
            series.delete()
        return Response(status=204)


def _push_card_gift_ws(profile_id, payload: dict) -> None:
    try:
        from asgiref.sync import async_to_sync
        from channels.layers import get_channel_layer
        layer = get_channel_layer()
        if layer:
            async_to_sync(layer.group_send)(
                f'user_{profile_id}',
                {'type': 'notification', 'data': {'type': 'card_gift', 'card': payload}},
            )
    except Exception:
        logger.exception('card gift ws push failed for user=%s', profile_id)


def _post_card_gift_chat_message(request, sender: Profile, target: Profile, series: CollectibleSeries, serial: int, clean_note: str, chat_id: str = ''):
    """Отправляет в чат сообщение о подаренной коллекционной карточке."""
    from .models import Chat, ChatParticipant, Message
    from .views import _notify_new_message

    chat = None
    if chat_id:
        try:
            cand = Chat.objects.filter(id=chat_id, kind__in=('direct', 'group')).first()
            if cand and ChatParticipant.objects.filter(chat=cand, user=sender).exists():
                chat = cand
        except Exception:
            chat = None
    if not chat:
        sender_chats = ChatParticipant.objects.filter(user=sender, chat__kind='direct').values_list('chat_id', flat=True)
        chat = (
            Chat.objects.filter(id__in=sender_chats, kind='direct', participants=target)
            .order_by('-updated_at')
            .first()
        )
    if not chat:
        return None

    serial_part = f' №{serial}' if (series.edition_size and serial) else ''
    text = f'🎁 @{sender.username} подарил(а) карточку «{series.title}»{serial_part}'
    if clean_note:
        text = f'{text}\n«{clean_note}»'
    msg = Message.objects.create(chat=chat, sender=sender, content=text)
    Chat.objects.filter(id=chat.id).update(updated_at=timezone.now())
    try:
        _notify_new_message(msg, sender, request)
    except Exception:
        logger.exception('card gift chat notify failed msg=%s', msg.id)
    return msg


class IssueCardView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        sender = request.user.profile
        if not is_admin_profile(sender):
            return Response({'error': 'Выдавать карточки может только администратор'}, status=403)
        profile_id = str(request.data.get('profile_id') or '').strip()
        username = str(request.data.get('username') or '').strip().lstrip('@')
        clean_note = ' '.join(str(request.data.get('note') or '').split())[:500]
        chat_id = str(request.data.get('chat_id') or '').strip()
        from_gift_sheet = bool(request.data.get('from_gift_sheet') or chat_id)
        if profile_id:
            recipient = Profile.objects.filter(id=profile_id, is_bot=False, user__is_active=True).first()
        else:
            recipient = Profile.objects.filter(username__iexact=username, user__is_active=True).first()
        if not recipient:
            return Response({'error': 'Пользователь не найден'}, status=404)
        is_other = recipient.id != sender.id
        with transaction.atomic():
            series = (CollectibleSeries.objects.select_for_update(of=('self',))
                      .filter(pk=pk).select_related('creator').first())
            if not series:
                return Response({'error': 'Карточка не найдена'}, status=404)
            if from_gift_sheet and CollectibleCard.objects.filter(series=series, owner=recipient).exists():
                msg = f'У @{recipient.username} уже есть эта карточка' if is_other else 'У вас уже есть эта карточка'
                return Response({'error': msg, 'code': 'already_owned'}, status=409)
            if series.edition_size and series.issued_count >= series.edition_size:
                return Response({'error': 'Тираж закончился', 'code': 'sold_out'}, status=409)
            if series.issue_until and timezone.now() > series.issue_until:
                return Response({'error': 'Выпуск завершён', 'code': 'expired'}, status=409)
            if from_gift_sheet and is_other and not clean_note.startswith('От @'):
                card_note = f'От @{sender.username}: {clean_note}' if clean_note else f'От @{sender.username}'
            else:
                card_note = clean_note
            card = CollectibleCard.objects.create(
                series=series, owner=recipient, gifted_by=sender,
                serial=series.issued_count + 1, note=card_note[:500],
            )
            series.issued_count += 1
            series.save(update_fields=['issued_count'])
        payload = card_data(card)
        from .gift_notify import notify_card_gift
        notify_card_gift(recipient, series.title, card.serial if series.edition_size else 0, card.note)
        _push_card_gift_ws(recipient.id, payload)
        if from_gift_sheet and is_other:
            _post_card_gift_chat_message(request, sender, recipient, series, card.serial, clean_note, chat_id)
        return Response(payload, status=201)


def auto_issue_cards(profile: Profile) -> list[CollectibleCard]:
    """Выдать подписчикам WYX Premium (и при auto='all' — всем) открытые
    автоматические серии карточек, срок которых (issue_until) ещё не истёк."""
    if not profile or profile.is_bot:
        return []
    from .serializers import is_premium_profile
    modes = ['all'] + (['premium'] if is_premium_profile(profile) else [])
    now = timezone.now()
    have_ids = set(CollectibleCard.objects.filter(owner=profile).values_list('series_id', flat=True))
    eligible = (CollectibleSeries.objects
                .filter(auto__in=modes)
                .filter(Q(issue_until__isnull=True) | Q(issue_until__gte=now))
                .exclude(id__in=have_ids))
    issued: list[CollectibleCard] = []
    for series in eligible:
        try:
            with transaction.atomic():
                s = CollectibleSeries.objects.select_for_update().get(pk=series.pk)
                existing = CollectibleCard.objects.filter(series=s, owner=profile).first()
                if existing:
                    continue
                if s.issue_until and timezone.now() > s.issue_until:
                    continue
                if s.edition_size and s.issued_count >= s.edition_size:
                    continue
                note = 'Активная подписка WYX Premium' if s.auto == 'premium' else ''
                card = CollectibleCard.objects.create(
                    series=s,
                    owner=profile,
                    serial=s.issued_count + 1,
                    note=note,
                )
                CollectibleSeries.objects.filter(pk=s.pk).update(issued_count=F('issued_count') + 1)
                issued.append(card)
                logger.info('collectible auto-issue: %s №%s → %s', s.title, card.serial, profile.username)
        except IntegrityError:
            continue
        except Exception:
            logger.exception('collectible auto-issue failed for series=%s user=%s', series.pk, profile.username)
    return issued


EXPEDITION_RARITY_WEIGHTS = {
    'common': 50,
    'rare': 30,
    'epic': 15,
    'legendary': 5,
}


def pick_expedition_series(profile: Profile, *, rng=None) -> CollectibleSeries | None:
    """Выбрать доступную серию с auto='expedition', которой у пользователя ещё нет
    и тираж которой не исчерпан (не более 1 экземпляра серии на аккаунт)."""
    import random as _random
    if not profile or profile.is_bot:
        return None
    now = timezone.now()
    have_ids = set(CollectibleCard.objects.filter(owner=profile).values_list('series_id', flat=True))
    candidates = list(
        CollectibleSeries.objects
        .filter(auto='expedition')
        .filter(Q(issue_until__isnull=True) | Q(issue_until__gte=now))
        .filter(Q(edition_size=0) | Q(issued_count__lt=F('edition_size')))
        .exclude(id__in=have_ids)
    )
    if not candidates:
        return None
    r = rng or _random
    weights = [EXPEDITION_RARITY_WEIGHTS.get(s.rarity, 20) for s in candidates]
    return r.choices(candidates, weights=weights, k=1)[0]


def mint_expedition_card(profile: Profile, *, series_id=None, pet_name: str = '', mark_seen: bool = True, rng=None) -> CollectibleCard | None:
    """Отчеканить карточку из серии auto='expedition' строго в рамках edition_size
    и не более 1 экземпляра серии на пользователя."""
    if not profile or profile.is_bot:
        return None
    if series_id is None:
        picked = pick_expedition_series(profile, rng=rng)
        if not picked:
            return None
        series_id = picked.id
    try:
        with transaction.atomic():
            s = CollectibleSeries.objects.select_for_update().filter(pk=series_id, auto='expedition').first()
            if not s:
                return None
            now = timezone.now()
            if s.issue_until and now > s.issue_until:
                return None
            if s.edition_size and s.issued_count >= s.edition_size:
                return None
            if CollectibleCard.objects.filter(series=s, owner=profile).exists():
                return None
            note = f'Принёс из похода питомец {pet_name}' if pet_name else 'Найдено в походе питомца'
            card = CollectibleCard.objects.create(
                series=s,
                owner=profile,
                serial=s.issued_count + 1,
                note=note[:500],
                reveal_revision=0,
                seen_revision=0 if mark_seen else None,
            )
            CollectibleSeries.objects.filter(pk=s.pk).update(issued_count=F('issued_count') + 1)
            logger.info('collectible expedition mint: %s №%s → %s', s.title, card.serial, profile.username)
            return card
    except IntegrityError:
        return None
    except Exception:
        logger.exception('collectible expedition mint failed series=%s user=%s', series_id, profile.username)
        return None


class MyCollectionView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        auto_issue_cards(request.user.profile)
        rows = (CollectibleCard.objects.filter(owner=request.user.profile)
                .select_related('series', 'series__creator')[:500])
        return Response({'cards': [card_data(c) for c in rows]})


class CollectionOfView(APIView):
    """GET /api/collectibles/of/<profile_id>/ — коллекция другого человека (блок
    «Коллекция» в профиле). Подпись «за что выдано» (note) видит только владелец."""
    permission_classes = [IsAuthenticated]

    def get(self, request, profile_id):
        owner = Profile.objects.filter(id=profile_id).first()
        if not owner:
            return Response({'error': 'Профиль не найден'}, status=404)
        mine = owner.id == request.user.profile.id
        rows = (CollectibleCard.objects.filter(owner=owner)
                .select_related('series', 'series__creator')[:500])
        cards = [card_data(c) for c in rows]
        if not mine:
            for c in cards:
                c['note'] = ''
        return Response({'cards': cards, 'owner': {'id': str(owner.id), 'username': owner.username}})


class CardSeenView(APIView):
    """POST /api/collectibles/<pk>/seen/ — отметить получение карточки показанным для всех устройств."""
    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        card = CollectibleCard.objects.filter(pk=pk, owner=request.user.profile).first()
        if not card:
            return Response(status=404)
        if card.seen_revision is None or card.seen_revision < card.reveal_revision:
            card.seen_revision = card.reveal_revision
            card.save(update_fields=['seen_revision'])
        return Response({'ok': True, 'seen': True})
