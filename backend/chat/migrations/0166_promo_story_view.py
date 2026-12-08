import django.db.models.deletion
import django.utils.timezone
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0165_profile_deactivated_at"),
    ]

    operations = [
        migrations.CreateModel(
            name="PromoStoryView",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("slug", models.CharField(db_index=True, max_length=64)),
                ("viewed_at", models.DateTimeField(default=django.utils.timezone.now)),
                (
                    "viewer",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="promo_story_views",
                        to="chat.profile",
                    ),
                ),
            ],
            options={
                "ordering": ("-viewed_at",),
            },
        ),
        migrations.AddConstraint(
            model_name="promostoryview",
            constraint=models.UniqueConstraint(fields=("slug", "viewer"), name="unique_promo_story_view"),
        ),
    ]
