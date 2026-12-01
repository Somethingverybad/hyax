"""Коллекционные карточки: серии автора, ограниченный тираж и экземпляры.

Студия создаёт серию и выдаёт по одному экземпляру конкретному пользователю.
После первой выдачи оформление фиксируется. Получатель видит карточку в своей
коллекции; право выдачи и остаток тиража проверяются на сервере.
"""
import re
import uuid
from pathlib import Path

from django.conf import settings
from django.db import transaction
from PIL import Image, ImageOps, UnidentifiedImageError
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import CollectibleCard, CollectibleSeries, Profile
from .s3 import presigned_get_cached, s3_enabled, upload_file

EFFECTS = {'prism', 'foil', 'cosmos', 'frost'}
RARITIES = {'common', 'rare', 'epic', 'legendary'}
HEX = re.compile(r'^#[0-9a-fA-F]{6}$')


def artwork_url(ref):
    if ref.startswith('s3://'):
        return presigned_get_cached(ref[5:])
    return settings.MEDIA_URL + ref


def series_data(series):
    return {
        'id': str(series.id), 'title': series.title, 'subtitle': series.subtitle,
        'description': series.description, 'artwork_ref': series.artwork_ref,
        'artwork_url': artwork_url(series.artwork_ref),
        'effect': series.effect, 'rarity': series.rarity, 'accent': series.accent,
        'edition_size': series.edition_size, 'issued_count': series.issued_count,
        'creator': series.creator.username if series.creator else None,
        'created_at': series.created_at.isoformat(),
    }


def card_data(card):
    return {
        'id': str(card.id), 'serial': card.serial,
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
    if not 1 <= edition_size <= 1000 or (existing and edition_size < existing.issued_count):
        return None, 'Тираж: от 1 до 1000 и не меньше уже выданного'
    ref = str(raw.get('artwork_ref') or '').strip()
    allowed = (f'cards/{creator.id}/', f's3://cards/{creator.id}/')
    if not ref.startswith(allowed) or not re.fullmatch(r'(?:s3://)?cards/[0-9a-f-]+/[0-9a-f-]+\.webp', ref):
        return None, 'Загрузите изображение карточки'
    if not ref.startswith('s3://') and not (Path(settings.MEDIA_ROOT) / ref).is_file():
        return None, 'Сначала загрузите изображение карточки'
    return {
        'title': title, 'subtitle': str(raw.get('subtitle') or '').strip()[:100],
        'description': str(raw.get('description') or '').strip()[:300],
        'artwork_ref': ref, 'effect': effect, 'rarity': rarity,
        'accent': accent, 'edition_size': edition_size,
    }, None


class ArtworkUploadView(APIView):
    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser]

    def post(self, request):
        file = request.FILES.get('file')
        if not file or file.size > 10 * 1024 * 1024:
            return Response({'error': 'Нужна картинка до 10 МБ'}, status=400)
        try:
            image = Image.open(file)
            if image.format not in ('JPEG', 'PNG', 'WEBP') or image.width * image.height > 16_000_000:
                return Response({'error': 'Нужен JPG, PNG или WebP до 16 Мп'}, status=400)
            if image.width < 200 or image.height < 280:
                return Response({'error': 'Картинка слишком маленькая: минимум 200 × 280'}, status=400)
            image = ImageOps.exif_transpose(image)
            image.thumbnail((1400, 2000), Image.Resampling.LANCZOS)
            image = image.convert('RGBA')
        except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError):
            return Response({'error': 'Не удалось прочитать картинку'}, status=400)
        ref = f'cards/{request.user.profile.id}/{uuid.uuid4()}.webp'
        path = Path(settings.MEDIA_ROOT) / ref
        path.parent.mkdir(parents=True, exist_ok=True)
        image.save(path, 'WEBP', quality=88, method=5)
        if s3_enabled():
            try:
                ref = upload_file(str(path), ref, 'image/webp')
            except Exception:
                return Response({'error': 'Хранилище недоступно, повторите загрузку'}, status=503)
        return Response({'artwork_ref': ref, 'artwork_url': artwork_url(ref)})


class MySeriesView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        rows = CollectibleSeries.objects.filter(creator=request.user.profile).select_related('creator')[:100]
        return Response({'series': [series_data(s) for s in rows]})

    def post(self, request):
        creator = request.user.profile
        if CollectibleSeries.objects.filter(creator=creator).count() >= 100:
            return Response({'error': 'Не больше 100 серий на автора'}, status=400)
        data, error = clean_series(request.data, creator)
        if error:
            return Response({'error': error}, status=400)
        series = CollectibleSeries.objects.create(creator=creator, **data)
        return Response(series_data(series), status=201)


class SeriesDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def _mine(self, request, pk):
        return CollectibleSeries.objects.filter(pk=pk, creator=request.user.profile).select_related('creator').first()

    def get(self, request, pk):
        series = self._mine(request, pk)
        if not series:
            return Response({'error': 'Карточка не найдена'}, status=404)
        return Response(series_data(series))

    def patch(self, request, pk):
        series = self._mine(request, pk)
        if not series:
            return Response({'error': 'Карточка не найдена'}, status=404)
        if series.issued_count:
            return Response({'error': 'После первой выдачи серия не меняется'}, status=409)
        data, error = clean_series({**series_data(series), 'artwork_ref': series.artwork_ref, **request.data}, request.user.profile, series)
        if error:
            return Response({'error': error}, status=400)
        for key, value in data.items():
            setattr(series, key, value)
        series.save(update_fields=list(data))
        return Response(series_data(series))

    def delete(self, request, pk):
        series = self._mine(request, pk)
        if not series:
            return Response({'error': 'Карточка не найдена'}, status=404)
        if series.issued_count:
            return Response({'error': 'Выданную серию нельзя удалить'}, status=409)
        series.delete()
        return Response(status=204)


class IssueCardView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        username = str(request.data.get('username') or '').strip().lstrip('@')
        recipient = Profile.objects.filter(username__iexact=username, user__is_active=True).first()
        if not recipient:
            return Response({'error': 'Пользователь не найден'}, status=404)
        with transaction.atomic():
            series = (CollectibleSeries.objects.select_for_update()
                      .filter(pk=pk, creator=request.user.profile).select_related('creator').first())
            if not series:
                return Response({'error': 'Карточка не найдена'}, status=404)
            if series.issued_count >= series.edition_size:
                return Response({'error': 'Тираж закончился'}, status=409)
            card = CollectibleCard.objects.create(series=series, owner=recipient, serial=series.issued_count + 1)
            series.issued_count += 1
            series.save(update_fields=['issued_count'])
        return Response(card_data(card), status=201)


class MyCollectionView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        rows = (CollectibleCard.objects.filter(owner=request.user.profile)
                .select_related('series', 'series__creator')[:500])
        return Response({'cards': [card_data(c) for c in rows]})
