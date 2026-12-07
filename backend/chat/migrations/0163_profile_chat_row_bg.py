from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("chat", "0162_story_mentions"),
    ]

    operations = [
        migrations.AddField(
            model_name="profile",
            name="chat_row_bg",
            field=models.TextField(blank=True, default=""),
        ),
    ]
