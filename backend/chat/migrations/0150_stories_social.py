import uuid
import django.db.models.deletion
import django.utils.timezone
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("chat", "0149_stories")]

    operations = [
        migrations.CreateModel(
            name="StoryLike",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("created_at", models.DateTimeField(default=django.utils.timezone.now)),
                ("story", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="likes", to="chat.story")),
                ("user", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="story_likes", to="chat.profile")),
            ],
        ),
        migrations.AddConstraint(model_name="storylike", constraint=models.UniqueConstraint(fields=("story", "user"), name="unique_story_like")),
        migrations.CreateModel(
            name="StoryComment",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("text", models.CharField(max_length=500)),
                ("created_at", models.DateTimeField(default=django.utils.timezone.now, db_index=True)),
                ("author", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="story_comments", to="chat.profile")),
                ("story", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="comments", to="chat.story")),
            ],
            options={"ordering": ["created_at", "id"]},
        ),
    ]
