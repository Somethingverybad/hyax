import email.utils
import re
from django.db import migrations, models


OTP_CONTEXT_RE = re.compile(
    r"(?:код|code|otp|pin|парол[ьяю]|подтвержд|verif|confirm|login|вход|одноразов)",
    re.I,
)
OTP_NEAR_RE = re.compile(
    r"(?:код|code|otp|pin)[^\n\d]{0,32}(?<!\d)(\d{4,8})(?!\d)",
    re.I,
)
OTP_STANDALONE_LINE_RE = re.compile(r"^\s*(\d{4,8})\s*$", re.M)


def _extract_otp(subject: str, body: str) -> str:
    sample = f"{subject or ''}\n{(body or '')[:1600]}"
    if not OTP_CONTEXT_RE.search(sample):
        return ""
    for m in OTP_NEAR_RE.finditer(sample):
        val = m.group(1)
        if not (len(val) == 4 and 2020 <= int(val) <= 2035):
            return val
    for m in OTP_STANDALONE_LINE_RE.finditer((body or "")[:1200]):
        val = m.group(1)
        if not (len(val) == 4 and 2020 <= int(val) <= 2035):
            return val
    return ""


def backfill_mail_module_fields(apps, schema_editor):
    WyxMailMessage = apps.get_model("chat", "WyxMailMessage")
    for row in WyxMailMessage.objects.all().iterator():
        changed = []
        if row.direction == "in":
            peer = (row.from_address or row.reply_to_address or "").strip().lower()[:254]
            disp_name, _ = email.utils.parseaddr(row.from_email or "")
            disp_name = " ".join((disp_name or "").split()).strip('"')[:160]
            if disp_name.lower() == peer:
                disp_name = ""
            otp = _extract_otp(row.subject or "", row.text_body or "")[:32]
        else:
            tos = row.to_addresses if isinstance(row.to_addresses, list) else []
            peer = (str(tos[0]).strip().lower() if tos else "")[:254]
            disp_name = ""
            otp = ""
            if not row.is_read:
                row.is_read = True
                changed.append("is_read")
        if peer and row.correspondent != peer:
            row.correspondent = peer
            changed.append("correspondent")
        if disp_name and row.correspondent_name != disp_name:
            row.correspondent_name = disp_name
            changed.append("correspondent_name")
        if otp and row.otp_code != otp:
            row.otp_code = otp
            changed.append("otp_code")
        if changed:
            row.save(update_fields=changed)


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0190_wyx_mailboxes"),
    ]

    operations = [
        migrations.AddField(
            model_name="profile",
            name="wyx_mail_granted",
            field=models.BooleanField(
                default=False,
                help_text="Разрешить пользователю создать и использовать почтовый ящик @wyx.su без подписки Premium.",
                verbose_name="Почта @wyx.su без Premium",
            ),
        ),
        migrations.AddField(
            model_name="profile",
            name="wyx_mail_mode",
            field=models.CharField(
                blank=True,
                choices=[
                    ("settings", "Только в настройках"),
                    ("dock", "Только в доке"),
                    ("chats", "Только сверху чатов"),
                    ("both", "В доке и сверху чатов"),
                ],
                default="settings",
                max_length=16,
                verbose_name="Где показывать Почту @wyx.su",
            ),
        ),
        migrations.AddField(
            model_name="profile",
            name="wyx_mail_onboarded",
            field=models.BooleanField(default=False, verbose_name="Онбординг Почты @wyx.su пройден"),
        ),
        migrations.AddField(
            model_name="wyxmailmessage",
            name="correspondent",
            field=models.CharField(blank=True, db_index=True, default="", max_length=254),
        ),
        migrations.AddField(
            model_name="wyxmailmessage",
            name="correspondent_name",
            field=models.CharField(blank=True, default="", max_length=160),
        ),
        migrations.AddField(
            model_name="wyxmailmessage",
            name="otp_code",
            field=models.CharField(blank=True, db_index=True, default="", max_length=32),
        ),
        migrations.AddField(
            model_name="wyxmailmessage",
            name="is_read",
            field=models.BooleanField(db_index=True, default=False),
        ),
        migrations.AddField(
            model_name="wyxmailmessage",
            name="is_archived",
            field=models.BooleanField(db_index=True, default=False),
        ),
        migrations.RunPython(backfill_mail_module_fields, migrations.RunPython.noop),
    ]
