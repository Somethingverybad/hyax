from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('chat', '0204_vk_bridge_grant')]
    operations = [
        migrations.AddField(model_name='postcomment', name='edited_at',
                            field=models.DateTimeField(null=True, blank=True)),
    ]
