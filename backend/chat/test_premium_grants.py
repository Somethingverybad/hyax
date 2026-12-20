from datetime import timedelta
from unittest.mock import patch

from django.contrib import admin
from django.contrib.auth.models import User
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.test import TestCase, RequestFactory
from django.utils import timezone

from .models import PremiumGrant, Profile
from .premium_access import premium_status, is_premium_profile
from .serializers import OwnProfileSerializer


class GrantTests(TestCase):
    def setUp(self):
        self.p = Profile.objects.create(username="knopech", user=User.objects.create(username="knopech"), role="admin")
        self.tomorrow = timezone.now() + timedelta(days=1)

    def grant(self, **kwargs):
        return PremiumGrant.objects.create(profile=self.p, reason="test", **kwargs)

    def test_identity_and_revocation(self):
        self.assertFalse(is_premium_profile(self.p))
        self.assertFalse(is_premium_profile(None))
        self.grant()
        self.p.username = "renamed"
        self.p.save(update_fields=["username"])
        other = Profile.objects.create(username="knopech", user=User.objects.create(username="other"))
        self.assertFalse(is_premium_profile(other))
        self.assertTrue(is_premium_profile(self.p))
        data = OwnProfileSerializer(self.p).data
        self.assertTrue(data["premium_lifetime"])
        self.assertTrue(data["is_premium"])
        self.assertIsNone(data["premium_until"])
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.grant()

    def test_multiple_sources(self):
        self.p.premium_until = self.tomorrow
        self.p.save(update_fields=["premium_until"])
        self.grant(expires_at=timezone.now()-timedelta(seconds=1))
        self.grant(source="pzd", reference="1", expires_at=self.tomorrow+timedelta(days=2))
        self.grant(source="pet", reference="1", expires_at=self.tomorrow+timedelta(days=1))
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.grant(source="pet", reference="1", expires_at=self.tomorrow)
        grant = self.grant()
        self.assertTrue(premium_status(self.p)["premium_lifetime"])
        grant.revoked_at = timezone.now()
        grant.save()
        self.assertEqual(premium_status(self.p)["premium_until"], (self.tomorrow+timedelta(days=2)).isoformat())
        self.p.premium_grants.exclude(source="admin").update(revoked_at=timezone.now())
        self.p.refresh_from_db()
        self.assertEqual(self.p.premium_until, self.tomorrow)
        self.assertEqual(self.p.role, "admin")
        self.assertTrue(is_premium_profile(self.p))
        self.p.premium_until = None
        self.assertFalse(is_premium_profile(self.p))
        self.p.role = "premium"
        self.assertTrue(is_premium_profile(self.p))

    def test_admin_grant(self):
        model_admin = admin.site._registry[PremiumGrant]
        request = RequestFactory().post("/")
        request.user = User.objects.create_superuser("operator", password="test")
        grant = PremiumGrant(profile=self.p, reason="test", expires_at=timezone.now())
        with self.assertRaises(ValidationError):
            grant.full_clean()
        grant.expires_at = self.tomorrow
        grant.full_clean()
        model_admin.save_model(request, grant, None, False)
        self.assertEqual(grant.granted_by, request.user)
        self.assertTrue(is_premium_profile(self.p))
        with patch.object(model_admin, "message_user"):
            model_admin.revoke(request, PremiumGrant.objects.filter(pk=grant.pk))
        grant.refresh_from_db()
        self.assertEqual(grant.revoked_by, request.user)
        self.assertFalse(is_premium_profile(self.p))
        self.assertFalse(model_admin.has_delete_permission(request))

    def test_prefetched_metrics(self):
        self.grant()
        with self.assertNumQueries(2):
            users = list(Profile.objects.prefetch_related("premium_grants"))
            self.assertTrue(is_premium_profile(users[0]))

    def test_lifetime_suppresses_reminder_and_preserves_order(self):
        from .models import PremiumOrder
        from .premium_notifications import deliver_due_reminders
        self.p.premium_until = self.tomorrow
        self.p.save(update_fields=["premium_until"])
        order = PremiumOrder.objects.create(profile=self.p, contract_id="test-grant", status=PremiumOrder.PAID,
                                            periodicity="ONE_TIME", entitlement_until=self.tomorrow)
        self.grant()
        with patch("chat.premium_notifications._send") as send:
            self.assertEqual(deliver_due_reminders(), 0)
            send.assert_not_called()
        order.refresh_from_db()
        self.assertEqual(order.status, PremiumOrder.PAID)
        self.assertIsNone(order.reminder_sent_at)

    def test_admin_form(self):
        from django.urls import reverse
        op = User.objects.create_superuser("operator", password="test")
        self.client.force_login(op)
        url = reverse("admin:chat_premiumgrant_add")
        data = {"profile": str(self.p.pk), "reason": "Tester", "expires_at_0": "", "expires_at_1": ""}
        self.assertEqual(self.client.post(url, data).status_code, 302)
        self.assertTrue(premium_status(self.p)["premium_lifetime"])
        self.assertEqual(self.client.post(url, data).status_code, 200)
        self.assertEqual(PremiumGrant.objects.count(), 1)


class MonitoringTests(TestCase):
    def setUp(self):
        from rest_framework.test import APIClient
        from .models import PremiumOrder
        self.client = APIClient()
        self.now = timezone.now()
        self.end = self.now + timedelta(days=6)
        self.url = "/api/admin/metrics/users/"
        def profile(name, **kw):
            return Profile.objects.create(user=User.objects.create(username=name), username=name, **kw)
        self.staff = profile("staff", role="admin", vibe=5000)
        self.free = profile("free", vibe=4000)
        self.p = profile("tester", premium_until=self.end)
        self.order = PremiumOrder.objects.create(profile=self.p, status="paid", provider="yookassa_sbp",
            contract_id="internal", entitlement_until=self.end, paid_at=self.now, buyer=self.free)
        self.client.force_authenticate(user=self.staff.user)

    def test_filter_access_and_details(self):
        res = self.client.get(self.url, {"limit": 1, "premium": "1"})
        self.assertEqual(res.status_code, 200)
        self.assertEqual((res.data["total"], res.data["total_all"], res.data["premium_count"]), (1, 3, 1))
        item = res.data["users"][0]
        self.assertEqual(item["username"], "tester")
        src = item["premium_sources"][0]
        self.assertEqual(src["kind"], "gift")
        self.assertEqual(src["provider"], "yookassa_sbp")
        self.assertNotIn("contract_id", src)
        self.assertNotIn("buyer_email", src)
        self.assertEqual(self.client.get(self.url + str(self.p.pk) + "/").data["user"]["premium_sources"], [src])
        self.assertEqual(self.client.get(self.url, {"premium": "1", "offset": 1}).data["users"], [])
        self.client.force_authenticate(user=self.free.user)
        self.assertEqual(self.client.get(self.url).status_code, 403)
        self.assertEqual(self.client.get(self.url + str(self.p.pk) + "/").status_code, 403)

    def test_sources(self):
        from .premium_access import monitoring_orders, monitoring_premium
        def kinds():
            orders = monitoring_orders([self.p], self.now)
            return [s["kind"] for s in monitoring_premium(self.p, orders, self.now)["premium_sources"]]
        self.order.buyer = self.p
        self.order.save()
        self.assertEqual(kinds(), ["purchase"])
        self.order.applied_events = ["manual:simulated_purchase"]
        self.order.contract_id = ""
        self.order.save()
        PremiumGrant.objects.create(profile=self.p, reason="test")
        PremiumGrant.objects.create(profile=self.p, reason="old", expires_at=self.now)
        PremiumGrant.objects.create(profile=self.p, reason="void", revoked_at=self.now)
        self.assertEqual(kinds(), ["admin", "simulation"])
        self.order.entitlement_until = self.now
        self.order.save()
        self.assertEqual(kinds(), ["admin", "unknown"])
        self.p.premium_until = None
        self.p.role = "premium"
        self.assertEqual(kinds(), ["admin", "role"])

    def test_legacy_lava_requires_contract_and_exact_period(self):
        from .premium_access import monitoring_orders, monitoring_premium
        def source():
            orders = monitoring_orders([self.p], self.now)
            return monitoring_premium(self.p, orders, self.now)["premium_sources"][0]["kind"]

        order = self.order
        order.buyer = self.p
        order.provider = "lava"
        order.periodicity = "MONTHLY"
        order.entitlement_until = None
        order.last_event = "payment.success"
        order.raw_webhook = {"eventType": order.last_event, "contractId": order.contract_id}
        order.save()
        self.assertEqual(source(), "unknown")
        order.paid_at = self.end - timedelta(days=31)
        order.save()
        self.assertEqual(source(), "purchase")
        order.raw_webhook["contractId"] = "another"
        order.save()
        self.assertEqual(source(), "unknown")
