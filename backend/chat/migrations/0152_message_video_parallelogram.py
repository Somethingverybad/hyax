from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('chat', '0151_story_audience_and_views')]

    operations = [
        migrations.AddField(
            model_name='message',
            name='video_parallelogram',
            field=models.BooleanField(default=False),
        ),
    ]
