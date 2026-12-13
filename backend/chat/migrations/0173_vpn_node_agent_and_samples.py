import django.db.models.deletion
import django.utils.timezone
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0172_worm_edition"),
    ]

    operations = [
        migrations.AddField(
            model_name="vpnnode",
            name="agent_stats",
            field=models.JSONField(blank=True, default=dict),
        ),
        migrations.AddField(
            model_name="vpnnode",
            name="agent_token",
            field=models.CharField(blank=True, default="", max_length=128),
        ),
        migrations.AddField(
            model_name="vpnnode",
            name="agent_url",
            field=models.CharField(blank=True, default="", max_length=250),
        ),
        migrations.AddField(
            model_name="vpnnode",
            name="last_sync_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="vpnnode",
            name="last_sync_error",
            field=models.CharField(blank=True, default="", max_length=300),
        ),
        migrations.CreateModel(
            name="VpnNodeSample",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("at", models.DateTimeField(db_index=True, default=django.utils.timezone.now)),
                ("ok", models.BooleanField()),
                ("rtt_ms", models.IntegerField(blank=True, null=True)),
                ("active_users", models.PositiveIntegerField(default=0)),
                ("rx_bytes", models.BigIntegerField(default=0)),
                ("tx_bytes", models.BigIntegerField(default=0)),
                ("disk_pct", models.PositiveSmallIntegerField(blank=True, null=True)),
                ("node", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="samples", to="chat.vpnnode")),
            ],
            options={
                "ordering": ("-at",),
            },
        ),
        migrations.AddIndex(
            model_name="vpnnodesample",
            index=models.Index(fields=["node", "-at"], name="chat_vpnnod_node_id_0f6e23_idx"),
        ),
    ]
