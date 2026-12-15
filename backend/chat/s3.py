"""S3-совместимое объектное хранилище для вложений сообщений.

Включается через .env (S3_ENABLED=1). Если выключено — вьюха загрузки пишет
файлы локально, как раньше. На S3 уходят только вложения сообщений (фото,
видео, файлы) — основной объём; звуки/стикеры/аватары остаются локально,
чтобы не ломать серверную конверсию (ffmpeg работает с локальными путями).

Совместимо с Yandex Object Storage, Selectel, MinIO, AWS S3.
  S3_ENABLED=1
  S3_ENDPOINT_URL=https://storage.yandexcloud.net
  S3_BUCKET=hyax-media
  S3_ACCESS_KEY_ID=...
  S3_SECRET_ACCESS_KEY=...
  S3_REGION=ru-central1
  S3_PUBLIC_URL=            # опционально: свой домен/CDN перед бакетом
"""
import mimetypes
import os


def s3_enabled() -> bool:
    return os.getenv("S3_ENABLED", "").strip().lower() in ("1", "true", "yes")


def _cfg():
    return {
        "endpoint": os.getenv("S3_ENDPOINT_URL", "").rstrip("/"),
        "bucket": os.getenv("S3_BUCKET", ""),
        "key": os.getenv("S3_ACCESS_KEY_ID", ""),
        "secret": os.getenv("S3_SECRET_ACCESS_KEY", ""),
        "region": os.getenv("S3_REGION", "ru-central1"),
        "public": os.getenv("S3_PUBLIC_URL", "").rstrip("/"),
    }


def _client(c):
    import boto3
    from botocore.config import Config

    return boto3.client(
        "s3",
        endpoint_url=c["endpoint"],
        aws_access_key_id=c["key"],
        aws_secret_access_key=c["secret"],
        region_name=c["region"],
        config=Config(signature_version="s3v4"),
    )


def public_url(key: str) -> str:
    c = _cfg()
    base = c["public"] or f'{c["endpoint"]}/{c["bucket"]}'
    return f"{base}/{key}"


def upload_file(local_path: str, key: str, content_type: str | None = None, progress_cb=None) -> str:
    """Загружает локальный файл в бакет ПРИВАТНО и возвращает маркер s3://key.
    Прямого публичного URL нет — доступ только по временной подписанной ссылке
    (см. presigned_get), которую сервер выдаёт после проверки прав."""
    from boto3.s3.transfer import TransferConfig

    key = key.replace("\\", "/").lstrip("/")
    c = _cfg()
    cl = _client(c)
    ctype = content_type or mimetypes.guess_type(local_path)[0] or "application/octet-stream"
    # ACL намеренно не ставим: приватность — это дефолт (бакет не публичный),
    # а установка ACL требует права PutObjectAcl, которого нет у роли
    # storage.uploader, и у бакетов с выключенными ACL это даёт AccessDenied.
    extra = {"ContentType": ctype}
    # Шифрование at-rest, если задан KMS-ключ (Yandex/AWS). Иначе полагаемся на
    # дефолтное шифрование бакета, настроенное в консоли.
    kms = os.getenv("S3_SSE_KMS_KEY_ID", "").strip()
    if kms:
        extra["ServerSideEncryption"] = "aws:kms"
        extra["SSEKMSKeyId"] = kms
    tcfg = TransferConfig(
        multipart_threshold=64 * 1024 * 1024,
        multipart_chunksize=64 * 1024 * 1024,
        max_concurrency=4,
    )
    kwargs = {"ExtraArgs": extra, "Config": tcfg}
    if progress_cb is not None:
        kwargs["Callback"] = progress_cb
    with open(local_path, "rb") as f:
        cl.upload_fileobj(f, c["bucket"], key, **kwargs)
    return f"s3://{key}"


def presigned_get(key: str, expires: int = 3600) -> str:
    """Временная подписанная ссылка на приватный объект (по умолчанию 1 час)."""
    key = key.lstrip("/")
    c = _cfg()
    cl = _client(c)
    return cl.generate_presigned_url(
        "get_object",
        Params={"Bucket": c["bucket"], "Key": key},
        ExpiresIn=expires,
    )


# Ссылки для ленты: подпись на сутки, одна и та же весь день (кэш процесса):
# клиент получает их прямо в сообщениях (MessageSerializer.signed), не ходит за
# подписью отдельно, а одинаковый адрес даёт кэшу WebView снова попасть в
# картинку при следующем запуске (PERF_PLAN.md, п. 5). Новая подпись при каждом
# запросе ломала бы кэш: адрес менялся, картинка качалась заново.
SIGNED_TTL = 24 * 3600
_SIGN_CACHE_TTL = 23 * 3600


def presigned_get_cached(key: str) -> str:
    from django.core.cache import cache
    key = key.lstrip("/")
    ck = f"s3sign:{key}"
    url = cache.get(ck)
    if url:
        return url
    url = presigned_get(key, SIGNED_TTL)
    cache.set(ck, url, _SIGN_CACHE_TTL)
    return url


def delete_file(key: str) -> bool:
    key = (key or "").lstrip("/")
    if not key or not s3_enabled():
        return False
    c = _cfg()
    try:
        cl = _client(c)
        cl.delete_object(Bucket=c["bucket"], Key=key)
        try:
            from django.core.cache import cache
            cache.delete(f"s3sign:{key}")
        except Exception:
            pass
        return True
    except Exception:
        return False
