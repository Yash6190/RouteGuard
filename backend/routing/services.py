
import math
import requests
import polyline
import os
from datetime import datetime, timedelta, timezone
from django.conf import settings

ORS_API_KEY = os.environ.get("ORS_API_KEY", "")
# API CONFIGURATION
ORS_BASE = "https://api.heigit.org/openrouteservice"
OPEN_METEO = "https://api.open-meteo.com/v1/forecast"

MILES_TO_METERS = 1609.344
MPH_TO_MS = 0.44704
INCHES_TO_MM = 25.4

SEVERITY = {
    "Low": 0,
    "Moderate": 1,
    "High": 2,
    "Severe": 3,
    "No Travel": 4,
}

# CUSTOM EXCEPTIONS

class UserInputError(Exception):
    pass


class RoutingServiceError(Exception):
    pass


class WeatherServiceError(Exception):
    pass

# --------------------------------------------------
# RISK CLASSIFICATION
# --------------------------------------------------

def classify_wind(mph):
    if mph is None:
        return "Low"
    if mph < 25:
        return "Low"
    if mph < 35:
        return "Moderate"
    if mph < 45:
        return "High"
    if mph < 55:
        return "Severe"
    return "No Travel"


def classify_rain(in_per_hour):
    if in_per_hour is None:
        return "Low"
    if in_per_hour < 0.10:
        return "Low"
    if in_per_hour < 0.25:
        return "Moderate"
    if in_per_hour < 0.50:
        return "High"
    if in_per_hour <= 1.00:
        return "Severe"
    return "No Travel"


def classify_snow(in_per_hour):
    if in_per_hour is None:
        return "Low"
    if in_per_hour < 0.5:
        return "Low"
    if in_per_hour < 1.0:
        return "Moderate"
    if in_per_hour < 2.0:
        return "High"
    if in_per_hour <= 3.0:
        return "Severe"
    return "No Travel"


def checkpoint_risk(wind_mph, rain_in_hr, snow_in_hr, load_lb):

    levels = [
        classify_wind(wind_mph),
        classify_rain(rain_in_hr),
        classify_snow(snow_in_hr),
    ]

    risk = max(levels, key=lambda x: SEVERITY[x])

    if wind_mph is not None:

        if wind_mph >= 55:
            risk = "No Travel"

        elif 45 <= wind_mph < 55 and load_lb > 30000:
            risk = "No Travel"

        elif (
            35 <= wind_mph < 45
            and load_lb > 40000
            and SEVERITY[risk] < SEVERITY["Severe"]
        ):
            risk = "Severe"

    return risk


# --------------------------------------------------
# GEOCODING
# --------------------------------------------------

def geocode(query):

    if not query or not query.strip():
        raise ValueError("Please enter a valid location.")

    url = "https://nominatim.openstreetmap.org/search"

    headers = {
        "User-Agent": "RouteGuard-WeatherAwareRouting/1.0"
    }

    params = {
        "q": query.strip(),
        "format": "jsonv2",
        "limit": 1,
    }

    try:
        response = requests.get(
            url,
            params=params,
            headers=headers,
            timeout=25,
        )

        response.raise_for_status()
        results = response.json()

    except requests.RequestException as exc:
        print("GEOCODING ERROR:", str(exc))

        raise ValueError(
            "Location search is temporarily unavailable. Please try again."
        )

    if not results:
        raise ValueError(
            f"Could not find location: {query}. Check the spelling."
        )

    location = results[0]

    coordinates = [
        float(location["lon"]),
        float(location["lat"]),
    ]

    label = location.get("display_name", query)

    return coordinates, label


# --------------------------------------------------
# OPENROUTESERVICE ROUTING
# --------------------------------------------------

def get_routes(start, end, departure, load_lb):

    if not settings.ORS_API_KEY:
        raise RoutingServiceError(
            "ORS_API_KEY is missing. Check your backend/.env file."
        )

    url = f"{ORS_BASE}/v2/directions/driving-car"

    headers = {
        "Authorization": settings.ORS_API_KEY,
        "Content-Type": "application/json",
        "Accept": "application/json",
    }

    # Generate intermediate waypoints on either side
    # of the direct origin-to-destination line.
    start_lon, start_lat = start
    end_lon, end_lat = end

    mid_lon = (start_lon + end_lon) / 2
    mid_lat = (start_lat + end_lat) / 2

    lat_factor = max(
        0.01,
        math.cos(math.radians(mid_lat))
    )

    dx = (end_lon - start_lon) * lat_factor
    dy = end_lat - start_lat

    length = math.sqrt(dx ** 2 + dy ** 2)

    if length == 0:
        raise UserInputError("Origin and destination cannot be the same.")

    # Perpendicular direction to the direct journey.
    perp_x = -dy / length
    perp_y = dx / length

    # Try different detours on both sides.
    offsets_km = [25, 50, 75]

    waypoints = [None]

    for offset in offsets_km:
        for direction in (1, -1):

            distance = offset * direction

            waypoint_lon = (
                mid_lon
                + (perp_x * distance)
                / (111.32 * lat_factor)
            )

            waypoint_lat = (
                mid_lat
                + (perp_y * distance)
                / 111.32
            )

            waypoints.append([
                waypoint_lon,
                waypoint_lat,
            ])

    collected_routes = []
    seen_geometries = set()

    for waypoint in waypoints:

        coordinates = (
            [start, end]
            if waypoint is None
            else [start, waypoint, end]
        )

        body = {
            "coordinates": coordinates,
            "instructions": False,
            "units": "mi",
        }

        try:
            response = requests.post(
                url,
                headers=headers,
                json=body,
                timeout=60,
            )

            print("ORS STATUS:", response.status_code)

            response.raise_for_status()

            data = response.json()

            provider_routes = data.get("routes", [])

            for route in provider_routes:

                geometry = route.get("geometry")

                if not geometry or geometry in seen_geometries:
                    continue

                seen_geometries.add(geometry)
                collected_routes.append(route)

        except requests.RequestException as exc:
            # One failed waypoint should not cancel the other candidates.
            print("ORS WAYPOINT ROUTE ERROR:", str(exc))
            continue

        except (ValueError, KeyError, TypeError) as exc:
            print("ORS RESPONSE ERROR:", str(exc))
            continue

    if not collected_routes:
        raise RoutingServiceError(
            "Unable to calculate routes. Please try again."
        )

    # Keep at most three distinct route candidates.
    routes = collected_routes[:3]

    print("DISTINCT ROUTES FOUND:", len(routes))

    return routes


# --------------------------------------------------
# DISTANCE CALCULATION
# --------------------------------------------------

def haversine_miles(a, b):

    lon1, lat1 = a
    lon2, lat2 = b

    p1 = math.radians(lat1)
    p2 = math.radians(lat2)

    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)

    h = (
        math.sin(dlat / 2) ** 2
        + math.cos(p1)
        * math.cos(p2)
        * math.sin(dlon / 2) ** 2
    )

    return 3958.8 * 2 * math.asin(math.sqrt(h))


# --------------------------------------------------
# CHECKPOINT INTERPOLATION
# --------------------------------------------------

def interpolate_checkpoints(coords, interval_miles):

    if len(coords) < 2:
        return []

    cumulative = [0.0]

    for i in range(1, len(coords)):

        distance = haversine_miles(
            coords[i - 1],
            coords[i]
        )

        cumulative.append(
            cumulative[-1] + distance
        )

    total = cumulative[-1]

    if total == 0:
        return []

    targets = list(
        range(0, int(total), interval_miles)
    )

    if not targets or targets[-1] != int(total):
        targets.append(total)

    points = []
    seg = 1

    for distance in targets:

        while (
            seg < len(cumulative) - 1
            and cumulative[seg] < distance
        ):
            seg += 1

        before = cumulative[seg - 1]
        after = cumulative[seg]

        ratio = (
            0
            if after == before
            else (distance - before) / (after - before)
        )

        lon = (
            coords[seg - 1][0]
            + ratio * (coords[seg][0] - coords[seg - 1][0])
        )

        lat = (
            coords[seg - 1][1]
            + ratio * (coords[seg][1] - coords[seg - 1][1])
        )

        points.append({
            "coordinates": [lon, lat],
            "distance_miles": round(distance, 2),
        })

    return points


# --------------------------------------------------
# WEATHER DATA
# --------------------------------------------------

def weather_at(lat, lon, arrival):

    params = {
        "latitude": lat,
        "longitude": lon,
        "hourly": "wind_speed_10m,precipitation,rain,snowfall",
        "wind_speed_unit": "ms",
        "precipitation_unit": "mm",
        "timezone": "UTC",
        "forecast_days": 3,
    }

    try:
        response = requests.get(
            OPEN_METEO,
            params=params,
            timeout=30,
        )

        response.raise_for_status()

        data = response.json()

    except (requests.RequestException, ValueError) as exc:
        print("WEATHER ERROR:", str(exc))

        raise ValueError(
            "Weather information is temporarily unavailable. Please try again."
        )

    hourly = data.get("hourly", {})
    times = hourly.get("time", [])

    if not times:
        raise ValueError(
            "Weather provider returned no hourly forecast."
        )

    target = (
        arrival.astimezone(timezone.utc)
        .replace(minute=0, second=0, microsecond=0)
    )

    idx = min(
        range(len(times)),
        key=lambda i: abs(
            datetime.fromisoformat(times[i]).replace(
                tzinfo=timezone.utc
            ) - target
        )
    )

    def val(key):
        arr = hourly.get(key, [])
        return arr[idx] if idx < len(arr) else None

    wind = val("wind_speed_10m")
    precip = val("precipitation")
    rain = val("rain")
    snow = val("snowfall")

    # Convert wind from m/s to mph.
    wind_mph = (
        wind / MPH_TO_MS
        if wind is not None
        else None
    )

    # Open-Meteo precipitation is in mm.
    rain_in = (
        (rain if rain is not None else precip or 0)
        / INCHES_TO_MM
    )

    # Open-Meteo snowfall is in cm.
    snow_in = (snow or 0) / 2.54

    return {
        "forecast_time": times[idx],
        "wind_mph": (
            round(wind_mph, 2)
            if wind_mph is not None
            else None
        ),
        "rain_in_hr": round(rain_in, 4),
        "snow_in_hr": round(snow_in, 4),
    }


# --------------------------------------------------
# ROUTE SUMMARY
# --------------------------------------------------

def route_summary(route, index, departure, load_lb, interval):

    summary = route.get("summary", {})

    geometry = route.get("geometry")

    if not geometry:
        raise ValueError(
            "The routing provider returned a route without geometry."
        )

    # JSON directions responses contain encoded polyline geometry.
    coords = polyline.decode(
        geometry,
        geojson=True
    )

    distance = float(summary.get("distance", 0))
    duration = float(summary.get("duration", 0))

    arrival_final = departure + timedelta(
        seconds=duration
    )

    checkpoints = interpolate_checkpoints(
        coords,
        interval
    )

    results = []

    severe_miles = 0.0
    high_miles = 0.0
    score_total = 0.0

    for point in checkpoints:

        elapsed_seconds = (
            duration * (point["distance_miles"] / distance)
            if distance
            else 0
        )

        arrival = departure + timedelta(
            seconds=elapsed_seconds
        )

        lon, lat = point["coordinates"]

        weather = weather_at(
            lat,
            lon,
            arrival
        )

        risk = checkpoint_risk(
            weather["wind_mph"],
            weather["rain_in_hr"],
            weather["snow_in_hr"],
            load_lb
        )

        weather["risk"] = risk
        weather["arrival_time"] = arrival.isoformat()
        weather["coordinates"] = point["coordinates"]
        weather["distance_miles"] = point["distance_miles"]

        results.append(weather)

        segment_miles = min(
            interval,
            max(0, distance - point["distance_miles"])
        )

        if risk == "Severe":
            severe_miles += segment_miles

        if risk == "High":
            high_miles += segment_miles

        score_total += SEVERITY[risk]

    average_risk = (
        score_total / len(results)
        if results
        else 0
    )

    return {
        "id": f"route-{index + 1}",
        "name": f"Route {index + 1}",
        "geometry": coords,
        "distance_miles": round(distance, 1),
        "duration_seconds": round(duration),
        "duration_hours": round(duration / 3600, 2),
        "eta": arrival_final.isoformat(),
        "checkpoints": results,
        "severe_miles": round(severe_miles, 1),
        "high_miles": round(high_miles, 1),
        "average_risk_score": round(average_risk, 3),
        "no_travel_checkpoints": sum(
            1 for c in results
            if c["risk"] == "No Travel"
        ),
    }


# --------------------------------------------------
# MAIN ANALYSIS
# --------------------------------------------------

def analyze(origin, destination, departure, load_lb, interval):

    # 1. Geocode origin.
    origin_result = geocode(origin)

    print("ORIGIN GEOCODE:", origin_result)

    start, origin_label = origin_result

    # 2. Geocode destination.
    destination_result = geocode(destination)

    print("DESTINATION GEOCODE:", destination_result)

    end, destination_label = destination_result

    # 3. Request route from HeiGIT ORS.
    route_data = get_routes(
        start,
        end,
        departure,
        load_lb
    )

    if not route_data:
        raise ValueError(
            "Routing provider returned no routes. Try different locations."
        )

    # 4. Analyze returned routes.
    routes = []

    for idx, route in enumerate(route_data[:3]):

        routes.append(
            route_summary(
                route,
                idx,
                departure,
                load_lb,
                interval
            )
        )

    if not routes:
        raise ValueError("No usable routes were returned.")

    # 5. Rank routes by weather risk and travel time.
    routes.sort(
        key=lambda r: (
            r["severe_miles"],
            r["high_miles"],
            r["average_risk_score"],
            r["duration_seconds"],
        )
    )

    for rank, route in enumerate(routes, start=1):

        route["rank"] = rank
        route["recommended"] = rank == 1

    # 6. Return data in the format expected by React.
    return {
        "departure_datetime": departure.isoformat(),

        "origin": {
            "query": origin,
            "label": origin_label,
            "coordinates": start,
        },

        "destination": {
            "query": destination,
            "label": destination_label,
            "coordinates": end,
        },

        "routes": routes,

        "recommended_route_id": routes[0]["id"],

        "routes_returned": len(routes),

        "message": (
            "Provider returned fewer than three alternatives."
            if len(routes) < 3
            else None
        ),
    }
