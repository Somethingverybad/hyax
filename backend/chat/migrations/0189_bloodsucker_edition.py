from django.db import migrations


def seed_bloodsucker(apps, schema_editor):
    # Кровосос (S.T.A.L.K.E.R.): платный питомец без лимита тиража за 15 PZD.
    PetEdition = apps.get_model("chat", "PetEdition")
    PetEdition.objects.update_or_create(
        species="bloodsucker",
        defaults={
            "edition_size": 0,
            "auto": "manual",
            "price_pzd": 15,
            "active": True,
        },
    )


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0188_referral_activity_unlock"),
    ]

    operations = [
        migrations.RunPython(seed_bloodsucker, migrations.RunPython.noop),
    ]
