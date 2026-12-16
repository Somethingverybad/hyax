from datetime import datetime
from zoneinfo import ZoneInfo

from django.db import migrations
from django.db.models import Max
from django.utils import timezone


NEW_YEAR_CUTOFF_MSK = datetime(2027, 1, 1, 0, 0, 0, tzinfo=ZoneInfo("Europe/Moscow"))
HOLIDAY_PET_SPECIES = ("acc:santa_hat", "tree", "snowman")
HOLIDAY_AURA_STYLES = ("garland",)
HOLIDAY_NOTE = "Новогодний подарок WYX 🎄"


def backfill_december_holiday_gifts(apps, schema_editor):
    now = timezone.now()
    if now >= NEW_YEAR_CUTOFF_MSK:
        return

    Profile = apps.get_model("chat", "Profile")
    PetEdition = apps.get_model("chat", "PetEdition")
    PetUnlock = apps.get_model("chat", "PetUnlock")
    AuraGift = apps.get_model("chat", "AuraGift")

    eligible_profiles = list(
        Profile.objects.filter(
            is_bot=False,
            deactivated_at__isnull=True,
            created_at__lt=NEW_YEAR_CUTOFF_MSK,
        ).order_by("created_at", "id")
    )
    if not eligible_profiles:
        return

    for sp in HOLIDAY_PET_SPECIES:
        ed, _ = PetEdition.objects.get_or_create(
            species=sp,
            defaults={
                "edition_size": 0,
                "issued_count": 0,
                "price_pzd": 0,
                "auto": "manual",
                "active": True,
            },
        )
        if not ed.active:
            continue
        existing_owner_ids = set(
            PetUnlock.objects.filter(edition=ed).values_list("owner_id", flat=True)
        )
        max_serial = PetUnlock.objects.filter(edition=ed).aggregate(m=Max("serial")).get("m") or 0
        serial = max(ed.issued_count or 0, max_serial)
        to_create = []
        for prof in eligible_profiles:
            if prof.id in existing_owner_ids:
                continue
            if ed.edition_size and serial >= ed.edition_size:
                break
            serial += 1
            to_create.append(
                PetUnlock(
                    edition=ed,
                    owner=prof,
                    serial=serial,
                    source="all",
                    note=HOLIDAY_NOTE,
                    issued_at=now,
                    seen_at=None,
                )
            )
        if to_create:
            PetUnlock.objects.bulk_create(to_create, ignore_conflicts=True)
            total_issued = max(serial, PetUnlock.objects.filter(edition=ed).count())
            PetEdition.objects.filter(pk=ed.pk).update(issued_count=total_issued)

    for style in HOLIDAY_AURA_STYLES:
        existing_aura_owners = set(
            AuraGift.objects.filter(style=style).values_list("owner_id", flat=True)
        )
        auras_to_create = [
            AuraGift(
                owner=prof,
                style=style,
                source="all",
                note=HOLIDAY_NOTE,
                issued_at=now,
                seen_at=None,
            )
            for prof in eligible_profiles
            if prof.id not in existing_aura_owners
        ]
        if auras_to_create:
            AuraGift.objects.bulk_create(auras_to_create, ignore_conflicts=True)


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0186_referrals_and_onboarding"),
    ]

    operations = [
        migrations.RunPython(backfill_december_holiday_gifts, migrations.RunPython.noop),
    ]
