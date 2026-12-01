import uuid

from django.db import migrations, models
import django.db.models.deletion
import django.utils.timezone


class Migration(migrations.Migration):
    dependencies = [('chat', '0145_profile_aura_style')]

    operations = [
        migrations.CreateModel(
            name='CollectibleSeries',
            fields=[
                ('id', models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ('title', models.CharField(max_length=60)),
                ('subtitle', models.CharField(blank=True, default='', max_length=100)),
                ('description', models.CharField(blank=True, default='', max_length=300)),
                ('artwork_ref', models.CharField(max_length=240)),
                ('effect', models.CharField(default='prism', max_length=16)),
                ('rarity', models.CharField(default='rare', max_length=16)),
                ('accent', models.CharField(default='#a78bfa', max_length=7)),
                ('edition_size', models.PositiveIntegerField(default=25)),
                ('issued_count', models.PositiveIntegerField(default=0)),
                ('created_at', models.DateTimeField(default=django.utils.timezone.now)),
                ('creator', models.ForeignKey(null=True, on_delete=django.db.models.deletion.SET_NULL, related_name='created_card_series', to='chat.profile')),
            ],
            options={'ordering': ('-created_at',)},
        ),
        migrations.CreateModel(
            name='CollectibleCard',
            fields=[
                ('id', models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ('serial', models.PositiveIntegerField()),
                ('issued_at', models.DateTimeField(default=django.utils.timezone.now)),
                ('owner', models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name='collectible_cards', to='chat.profile')),
                ('series', models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name='copies', to='chat.collectibleseries')),
            ],
            options={'ordering': ('-issued_at',)},
        ),
        migrations.AddConstraint(model_name='collectiblecard', constraint=models.UniqueConstraint(fields=('series', 'serial'), name='unique_collectible_serial')),
    ]
