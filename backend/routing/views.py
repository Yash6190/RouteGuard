
from datetime import datetime
import math
import traceback

from django.conf import settings
from rest_framework.decorators import api_view
from rest_framework.response import Response
from rest_framework import status

from .services import (
    analyze,
    UserInputError,
    RoutingServiceError,
    WeatherServiceError,
)


@api_view(["GET"])
def health(request):
    return Response({
        "status": "ok",
        "ors_configured": bool(settings.ORS_API_KEY),
    })


@api_view(["POST"])
def analyze_route(request):
    data = request.data

    # 1. Validate required fields
    required = [
        "origin",
        "destination",
        "departure_datetime",
        "load_weight_lb",
    ]

    missing = [
        field for field in required
        if not data.get(field)
    ]

    if missing:
        return Response(
            {
                "error_type": "input",
                "message": "Please enter your origin, destination, departure time, and load weight.",
            },
            status=status.HTTP_400_BAD_REQUEST,
        )

    origin = str(data["origin"]).strip()
    destination = str(data["destination"]).strip()

    if not origin or not destination:
        return Response(
            {
                "error_type": "input",
                "message": "Please enter valid origin and destination locations.",
            },
            status=status.HTTP_400_BAD_REQUEST,
        )

    # 2. Validate user-provided values
    try:
        load_lb = float(data["load_weight_lb"])
        interval = int(data.get("checkpoint_interval_miles", 25))

        if not math.isfinite(load_lb) or load_lb < 0:
            raise ValueError()

        if interval not in (10, 25, 50):
            raise ValueError()

        departure = datetime.fromisoformat(
            str(data["departure_datetime"]).replace("Z", "+00:00")
        )

        if departure.tzinfo is None:
            raise ValueError()

    except (ValueError, TypeError, OverflowError):
        return Response(
            {
                "error_type": "input",
                "message": "Please check your departure date, load weight, and checkpoint interval.",
            },
            status=status.HTTP_400_BAD_REQUEST,
        )

    # 3. Analyze the journey and handle errors safely
    try:
        result = analyze(
            origin,
            destination,
            departure,
            load_lb,
            interval,
        )

        return Response(
            result,
            status=status.HTTP_200_OK,
        )

    except UserInputError as error:
        return Response(
            {
                "error_type": "input",
                "message": str(error),
            },
            status=status.HTTP_400_BAD_REQUEST,
        )

    except RoutingServiceError as error:
        return Response(
            {
                "error_type": "service",
                "message": str(error),
            },
            status=status.HTTP_503_SERVICE_UNAVAILABLE,
        )

    except WeatherServiceError as error:
        return Response(
            {
                "error_type": "weather",
                "message": str(error),
            },
            status=status.HTTP_503_SERVICE_UNAVAILABLE,
        )

    except Exception:
        print(
            "UNEXPECTED APPLICATION ERROR:",
            traceback.format_exc(),
        )

        return Response(
            {
                "error_type": "application",
                "message": "Something went wrong while planning your journey. Please try again.",
            },
            status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )
