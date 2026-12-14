from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0177_room_video_url"),
    ]

    operations = [
        migrations.AddField(
            model_name="profile",
            name="vibe_title",
            field=models.CharField(blank=True, default="", max_length=40),
        ),
        migrations.AddField(
            model_name="profile",
            name="vibe_badge_style",
            field=models.CharField(blank=True, default="", max_length=16),
        ),
        migrations.AddField(
            model_name="premiumorder",
            name="buyer",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name="premium_orders_bought",
                to="chat.profile",
            ),
        ),
        migrations.AddField(
            model_name="premiumorder",
            name="gift_vibe_awarded",
            field=models.BooleanField(default=False),
        ),
        migrations.AddField(
            model_name="collectiblecard",
            name="gifted_by",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name="card_gifts_sent",
                to="chat.profile",
            ),
        ),
        migrations.AddField(
            model_name="petunlock",
            name="gifted_by",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name="pet_gifts_sent",
                to="chat.profile",
            ),
        ),
        migrations.AddField(
            model_name="auragift",
            name="gifted_by",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name="aura_gifts_sent",
                to="chat.profile",
            ),
        ),
    ]
