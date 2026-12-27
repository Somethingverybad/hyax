from django.urls import path, include
from rest_framework.routers import DefaultRouter
from .aura_gifts import AuraGiftsView, AuraGiftAcceptView, AuraGiftGrantView
from .icon_gifts import AppIconGiftsView, AppIconGiftAcceptView, AppIconGiftGrantView, AppIconGiftSendView
from .referrals import MyReferralsView, ReferralClaimView, ReferralDetectView, wyx_referral_page
from .views import *
from .vk_import import VkStickerImport, VkTesters
from .scheduled import ScheduledItemView, ScheduledListView, ScheduledSendView
from .radio import StationsView, StationView, StationControlView, StationListenView
from .rooms import (
    RoomsView, GroupRoomView,
    RoomDetailView,
    RoomCoverView,
    RoomUnlockView,
    RoomModeView,
    RoomControlView,
    RoomParticipantView,
    RoomChatView,
    RoomReactionView,
    RoomKickView,
    RoomUnbanView,
    RoomMembersView,
    RoomContentView,
    RoomSuggestionsView,
    RoomTorrentInspectView,
    RoomTorrentView,
    RoomTorrentJobActionView,
)
from .push_reply import PushReplyView
from .webapp import WebAppInitView, WebAppDataView, WebAppCatalogView, wyx_user_page, wyx_link_page
from .obs import ObsKeyView
from .account import AcceptTermsView, DeleteAccountView, EmailView, EmailConfirmView, PasswordForgotView, PasswordResetView
from .inline import InlineQueryView, InlineAnswerView, InlineChooseView, InlineFillView
from .themes import ThemesView, ThemeDetailView, ThemeInstallView
from .secret import SecretChatCreateView, SecretChatAcceptView, SecretChatDeclineView
from .keytransfer import KeyTransferCreateView, KeyTransferLookupView, KeyTransferBlobView
from .devices import DeviceTokenRefreshSerializer, DevicesView, DevicePingView, DeviceRevokeView, DevicesRevokeOthersView
from .pets import PetOfView, PetsView, PetsHereView, PetCareView, PetHomeView, MyPetView, PetGrantView, PetTrickView, PetTapSoundUploadView
from .pet_rpg import (
    PetRpgDiaryView,
    PetRpgLetterView,
    PetRpgParcelView,
    PetRpgStartView,
    PetRpgStateView,
    PetRpgVisitView,
)
from .pet_editions import PetGiftsView, PetGiftAcceptView, PetGiftGrantView, PetEditionBuyView
from .pet_rpg_pool import PetRpgStudioPoolView, PetRpgStudioPoolDetailView
from .pzd import PzdPacksView, PzdCheckoutView, PzdOrderStatusView
from .bestiary import BestiaryView
from .ideabox import IdeaboxView, IdeasListView, IdeaActionView, VibeView, VibeHistoryView, VibeLevelsView, VibeAdjustView, VibeReasonsView
from .polls import PollVoteView, PollVotersView
from .live import LiveSpeechView, LiveTextView
from .graffiti import GraffitiView
from .link_preview import LinkPreviewView
from .vpn import VpnDirectShareView, VpnDirectView, VpnProfileView, VpnReportView
from .vpn_admin import (
    AdminVpnBundleView,
    AdminVpnNodeActionView,
    AdminVpnNodeDetailView,
    AdminVpnNodesView,
    AdminVpnOverviewView,
)
from .bypen_login import LoginStartView, LoginPollView
from .wyx_mail import (
    ResendInboundWebhookView,
    WyxMailActionView,
    WyxMailCheckAddressView,
    WyxMailOverviewView,
    WyxMailSendView,
    WyxMailSetupView,
    WyxMailThreadView,
)
from .premium import PremiumPlansView, PremiumLookupView, PremiumCheckoutView, PremiumOrderStatusView, LavaWebhookView, YooKassaWebhookView
from .collectibles import ArtworkUploadView, FontUploadView, MySeriesView, SeriesDetailView, IssueCardView, MyCollectionView, CollectionOfView, CardSeenView
from .wall import WallView, WallSeenView, WallPostsView, WallPostsCheckView, WallMuteView, WallNotifyMuteView, WallRepostView, WallAdminPostView, WallAdminBansView
from .stories import PromoStoryViewsView, StoriesView, StoryView, StoryLikeView, StoryCommentsView, StoryCommentView, StoryContactsView, StoryViewsView
from rest_framework_simplejwt.views import TokenObtainPairView, TokenRefreshView
from .serializers import CustomTokenObtainPairSerializer

# urls.py
router = DefaultRouter()
router.register(r'profiles', ProfileViewSet)
router.register(r'friendships', FriendshipViewSet)
router.register(r'chats', ChatViewSet)
router.register(r'participants', ChatParticipantViewSet)
router.register(r'messages', MessageViewSet, basename='message')  # добавьте basename
router.register(r'sticker-packs', StickerPackViewSet, basename='stickerpack')
router.register(r'stickers', StickerViewSet, basename='sticker')

urlpatterns = [
    path('stories/', StoriesView.as_view(), name='stories'),
    path('stories/contacts/', StoryContactsView.as_view(), name='story-contacts'),
    path('stories/promo/<slug:slug>/views/', PromoStoryViewsView.as_view(), name='promo-story-views'),
    path('stories/<uuid:pk>/views/', StoryViewsView.as_view(), name='story-views'),
    path('stories/<uuid:pk>/like/', StoryLikeView.as_view(), name='story-like'),
    path('stories/<uuid:pk>/comments/', StoryCommentsView.as_view(), name='story-comments'),
    path('stories/<uuid:pk>/comments/<uuid:comment_id>/', StoryCommentView.as_view(), name='story-comment'),
    path('stories/<uuid:pk>/', StoryView.as_view(), name='story'),
    path('collectibles/', MyCollectionView.as_view(), name='collectibles-mine'),
    path('collectibles/<uuid:pk>/seen/', CardSeenView.as_view(), name='collectibles-seen'),
    path('collectibles/of/<uuid:profile_id>/', CollectionOfView.as_view(), name='collectibles-of'),
    path('collectibles/series/', MySeriesView.as_view(), name='collectibles-series'),
    path('collectibles/series/<uuid:pk>/', SeriesDetailView.as_view(), name='collectibles-series-detail'),
    path('collectibles/series/<uuid:pk>/issue/', IssueCardView.as_view(), name='collectibles-issue'),
    path('collectibles/artwork/', ArtworkUploadView.as_view(), name='collectibles-artwork'),
    path('collectibles/font/', FontUploadView.as_view(), name='collectibles-font'),
    # Кастомные маршруты ДО роутера
    path('profiles/current/', get_current_user_profile, name='current-profile'),
    path('admin/metrics/', AdminMetricsView.as_view(), name='admin-metrics'),
    path('admin/metrics/users/', AdminUsersMetricsView.as_view(), name='admin-metrics-users'),
    path('admin/metrics/users/<uuid:profile_id>/', AdminUserMetricsDetailView.as_view(), name='admin-metrics-user-detail'),
    path('admin/registrations/', AdminRegistrationsView.as_view(), name='admin-registrations'),
    path('admin/graph/', AdminGraphView.as_view(), name='admin-graph'),
    path('admin/vpn/overview/', AdminVpnOverviewView.as_view(), name='admin-vpn-overview'),
    path('admin/vpn/nodes/', AdminVpnNodesView.as_view(), name='admin-vpn-nodes'),
    path('admin/vpn/nodes/<int:pk>/', AdminVpnNodeDetailView.as_view(), name='admin-vpn-node-detail'),
    path('admin/vpn/nodes/<int:pk>/action/', AdminVpnNodeActionView.as_view(), name='admin-vpn-node-action'),
    path('admin/vpn/bundle/', AdminVpnBundleView.as_view(), name='admin-vpn-bundle'),
    path('secret-chats/', SecretChatCreateView.as_view(), name='secret-create'),
    path('ideabox/', IdeaboxView.as_view(), name='ideabox'),
    path('upload/bestiary/', BestiaryView.as_view(), name='bestiary'),
    path('ideas/', IdeasListView.as_view(), name='ideas'),
    path('ideas/<uuid:idea_id>/<str:act>/', IdeaActionView.as_view(), name='idea-action'),
    path('vibe/history/', VibeHistoryView.as_view(), name='vibe-history'),
    path('pets/', PetsView.as_view(), name='pets'),
    path('pets/mine/', MyPetView.as_view(), name='pet-mine'),
    path('pets/here/', PetsHereView.as_view(), name='pets-here'),
    path('pets/rpg/', PetRpgStateView.as_view(), name='pet-rpg-state'),
    path('pets/rpg/start/', PetRpgStartView.as_view(), name='pet-rpg-start'),
    path('pets/rpg/parcel/', PetRpgParcelView.as_view(), name='pet-rpg-parcel'),
    path('pets/rpg/letter/', PetRpgLetterView.as_view(), name='pet-rpg-letter'),
    path('pets/rpg/visit/', PetRpgVisitView.as_view(), name='pet-rpg-visit'),
    path('pets/rpg/diary/', PetRpgDiaryView.as_view(), name='pet-rpg-diary'),
    path('pets/rpg/studio/pool/', PetRpgStudioPoolView.as_view(), name='pet-rpg-studio-pool'),
    path('pets/rpg/studio/pool/<uuid:pk>/', PetRpgStudioPoolDetailView.as_view(), name='pet-rpg-studio-pool-detail'),
    path('pets/grant/', PetGrantView.as_view(), name='pet-grant'),
    path('pets/gifts/', PetGiftsView.as_view(), name='pet-gifts'),
    path('pets/editions/buy/', PetEditionBuyView.as_view(), name='pet-edition-buy'),
    path('auras/gifts/', AuraGiftsView.as_view(), name='aura-gifts'),
    path('auras/gifts/grant/', AuraGiftGrantView.as_view(), name='aura-gift-grant'),
    path('auras/gifts/<uuid:pk>/accept/', AuraGiftAcceptView.as_view(), name='aura-gift-accept'),
    path('icons/gifts/', AppIconGiftsView.as_view(), name='icon-gifts'),
    path('icons/gifts/grant/', AppIconGiftGrantView.as_view(), name='icon-gift-grant'),
    path('icons/gifts/send/', AppIconGiftSendView.as_view(), name='icon-gift-send'),
    path('icons/gifts/<uuid:pk>/accept/', AppIconGiftAcceptView.as_view(), name='icon-gift-accept'),
    path('referrals/detect/', ReferralDetectView.as_view(), name='referral-detect'),
    path('referrals/claim/', ReferralClaimView.as_view(), name='referral-claim'),
    path('referrals/mine/', MyReferralsView.as_view(), name='referrals-mine'),
    path('wyx/r/<str:ref>', wyx_referral_page, name='wyx-referral-page'),
    path('wyx/r/<str:ref>/', wyx_referral_page),
    path('pets/gifts/grant/', PetGiftGrantView.as_view(), name='pet-gift-grant'),
    path('pets/gifts/<uuid:pk>/accept/', PetGiftAcceptView.as_view(), name='pet-gift-accept'),
    path('pets/of/<uuid:profile_id>/', PetOfView.as_view(), name='pet-of'),
    path('pets/me/sound/', PetTapSoundUploadView.as_view(), name='pet-tap-sound'),
    path('pets/<uuid:pk>/care/', PetCareView.as_view(), name='pet-care'),
    path('pets/<uuid:pk>/home/', PetHomeView.as_view(), name='pet-home'),
    path('pets/<uuid:pk>/trick/', PetTrickView.as_view(), name='pet-trick'),
    path('vibe/<uuid:profile_id>/', VibeView.as_view(), name='vibe'),
    path('vibe/<uuid:profile_id>/adjust/', VibeAdjustView.as_view(), name='vibe-adjust'),
    path('vibe-reasons/', VibeReasonsView.as_view(), name='vibe-reasons'),
    path('vibe-levels/', VibeLevelsView.as_view(), name='vibe-levels'),
    # «Сеть WYX» — свой VPN-клиент (chat/vpn.py)
    path('vpn/profile/', VpnProfileView.as_view(), name='vpn-profile'),
    path('vpn/report/', VpnReportView.as_view(), name='vpn-report'),
    path('vpn/direct/', VpnDirectView.as_view(), name='vpn-direct'),
    path('vpn/direct/share/', VpnDirectShareView.as_view(), name='vpn-direct-share'),
    # Вход в Бупень подтверждением от бота в WYX (chat/bypen_login.py)
    path('vpn/login/start/', LoginStartView.as_view(), name='vpn-login-start'),
    path('vpn/login/poll/', LoginPollView.as_view(), name='vpn-login-poll'),
    # Стена (chat/wall.py)
    path('wall/', WallView.as_view(), name='wall'),
    path('wall/seen/', WallSeenView.as_view(), name='wall-seen'),
    path('wall/posts/', WallPostsView.as_view(), name='wall-posts'),
    path('wall/posts/check/', WallPostsCheckView.as_view(), name='wall-posts-check'),
    path('wall/mute/', WallMuteView.as_view(), name='wall-mute'),
    path('wall/notify-mute/', WallNotifyMuteView.as_view(), name='wall-notify-mute'),
    path('wall/repost/', WallRepostView.as_view(), name='wall-repost'),
    path('wall/admin/posts/<uuid:pk>/', WallAdminPostView.as_view(), name='wall-admin-post'),
    path('wall/admin/bans/', WallAdminBansView.as_view(), name='wall-admin-bans'),
    path('secret-chats/<uuid:chat_id>/accept/', SecretChatAcceptView.as_view(), name='secret-accept'),
    path('secret-chats/<uuid:chat_id>/decline/', SecretChatDeclineView.as_view(), name='secret-decline'),
    path('secret-transfer/', KeyTransferCreateView.as_view(), name='keytransfer-create'),
    path('secret-transfer/<str:ref>/', KeyTransferLookupView.as_view(), name='keytransfer-lookup'),
    path('secret-transfer/<str:ref>/blob/', KeyTransferBlobView.as_view(), name='keytransfer-blob'),
    path('auth/register/', register_user, name='register'),
    path('auth/login/', login_user, name='login'),
    path('auth/logout/', logout_user, name='logout'),
    path('account/accept-terms/', AcceptTermsView.as_view(), name='account-accept-terms'),
    path('account/delete/', DeleteAccountView.as_view(), name='account-delete'),
    path('account/email/', EmailView.as_view(), name='account-email'),
    path('account/email/confirm/', EmailConfirmView.as_view(), name='account-email-confirm'),
    path('auth/password/forgot/', PasswordForgotView.as_view(), name='password-forgot'),
    path('auth/password/reset/', PasswordResetView.as_view(), name='password-reset'),
    path('themes/', ThemesView.as_view(), name='themes'),
    path('themes/<uuid:pk>/', ThemeDetailView.as_view(), name='theme-detail'),
    path('themes/<uuid:pk>/install/', ThemeInstallView.as_view(), name='theme-install'),
    path('token/', TokenObtainPairView.as_view(serializer_class=CustomTokenObtainPairSerializer), name='token_obtain_pair'),
    path('token/refresh/', TokenRefreshView.as_view(serializer_class=DeviceTokenRefreshSerializer), name='token_refresh'),
    path('account/devices/', DevicesView.as_view(), name='account-devices'),
    path('account/devices/ping/', DevicePingView.as_view(), name='account-devices-ping'),
    path('account/devices/revoke-others/', DevicesRevokeOthersView.as_view(), name='account-devices-revoke-others'),
    path('account/devices/<str:device_id>/revoke/', DeviceRevokeView.as_view(), name='account-device-revoke'),
    path('upload/', FileUploadView.as_view(), name='file-upload'),
    path('upload/chunk/', ChunkUploadView.as_view(), name='file-upload-chunk'),
    path('upload/chunk/<str:upload_id>/', ChunkUploadView.as_view(), name='file-upload-chunk-status'),
    path('stickers/upload/', StickerUploadView.as_view(), name='sticker-upload'),
    path('stickers/recent/', RecentStickersView.as_view(), name='stickers-recent'),
    path('graffiti/', GraffitiView.as_view(), name='graffiti'),
    path('link-preview/', LinkPreviewView.as_view(), name='link-preview'),
    path('voice/upload/', VoiceUploadView.as_view(), name='voice-upload'),
    path('avatar/upload/', AvatarUploadView.as_view(), name='avatar-upload'),
    path('avatar/animated/', AnimatedAvatarUploadView.as_view(), name='avatar-animated'),
    path('cover/upload/', CoverUploadView.as_view(), name='cover-upload'),
    path('profiles/chat-row-bg/', ChatRowBgView.as_view(), name='profile-chat-row-bg'),
    path('reports/', ReportView.as_view(), name='reports'),
    path('blocks/', BlockView.as_view(), name='blocks'),
    path('saved-viewers/', SavedViewersView.as_view(), name='saved-viewers'),
    path('playlists/', PlaylistsView.as_view(), name='playlists'),
    path('playlists/<uuid:pk>/', PlaylistView.as_view(), name='playlist'),
    path('playlists/tracks/', PlaylistTracksView.as_view(), name='playlist-tracks-default'),
    path('playlists/all-tracks/', MyTracksView.as_view(), name='playlist-all-tracks'),
    path('playlists/<uuid:pk>/share/', PlaylistShareView.as_view(), name='playlist-share'),
    path('playlists/<uuid:pk>/collaborators/', PlaylistCollaboratorsView.as_view(), name='playlist-collaborators'),
    path('playlists/<uuid:pk>/play/', PlaylistPlayView.as_view(), name='playlist-play'),
    path('playlists/<uuid:pk>/like/', PlaylistLikeView.as_view(), name='playlist-like'),
    path('playlists/<uuid:pk>/progress/', PlaylistProgressView.as_view(), name='playlist-progress'),
    path('playlists/shared/<str:token>/', SharedPlaylistView.as_view(), name='playlist-shared'),
    path('playlists/public/', PublicPlaylistsView.as_view(), name='playlists-public'),
    path('playlists/public/<uuid:pk>/', PublicPlaylistView.as_view(), name='playlist-public'),
    path('music/takedown/', MusicTakedownView.as_view(), name='music-takedown'),
    path('radio/', StationsView.as_view(), name='radio'),
    path('radio/<uuid:pk>/', StationView.as_view(), name='radio-station'),
    path('radio/<uuid:pk>/control/', StationControlView.as_view(), name='radio-control'),
    path('radio/<uuid:pk>/listen/', StationListenView.as_view(), name='radio-listen'),
    path('rooms/group/<uuid:pk>/', GroupRoomView.as_view(), name='group-room'),
    path('rooms/', RoomsView.as_view(), name='rooms'),
    path('rooms/<uuid:pk>/', RoomDetailView.as_view(), name='room-detail'),
    path('rooms/<uuid:pk>/cover/', RoomCoverView.as_view(), name='room-cover'),
    path('rooms/<uuid:pk>/unlock/', RoomUnlockView.as_view(), name='room-unlock'),
    path('rooms/<uuid:pk>/mode/', RoomModeView.as_view(), name='room-mode'),
    path('rooms/<uuid:pk>/control/', RoomControlView.as_view(), name='room-control'),
    path('rooms/<uuid:pk>/participant/', RoomParticipantView.as_view(), name='room-participant'),
    path('rooms/<uuid:pk>/chat/', RoomChatView.as_view(), name='room-chat'),
    path('rooms/<uuid:pk>/reaction/', RoomReactionView.as_view(), name='room-reaction'),
    path('rooms/<uuid:pk>/kick/', RoomKickView.as_view(), name='room-kick'),
    path('rooms/<uuid:pk>/unban/', RoomUnbanView.as_view(), name='room-unban'),
    path('rooms/<uuid:pk>/members/', RoomMembersView.as_view(), name='room-members'),
    path('rooms/<uuid:pk>/content/', RoomContentView.as_view(), name='room-content'),
    path('rooms/<uuid:pk>/suggestions/', RoomSuggestionsView.as_view(), name='room-suggestions'),
    path('rooms/<uuid:pk>/torrent/inspect/', RoomTorrentInspectView.as_view(), name='room-torrent-inspect'),
    path('rooms/<uuid:pk>/torrent/', RoomTorrentView.as_view(), name='room-torrent'),
    path('rooms/<uuid:pk>/torrent/<uuid:job_id>/', RoomTorrentJobActionView.as_view(), name='room-torrent-job'),
    path('playlists/tracks/upload/', PlaylistTrackUploadView.as_view(), name='playlist-upload-default'),
    path('playlists/<uuid:pk>/tracks/upload/', PlaylistTrackUploadView.as_view(), name='playlist-upload'),
    path('scheduled/', ScheduledListView.as_view(), name='scheduled'),
    path('scheduled/<uuid:pk>/', ScheduledItemView.as_view(), name='scheduled-item'),
    path('scheduled/<uuid:pk>/send/', ScheduledSendView.as_view(), name='scheduled-send'),
    path('playlists/<uuid:pk>/tracks/reorder/', PlaylistReorderView.as_view(), name='playlist-reorder'),
    path('playlists/<uuid:pk>/cover/', PlaylistCoverView.as_view(), name='playlist-cover'),
    path('playlists/<uuid:pk>/tracks/', PlaylistTracksView.as_view(), name='playlist-tracks'),
    path('playlists/<uuid:pk>/tracks/<uuid:track>/', PlaylistTracksView.as_view(), name='playlist-track'),
    path('bugreports/', BugReportView.as_view(), name='bugreports'),
    path('push/register/', PushRegisterView.as_view(), name='push-register'),
    path('push/reply/', PushReplyView.as_view(), name='push-reply'),
    path('saved-images/', SavedImagesView.as_view(), name='saved-images'),
    path('vk-bridge/testers/', VkTesters.as_view()),
    path('sticker-packs/import-vk/', VkStickerImport.as_view()),
    path('sticker-packs/import-vk/<uuid:pk>/', VkStickerImport.as_view()),
    path('sticker-packs/import-telegram/', TelegramStickerImportView.as_view(), name='sticker-import-telegram'),
    path('sticker-packs/import-telegram/<uuid:pk>/', TelegramStickerImportView.as_view(), name='sticker-import-telegram-status'),
    path('music/', MusicView.as_view(), name='music'),
    path('music/<uuid:pk>/', MusicView.as_view(), name='music-item'),
    path('saved-images/<uuid:pk>/', SavedImagesView.as_view(), name='saved-image'),
    path('saved-images/<uuid:pk>/vibe/', SavedImageVibeView.as_view(), name='saved-image-vibe'),
    path('ice-servers/', IceServersView.as_view(), name='ice-servers'),
    # Поиск людей по нику (с «Не показывать меня в поиске»).
    path('people/search/', PeopleSearchView.as_view(), name='people-search'),
    path('messages/search/', MessageSearchView.as_view(), name='messages-search'),
    # Ключ трансляции звонка в OBS (chat/obs.py).
    path('obs/key/', ObsKeyView.as_view(), name='obs-key'),
    path('bots/', BotsView.as_view(), name='bots'),
    path('bots/<uuid:pk>/', BotDetailView.as_view(), name='bot-detail'),
    path('bots/<uuid:pk>/start/', BotStartView.as_view(), name='bot-start'),
    path('bots/<uuid:pk>/avatar/', BotAvatarView.as_view(), name='bot-avatar'),
    path('webapp/init/', WebAppInitView.as_view(), name='webapp-init'),
    path('webapp/data/', WebAppDataView.as_view(), name='webapp-data'),
    path('webapps/', WebAppCatalogView.as_view(), name='webapp-catalog'),
    # Страница https://wyx.su/u/<ник> (nginx wyx.conf проксирует /u/ сюда).
    path('wyx/u/<str:username>', wyx_user_page, name='wyx-user-page'),
    path('wyx/u/<str:username>/', wyx_user_page),
    # Каналы, паки, темы и плейлисты на wyx.su: /c/, /stp/, /sp/, /t/, /pl/.
    path('wyx/<str:kind>/<str:ref>', wyx_link_page, name='wyx-link-page'),
    path('wyx/<str:kind>/<str:ref>/', wyx_link_page),
    # Inline-боты (chat/inline.py): запрос → результаты → выбор → заполнение.
    path('bots/inline/query/', InlineQueryView.as_view(), name='inline-query'),
    path('bots/inline/<str:query_id>/answer/', InlineAnswerView.as_view(), name='inline-answer'),
    path('bots/inline/<str:query_id>/choose/', InlineChooseView.as_view(), name='inline-choose'),
    path('bots/inline/messages/<uuid:message_id>/', InlineFillView.as_view(), name='inline-fill'),
    # Каналы
    path('channels/', ChannelsView.as_view(), name='channels'),
    path('channels/discover/', ChannelDiscoverView.as_view(), name='channels-discover'),
    path('channels/from-telegram/', TelegramChannelView.as_view(), name='channels-from-telegram'),
    path('channels/by-handle/<str:handle>/', ChannelByHandleView.as_view(), name='channel-by-handle'),
    path('channels/<uuid:pk>/', ChannelDetailView.as_view(), name='channel-detail'),
    path('channels/<uuid:pk>/subscribe/', ChannelSubscribeView.as_view(), name='channel-subscribe'),
    path('channels/<uuid:pk>/leave/', ChannelLeaveView.as_view(), name='channel-leave'),
    path('channels/<uuid:pk>/mute/', ChannelMuteView.as_view(), name='channel-mute'),
    path('chats/<uuid:pk>/wallpaper/', ChatWallpaperView.as_view(), name='chat-wallpaper'),
    path('chats/<uuid:pk>/translate/', ChatTranslateView.as_view(), name='chat-translate'),
    path('messages/<uuid:pk>/translate/', MessageTranslateView.as_view(), name='message-translate'),
    # Живой перевод (chat/live.py): субтитры звонков и вставленный текст.
    path('live/speech/', LiveSpeechView.as_view(), name='live-speech'),
    path('live/text/', LiveTextView.as_view(), name='live-text'),
    path('channels/<uuid:pk>/admins/', ChannelAdminsView.as_view(), name='channel-admins'),
    path('channels/<uuid:pk>/subscribers/', ChannelSubscribersView.as_view(), name='channel-subscribers'),
    path('channels/<uuid:pk>/posts/', ChannelPostsView.as_view(), name='channel-posts'),
    path('channels/<uuid:pk>/posts/check/', ChannelPostsCheckView.as_view(), name='channel-posts-check'),
    path('posts/<uuid:pk>/react/', PostReactView.as_view(), name='post-react'),
    # Опросы в постах Стены (chat/polls.py)
    path('posts/<uuid:pk>/poll/', PollVoteView.as_view(), name='post-poll'),
    path('posts/<uuid:pk>/poll/voters/', PollVotersView.as_view(), name='post-poll-voters'),
    path('posts/<uuid:pk>/comments/', PostCommentsView.as_view(), name='post-comments'),
    path('posts/<uuid:pk>/view/', PostViewMark.as_view(), name='post-view'),
    path('posts/comments/<uuid:pk>/', PostCommentDetailView.as_view(), name='post-comment-detail'),
    path('sounds/', NotificationSoundListView.as_view(), name='notification-sounds'),
    path('actions/', ActionsView.as_view(), name='chat-actions'),
    path('actions/<int:pk>/', ActionDetailView.as_view(), name='chat-action-detail'),
    path('sounds/mine/', MySoundPacksView.as_view(), name='sound-packs-mine'),
    path('sounds/pack/', SoundPackStudioView.as_view(), name='sound-pack-studio'),
    path('sounds/pack/<uuid:pk>/', SoundPackDetailView.as_view(), name='sound-pack-detail'),
    path('sounds/pack/<uuid:pk>/sounds/', SoundPackAddSoundsView.as_view(), name='sound-pack-add'),
    path('sounds/pack/<uuid:pk>/cover/', SoundPackCoverView.as_view(), name='sound-pack-cover'),
    path('sounds/pack/<uuid:pk>/subscribe/', SoundPackSubscribeView.as_view(), name='sound-pack-subscribe'),
    path('sounds/added/', AddedSoundPacksView.as_view(), name='sound-packs-added'),
    path('sounds/sound/<uuid:pk>/', SoundDetailView.as_view(), name='sound-detail'),
    path('media/sign/', MediaSignView.as_view(), name='media-sign'),
    path('sticker-packs/import/', StickerPackViewSet.as_view({'post': 'import_pack'}), name='sticker-pack-import'),
    # WYX Premium (chat/premium.py, оплата и вебхуки lava.top)
    path('premium/plans/', PremiumPlansView.as_view(), name='premium-plans'),
    path('premium/lookup/', PremiumLookupView.as_view(), name='premium-lookup'),
    path('premium/checkout/', PremiumCheckoutView.as_view(), name='premium-checkout'),
    path('premium/order/<uuid:pk>/', PremiumOrderStatusView.as_view(), name='premium-order-status'),
    path('premium/lava/webhook/', LavaWebhookView.as_view(), name='premium-lava-webhook'),
    path('premium/yookassa/webhook/', YooKassaWebhookView.as_view(), name='premium-yookassa-webhook'),
    # Почта @wyx.su (chat/wyx_mail.py: почтовый модуль + вебхук входящих писем Resend Inbound)
    path('mail/webhook/', ResendInboundWebhookView.as_view(), name='wyx-mail-webhook'),
    path('mail/check-address/', WyxMailCheckAddressView.as_view(), name='wyx-mail-check-address'),
    path('mail/setup/', WyxMailSetupView.as_view(), name='wyx-mail-setup'),
    path('mail/overview/', WyxMailOverviewView.as_view(), name='wyx-mail-overview'),
    path('mail/thread/', WyxMailThreadView.as_view(), name='wyx-mail-thread'),
    path('mail/send/', WyxMailSendView.as_view(), name='wyx-mail-send'),
    path('mail/actions/', WyxMailActionView.as_view(), name='wyx-mail-actions'),
    # Скрытый канал системных событий пользователя
    path('events/pending/', PendingUserEventsView.as_view(), name='user-events-pending'),
    path('events/<uuid:event_id>/ack/', AckUserEventView.as_view(), name='user-events-ack'),
    # Валюта PZD
    path('pzd/wallet/', PzdWalletView.as_view(), name='pzd-wallet'),
    path('pzd/packs/', PzdPacksView.as_view(), name='pzd-packs'),
    path('pzd/checkout/', PzdCheckoutView.as_view(), name='pzd-checkout'),
    path('pzd/order/<uuid:pk>/', PzdOrderStatusView.as_view(), name='pzd-order-status'),
    path('pzd/convert-vibe/', PzdConvertVibeView.as_view(), name='pzd-convert-vibe'),
    # Роутер ПОСЛЕ кастомных маршрутов
    path('', include(router.urls)),
]
