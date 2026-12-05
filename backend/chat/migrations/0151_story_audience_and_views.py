import django.db.models.deletion
import django.utils.timezone
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("chat", "0150_stories_social")]

    operations = [
        migrations.AddField(
            model_name="story", name="caption",
            field=models.CharField(blank=True, default="", max_length=2048),
        ),
        migrations.AddField(
            model_name="story", name="audience",
            field=models.JSONField(blank=True, default=None, null=True),
        ),
        migrations.CreateModel(
            name="StorySeen",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("viewed_at", models.DateTimeField(default=django.utils.timezone.now)),
                ("story", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="views", to="chat.story")),
                ("viewer", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="story_views", to="chat.profile")),
            ],
            options={"constraints": [models.UniqueConstraint(fields=("story", "viewer"), name="unique_story_view")]},
        ),
    ]
