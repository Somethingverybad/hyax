from django.contrib import admin
from django.urls import path, include
from django.conf import settings
from django.conf.urls.static import static
from django.views.generic import RedirectView
from chat.vpn_admin import bypen_admin_page

urlpatterns = [
    path('admin/bypen', RedirectView.as_view(url='/admin/bypen/', permanent=False)),
    path('admin/bypen/', bypen_admin_page, name='bypen-admin-ui'),
    path('admin/', admin.site.urls),
    path('api/', include('chat.urls')),  # <-- Наше API
]

# Раздача медиа файлов в режиме разработки
if settings.DEBUG:
    urlpatterns += static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)
