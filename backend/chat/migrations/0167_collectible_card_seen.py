from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0166_promo_story_view"),
    ]

    operations = [
        migrations.AddField(
            model_name="collectiblecard",
            name="seen_revision",
            field=models.PositiveIntegerField(blank=True, null=True),
        ),
    ]
