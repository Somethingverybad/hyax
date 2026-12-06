from django.db import migrations, models


def preserve_existing_access(apps, schema_editor):
    VpnAccess = apps.get_model("chat", "VpnAccess")
    VpnLogin = apps.get_model("chat", "VpnLogin")
    # Зафиксировать все доступы, выданные до перехода на Premium.
    VpnAccess.objects.using(schema_editor.connection.alias).update(legacy_grant=True)
    # Вошедший ранее в Бупень мог ещё ни разу не запросить VPN-профиль.
    used_ids = VpnLogin.objects.using(schema_editor.connection.alias).filter(status="used").values_list("profile_id", flat=True).distinct()
    for profile_id in used_ids.iterator():
        VpnAccess.objects.using(schema_editor.connection.alias).get_or_create(
            profile_id=profile_id, defaults={"legacy_grant": True},
        )


class Migration(migrations.Migration):
    dependencies = [("chat", "0154_aura_gifts")]

    operations = [
        migrations.AddField(
            model_name="vpnaccess",
            name="legacy_grant",
            field=models.BooleanField(default=False),
        ),
        migrations.RunPython(preserve_existing_access, migrations.RunPython.noop),
    ]
