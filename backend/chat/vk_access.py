"""Private bridge access, keyed by immutable WYX profile IDs."""
import uuid
from django.db.models import Q, Exists
from .models import VkBridgeGrant

BRIDGE = uuid.UUID('f8bcc048-c6d1-40b0-ae33-881dc3c2864f')


def tester_ids():
    return VkBridgeGrant.objects.values_list('profile_id', flat=True)


def allowed(bot):
    return {bot.bot_owner_id, *tester_ids()} if bot.id == BRIDGE else {bot.bot_owner_id}


def closed_private_bots(viewer):
    closed = Q(is_bot=True, bot_private=True) & ~Q(bot_owner=viewer)
    if getattr(viewer, 'id', None):
        closed &= ~(Q(pk=BRIDGE) & Exists(VkBridgeGrant.objects.filter(profile_id=viewer.id)))
    return closed
