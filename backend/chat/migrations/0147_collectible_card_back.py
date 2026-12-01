from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('chat', '0146_collectible_cards')]

    operations = [
        migrations.AddField(
            model_name='collectibleseries', name='back_content',
            field=models.TextField(blank=True, default='', max_length=2000),
        ),
        migrations.AddField(
            model_name='collectiblecard', name='note',
            field=models.CharField(blank=True, default='', max_length=500),
        ),
        migrations.AddField(
            model_name='collectiblecard', name='reveal_revision',
            field=models.PositiveIntegerField(default=0),
        ),
    ]
