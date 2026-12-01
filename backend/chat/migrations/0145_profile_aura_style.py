from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('chat', '0144_vpnnode_xhttp_extra')]

    operations = [
        migrations.AddField(
            model_name='profile',
            name='aura_style',
            field=models.CharField(default='classic', max_length=16),
        ),
    ]
