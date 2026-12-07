from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0160_collectible_design"),
    ]

    operations = [
        migrations.AddField(
            model_name="collectibleseries",
            name="font_ref",
            field=models.CharField(blank=True, default="", max_length=240),
        ),
    ]
