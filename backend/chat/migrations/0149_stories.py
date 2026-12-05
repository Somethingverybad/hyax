import uuid
import django.db.models.deletion
import django.utils.timezone
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("chat", "0148_pet_editions")]

    operations = [migrations.CreateModel(
        name="Story",
        fields=[
            ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
            ("media_url", models.TextField()),
            ("kind", models.CharField(choices=[("image", "Image"), ("video", "Video")], max_length=5)),
            ("created_at", models.DateTimeField(default=django.utils.timezone.now, db_index=True)),
            ("expires_at", models.DateTimeField(db_index=True)),
            ("author", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="stories", to="chat.profile")),
        ],
        options={"ordering": ["author_id", "created_at"]},
    )]
