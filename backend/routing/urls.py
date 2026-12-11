from django.urls import path
from .views import analyze_route, health
urlpatterns = [
    path("health/", health),
    path("analyze-route/", analyze_route),
]
