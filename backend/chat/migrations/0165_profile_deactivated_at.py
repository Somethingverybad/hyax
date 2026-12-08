from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0164_snowman_edition"),
    ]

    operations = [
        migrations.AddField(
            model_name="profile",
            name="deactivated_at",
            field=models.DateTimeField(blank=True, db_index=True, null=True),
        ),
    ]
