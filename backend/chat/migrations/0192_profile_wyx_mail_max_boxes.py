from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0191_wyx_mail_module_fields"),
    ]

    operations = [
        migrations.AddField(
            model_name="profile",
            name="wyx_mail_max_boxes",
            field=models.PositiveSmallIntegerField(
                default=1,
                help_text="Сколько точных почтовых ящиков @wyx.su пользователь может создать самостоятельно (по умолчанию 1).",
                verbose_name="Лимит ящиков @wyx.su",
            ),
        ),
    ]
