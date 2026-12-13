from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0176_pzd_orders_and_pet_price"),
    ]

    operations = [
        migrations.AddField(
            model_name="room",
            name="video_url",
            field=models.CharField(blank=True, default="", max_length=500),
        ),
    ]
