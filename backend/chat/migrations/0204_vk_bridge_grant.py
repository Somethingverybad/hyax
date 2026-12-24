import uuid
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('chat', '0203_premium_grant')]
    operations = [
        migrations.CreateModel(name='VkBridgeGrant', fields=[
            ('id', models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False, serialize=False)),
            ('profile', models.OneToOneField(to='chat.profile', on_delete=models.CASCADE, related_name='+')),
        ]),
    ]
