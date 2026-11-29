from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0143_premium_lava"),
    ]

    operations = [
        migrations.AddField(
            model_name="vpnnode",
            name="xhttp_extra",
            field=models.JSONField(blank=True, default=dict),
        ),
        migrations.AddField(
            model_name="vpnnode",
            name="min_build",
            field=models.PositiveIntegerField(default=0),
        ),
    ]
