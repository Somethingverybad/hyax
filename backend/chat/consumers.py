import json
import logging
import uuid
from channels.generic.websocket import AsyncWebsocketConsumer
from channels.db import database_sync_to_async
from asgiref.sync import sync_to_async

# Присутствие (chat/presence.py) с Redis ходит по сети — из цикла событий
# зовём его в потоке, не блокируя остальные сокеты процесса. Поток не «тот же,
# что у базы»: иначе отметки встали бы в очередь за запросами к ней.
def _ps(fn):
    return sync_to_async(fn, thread_sensitive=False)
from django.contrib.auth.models import AnonymousUser
from django.db import transaction
from django.utils import timezone
from rest_framework_simplejwt.tokens import UntypedToken
from rest_framework_simplejwt.exceptions import InvalidToken, TokenError
from jwt import decode as jwt_decode
from .models import Chat, Profile, ChatParticipant, CallSession, CallParticipant
from django.contrib.auth import get_user_model

User = get_user_model()


logger = logging.getLogger(__name__)


@database_sync_to_async
def _bot_user_by_token(token):
    """Пользователь-бот по его ключу или None.

    Ключ бота — не JWT, обычная проверка его отклоняет (см. chat/bot_auth.py).
    Нужен обоим сокетам: без этого бот узнавал бы о сообщениях только опросом.
    """
    row = Profile.objects.select_related("user").filter(
        bot_token=(token or "").strip(), is_bot=True).first()
    return row.user if row else None


class ChatConsumer(AsyncWebsocketConsumer):
    async def connect(self):
        self.chat_id = self.scope['url_route']['kwargs']['chat_id']
        self.chat_group_name = f'chat_{self.chat_id}'
        self.user = _ws_user(self.scope)

        # Проверка аутентификации через JWT токен
        if isinstance(self.user, AnonymousUser):
            # Попытка аутентификации через JWT токен в query параметрах
            query_string = self.scope.get('query_string', b'').decode()
            token_key = None
            
            # Пытаемся получить токен из query параметров
            if 'token=' in query_string:
                token_key = query_string.split('token=')[-1].split('&')[0]
            elif 'access_token=' in query_string:
                token_key = query_string.split('access_token=')[-1].split('&')[0]
            
            if token_key:
                try:
                    # Валидация JWT токена
                    UntypedToken(token_key)
                    # Декодируем токен без проверки подписи (UntypedToken уже проверил)
                    decoded_data = jwt_decode(token_key, options={"verify_signature": False})
                    user_id = decoded_data.get('user_id')
                    if user_id:
                        self.user = await database_sync_to_async(User.objects.get)(id=user_id)
                except (InvalidToken, TokenError, User.DoesNotExist) as e:
                    # Токен бота — не JWT: боты ходят по своему ключу
                    # (см. chat/bot_auth.py). Без этого бот мог бы только
                    # опрашивать сервер и отвечал бы с задержкой.
                    bot_user = await _bot_user_by_token(token_key)
                    if bot_user:
                        self.user = bot_user
                    else:
                        print(f"❌ [WS] токен отклонён: {type(e).__name__}: {e}")
                        await self.close(code=4001)
                        return

        # Проверка аутентификации асинхронно
        is_authenticated = await self.check_user_authenticated(self.user)
        if not is_authenticated:
            await self.close()
            return

        # Проверка доступа к чату
        has_access = await self.check_chat_access(self.chat_id, self.user)
        if not has_access:
            await self.close()
            return

        # Присоединение к группе
        await self.channel_layer.group_add(
            self.chat_group_name,
            self.channel_name
        )

        # Чей это сокет — пригодится обработчикам событий чата.
        self.profile_id = await self.get_user_profile_id(self.user)
        await self.accept()

    async def disconnect(self, close_code):
        # Отключение от группы
        await self.channel_layer.group_discard(
            self.chat_group_name,
            self.channel_name
        )

    async def receive(self, text_data):
        try:
            text_data_json = json.loads(text_data)
            message_type = text_data_json.get('type')

            if message_type == 'ping':
                # Отправка pong для поддержания соединения
                await self.send(text_data=json.dumps({
                    'type': 'pong'
                }))
                return

            if message_type in {
                "call_invite",
                "call_accept",
                "call_reject",
                "call_end",
                "webrtc_offer",
                "webrtc_answer",
                "webrtc_ice_candidate",
            }:
                await self.handle_call_signal(message_type, text_data_json)
        except json.JSONDecodeError:
            pass

    async def handle_call_signal(self, signal_type, payload):
        profile_id = await self.get_user_profile_id(self.user)
        if not profile_id:
            return

        data = payload.get("data") or {}
        call_id = data.get("call_id")
        chat_id = data.get("chat_id") or self.chat_id
        target_user_id = data.get("to_user_id")

        if signal_type == "call_invite":
            call_type = data.get("call_type", "audio")
            session_payload = await self.create_or_get_call_session(
                chat_id=chat_id,
                initiator_id=profile_id,
                target_user_id=target_user_id,
                call_id=call_id,
                call_type=call_type,
            )
            if not session_payload:
                return
            data = {**data, **session_payload}
            target_user_id = data.get("to_user_id")

            # Получаем информацию о звонящем пользователе
            try:
                profile = await database_sync_to_async(Profile.objects.get)(id=profile_id)
                from_username = profile.username
                from_user_avatar = profile.avatar_url
                
                # Обновляем статус звонка - звонящий
                profile.call_status = "calling"
                await database_sync_to_async(profile.save)()
                
                print(f"📞 [call_invite] from_username={from_username}, from_user_avatar={from_user_avatar}")
            except Profile.DoesNotExist:
                from_username = "Неизвестный"
                from_user_avatar = None
                print(f"❌ [call_invite] Profile not found for id={profile_id}")

            if target_user_id:
                print(f"📤 Отправка уведомления о звонке пользователю {target_user_id}")
                print(f"   from_username={from_username}, from_user_avatar={from_user_avatar}")
                
                await self.channel_layer.group_send(
                    f"user_{target_user_id}",
                    {
                        "type": "notification",
                        "data": {
                            "type": "incoming_call",
                            "chat_id": str(chat_id),
                            "call_id": str(data["call_id"]),
                            "from_user_id": str(profile_id),
                            "from_username": from_username,
                            "from_user_avatar": from_user_avatar,
                            "call_type": data.get("call_type", "audio"),
                        },
                    },
                )

                # Пуш: у свёрнутого приложения WebSocket молчит — звоним через
                # APNs/FCM звуком «Звонок» (до 30 с — лимит Apple на звук пуша).
                try:
                    from .fcm import notify_profiles, notify_data
                    from .apns_voip import notify_voip
                    from .i18n import L
                    is_video = data.get("call_type", "audio") == "video"
                    callee = Profile.objects.filter(id=target_user_id)
                    call_payload = {
                        "type": "incoming_call",
                        "call_id": str(data["call_id"]),
                        "chat_id": str(chat_id),
                        "from_user_id": str(profile_id),
                        "from_username": from_username,
                        "from_user_avatar": from_user_avatar or "",
                        "call_type": data.get("call_type", "audio"),
                    }
                    # iOS: PushKit будит приложение и показывает CallKit даже на
                    # заблокированном экране. Обычный пуш — тем, у кого VoIP-токена
                    # нет (Android, старые сборки), иначе iPhone звонил бы дважды.
                    voip_sent = await database_sync_to_async(notify_voip)(callee, call_payload)
                    # Android: только данные — нативный сервис рисует полноэкранный
                    # вызов сам; ttl 30 с, чтобы звонок не «догнал» телефон позже.
                    await database_sync_to_async(notify_data)(callee, call_payload, platforms=["android"], ttl=30)
                    if not voip_sent:
                        await database_sync_to_async(notify_profiles)(
                            callee,
                            title=from_username,
                            body=L("Входящий видеозвонок" if is_video else "Входящий звонок"),
                            extra=call_payload,
                            sound="call",
                            platforms=["ios"],
                        )
                except Exception as e:
                    print(f"❌ [call_invite] push не отправлен: {e}")
        else:
            if not call_id:
                return
            is_participant = await self.is_call_participant(call_id, profile_id, chat_id)
            if not is_participant:
                return

            if signal_type == "call_accept":
                await self.update_call_status(call_id, "active", profile_id, mark_joined=True)
                # Обновляем статусы обоих пользователей
                await self.set_profile_call_status(profile_id, "in_call")
                # Найти другого участника и тоже установить in_call
                call_session = await database_sync_to_async(CallSession.objects.get)(id=call_id)
                initiator_id = call_session.initiator_id
                other_user_id = target_user_id if str(profile_id) == str(initiator_id) else initiator_id
                if other_user_id:
                    await self.set_profile_call_status(other_user_id, "in_call")
            elif signal_type == "call_reject":
                await self.update_call_status(call_id, "rejected", profile_id, close_call=True)
                # Сбрасываем статусы
                await self.set_profile_call_status(profile_id, "idle")
                call_session = await database_sync_to_async(CallSession.objects.get)(id=call_id)
                if call_session.initiator_id:
                    await self.set_profile_call_status(call_session.initiator_id, "idle")
            elif signal_type == "call_end":
                end_status = data.get("status") or "ended"
                if end_status not in {"ended", "missed", "failed"}:
                    end_status = "ended"
                await self.update_call_status(call_id, end_status, profile_id, close_call=True, mark_left=True)
                # Сбрасываем статусы обоих пользователей
                await self.set_profile_call_status(profile_id, "idle")
                call_session = await database_sync_to_async(CallSession.objects.get)(id=call_id)
                if call_session.initiator_id:
                    await self.set_profile_call_status(call_session.initiator_id, "idle")

        # Отбой/отклонение: тихим пушем убираем экран вызова у второй стороны —
        # её WebSocket в фоне может молчать, а CallKit иначе звонит до таймаута.
        if signal_type in ("call_reject", "call_end") and call_id:
            try:
                from .fcm import notify_data
                from .apns_voip import notify_voip
                _session = await database_sync_to_async(CallSession.objects.get)(id=call_id)
                _other = target_user_id if str(profile_id) == str(_session.initiator_id) else _session.initiator_id
                if _other:
                    _profiles = Profile.objects.filter(id=_other)
                    _cancel = {"type": "call_ended", "call_id": str(call_id)}
                    # VoIP-отмена нужна только тому, кому звонили: у него
                    # звонит система, и снять экран больше нечем. Звонящему
                    # такой пуш слать нельзя — приложение обязано ответить на
                    # каждый VoIP-пуш показом вызова, и у отменившего звонок
                    # выскакивал бы призрачный входящий.
                    _callee_is_other = str(profile_id) == str(_session.initiator_id)
                    if _callee_is_other:
                        await database_sync_to_async(notify_voip)(_profiles, _cancel)
                    await database_sync_to_async(notify_data)(_profiles, _cancel)
            except Exception as e:
                print(f"❌ [{signal_type}] тихий пуш не отправлен: {e}")

        # Отправляем call_signal в группу чата (для совместимости)
        await self.channel_layer.group_send(
            self.chat_group_name,
            {
                "type": "call_signal",
                "signal_type": signal_type,
                "data": {
                    **data,
                    "call_id": str(data.get("call_id")) if data.get("call_id") else None,
                    "chat_id": str(chat_id),
                    "from_user_id": str(profile_id),
                },
            },
        )
        
        # ТАКЖЕ отправляем в персональные каналы всех участников звонка
        if signal_type in ["call_accept", "call_reject", "call_end"]:
            # Эти сигналы нужны звонящему
            try:
                call_session = await database_sync_to_async(CallSession.objects.get)(id=data.get("call_id"))
                initiator_id = call_session.initiator_id
                
                # Отправляем инициатору если мы не инициатор
                if initiator_id and str(initiator_id) != str(profile_id):
                    print(f"📞 Отправка {signal_type} инициатору {initiator_id}")
                    await self.channel_layer.group_send(
                        f"user_{initiator_id}",
                        {
                            "type": "call_signal_notification",
                            "signal_type": signal_type,
                            "data": {
                                **data,
                                "call_id": str(data.get("call_id")),
                                "chat_id": str(chat_id),
                                "from_user_id": str(profile_id),
                            },
                        },
                    )
            except Exception as e:
                print(f"Ошибка отправки call_signal: {e}")
        
        # WebRTC сигналы отправляем целевому пользователю
        if target_user_id and signal_type in ["webrtc_offer", "webrtc_answer", "webrtc_ice_candidate"]:
            print(f"📞 Отправка {signal_type} пользователю {target_user_id}")
            await self.channel_layer.group_send(
                f"user_{target_user_id}",
                {
                    "type": "call_signal_notification",
                    "signal_type": signal_type,
                    "data": {
                        **data,
                        "call_id": str(data.get("call_id")) if data.get("call_id") else None,
                        "chat_id": str(chat_id),
                        "from_user_id": str(profile_id),
                    },
                },
            )

    # Получение сообщения из группы
    async def chat_message(self, event):
        # Преобразуем UUID в строки перед сериализацией
        def convert_uuid_to_str(obj):
            """Рекурсивно преобразует UUID в строки"""
            if isinstance(obj, uuid.UUID):
                return str(obj)
            elif isinstance(obj, dict):
                return {k: convert_uuid_to_str(v) for k, v in obj.items()}
            elif isinstance(obj, list):
                return [convert_uuid_to_str(item) for item in obj]
            elif isinstance(obj, tuple):
                return tuple(convert_uuid_to_str(item) for item in obj)
            else:
                return obj
        
        try:
            message = convert_uuid_to_str(event.get('message', {}))
            # Сообщение от заблокированного в сокет не отдаём: иначе оно
            # всплывало бы вживую, хотя из списка и sync уже отфильтровано.
            if await self.sender_blocked_by_me(message):
                return
            await self.send(text_data=json.dumps({
                'type': 'new_message',
                'message': message
            }))
        except Exception as e:
            print(f"Error sending chat message: {e}")
            # Если ошибка при отправке, просто пропускаем

    async def call_signal(self, event):
        try:
            await self.send(text_data=json.dumps({
                "type": "call_signal",
                "signal_type": event.get("signal_type"),
                "data": event.get("data", {}),
            }))
        except Exception as e:
            print(f"Error sending call signal: {e}")

    @database_sync_to_async
    def check_user_authenticated(self, user):
        """Проверка аутентификации пользователя"""
        return user.is_authenticated
    
    @database_sync_to_async
    def sender_blocked_by_me(self, message):
        """Заблокировал ли текущий пользователь автора этого сообщения."""
        from .models import Block
        sender = message.get('sender') if isinstance(message, dict) else None
        sender_id = sender.get('id') if isinstance(sender, dict) else sender
        if not sender_id:
            return False
        try:
            return Block.objects.filter(blocker__user=self.user, blocked_id=sender_id).exists()
        except Exception:
            return False

    @database_sync_to_async
    def check_chat_access(self, chat_id, user):
        """Проверка доступа пользователя к чату"""
        try:
            profile = user.profile
            chat = Chat.objects.get(id=chat_id)
            return ChatParticipant.objects.filter(chat=chat, user=profile).exists()
        except (Profile.DoesNotExist, Chat.DoesNotExist):
            return False

    @database_sync_to_async
    def get_user_profile_id(self, user):
        try:
            return str(user.profile.id)
        except Profile.DoesNotExist:
            return None

    @database_sync_to_async
    def create_or_get_call_session(self, chat_id, initiator_id, target_user_id, call_id=None, call_type="audio"):
        try:
            chat = Chat.objects.get(id=chat_id)
            initiator = Profile.objects.get(id=initiator_id)
        except (Chat.DoesNotExist, Profile.DoesNotExist):
            return None

        if call_type not in {"audio", "video"}:
            call_type = "audio"

        if target_user_id:
            try:
                target = Profile.objects.get(id=target_user_id)
            except Profile.DoesNotExist:
                return None
        else:
            target = ChatParticipant.objects.filter(chat=chat).exclude(user=initiator).values_list("user", flat=True).first()
            if not target:
                return None
            target = Profile.objects.get(id=target)

        initiator_in_chat = ChatParticipant.objects.filter(chat=chat, user=initiator).exists()
        target_in_chat = ChatParticipant.objects.filter(chat=chat, user=target).exists()
        if not initiator_in_chat or not target_in_chat:
            return None
        if chat.pending_for_id:
            return None  # запрос на переписку не принят — звонить нельзя

        if call_id:
            try:
                call_session = CallSession.objects.get(id=call_id, chat=chat)
            except CallSession.DoesNotExist:
                try:
                    parsed_call_id = uuid.UUID(str(call_id))
                except (ValueError, TypeError):
                    return None

                call_session = CallSession.objects.create(
                    id=parsed_call_id,
                    chat=chat,
                    initiator=initiator,
                    call_type=call_type,
                    status="ringing",
                )
                CallParticipant.objects.get_or_create(call=call_session, user=initiator)
                CallParticipant.objects.get_or_create(call=call_session, user=target)
        else:
            call_session = CallSession.objects.create(
                chat=chat,
                initiator=initiator,
                call_type=call_type,
                status="ringing",
            )
            CallParticipant.objects.get_or_create(call=call_session, user=initiator)
            CallParticipant.objects.get_or_create(call=call_session, user=target)

        return {
            "call_id": str(call_session.id),
            "chat_id": str(chat.id),
            "to_user_id": str(target.id),
            "call_type": call_session.call_type,
        }

    @database_sync_to_async
    def is_call_participant(self, call_id, profile_id, chat_id):
        return CallParticipant.objects.filter(
            call_id=call_id,
            user_id=profile_id,
            call__chat_id=chat_id,
        ).exists()

    @database_sync_to_async
    def update_call_status(self, call_id, status, user_id, close_call=False, mark_joined=False, mark_left=False, expected_statuses=None):
        with transaction.atomic():
            qs = CallSession.objects.select_for_update() if expected_statuses else CallSession.objects
            call_session = qs.filter(id=call_id).first()
            if not call_session:
                return False
            if expected_statuses and call_session.status not in expected_statuses:
                return False

            if mark_joined:
                participant, _ = CallParticipant.objects.get_or_create(call=call_session, user_id=user_id)
                if participant.joined_at is None:
                    participant.joined_at = timezone.now()
                    participant.save(update_fields=["joined_at"])

            if mark_left:
                participant = CallParticipant.objects.filter(call=call_session, user_id=user_id).first()
                if participant and participant.left_at is None:
                    participant.left_at = timezone.now()
                    participant.save(update_fields=["left_at"])

            if status:
                call_session.status = status
            if close_call:
                call_session.ended_at = timezone.now()
                call_session.ended_by_id = user_id
            if status == "active" and call_session.started_at is None:
                call_session.started_at = timezone.now()
            call_session.save(update_fields=["status", "ended_at", "ended_by", "started_at"])
            return True


def _ws_user(scope):
    """Кто подключается: с токеном в адресе — только по токену. Сессия Django
    (cookie /admin/ на том же домене) иначе брала верх: в браузере, где входили
    в админку, сокет считал человека тем админом, id не совпадал с адресом, и
    соединение молча отклонялось — звонки и уведомления не доходили."""
    if b'token=' in scope.get('query_string', b''):
        return AnonymousUser()
    return scope.get('user', AnonymousUser())


# Сигнал трансляции в OBS — описание соединения или кандидат: килобайты.
OBS_MAX_MESSAGE = 64 * 1024


class UserConsumer(AsyncWebsocketConsumer):
    """Consumer для отправки уведомлений конкретному пользователю"""
    async def connect(self):
        try:
            self.user_id = self.scope['url_route']['kwargs']['user_id']
            self.user_group_name = f'user_{self.user_id}'
            self.user = _ws_user(self.scope)

            # Проверка аутентификации через JWT токен
            if isinstance(self.user, AnonymousUser):
                query_string = self.scope.get('query_string', b'').decode()
                token_key = None

                if 'token=' in query_string:
                    token_key = query_string.split('token=')[-1].split('&')[0]
                elif 'access_token=' in query_string:
                    token_key = query_string.split('access_token=')[-1].split('&')[0]

                if token_key:
                    try:
                        UntypedToken(token_key)
                        decoded_data = jwt_decode(token_key, options={"verify_signature": False})
                        user_id = decoded_data.get('user_id')
                        if user_id:
                            self.user = await database_sync_to_async(User.objects.get)(id=user_id)
                    except (InvalidToken, TokenError, User.DoesNotExist) as e:
                        # Токен бота — не JWT (см. chat/bot_auth.py). Боту нужен
                        # именно этот сокет: иначе он узнавал бы о сообщениях
                        # только опросом и отвечал с задержкой.
                        bot_user = await _bot_user_by_token(token_key)
                        if bot_user:
                            self.user = bot_user
                        else:
                            print(f"❌ [WS user] токен отклонён: {type(e).__name__}: {e}")
                            await self.close(code=4001)
                            return

            # Проверка аутентификации асинхронно
            is_authenticated = await self.check_user_authenticated(self.user)
            if not is_authenticated:
                await self.close()
                return

            # Проверка, что user_id из токена совпадает с user_id из URL
            profile = await self.get_user_profile(self.user)
            if not profile:
                await self.close()
                return

            profile_id_str = await self.get_profile_id_string(profile)
            if profile_id_str != self.user_id:
                await self.close()
                return

            # Присоединение к группе
            await self.channel_layer.group_add(
                self.user_group_name,
                self.channel_name
            )

            from .presence import add_connection, conn_open, touch_last_seen
            await _ps(add_connection)(profile.id)
            await database_sync_to_async(touch_last_seen)(profile.id)
            await self.accept()
            if await _ps(conn_open)(self.channel_name, profile.id):
                await self.broadcast_presence(profile)
            print(f"✅ [UserConsumer] Подключен user_id={self.user_id}")
        except Exception as e:
            print(f"❌ [UserConsumer] Ошибка connect: {e}")
            import traceback
            traceback.print_exc()
            raise

    async def disconnect(self, close_code):
        try:
            profile = await self.get_user_profile(self.user)
            if profile:
                from .presence import clear as clear_viewing, drop_connection
                # Только отметка этого устройства: другие его устройства могут смотреть дальше.
                await _ps(clear_viewing)(profile.id, getattr(self, "device_id", None))
                await _ps(drop_connection)(profile.id)
                from .presence import touch_last_seen
                await database_sync_to_async(touch_last_seen)(profile.id)
                from .presence import conn_close
                if await _ps(conn_close)(self.channel_name, profile.id):
                    await self.broadcast_presence(profile)
        except Exception:
            pass
        await self.channel_layer.group_discard(
            self.user_group_name,
            self.channel_name
        )

    async def receive(self, text_data):
        try:
            text_data_json = json.loads(text_data)
            message_type = text_data_json.get('type')

            if message_type == 'ping':
                await self.send(text_data=json.dumps({
                    'type': 'pong'
                }))
                profile = await self.get_user_profile(self.user)
                if profile:
                    from .presence import conn_ping, touch_last_seen
                    await database_sync_to_async(touch_last_seen)(profile.id)
                    if await _ps(conn_ping)(self.channel_name, profile.id):
                        await self.broadcast_presence(profile)
                return

            # Приложение на экране или свёрнуто — от этого зависит «в сети»
            # у собеседников (см. chat/presence.py).
            if message_type == 'active':
                profile = await self.get_user_profile(self.user)
                if profile:
                    from .presence import conn_active, clear as clear_viewing
                    active = bool(text_data_json.get('active'))
                    # Свернули — чат больше не «открыт», даже если отдельное
                    # «viewing: null» не дошло: пуши нужны сразу.
                    if not active:
                        dev = text_data_json.get('device') or getattr(self, "device_id", None)
                        await _ps(clear_viewing)(profile.id, dev)
                    if await _ps(conn_active)(self.channel_name, profile.id, active):
                        await self.broadcast_presence(profile)
                return
            
            # Какой чат открыт: по этому признаку сервер не шлёт пуш тому,
            # кто и так смотрит переписку (см. chat/presence.py).
            if message_type == 'viewing':
                profile = await self.get_user_profile(self.user)
                if profile:
                    from .presence import set_viewing
                    chat = text_data_json.get('chat')
                    dev = text_data_json.get('device') or None
                    if dev:
                        self.device_id = str(dev)[:255]
                    await _ps(set_viewing)(profile.id, chat, text_data_json.get('ttl'), dev)
                    logger.info("presence: %s смотрит %s", str(profile.id)[:8], str(chat)[:8] if chat else "—")
                return

            # Трансляция звонка в OBS: сигналы WebRTC от моего приложения —
            # моим же страницам OBS (chat/obs.py). Чужим не уйдёт: группа по
            # моему id, а id в сокете проверен токеном.
            if message_type == 'obs_signal':
                data = text_data_json.get('data')
                if isinstance(data, dict) and len(text_data) <= OBS_MAX_MESSAGE:
                    await self.channel_layer.group_send(f"obs_{self.user_id}", {"type": "obs.forward", "data": data})
                return

            # Р.Ё.В: «держу палец» / «отпустил». В историю не пишем — это
            # живой сигнал, который имеет смысл только пока собеседник в сети.
            if message_type == 'rov':
                await self.handle_rov(text_data_json)
                return

            # «Печатает», «записывает голосовое», «снимает треугольник» —
            # живой сигнал собеседникам (src/lib/chatActivity.ts), в историю не пишем.
            if message_type == 'activity':
                await self.handle_activity(text_data_json)
                return

            # Обработка звонков через персональный канал
            if message_type in {
                "call_invite",
                "call_accept",
                "call_reject",
                "call_end",
                "call_add",
                "webrtc_offer",
                "webrtc_answer",
                "webrtc_ice_candidate",
                # Камеру включили/выключили (видеозвонок): только переслать собеседнику.
                "webrtc_media",
            }:
                print(f"📞 [UserConsumer] Получен {message_type}")
                await self.handle_call_signal(message_type, text_data_json)
        except json.JSONDecodeError:
            pass

    # ── Р.Ё.В (режим ёбнутой вибрации) ───────────────────────────────────────
    # Клиент шлёт {type:'rov', chat:<id>, on:true} пока держит палец и
    # {on:false} при отпускании. Каким будет отклик — одиночный тычок или
    # сплошной гул — решает приёмник по длительности удержания (см.
    # sux-chat-app/src/lib/rov.ts); поле rate осталось от прежней версии,
    # его просто передаём дальше, старые клиенты его ещё шлют.
    #
    # ROV_MAX_RATE — не про частоту вибрации, а защита сокета от флуда:
    # обычный клиент шлёт несколько сообщений в секунду (изменения + повтор
    # «держу»), всё сверх этого — уже не жест.
    ROV_MAX_SECONDS = 300    # 5 минут непрерывного удержания
    ROV_MAX_RATE = 30        # сообщений в секунду от одного отправителя

    async def handle_rov(self, payload):
        import time
        now = time.monotonic()
        # Частота: простое окно в одну секунду.
        window = getattr(self, '_rov_window', (0.0, 0))
        if now - window[0] >= 1.0:
            window = (now, 0)
        window = (window[0], window[1] + 1)
        self._rov_window = window
        if window[1] > self.ROV_MAX_RATE:
            return

        chat_id = payload.get('chat')
        on = bool(payload.get('on'))
        if not chat_id:
            return
        try:
            rate = min(1.0, max(0.0, float(payload.get('rate', 0.5))))
        except (TypeError, ValueError):
            rate = 0.5

        # Потолок длительности: помним начало серии и на пятой минуте
        # принудительно «отпускаем».
        started = getattr(self, '_rov_started', None)
        if on:
            if started is None:
                self._rov_started = now
            elif now - started > self.ROV_MAX_SECONDS:
                on = False
                self._rov_started = None
        else:
            self._rov_started = None

        profile = await self.get_user_profile(self.user)
        if not profile:
            return
        targets = await self.rov_targets(chat_id, profile)
        if not targets:
            return
        me_id, me_name = await self.profile_brief(profile)
        # Кого нет на связи — вибрацию живьём не получит: шлём один пуш на
        # серию удержания, чтобы телефон дёрнулся хотя бы раз. Непрерывной
        # вибрации в фоне не бывает: iOS усыпляет приложение.
        if on and started is None:
            await self.push_rov(targets, me_name, me_id)
        for target_id in targets:
            await self.channel_layer.group_send(
                f'user_{target_id}',
                {
                    'type': 'notification',
                    'data': {
                        'type': 'rov',
                        'chat_id': str(chat_id),
                        'from_id': me_id,
                        'from_username': me_name,
                        'on': on,
                        'rate': rate,
                    },
                },
            )

    # ── «Печатает…» ──────────────────────────────────────────────────────────
    # Клиент шлёт {type:'activity', chat:<id>, kind:'typing'|'voice'|'video'}
    # раз в несколько секунд, пока печатает или пишет, и kind:'stop', когда
    # перестал. Приёмник сам гасит подпись, если повторов нет (обрыв связи).
    ACTIVITY_KINDS = ("typing", "voice", "video", "stop")
    ACTIVITY_MAX_RATE = 4        # сообщений в секунду — защита от флуда
    ACTIVITY_MAX_PEOPLE = 50     # больше — это уже не разговор, а толпа
    ACTIVITY_CACHE_SECONDS = 60  # кому слать — не спрашиваем базу на каждый сигнал

    async def handle_activity(self, payload):
        import time
        kind = payload.get('kind')
        chat_id = str(payload.get('chat') or '')
        if kind not in self.ACTIVITY_KINDS or not chat_id:
            return
        now = time.monotonic()
        window = getattr(self, '_act_window', (0.0, 0))
        if now - window[0] >= 1.0:
            window = (now, 0)
        window = (window[0], window[1] + 1)
        self._act_window = window
        if window[1] > self.ACTIVITY_MAX_RATE:
            return
        cache = getattr(self, '_act_targets', None)
        if cache is None:
            cache = self._act_targets = {}
        hit = cache.get(chat_id)
        if hit and hit[0] > now:
            me_id, me_name, targets = hit[1]
        else:
            profile = await self.get_user_profile(self.user)
            if not profile:
                return
            me_id, me_name, targets = await self.activity_targets(chat_id, profile)
            cache[chat_id] = (now + self.ACTIVITY_CACHE_SECONDS, (me_id, me_name, targets))
        data = {'type': 'activity', 'chat_id': chat_id, 'user_id': me_id, 'username': me_name, 'kind': kind}
        for target_id in targets:
            await self.channel_layer.group_send(f'user_{target_id}', {'type': 'notification', 'data': data})

    @database_sync_to_async
    def activity_targets(self, chat_id, profile):
        return activity_targets_for(chat_id, profile, self.ACTIVITY_MAX_PEOPLE)

    async def broadcast_presence(self, profile):
        """Собеседникам по личным чатам — «в сети» / «не в сети»."""
        from .presence import presence_events
        try:
            events = await database_sync_to_async(presence_events)(profile)
            for group, event in events:
                await self.channel_layer.group_send(group, event)
        except Exception:
            logger.exception("presence: рассылка статуса не удалась")

    @database_sync_to_async
    def push_rov(self, targets, from_name, from_id):
        from .presence import is_online, rov_push_allowed
        from .models import Profile
        offline = [t for t in targets
                   if not is_online(t) and rov_push_allowed(from_id, t)]
        if not offline:
            logger.info("rov: пуш не нужен — все в приложении либо уже получили")
            return
        logger.info("rov: шлю пуш %d из %d (их нет в приложении)", len(offline), len(targets))
        from .fcm import notify_profiles
        from .i18n import L
        notify_profiles(
            Profile.objects.filter(id__in=offline),
            title=from_name,
            body=L("Ревёт 📳"),
            extra={"kind": "rov"},
        )

    @database_sync_to_async
    def rov_targets(self, chat_id, profile):
        """Кому ревём: собеседники по этому чату, у кого Р.Ё.В не выключен.
        Каналы исключаем — там подписчиков может быть сколько угодно."""
        from .models import Chat, ChatParticipant
        chat = Chat.objects.filter(id=chat_id).only('id', 'kind').first()
        if not chat or getattr(chat, 'kind', '') == 'channel':
            return []
        if not ChatParticipant.objects.filter(chat=chat, user=profile).exists():
            return []
        return [
            str(p.user_id) for p in ChatParticipant.objects
            .filter(chat=chat, user__rov_enabled=True)
            .exclude(user=profile).only('user_id')
        ]

    @database_sync_to_async
    def profile_brief(self, profile):
        return str(profile.id), profile.username

    async def handle_call_signal(self, signal_type, payload):
        """Обработка звонков через персональный канал"""
        profile_id = await self.get_user_profile_id(self.user)
        if not profile_id:
            print("❌ [UserConsumer] Профиль не найден")
            return

        data = payload.get("data") or {}
        call_id = data.get("call_id")
        chat_id = data.get("chat_id")
        target_user_id = data.get("to_user_id")

        print(f"📞 [UserConsumer.handle_call_signal] {signal_type}")
        print(f"   profile_id={profile_id}, chat_id={chat_id}, target_user_id={target_user_id}")

        # Групповой звонок идёт своей веткой: участников больше двух, связь
        # mesh — каждый соединяется с каждым напрямую, а сервер лишь сводит
        # их и рассылает состав. Логика 1:1 с её единственным «собеседником»
        # тут неприменима.
        # Добор участников в идущий звонок: любой участник зовёт ещё людей,
        # после этого звонок живёт по правилам группового (mesh), даже если
        # чат личный.
        if signal_type == "call_add":
            await self.handle_call_add(data, profile_id, chat_id, call_id)
            return

        if chat_id and (await self.is_group_chat(chat_id) or await self.is_mesh_call(call_id)):
            await self.handle_group_call(signal_type, data, profile_id, chat_id, call_id, target_user_id)
            return

        if signal_type == "call_invite":
            call_type = data.get("call_type", "audio")
            session_payload = await self.create_or_get_call_session(
                chat_id=chat_id,
                initiator_id=profile_id,
                target_user_id=target_user_id,
                call_id=call_id,
                call_type=call_type,
            )
            if not session_payload:
                print("❌ [UserConsumer] Не удалось создать сессию звонка")
                return
            data = {**data, **session_payload}
            target_user_id = data.get("to_user_id")

            # Получаем информацию о звонящем пользователе
            try:
                profile = await database_sync_to_async(Profile.objects.get)(id=profile_id)
                from_username = profile.username
                from_user_avatar = profile.avatar_url
                
                # Обновляем статус звонка - звонящий
                profile.call_status = "calling"
                await database_sync_to_async(profile.save)()
                
                print(f"📞 [call_invite] from_username={from_username}, from_user_avatar={from_user_avatar}")
            except Profile.DoesNotExist:
                from_username = "Неизвестный"
                from_user_avatar = None
                print(f"❌ [call_invite] Profile not found for id={profile_id}")

            if target_user_id:
                print(f"📤 Отправка уведомления о звонке пользователю {target_user_id}")
                print(f"   from_username={from_username}, from_user_avatar={from_user_avatar}")
                
                await self.channel_layer.group_send(
                    f"user_{target_user_id}",
                    {
                        "type": "notification",
                        "data": {
                            "type": "incoming_call",
                            "chat_id": str(chat_id),
                            "call_id": str(data["call_id"]),
                            "from_user_id": str(profile_id),
                            "from_username": from_username,
                            "from_user_avatar": from_user_avatar,
                            "call_type": data.get("call_type", "audio"),
                        },
                    },
                )

                # Пуш: у свёрнутого приложения WebSocket молчит — звоним через
                # APNs/FCM звуком «Звонок» (до 30 с — лимит Apple на звук пуша).
                try:
                    from .fcm import notify_profiles, notify_data
                    from .apns_voip import notify_voip
                    from .i18n import L
                    is_video = data.get("call_type", "audio") == "video"
                    callee = Profile.objects.filter(id=target_user_id)
                    call_payload = {
                        "type": "incoming_call",
                        "call_id": str(data["call_id"]),
                        "chat_id": str(chat_id),
                        "from_user_id": str(profile_id),
                        "from_username": from_username,
                        "from_user_avatar": from_user_avatar or "",
                        "call_type": data.get("call_type", "audio"),
                    }
                    # iOS: PushKit будит приложение и показывает CallKit даже на
                    # заблокированном экране. Обычный пуш — тем, у кого VoIP-токена
                    # нет (Android, старые сборки), иначе iPhone звонил бы дважды.
                    voip_sent = await database_sync_to_async(notify_voip)(callee, call_payload)
                    # Android: только данные — нативный сервис рисует полноэкранный
                    # вызов сам; ttl 30 с, чтобы звонок не «догнал» телефон позже.
                    await database_sync_to_async(notify_data)(callee, call_payload, platforms=["android"], ttl=30)
                    if not voip_sent:
                        await database_sync_to_async(notify_profiles)(
                            callee,
                            title=from_username,
                            body=L("Входящий видеозвонок" if is_video else "Входящий звонок"),
                            extra=call_payload,
                            sound="call",
                            platforms=["ios"],
                        )
                except Exception as e:
                    print(f"❌ [call_invite] push не отправлен: {e}")
        else:
            # Другие сигналы - call_accept, call_reject, webrtc_*
            if not call_id:
                return
            is_participant = await self.is_call_participant(call_id, profile_id, chat_id)
            if not is_participant:
                print(f"❌ [UserConsumer] Пользователь {profile_id} не участник звонка {call_id}")
                return

            if signal_type == "call_accept":
                if not await self.update_call_status(
                    call_id,
                    "active",
                    profile_id,
                    mark_joined=True,
                    expected_statuses=("ringing", "active"),
                ):
                    print(f"⚠️ [call_accept] игнорируем: звонок {call_id} уже завершён")
                    return
                await self.set_profile_call_status(profile_id, "in_call")
                call_session = await database_sync_to_async(CallSession.objects.get)(id=call_id)
                initiator_id = call_session.initiator_id
                other_user_id = target_user_id if str(profile_id) == str(initiator_id) else initiator_id
                if other_user_id:
                    await self.set_profile_call_status(other_user_id, "in_call")
            elif signal_type == "call_reject":
                # Принятый на другом устройстве (или уже завершённый) звонок
                # нельзя сбросить поздним call_reject со второго устройства.
                if not await self.update_call_status(
                    call_id,
                    "rejected",
                    profile_id,
                    close_call=True,
                    expected_statuses=("ringing",),
                ):
                    print(f"⚠️ [call_reject] игнорируем: звонок {call_id} уже не в ringing")
                    return
                await self.set_profile_call_status(profile_id, "idle")
                call_session = await database_sync_to_async(CallSession.objects.get)(id=call_id)
                if call_session.initiator_id:
                    await self.set_profile_call_status(call_session.initiator_id, "idle")
            elif signal_type == "call_end":
                end_status = data.get("status") or "ended"
                if end_status not in {"ended", "missed", "failed"}:
                    end_status = "ended"
                await self.update_call_status(call_id, end_status, profile_id, close_call=True, mark_left=True)
                await self.set_profile_call_status(profile_id, "idle")
                call_session = await database_sync_to_async(CallSession.objects.get)(id=call_id)
                if call_session.initiator_id:
                    await self.set_profile_call_status(call_session.initiator_id, "idle")

        # Ответили или отклонили — другие устройства этого человека замолкают.
        if signal_type in ("call_accept", "call_reject") and call_id:
            await self.notify_handled_elsewhere(call_id, profile_id, (data.get("device_id") or "").strip()[:64] or None,
                                                "accepted" if signal_type == "call_accept" else "rejected")

        # Отбой/отклонение: тихим пушем убираем экран вызова у второй стороны —
        # её WebSocket в фоне может молчать, а CallKit иначе звонит до таймаута.
        if signal_type in ("call_reject", "call_end") and call_id:
            try:
                from .fcm import notify_data
                from .apns_voip import notify_voip
                _session = await database_sync_to_async(CallSession.objects.get)(id=call_id)
                _other = target_user_id if str(profile_id) == str(_session.initiator_id) else _session.initiator_id
                if _other:
                    _profiles = Profile.objects.filter(id=_other)
                    _cancel = {"type": "call_ended", "call_id": str(call_id)}
                    # VoIP-отмена нужна только тому, кому звонили: у него
                    # звонит система, и снять экран больше нечем. Звонящему
                    # такой пуш слать нельзя — приложение обязано ответить на
                    # каждый VoIP-пуш показом вызова, и у отменившего звонок
                    # выскакивал бы призрачный входящий.
                    _callee_is_other = str(profile_id) == str(_session.initiator_id)
                    if _callee_is_other:
                        await database_sync_to_async(notify_voip)(_profiles, _cancel)
                    await database_sync_to_async(notify_data)(_profiles, _cancel)
            except Exception as e:
                print(f"❌ [{signal_type}] тихий пуш не отправлен: {e}")

        # Отправляем сигналы в персональные каналы участников
        if signal_type in ["call_accept", "call_reject", "call_end"]:
            try:
                call_session = await database_sync_to_async(CallSession.objects.get)(id=call_id)
                initiator_id = str(call_session.initiator_id) if call_session.initiator_id else None
                
                print(f"📞 Проверка отправки {signal_type}: initiator_id={initiator_id}, profile_id={profile_id}")
                
                # Всем остальным участникам сессии: раньше уходило только
                # инициатору, и отбой звонящего собеседник узнавал лишь из пуша.
                others = await self.call_participant_ids(call_id, exclude=profile_id)
                if initiator_id and initiator_id != str(profile_id) and initiator_id not in others:
                    others.append(initiator_id)
                for uid in others:
                    print(f"📞 Отправка {signal_type} участнику {uid}")
                    await self.channel_layer.group_send(
                        f"user_{uid}",
                        {
                            "type": "call_signal_notification",
                            "signal_type": signal_type,
                            "data": {
                                **data,
                                "call_id": str(call_id),
                                "chat_id": str(chat_id),
                                "from_user_id": str(profile_id),
                            },
                        },
                    )
            except Exception as e:
                print(f"Ошибка отправки call_signal: {e}")
        
        if target_user_id and signal_type in ["webrtc_offer", "webrtc_answer", "webrtc_ice_candidate", "webrtc_media"]:
            print(f"📞 Отправка {signal_type} пользователю {target_user_id}")
            await self.channel_layer.group_send(
                f"user_{target_user_id}",
                {
                    "type": "call_signal_notification",
                    "signal_type": signal_type,
                    "data": {
                        **data,
                        "call_id": str(call_id),
                        "chat_id": str(chat_id),
                        "from_user_id": str(profile_id),
                    },
                },
            )

    # Получение уведомления из группы
    # ==================== Групповые звонки ====================

    async def notify_handled_elsewhere(self, call_id, profile_id, device_id, status):
        """Ответили или отклонили на одном устройстве — остальные устройства
        этого же человека перестают звонить: открытым подключениям — сигнал
        по сокету (кроме этого соединения), телефонам — тихий пуш отбоя,
        кроме ответившего устройства. Без device_id (старый клиент) пуш не
        шлём: он снял бы и сам разговор на ответившем телефоне."""
        await self.channel_layer.group_send(f"user_{profile_id}", {
            "type": "call_signal_notification",
            "signal_type": "call_handled_elsewhere",
            "origin": self.channel_name,
            "data": {"call_id": str(call_id), "status": status, "from_user_id": str(profile_id)},
        })
        if not device_id:
            return
        try:
            from .fcm import notify_data
            from .apns_voip import notify_voip
            me = Profile.objects.filter(id=profile_id)
            cancel = {"type": "call_ended", "call_id": str(call_id)}
            await database_sync_to_async(notify_voip)(me, cancel, exclude_device=device_id)
            await database_sync_to_async(notify_data)(me, cancel, exclude_device=device_id)
        except Exception as e:
            print(f"❌ [handled_elsewhere] отбой на другие устройства не разослан: {e}")

    async def handle_group_call(self, signal_type, data, profile_id, chat_id, call_id, target_user_id):
        """Mesh-звонок: сервер держит состав участников и рассылает его,
        медиа идёт между устройствами напрямую."""
        if signal_type in ("webrtc_offer", "webrtc_answer", "webrtc_ice_candidate", "webrtc_media"):
            if not target_user_id:
                return
            await self.channel_layer.group_send(
                f"user_{target_user_id}",
                {
                    "type": "call_signal_notification",
                    "signal_type": signal_type,
                    "data": {**data, "call_id": str(call_id), "chat_id": str(chat_id),
                             "from_user_id": str(profile_id)},
                },
            )
            return

        if signal_type == "call_invite":
            invite = await self.group_invite(chat_id, profile_id, call_id, data.get("call_type", "audio"))
            if not invite:
                print("❌ [group] не удалось создать групповой звонок")
                return
            payload = {
                "type": "incoming_call",
                "call_id": str(call_id),
                "chat_id": str(chat_id),
                "from_user_id": str(profile_id),
                "from_username": invite["from_username"],
                "from_user_avatar": invite["from_user_avatar"] or "",
                "call_type": data.get("call_type", "audio"),
                "group": "1",
                "chat_name": invite["chat_name"],
            }
            for uid in invite["invitees"]:
                await self.channel_layer.group_send(
                    f"user_{uid}", {"type": "notification", "data": payload}
                )
            await self.push_call_invite(invite["invitees"], payload, invite["chat_name"], invite["default_name"])
            # Инициатор — первый в составе; остальные добавятся, когда ответят.
            await self.broadcast_peers(call_id, chat_id)
            return

        if signal_type == "call_accept":
            await self.group_join(call_id, profile_id)
            await self.broadcast_peers(call_id, chat_id)
            await self.notify_handled_elsewhere(call_id, profile_id, (data.get("device_id") or "").strip()[:64] or None, "accepted")
            return

        if signal_type in ("call_reject", "call_end"):
            if signal_type == "call_reject":
                await self.notify_handled_elsewhere(call_id, profile_id, (data.get("device_id") or "").strip()[:64] or None, "rejected")
            remaining = await self.group_leave(call_id, profile_id)
            # Ушедшему больше ничего не шлём, остальным — обновлённый состав.
            await self.broadcast_peers(call_id, chat_id, exclude=profile_id)
            if not remaining:
                try:
                    from .fcm import notify_data
                    from .apns_voip import notify_voip
                    invitees = await self.call_participant_ids(call_id, exclude=profile_id)
                    profiles = Profile.objects.filter(id__in=invitees)
                    cancel = {"type": "call_ended", "call_id": str(call_id)}
                    # В группе VoIP-пуш получали все приглашённые — им же
                    # уходит и отмена, чтобы снять системный экран.
                    await database_sync_to_async(notify_voip)(profiles, cancel)
                    await database_sync_to_async(notify_data)(profiles, cancel)
                except Exception as e:
                    print(f"❌ [group] отбой не разослан: {e}")
            return

    async def handle_call_add(self, data, profile_id, chat_id, call_id):
        """call_add {call_id, user_ids}: позвать ещё людей в идущий звонок.
        Приглашённым — обычный incoming_call с пометкой group, всем в звонке —
        обновлённый состав (call_peers)."""
        ids = [str(i) for i in (data.get("user_ids") or []) if i][:10]
        if not call_id or not ids:
            return
        info = await self.call_add_participants(call_id, profile_id, ids)
        if not info:
            print("❌ [call_add] нельзя добавить участников")
            return
        payload = {
            "type": "incoming_call",
            "call_id": str(call_id),
            "chat_id": info["chat_id"],
            "from_user_id": str(profile_id),
            "from_username": info["from_username"],
            "from_user_avatar": info["from_user_avatar"] or "",
            "call_type": info["call_type"],
            "group": "1",
            "chat_name": info["chat_name"],
        }
        for uid in info["invited"]:
            await self.channel_layer.group_send(f"user_{uid}", {"type": "notification", "data": payload})
        if info["invited"]:
            await self.push_call_invite(info["invited"], payload, info["chat_name"], info["default_name"])
        await self.broadcast_peers(call_id, info["chat_id"])

    @database_sync_to_async
    def call_add_participants(self, call_id, sender_id, ids):
        try:
            session = CallSession.objects.select_related("chat", "initiator").get(id=call_id)
            sender = Profile.objects.get(id=sender_id)
        except (CallSession.DoesNotExist, Profile.DoesNotExist, ValueError):
            return None
        if session.status not in ("ringing", "active"):
            return None
        is_member = str(session.initiator_id) == str(sender_id) or \
            CallParticipant.objects.filter(call=session, user_id=sender_id, left_at__isnull=True).exists()
        if not is_member:
            return None
        # В личном звонке инициатор не отмечен как joined — для mesh он
        # должен быть в составе.
        if session.status == "active":
            CallParticipant.objects.filter(call=session, joined_at__isnull=True, left_at__isnull=True,
                                           user_id__in=[session.initiator_id, sender_id]).update(joined_at=timezone.now())
        invited = []
        for uid in ids:
            if str(uid) in (str(sender_id), str(session.initiator_id)):
                continue
            if not Profile.objects.filter(id=uid, is_bot=False).exists():
                continue
            row = CallParticipant.objects.filter(call=session, user_id=uid).first()
            if row and row.joined_at and row.left_at is None:
                continue  # уже в звонке
            if row:
                row.joined_at = None
                row.left_at = None
                row.save(update_fields=["joined_at", "left_at"])
            else:
                CallParticipant.objects.create(call=session, user_id=uid)
            invited.append(str(uid))
        chat = session.chat
        # Своё имя чата — как есть; подпись по умолчанию в пуше переводится
        # на язык приглашённого (default_name — её русский ключ).
        default_name = ("" if chat.name else "Группа") if chat.is_group else "Групповой звонок"
        chat_name = (chat.name if chat.is_group else "") or default_name
        return {
            "invited": invited, "chat_id": str(chat.id), "chat_name": chat_name, "default_name": default_name,
            "from_username": sender.username, "from_user_avatar": sender.avatar_url,
            "call_type": session.call_type,
        }

    @database_sync_to_async
    def is_mesh_call(self, call_id):
        """Звонок с добором участников: в сессии больше двух человек."""
        if not call_id:
            return False
        try:
            return CallParticipant.objects.filter(call_id=call_id).count() > 2
        except Exception:
            return False

    @database_sync_to_async
    def call_participant_ids(self, call_id, exclude=None):
        try:
            qs = CallParticipant.objects.filter(call_id=call_id)
            if exclude:
                qs = qs.exclude(user_id=exclude)
            return [str(i) for i in qs.values_list("user_id", flat=True)]
        except Exception:
            return []

    async def push_call_invite(self, invitees, payload, chat_name, default_name=""):
        """Пуши приглашённым: VoIP на iOS, данные на Android, обычный — запасной.
        Название группы по умолчанию («Группа») экран вызова берёт из
        chat_name — поэтому приглашённых делим по языку, и каждому своё."""
        try:
            from .fcm import notify_profiles, notify_data
            from .apns_voip import notify_voip
            from .i18n import L, by_lang, tr
            rows = await database_sync_to_async(
                lambda: list(Profile.objects.filter(id__in=invitees).values_list("id", "language"))
            )()
            for lang, ids in by_lang(rows).items():
                name = tr(default_name, lang) if default_name else chat_name
                lang_payload = {**payload, "chat_name": name}
                profiles = Profile.objects.filter(id__in=ids)
                voip_sent = await database_sync_to_async(notify_voip)(profiles, lang_payload)
                await database_sync_to_async(notify_data)(profiles, lang_payload, platforms=["android"], ttl=30)
                if not voip_sent:
                    await database_sync_to_async(notify_profiles)(
                        profiles,
                        title=name or payload.get("from_username", "WYX"),
                        body=L("{name} звонит в группе", name=payload.get("from_username")),
                        extra=lang_payload,
                        sound="call",
                        platforms=["ios"],
                    )
        except Exception as e:
            print(f"❌ [group] пуш не отправлен: {e}")

    async def broadcast_peers(self, call_id, chat_id, exclude=None):
        """Рассылает участникам актуальный состав звонка. По нему клиенты
        сами решают, с кем поднимать соединение (offer делает тот, чей id
        меньше — иначе оба ринутся навстречу и договорятся впустую)."""
        peers = await self.group_peers(call_id)
        for uid in peers:
            if exclude and str(uid) == str(exclude):
                continue
            await self.channel_layer.group_send(
                f"user_{uid}",
                {
                    "type": "call_signal_notification",
                    "signal_type": "call_peers",
                    "data": {"call_id": str(call_id), "chat_id": str(chat_id),
                             "peers": [str(p) for p in peers]},
                },
            )

    @database_sync_to_async
    def is_group_chat(self, chat_id):
        try:
            return Chat.objects.filter(id=chat_id, is_group=True).exists()
        except Exception:
            return False

    @database_sync_to_async
    def group_invite(self, chat_id, initiator_id, call_id, call_type):
        try:
            chat = Chat.objects.get(id=chat_id, is_group=True)
            initiator = Profile.objects.get(id=initiator_id)
        except (Chat.DoesNotExist, Profile.DoesNotExist):
            return None
        if not ChatParticipant.objects.filter(chat=chat, user=initiator).exists():
            return None
        try:
            parsed = uuid.UUID(str(call_id))
        except (ValueError, TypeError):
            return None

        session, _ = CallSession.objects.get_or_create(
            id=parsed,
            defaults={"chat": chat, "initiator": initiator,
                      "call_type": call_type if call_type in ("audio", "video") else "audio",
                      "status": "ringing"},
        )
        CallParticipant.objects.update_or_create(
            call=session, user=initiator, defaults={"joined_at": timezone.now(), "left_at": None}
        )
        invitees = list(
            ChatParticipant.objects.filter(chat=chat)
            .exclude(user=initiator)
            .values_list("user_id", flat=True)
        )
        return {
            "invitees": [str(i) for i in invitees],
            "from_username": initiator.username,
            "from_user_avatar": initiator.avatar_url,
            "chat_name": chat.name or "Группа",
            "default_name": "" if chat.name else "Группа",
        }

    @database_sync_to_async
    def group_invitees(self, chat_id, exclude_id):
        return [
            str(i) for i in ChatParticipant.objects.filter(chat_id=chat_id)
            .exclude(user_id=exclude_id).values_list("user_id", flat=True)
        ]

    @database_sync_to_async
    def group_join(self, call_id, profile_id):
        try:
            session = CallSession.objects.get(id=call_id)
        except (CallSession.DoesNotExist, ValueError):
            return False
        in_chat = ChatParticipant.objects.filter(chat=session.chat, user_id=profile_id).exists()
        invited = CallParticipant.objects.filter(call=session, user_id=profile_id).exists()
        if not in_chat and not invited:
            return False
        CallParticipant.objects.update_or_create(
            call=session, user_id=profile_id,
            defaults={"joined_at": timezone.now(), "left_at": None},
        )
        if session.status != "active":
            session.status = "active"
            session.started_at = session.started_at or timezone.now()
            session.save(update_fields=["status", "started_at"])
        return True

    @database_sync_to_async
    def group_leave(self, call_id, profile_id):
        try:
            session = CallSession.objects.get(id=call_id)
        except (CallSession.DoesNotExist, ValueError):
            return 0
        CallParticipant.objects.filter(call=session, user_id=profile_id).update(left_at=timezone.now())
        remaining = CallParticipant.objects.filter(
            call=session, joined_at__isnull=False, left_at__isnull=True
        ).count()
        if remaining == 0:
            session.status = "ended"
            session.ended_at = timezone.now()
            session.save(update_fields=["status", "ended_at"])
        return remaining

    @database_sync_to_async
    def group_peers(self, call_id):
        try:
            return list(
                CallParticipant.objects.filter(
                    call_id=call_id, joined_at__isnull=False, left_at__isnull=True
                ).values_list("user_id", flat=True)
            )
        except Exception:
            return []

    async def notification(self, event):
        # Преобразуем UUID в строки перед сериализацией
        def convert_uuid_to_str(obj):
            """Рекурсивно преобразует UUID в строки"""
            if isinstance(obj, uuid.UUID):
                return str(obj)
            elif isinstance(obj, dict):
                return {k: convert_uuid_to_str(v) for k, v in obj.items()}
            elif isinstance(obj, list):
                return [convert_uuid_to_str(item) for item in obj]
            elif isinstance(obj, tuple):
                return tuple(convert_uuid_to_str(item) for item in obj)
            else:
                return obj
        
        try:
            data = convert_uuid_to_str(event.get('data', {}))
            await self.send(text_data=json.dumps({
                'type': 'notification',
                'data': data
            }))
        except Exception as e:
            print(f"Error sending notification: {e}")
            # Если ошибка при отправке, просто пропускаем
    
    # Страница OBS ответила (chat/obs.py) — моему приложению.
    async def obs_signal(self, event):
        await self.send(text_data=json.dumps({"type": "obs_signal", "data": event.get("data") or {}}))

    # Обработка call_signal для персонального канала
    async def call_signal_notification(self, event):
        # «Принят на другом устройстве» самому ответившему соединению не нужен.
        if event.get("origin") and event.get("origin") == self.channel_name:
            return
        def convert_uuid_to_str(obj):
            if isinstance(obj, uuid.UUID):
                return str(obj)
            elif isinstance(obj, dict):
                return {k: convert_uuid_to_str(v) for k, v in obj.items()}
            elif isinstance(obj, list):
                return [convert_uuid_to_str(item) for item in obj]
            else:
                return obj
        
        try:
            data = convert_uuid_to_str(event.get('data', {}))
            await self.send(text_data=json.dumps({
                'type': 'call_signal',
                'signal_type': event.get('signal_type'),
                'data': data
            }))
            print(f"📞 [UserConsumer] Отправлен call_signal: {event.get('signal_type')}")
        except Exception as e:
            print(f"Error sending call signal to user: {e}")

    @database_sync_to_async
    def check_user_authenticated(self, user):
        """Проверка аутентификации пользователя"""
        return user.is_authenticated
    
    @database_sync_to_async
    def get_user_profile(self, user):
        """Получение профиля пользователя"""
        try:
            return user.profile
        except Profile.DoesNotExist:
            return None
    
    @database_sync_to_async
    def get_profile_id_string(self, profile):
        """Получение ID профиля в виде строки"""
        return str(profile.id)
    
    @database_sync_to_async
    def set_profile_call_status(self, profile_id, status):
        """Обновление статуса звонка пользователя"""
        try:
            profile = Profile.objects.get(id=profile_id)
            profile.call_status = status
            profile.save()
            print(f"✅ Статус звонка обновлен: {profile.username} -> {status}")
        except Profile.DoesNotExist:
            print(f"❌ Профиль не найден для обновления статуса: {profile_id}")
    
    @database_sync_to_async
    def get_user_profile_id(self, user):
        try:
            return str(user.profile.id)
        except Profile.DoesNotExist:
            return None
    
    @database_sync_to_async
    def create_or_get_call_session(self, chat_id, initiator_id, target_user_id, call_id=None, call_type="audio"):
        try:
            chat = Chat.objects.get(id=chat_id)
            initiator = Profile.objects.get(id=initiator_id)
        except (Chat.DoesNotExist, Profile.DoesNotExist):
            return None

        if call_type not in {"audio", "video"}:
            call_type = "audio"

        if target_user_id:
            try:
                target = Profile.objects.get(id=target_user_id)
            except Profile.DoesNotExist:
                return None
        else:
            target = ChatParticipant.objects.filter(chat=chat).exclude(user=initiator).values_list("user", flat=True).first()
            if not target:
                return None
            target = Profile.objects.get(id=target)

        initiator_in_chat = ChatParticipant.objects.filter(chat=chat, user=initiator).exists()
        target_in_chat = ChatParticipant.objects.filter(chat=chat, user=target).exists()
        if not initiator_in_chat or not target_in_chat:
            return None
        if chat.pending_for_id:
            return None  # запрос на переписку не принят — звонить нельзя

        if call_id:
            try:
                call_session = CallSession.objects.get(id=call_id, chat=chat)
            except CallSession.DoesNotExist:
                try:
                    parsed_call_id = uuid.UUID(str(call_id))
                except (ValueError, TypeError):
                    return None

                call_session = CallSession.objects.create(
                    id=parsed_call_id,
                    chat=chat,
                    initiator=initiator,
                    call_type=call_type,
                    status="ringing",
                )
                CallParticipant.objects.get_or_create(call=call_session, user=initiator)
                CallParticipant.objects.get_or_create(call=call_session, user=target)
        else:
            call_session = CallSession.objects.create(
                chat=chat,
                initiator=initiator,
                call_type=call_type,
                status="ringing",
            )
            CallParticipant.objects.get_or_create(call=call_session, user=initiator)
            CallParticipant.objects.get_or_create(call=call_session, user=target)

        return {
            "call_id": str(call_session.id),
            "chat_id": str(chat.id),
            "to_user_id": str(target.id),
            "from_user_id": str(initiator.id),
        }
    
    @database_sync_to_async
    def update_call_status(self, call_id, status, user_id, close_call=False, mark_joined=False, mark_left=False, expected_statuses=None):
        with transaction.atomic():
            qs = CallSession.objects.select_for_update() if expected_statuses else CallSession.objects
            call_session = qs.filter(id=call_id).first()
            if not call_session:
                return False
            if expected_statuses and call_session.status not in expected_statuses:
                return False

            if mark_joined:
                participant, _ = CallParticipant.objects.get_or_create(call=call_session, user_id=user_id)
                if participant.joined_at is None:
                    participant.joined_at = timezone.now()
                    participant.save(update_fields=["joined_at"])

            if mark_left:
                participant = CallParticipant.objects.filter(call=call_session, user_id=user_id).first()
                if participant and participant.left_at is None:
                    participant.left_at = timezone.now()
                    participant.save(update_fields=["left_at"])

            if status:
                call_session.status = status
            if close_call:
                call_session.ended_at = timezone.now()
                call_session.ended_by_id = user_id
            if status == "active" and call_session.started_at is None:
                call_session.started_at = timezone.now()
            call_session.save(update_fields=["status", "ended_at", "ended_by", "started_at"])
            return True
    
    @database_sync_to_async
    def is_call_participant(self, call_id, profile_id, chat_id):
        try:
            call_session = CallSession.objects.get(id=call_id, chat_id=chat_id)
            return str(call_session.initiator_id) == str(profile_id) or \
                   CallParticipant.objects.filter(call=call_session, user_id=profile_id).exists()
        except CallSession.DoesNotExist:
            return False


@database_sync_to_async
def _obs_owner(key):
    if not key or len(key) < 20 or len(key) > 48:
        return None
    pid = Profile.objects.filter(obs_key=key, is_bot=False).values_list("id", flat=True).first()
    return str(pid) if pid else None


class ObsConsumer(AsyncWebsocketConsumer):
    """Страница трансляции звонка в OBS (/obs.html, chat/obs.py). Первое
    сообщение — {type: auth, key, page}: ключ не в адресе, адреса пишутся в
    логи. Дальше — сигналы WebRTC между страницей и приложением владельца."""

    async def connect(self):
        self.owner = None
        self.page = None
        await self.accept()

    async def receive(self, text_data=None, bytes_data=None):
        if not text_data or len(text_data) > OBS_MAX_MESSAGE:
            return
        try:
            msg = json.loads(text_data)
        except json.JSONDecodeError:
            return
        kind = msg.get("type")
        if self.owner is None:
            owner = await _obs_owner(str(msg.get("key") or "")) if kind == "auth" else None
            if not owner:
                await self.send(text_data=json.dumps({"type": "auth_error"}))
                await self.close(code=4003)
                return
            from .ice import ice_servers
            self.owner = owner
            self.page = str(msg.get("page") or "")[:64]
            await self.channel_layer.group_add(f"obs_{owner}", self.channel_name)
            await self.send(text_data=json.dumps({"type": "auth_ok", "ice_servers": ice_servers()}))
            return
        if kind == "ping":
            await self.send(text_data=json.dumps({"type": "pong"}))
            return
        if kind == "signal" and isinstance(msg.get("data"), dict):
            await self.channel_layer.group_send(f"user_{self.owner}", {"type": "obs_signal", "data": msg["data"]})

    async def disconnect(self, close_code):
        if not self.owner:
            return
        await self.channel_layer.group_discard(f"obs_{self.owner}", self.channel_name)
        # Приложение владельца закроет соединение с ушедшей страницей.
        if self.page:
            await self.channel_layer.group_send(f"user_{self.owner}", {"type": "obs_signal", "data": {"kind": "bye", "page": self.page}})

    async def obs_forward(self, event):
        await self.send(text_data=json.dumps({"type": "signal", "data": event.get("data") or {}}))

    async def obs_revoked(self, event):
        await self.send(text_data=json.dumps({"type": "revoked"}))
        await self.close(code=4003)


def activity_targets_for(chat_id, profile, max_people=50):
    """Кому показывать «печатает…»: собеседники по этому чату (не боты).
    Каналы, Стену и служебные чаты мимо; кто скрыл «в сети» — и «печатает» не
    показывает; блокировка в любую сторону — тоже мимо. Возвращает
    (мой id, моё имя, [id получателей])."""
    from django.db.models import Q
    from .models import Block, Chat, ChatParticipant
    me = (str(profile.id), profile.username)
    if profile.is_bot or getattr(profile, 'hide_online', False):
        return (*me, [])
    try:
        chat = Chat.objects.filter(id=chat_id).only('id', 'kind').first()
    except Exception:
        return (*me, [])
    if not chat or getattr(chat, 'kind', '') in ('channel', 'wall', 'saved', 'ideabox', 'system'):
        return (*me, [])
    if not ChatParticipant.objects.filter(chat=chat, user=profile).exists():
        return (*me, [])
    ids = list(ChatParticipant.objects.filter(chat=chat, user__is_bot=False).exclude(user=profile)
               .values_list('user_id', flat=True)[:max_people + 1])
    if len(ids) > max_people:
        return (*me, [])
    blocked = set()
    for a, b in Block.objects.filter(Q(blocker=profile, blocked_id__in=ids) | Q(blocked=profile, blocker_id__in=ids)).values_list('blocker_id', 'blocked_id'):
        blocked.add(b if a == profile.id else a)
    return (*me, [str(i) for i in ids if i not in blocked])


_ROOM_CONNS = {}


def _room_join_state(room_id, user):
    from .models import Profile
    from .rooms import _can_control, _has_unlocked, _is_banned, _resolve_room, room_state

    profile = Profile.objects.filter(user=user).first()
    if not profile:
        return None, None, "no_profile", None
    room = _resolve_room(room_id, profile)
    if not room:
        return None, profile, "not_found", None
    if _is_banned(room, profile) and not _can_control(room, profile):
        return room, profile, "banned", None
    if not _has_unlocked(room, profile):
        return room, profile, "locked", None
    return room, profile, "ok", room_state(room, profile)


class RoomConsumer(AsyncWebsocketConsumer):
    """WebSocket комнаты (музыка / видео): мгновенная доставка состояния,
    мини-чата, реакций и автопауза видео при выходе контроллера."""

    async def connect(self):
        self.room_id = self.scope["url_route"]["kwargs"]["room_id"]
        self.canonical_room_id = None
        self.room_group_name = None
        self.profile_id = None
        self.user = _ws_user(self.scope)

        if isinstance(self.user, AnonymousUser):
            query_string = self.scope.get("query_string", b"").decode()
            token_key = None
            if "token=" in query_string:
                token_key = query_string.split("token=")[-1].split("&")[0]
            elif "access_token=" in query_string:
                token_key = query_string.split("access_token=")[-1].split("&")[0]
            if token_key:
                try:
                    UntypedToken(token_key)
                    decoded = jwt_decode(token_key, options={"verify_signature": False})
                    user_id = decoded.get("user_id")
                    if user_id:
                        self.user = await database_sync_to_async(User.objects.get)(id=user_id)
                except (InvalidToken, TokenError, User.DoesNotExist):
                    await self.close(code=4001)
                    return

        if not self.user or not self.user.is_authenticated:
            await self.close(code=4001)
            return

        room, profile, status, initial_state = await database_sync_to_async(_room_join_state)(
            self.room_id, self.user
        )
        if status != "ok" or not room or not profile:
            await self.close(code=4003 if status in ("banned", "locked") else 4004)
            return

        self.group_chat_id = room.group_chat_id
        self.canonical_room_id = str(room.id)
        self.room_group_name = f"room_{self.canonical_room_id}"
        self.profile_id = str(profile.id)

        await self.channel_layer.group_add(self.room_group_name, self.channel_name)
        by_profile = _ROOM_CONNS.setdefault(self.canonical_room_id, {})
        by_profile.setdefault(self.profile_id, set()).add(self.channel_name)

        await self.accept()
        await self.send(text_data=json.dumps({"type": "room.state", **initial_state}))

    async def disconnect(self, close_code):
        if self.room_group_name:
            await self.channel_layer.group_discard(self.room_group_name, self.channel_name)
        if self.canonical_room_id and self.profile_id:
            by_profile = _ROOM_CONNS.get(self.canonical_room_id)
            if by_profile is not None:
                chans = by_profile.get(self.profile_id)
                if chans:
                    chans.discard(self.channel_name)
                    if not chans:
                        by_profile.pop(self.profile_id, None)
                remaining_ids = set(by_profile.keys())
                if not by_profile:
                    _ROOM_CONNS.pop(self.canonical_room_id, None)
            else:
                remaining_ids = set()
            from .rooms import auto_pause_video_if_controller_left
            await database_sync_to_async(auto_pause_video_if_controller_left)(
                self.canonical_room_id, remaining_ids
            )

    async def receive(self, text_data=None, bytes_data=None):
        if not text_data or len(text_data) > 8192:
            return
        try:
            msg = json.loads(text_data)
        except json.JSONDecodeError:
            return
        kind = msg.get("type")
        if kind == "ping":
            await self.send(text_data=json.dumps({"type": "pong"}))
        elif kind == "room.ping":
            await self.send(
                text_data=json.dumps(
                    {
                        "type": "room.pong",
                        "client_ts": msg.get("client_ts"),
                        "server_now": int(timezone.now().timestamp() * 1000),
                    }
                )
            )

    async def _still_in_group(self):
        if not self.group_chat_id:
            return True
        from .models import ChatParticipant
        if await ChatParticipant.objects.filter(chat_id=self.group_chat_id, user_id=self.profile_id).aexists():
            return True
        await self.close(code=4003)
        return False

    async def room_state_event(self, event):
        if not await self._still_in_group():
            return
        payload = dict(event.get("payload") or {})
        control_ids = set(payload.pop("control_ids", []) or [])
        owner_ids = set(payload.pop("owner_ids", []) or [])
        mod_ids = set(payload.pop("moderator_ids", []) or [])
        dj_ids = set(payload.pop("dj_ids", []) or [])
        all_suggestions = list(payload.pop("all_suggestions", []) or [])

        room_info = dict(payload.get("room") or {})
        owner_id = (room_info.get("owner") or {}).get("id")
        is_owner = self.profile_id in owner_ids or (not self.group_chat_id and owner_id == self.profile_id)
        if is_owner:
            my_role = "owner"
        elif self.profile_id in mod_ids or self.profile_id in control_ids:
            my_role = "moderator"
        elif self.profile_id in dj_ids:
            my_role = "dj"
        else:
            my_role = "listener"
        can_control = my_role in ("owner", "moderator")
        guest_policy = room_info.get("guest_policy") or "suggest"
        room_info["mine"] = owner_id == self.profile_id
        room_info["my_role"] = my_role
        room_info["can_control"] = can_control
        room_info["can_direct_add"] = my_role in ("owner", "moderator", "dj") or guest_policy == "add"
        room_info["can_suggest"] = guest_policy == "suggest"
        room_info["can_manage_roles"] = is_owner
        room_info["unlocked"] = True

        if can_control:
            suggestions = all_suggestions
        else:
            suggestions = [s for s in all_suggestions if (s.get("submitted_by") or {}).get("id") == self.profile_id]
        room_info["pending_suggestions_count"] = sum(1 for s in suggestions if s.get("status") == "pending")
        payload["room"] = room_info
        payload["suggestions"] = suggestions
        await self.send(text_data=json.dumps({"type": "room.state", **payload}))

    async def room_chat_event(self, event):
        if not await self._still_in_group():
            return
        await self.send(text_data=json.dumps({"type": "room.chat", "message": event.get("payload")}))

    async def room_reaction_event(self, event):
        if not await self._still_in_group():
            return
        await self.send(text_data=json.dumps({"type": "room.reaction", **(event.get("payload") or {})}))

    async def room_relock_event(self, event):
        payload = event.get("payload") or {}
        if self.profile_id in set(payload.get("control_ids") or []):
            return
        await self.send(
            text_data=json.dumps(
                {"type": "room.relock", "password_version": payload.get("password_version")}
            )
        )
        await self.close(code=4003)

    async def room_kicked_event(self, event):
        payload = event.get("payload") or {}
        if payload.get("user_id") == self.profile_id:
            await self.send(
                text_data=json.dumps(
                    {"type": "room.kicked", "banned": bool(payload.get("banned"))}
                )
            )
            await self.close(code=4003)

    async def room_closed_event(self, event):
        await self.send(text_data=json.dumps({"type": "room.closed", **(event.get("payload") or {})}))
        await self.close(code=1000)
