from django.db import migrations, models
from django.db.models import F


def backfill_existing_rewarded_referrals(apps, schema_editor):
    Referral = apps.get_model("chat", "Referral")
    Referral.objects.filter(points__gt=0, rewarded_at__isnull=True).update(rewarded_at=F("created_at"))


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0187_december_holiday_backfill"),
    ]

    operations = [
        migrations.AlterField(
            model_name="referral",
            name="points",
            field=models.PositiveIntegerField(default=0),
        ),
        migrations.AddField(
            model_name="referral",
            name="rewarded_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="referral",
            name="reject_reason",
            field=models.CharField(blank=True, default="", max_length=32),
        ),
        migrations.RunPython(backfill_existing_rewarded_referrals, migrations.RunPython.noop),
    ]
