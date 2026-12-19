"""Интеграция ЮKassa API v3 (СБП и T-Pay) для WYX Premium и пополнения PZD.

Lava.top остаётся включённым как резервный способ оплаты (карты РФ/зарубежные, USD/EUR).

Переменные окружения:
- YOOKASSA_SHOP_ID      — числовой идентификатор магазина из кабинета ЮKassa;
- YOOKASSA_SECRET_KEY   — секретный ключ API (live_... или test_...; допускается и формат shopId:secretKey);
- YOOKASSA_VAT_CODE     — код ставки НДС для 54-ФЗ (по умолчанию 1 — без НДС);
- YOOKASSA_TAX_SYSTEM_CODE — необязательный код СНО (1..6) для 54-ФЗ;
- YOOKASSA_SEND_RECEIPT — "auto" (по умолчанию, определяет по /v3/me), "1" или "0".
"""
from __future__ import annotations

import base64
from decimal import Decimal
import ipaddress
import json
import logging
import os
import urllib.error
import urllib.request
import uuid

from django.core.cache import cache

logger = logging.getLogger(__name__)

YOOKASSA_API = "https://api.yookassa.ru/v3"

YOOKASSA_METHODS = ("sbp", "tpay", "yookassa")

# Официальные подсети HTTP-уведомлений ЮKassa (https://yookassa.ru/developers/using-api/webhooks)
YOOKASSA_WEBHOOK_NETS = (
    ipaddress.ip_network("185.71.76.0/27"),
    ipaddress.ip_network("185.71.77.0/27"),
    ipaddress.ip_network("77.75.153.0/25"),
    ipaddress.ip_network("77.75.156.11/32"),
    ipaddress.ip_network("77.75.156.35/32"),
    ipaddress.ip_network("77.75.154.128/25"),
    ipaddress.ip_network("2a02:5180::/32"),
)


def _env(name: str, default: str = "") -> str:
    return (os.getenv(name) or default).strip()


def yookassa_credentials() -> tuple[str, str]:
    """Возвращает (shop_id, secret_key). Если в YOOKASSA_SECRET_KEY записали 'shopId:live_...', разбирает пару."""
    shop_id = _env("YOOKASSA_SHOP_ID")
    secret = _env("YOOKASSA_SECRET_KEY")
    if not shop_id and ":" in secret:
        left, right = secret.split(":", 1)
        if left.strip() and right.strip():
            shop_id = left.strip()
            secret = right.strip()
    return shop_id, secret


def is_yookassa_configured() -> bool:
    shop_id, secret = yookassa_credentials()
    return bool(shop_id and secret)


def is_yookassa_ip(ip_str: str) -> bool:
    try:
        addr = ipaddress.ip_address((ip_str or "").strip())
    except ValueError:
        return False
    return any(addr in net for net in YOOKASSA_WEBHOOK_NETS)


def payment_methods_catalog(*, yookassa_ok: bool, lava_ok: bool, lang: str = "ru") -> tuple[list[dict], str]:
    norm_lang = (lang or "ru").strip().lower()[:2]
    if norm_lang != "ru":
        if norm_lang == "ko":
            lava_label = "해외 카드 및 PayPal (Lava)"
            lava_sub = "Visa · Mastercard · PayPal (USD / EUR)"
        else:
            lava_label = "Foreign cards & PayPal (Lava)"
            lava_sub = "Visa · Mastercard · PayPal (USD / EUR)"
        methods = [
            {
                "id": "lava",
                "provider": "lava",
                "label": lava_label,
                "sub": lava_sub,
                "currencies": ["USD", "EUR"],
                "enabled": bool(lava_ok),
            }
        ]
        return methods, "lava"

    methods = [
        {
            "id": "sbp",
            "provider": "yookassa",
            "label": "СБП",
            "sub": "Быстрая оплата по QR или в приложении любого банка РФ",
            "currencies": ["RUB"],
            "enabled": bool(yookassa_ok),
        },
        {
            "id": "tpay",
            "provider": "yookassa",
            "label": "T-Pay",
            "sub": "Оплата в 1 клик через Т-Банк",
            "currencies": ["RUB"],
            "enabled": bool(yookassa_ok),
        },
        {
            "id": "lava",
            "provider": "lava",
            "label": "Зарубежные карты и PayPal (Lava)",
            "sub": "Резервный способ · зарубежные карты и PayPal (RUB / USD / EUR)",
            "currencies": ["RUB", "USD", "EUR"],
            "enabled": bool(lava_ok),
        },
    ]
    default_method = "sbp" if yookassa_ok else ("lava" if lava_ok else "sbp")
    return methods, default_method


def _auth_header(shop_id: str, secret: str) -> str:
    raw = f"{shop_id}:{secret}".encode("utf-8")
    return "Basic " + base64.b64encode(raw).decode("ascii")


def _yk_request(
    method: str,
    path: str,
    body: dict | None = None,
    *,
    idempotence_key: str | None = None,
    timeout: int = 20,
) -> dict:
    shop_id, secret = yookassa_credentials()
    if not shop_id or not secret:
        raise RuntimeError("Оплата через ЮKassa временно не настроена")

    headers = {
        "Authorization": _auth_header(shop_id, secret),
        "Accept": "application/json",
    }
    data_bytes = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data_bytes = json.dumps(body, ensure_ascii=False).encode("utf-8")
    if idempotence_key:
        headers["Idempotence-Key"] = idempotence_key

    req = urllib.request.Request(
        f"{YOOKASSA_API}{path}",
        data=data_bytes,
        headers=headers,
        method=method,
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def get_yookassa_shop_info() -> dict | None:
    shop_id, secret = yookassa_credentials()
    if not shop_id or not secret:
        return None
    ck = f"yk:me:{shop_id}"
    cached = cache.get(ck)
    if isinstance(cached, dict):
        return cached
    try:
        info = _yk_request("GET", "/me", timeout=10)
        if isinstance(info, dict):
            cache.set(ck, info, 600)
            return info
    except Exception as exc:
        logger.warning("yookassa /v3/me check failed: %s", exc)
    return None


def _should_attach_receipt() -> bool:
    mode = _env("YOOKASSA_SEND_RECEIPT", "auto").lower()
    if mode in ("1", "true", "yes", "on"):
        return True
    if mode in ("0", "false", "no", "off"):
        return False
    shop_id, _ = yookassa_credentials()
    override = cache.get(f"yk:need_receipt:{shop_id}")
    if isinstance(override, bool):
        return override
    info = get_yookassa_shop_info() or {}
    fisc = info.get("fiscalization")
    if isinstance(fisc, dict) and "enabled" in fisc:
        return bool(fisc.get("enabled"))
    if "fiscalization_enabled" in info:
        return bool(info.get("fiscalization_enabled"))
    return True


def _build_receipt(*, email: str, description: str, amount_val: str) -> dict:
    try:
        vat_code = int(_env("YOOKASSA_VAT_CODE", "1"))
    except ValueError:
        vat_code = 1
    receipt: dict = {
        "customer": {"email": email},
        "items": [
            {
                "description": (description or "Услуга WYX")[:128],
                "quantity": "1.00",
                "amount": {"value": amount_val, "currency": "RUB"},
                "vat_code": vat_code,
                "payment_mode": "full_payment",
                "payment_subject": "service",
            }
        ],
    }
    tax_sys = _env("YOOKASSA_TAX_SYSTEM_CODE")
    if tax_sys.isdigit():
        receipt["tax_system_code"] = int(tax_sys)
    return receipt


def create_yookassa_payment(
    *,
    amount_rub: Decimal | int | str,
    method: str,
    description: str,
    return_url: str,
    email: str,
    metadata: dict | None = None,
) -> dict:
    """Создаёт одностадийный платёж в ЮKassa (СБП или T-Pay) и возвращает {id, payment_url, amount, status}."""
    shop_id, secret = yookassa_credentials()
    if not shop_id or not secret:
        raise RuntimeError("Оплата через ЮKassa временно не настроена")

    dec_amount = Decimal(str(amount_rub)).quantize(Decimal("0.01"))
    amount_val = f"{dec_amount:.2f}"
    clean_desc = (description or "Оплата WYX")[:128]

    base_body: dict = {
        "amount": {"value": amount_val, "currency": "RUB"},
        "capture": True,
        "confirmation": {
            "type": "redirect",
            "return_url": return_url,
        },
        "description": clean_desc,
    }
    if metadata:
        base_body["metadata"] = {str(k)[:32]: str(v)[:256] for k, v in metadata.items() if v is not None}

    norm_method = (method or "sbp").strip().lower()
    if norm_method == "sbp":
        base_body["payment_method_data"] = {"type": "sbp"}
    elif norm_method in ("tpay", "t_pay", "tinkoff", "tinkoff_bank"):
        base_body["payment_method_data"] = {"type": "tinkoff_bank"}

    want_receipt = _should_attach_receipt()

    def _attempt(with_receipt: bool) -> dict:
        payload = dict(base_body)
        if with_receipt and email:
            payload["receipt"] = _build_receipt(email=email, description=clean_desc, amount_val=amount_val)
        return _yk_request(
            "POST",
            "/payments",
            payload,
            idempotence_key=str(uuid.uuid4()),
            timeout=20,
        )

    try:
        data = _attempt(want_receipt)
    except urllib.error.HTTPError as exc:
        err_body = ""
        try:
            err_body = exc.read().decode("utf-8", errors="replace")[:600]
        except Exception:
            pass
        low_err = err_body.lower()
        # Автоадаптация к настройке 54-ФЗ в магазине ЮKassa (если чек обязателен или, наоборот, выключен).
        if exc.code == 400 and ("receipt" in low_err or "fiscal" in low_err):
            flip = not want_receipt
            cache.set(f"yk:need_receipt:{shop_id}", flip, 3600)
            try:
                data = _attempt(flip)
            except urllib.error.HTTPError as exc2:
                err_body2 = ""
                try:
                    err_body2 = exc2.read().decode("utf-8", errors="replace")[:600]
                except Exception:
                    pass
                logger.warning("yookassa payment HTTP %s after receipt retry: %s", exc2.code, err_body2)
                raise RuntimeError(_friendly_yk_error(exc2.code, err_body2)) from exc2
            except Exception as exc2:
                logger.exception("yookassa payment retry error")
                raise RuntimeError("Не удалось связаться с ЮKassa") from exc2
        else:
            logger.warning("yookassa payment HTTP %s: %s", exc.code, err_body)
            raise RuntimeError(_friendly_yk_error(exc.code, err_body)) from exc
    except Exception as exc:
        logger.exception("yookassa payment request failed")
        raise RuntimeError("Не удалось связаться с платёжным шлюзом ЮKassa") from exc

    payment_id = str(data.get("id") or "").strip()
    conf = data.get("confirmation") if isinstance(data.get("confirmation"), dict) else {}
    payment_url = str(conf.get("confirmation_url") or "").strip()
    if not payment_id or not payment_url:
        logger.warning("yookassa unexpected payment response: %s", str(data)[:400])
        raise RuntimeError("ЮKassa не вернула ссылку на оплату")

    return {
        "id": payment_id,
        "payment_url": payment_url,
        "status": str(data.get("status") or "pending"),
        "amount": dec_amount,
        "raw": data,
    }


def _friendly_yk_error(code: int, err_body: str) -> str:
    try:
        parsed = json.loads(err_body)
        desc = str(parsed.get("description") or "").strip()
        param = str(parsed.get("parameter") or "").strip()
        if "payment_method_data" in param or "not available" in desc.lower() or "forbidden" in desc.lower():
            return "Выбранный способ оплаты сейчас недоступен в ЮKassa — попробуйте другой способ или резервный шлюз Lava"
        if desc:
            return f"ЮKassa отклонила запрос: {desc}"
    except Exception:
        pass
    return f"Платёжный шлюз ЮKassa отклонил запрос (HTTP {code})"


def fetch_yookassa_payment(payment_id: str) -> dict | None:
    if not payment_id or not is_yookassa_configured():
        return None
    try:
        return _yk_request("GET", f"/payments/{payment_id}", timeout=12)
    except urllib.error.HTTPError as exc:
        logger.warning("yookassa GET /payments/%s HTTP %s", payment_id, exc.code)
        return None
    except Exception:
        logger.exception("yookassa GET /payments/%s failed", payment_id)
        return None


def fetch_yookassa_refund(refund_id: str) -> dict | None:
    if not refund_id or not is_yookassa_configured():
        return None
    try:
        return _yk_request("GET", f"/refunds/{refund_id}", timeout=12)
    except urllib.error.HTTPError as exc:
        logger.warning("yookassa GET /refunds/%s HTTP %s", refund_id, exc.code)
        return None
    except Exception:
        logger.exception("yookassa GET /refunds/%s failed", refund_id)
        return None
