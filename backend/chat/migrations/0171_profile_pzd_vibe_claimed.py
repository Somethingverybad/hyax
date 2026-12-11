from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0170_pzd_currency"),
    ]

    operations = [
        migrations.AddField(
            model_name="profile",
            name="pzd_vibe_claimed",
            field=models.IntegerField(default=0),
        ),
    ]
