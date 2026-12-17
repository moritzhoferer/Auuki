import base64
import json
import os
import stat

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app

ZWO = b"<workout_file><workout><SteadyState Duration='60' PowerLow='0.5' PowerHigh='0.6'/></workout></workout_file>"
KEY = "intervals-secret-key"
# demo values; sportSettings and zoneTimes stand in for the athlete data intervals.icu adds
DOC = {
    "ftp": 250, "target": "POWER", "duration": 60, "description": "long",
    "steps": [{"duration": 60, "power": {"start": 50, "end": 60, "units": "%ftp"},
               "hr": {"start": 60, "end": 70, "units": "%hr"}, "_hr": {"start": 110, "end": 128}}],
    "sportSettings": {"athlete_id": "i123", "max_hr": 190}, "zoneTimes": [], "locales": [],
}


class FakeIntervals:
    """Records requests and answers like Intervals.icu."""

    def __init__(self, status: int = 200):
        self.requests: list[httpx.Request] = []
        self.status = status

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if self.status != 200:
            return httpx.Response(self.status, text="nope")
        path = request.url.path
        if path.endswith("/events.json"):
            return httpx.Response(200, json=[
                {"id": 1, "category": "WORKOUT", "name": "Sweet spot",
                 "start_date_local": "2026-11-23T00:00:00", "workout_filename": "Sweet_spot.zwo",
                 "workout_file_base64": base64.b64encode(ZWO).decode(), "description": "long",
                 "workout_doc": DOC},
                {"id": 2, "category": "WORKOUT", "name": "No file"},
                {"id": 3, "category": "WORKOUT", "name": "Text only", "workout_doc": {"steps": []}},
                {"id": 4, "category": "WORKOUT", "name": "Doc only",
                 "workout_doc": {"steps": [{"duration": 60}]}},
            ])
        if path in ("/api/v1/athlete/i123", "/api/v1/athlete/0"):
            return httpx.Response(200, json={
                "id": "i123", "icu_weight": 72.4,
                "sportSettings": [
                    {"types": ["Run"], "ftp": 400},
                    {"types": ["Ride"], "ftp": 290},
                    {"types": ["VirtualRide"], "ftp": 290, "indoor_ftp": 295},
                ],
            })
        if path.endswith("/activities"):
            return httpx.Response(201, json=[{"id": "a1"}])
        return httpx.Response(404)


class FakeClient:
    def __init__(self, owner):
        self.owner = owner

    def dump(self, path):
        os.makedirs(path, exist_ok=True)
        with open(os.path.join(path, "garmin_tokens.json"), "w") as f:
            f.write("{}")
        self.owner.dumps.append(path)


class FakeGarmin:
    """Stands in for garminconnect.Garmin."""

    def __init__(self, mfa=False, fail=False, upload_error=None):
        self.mfa, self.fail, self.upload_error = mfa, fail, upload_error
        self.client = FakeClient(self)
        self.dumps, self.logins, self.uploads, self.codes = [], [], [], []
        self.credentials = None

    def factory(self, email=None, password=None, return_on_mfa=False):
        self.credentials = (email, password, return_on_mfa)
        return self

    def login(self, tokenstore=None):
        self.logins.append(tokenstore)
        if self.fail:
            raise RuntimeError("Username and password are required")
        if self.mfa and tokenstore is None:
            return "needs_mfa", {"state": 1}
        return None, None

    def resume_login(self, state, code):
        self.codes.append(code)
        if code != "123456":
            raise RuntimeError("bad code")
        return None, None

    def get_cycling_ftp(self):
        return {"functionalThresholdPower": 281, "sport": "CYCLING"}

    def get_latest_weight(self):
        return {"weight": 70600.0, "date": 1795300000000}

    def get_user_profile(self):
        return {"userData": {"weight": 71000.0}}

    def upload_activity(self, path):
        with open(path, "rb") as f:
            self.uploads.append(f.read())
        if self.upload_error:
            raise self.upload_error


def make_client(tmp_path, intervals=None, garmin=None):
    settings = Settings(data_dir=str(tmp_path / "data"), static_dir=str(tmp_path / "missing"),
                        intervals_base_url="https://intervals.test")
    app = create_app(
        settings,
        intervals_transport=httpx.MockTransport(intervals or FakeIntervals()),
        garmin_factory=(garmin or FakeGarmin()).factory,
    )
    return TestClient(app)


def rider(client, name="Moritz", pin=None):
    body = {"name": name} | ({"pin": pin} if pin else {})
    response = client.post("/api/riders", json=body)
    assert response.status_code == 200
    return response.json()


def with_intervals(client):
    response = client.put("/api/me/intervals", json={"apiKey": KEY, "athleteId": "i123"})
    assert response.status_code == 200
    return response.json()


def add_ride(client, summary=None):
    response = client.post("/api/me/rides", files={"file": ("ride.fit", b"FITDATA")},
                           data={"riderId": client.get("/api/me").json()["id"], "summary": json.dumps(summary or {"name": "Sweet spot", "duration": 3600})})
    assert response.status_code == 200
    return response.json()


# --- riders and session -----------------------------------------------------------------

def test_new_rider_is_logged_in_and_listed(tmp_path):
    client = make_client(tmp_path)
    me = rider(client, pin="1234")
    assert me["name"] == "Moritz" and me["hasPin"] is True
    assert me["intervals"] == {"connected": False, "athleteId": ""}
    assert me["garmin"] == {"connected": False}
    assert client.get("/api/me").json()["id"] == me["id"]
    assert client.get("/api/riders").json() == [{"id": me["id"], "name": "Moritz", "hasPin": True}]


def test_without_session_is_401(tmp_path):
    client = make_client(tmp_path)
    assert client.get("/api/me").status_code == 401
    assert client.get("/api/me/rides").status_code == 401


def test_login_with_and_without_pin(tmp_path):
    client = make_client(tmp_path)
    moritz = rider(client, pin="1234")
    anna = rider(client, name="Anna")
    client.delete("/api/session")
    assert client.get("/api/me").status_code == 401

    assert client.post("/api/session", json={"rider": anna["id"]}).json()["name"] == "Anna"
    assert client.post("/api/session", json={"rider": moritz["id"], "pin": "9999"}).status_code == 403
    assert client.get("/api/me").json()["name"] == "Anna"
    assert client.post("/api/session", json={"rider": moritz["id"], "pin": "1234"}).status_code == 200
    assert client.get("/api/me").json()["name"] == "Moritz"


def test_pin_locks_after_repeated_failures(tmp_path):
    client = make_client(tmp_path)
    me = rider(client, pin="1234")
    for _ in range(5):
        assert client.post("/api/session", json={"rider": me["id"], "pin": "0000"}).status_code == 403
    assert client.post("/api/session", json={"rider": me["id"], "pin": "1234"}).status_code == 429


def test_pin_lock_doubles_and_survives_a_restart(tmp_path, monkeypatch):
    clock = [1_000_000.0]
    monkeypatch.setattr("app.store.time.time", lambda: clock[0])
    client = make_client(tmp_path)
    me = rider(client, pin="1234")
    login = lambda pin: client.post("/api/session", json={"rider": me["id"], "pin": pin}).status_code

    for _ in range(5):
        assert login("0000") == 403
    assert login("1234") == 429
    clock[0] += 61
    for _ in range(5):
        assert login("0000") == 403
    clock[0] += 61  # second lock is 2 min
    assert login("1234") == 429

    client = make_client(tmp_path)  # restart: the lock is read back from DATA_DIR
    assert login("1234") == 429
    clock[0] += 60
    assert login("1234") == 200
    assert login("0000") == 403  # a right PIN reset the counter
    assert login("1234") == 200


def test_pin_lock_is_capped_at_an_hour(tmp_path, monkeypatch):
    clock = [1_000_000.0]
    monkeypatch.setattr("app.store.time.time", lambda: clock[0])
    client = make_client(tmp_path)
    me = rider(client, pin="1234")
    store_path = tmp_path / "data" / "pin_failures.json"
    store_path.write_text(json.dumps({me["id"]: {"count": 49, "until": 0}}))
    assert client.post("/api/session", json={"rider": me["id"], "pin": "0000"}).status_code == 403
    assert json.loads(store_path.read_text())[me["id"]]["until"] == clock[0] + 3600


def test_pin_change_logs_out_other_devices(tmp_path):
    laptop = make_client(tmp_path)
    me = rider(laptop, pin="1234")
    phone = make_client(tmp_path)
    assert phone.post("/api/session", json={"rider": me["id"], "pin": "1234"}).status_code == 200

    assert laptop.put("/api/me/pin", json={"current": "1234", "pin": "5678"}).status_code == 200
    assert laptop.get("/api/me").status_code == 200
    assert phone.get("/api/me").status_code == 401


def test_setting_a_first_pin_needs_no_current_pin(tmp_path):
    client = make_client(tmp_path)
    rider(client)
    response = client.put("/api/me/pin", json={"pin": "1234"})
    assert response.status_code == 200
    assert response.json()["hasPin"] is True


def test_changing_or_removing_the_pin_needs_the_current_pin(tmp_path):
    client = make_client(tmp_path)
    me = rider(client, pin="1234")
    assert client.put("/api/me/pin", json={"pin": "5678"}).status_code == 403
    assert client.put("/api/me/pin", json={"current": "0000", "pin": "5678"}).status_code == 403
    assert client.request("DELETE", "/api/me/pin", json={}).status_code == 403
    assert client.request("DELETE", "/api/me/pin", json={"current": "0000"}).status_code == 403
    # the session alone can't sneak it in through the profile either
    client.patch("/api/me", json={"pin": ""})
    assert client.get("/api/me").json()["hasPin"] is True

    response = client.request("DELETE", "/api/me/pin", json={"current": "1234"})
    assert response.status_code == 200
    assert response.json()["hasPin"] is False
    assert client.post("/api/session", json={"rider": me["id"]}).status_code == 200


def test_wrong_current_pins_lock_like_logins(tmp_path):
    client = make_client(tmp_path)
    rider(client, pin="1234")
    for _ in range(5):
        assert client.request("DELETE", "/api/me/pin", json={"current": "0000"}).status_code == 403
    assert client.request("DELETE", "/api/me/pin", json={"current": "1234"}).status_code == 429


def test_deleting_a_rider_with_a_pin_needs_the_pin(tmp_path):
    client = make_client(tmp_path)
    rider(client, pin="1234")
    assert client.delete("/api/me").status_code == 403
    assert client.request("DELETE", "/api/me", json={"current": "0000"}).status_code == 403
    assert client.request("DELETE", "/api/me", json={"current": "1234"}).status_code == 200
    assert client.get("/api/riders").json() == []


def test_log_out_everywhere(tmp_path):
    laptop = make_client(tmp_path)
    me = rider(laptop)
    phone = make_client(tmp_path)
    phone.post("/api/session", json={"rider": me["id"]})
    old = phone.cookies.get("auuki_session")

    assert laptop.delete("/api/sessions").status_code == 200
    assert laptop.get("/api/me").status_code == 401
    assert phone.get("/api/me").status_code == 401
    assert phone.post("/api/session", json={"rider": me["id"]}).status_code == 200
    assert phone.cookies.get("auuki_session") != old
    assert phone.get("/api/me").status_code == 200


def session_cookie_header(response):
    return next(v for k, v in response.headers.multi_items()
                if k == "set-cookie" and v.startswith("auuki_session="))


def test_cookie_is_secure_on_https_only(tmp_path):
    plain = make_client(tmp_path)
    assert "secure" not in session_cookie_header(plain.post("/api/riders", json={"name": "A"})).lower()
    tls = make_client(tmp_path)
    tls.base_url = "https://testserver"
    assert "secure" in session_cookie_header(tls.post("/api/riders", json={"name": "B"})).lower()


def test_cookie_secure_setting_forces_it_on(tmp_path):
    settings = Settings(data_dir=str(tmp_path / "data"), static_dir=str(tmp_path / "missing"),
                        cookie_secure=True)
    client = TestClient(create_app(settings))
    assert "secure" in session_cookie_header(client.post("/api/riders", json={"name": "A"})).lower()


def test_forged_cookie_is_rejected(tmp_path):
    client = make_client(tmp_path)
    me = rider(client)
    token = client.cookies.get("auuki_session")
    client.cookies.set("auuki_session", token[:-1] + ("0" if token[-1] != "0" else "1"))
    assert client.get("/api/me").status_code == 401
    client.cookies.set("auuki_session", f"{me['id']}.9999999999.abc")
    assert client.get("/api/me").status_code == 401


def test_change_profile(tmp_path):
    client = make_client(tmp_path)
    rider(client, pin="1234")
    me = client.patch("/api/me", json={"name": "Mo", "ftp": 301, "weight": 71.5, "pin": ""}).json()
    # the PIN only changes through /api/me/pin, with the current PIN
    assert (me["name"], me["ftp"], me["weight"], me["hasPin"]) == ("Mo", 301, 71.5, True)
    assert client.patch("/api/me", json={"ftp": 5}).status_code == 422


def test_profiles_file_is_private_and_keys_never_returned(tmp_path):
    client = make_client(tmp_path)
    rider(client)
    me = with_intervals(client)["me"]
    path = tmp_path / "data" / "profiles.json"
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
    assert KEY in path.read_text()
    assert KEY not in json.dumps(me)
    assert KEY not in client.get("/api/me").text
    assert KEY not in client.get("/api/riders").text


def test_delete_rider_removes_rides(tmp_path):
    client = make_client(tmp_path)
    me = rider(client)
    add_ride(client)
    assert client.delete("/api/me").status_code == 200
    assert client.get("/api/riders").json() == []
    assert not (tmp_path / "data" / "rides" / me["id"]).exists()


# --- intervals.icu -------------------------------------------------------------------------

def test_connect_intervals_checks_the_key_and_suggests_ftp_and_weight(tmp_path):
    fake = FakeIntervals()
    client = make_client(tmp_path, intervals=fake)
    rider(client)
    result = client.put("/api/me/intervals", json={"apiKey": KEY}).json()
    assert result["me"]["intervals"] == {"connected": True, "athleteId": "i123"}
    assert result["athlete"] == {"ftp": 295, "weight": 72.4}
    request = fake.requests[0]
    assert request.url.path == "/api/v1/athlete/0"
    assert request.headers["authorization"] == "Basic " + base64.b64encode(f"API_KEY:{KEY}".encode()).decode()


def test_rejected_key_is_not_stored(tmp_path):
    client = make_client(tmp_path, intervals=FakeIntervals(status=401))
    rider(client)
    response = client.put("/api/me/intervals", json={"apiKey": KEY})
    assert response.status_code == 400
    assert response.json()["error"]["message"] == "INTERVALS_KEY_REJECTED"
    assert client.get("/api/me").json()["intervals"]["connected"] is False


def test_body_source_intervals(tmp_path):
    client = make_client(tmp_path)
    me = rider(client)
    assert me["bodySource"] == "manual"
    assert client.put("/api/me/body-source", json={"source": "intervals"}).status_code == 409
    with_intervals(client)
    me = client.put("/api/me/body-source", json={"source": "intervals"}).json()
    assert (me["bodySource"], me["ftp"], me["weight"]) == ("intervals", 295, 72.4)
    assert me["bodySyncedAt"] > 0

    client.patch("/api/me", json={"ftp": 200})
    me = client.post("/api/me/body/sync").json()
    assert me["ftp"] == 295

    # disconnecting the source goes back to manual, values stay
    me = client.delete("/api/me/intervals").json()
    assert (me["bodySource"], me["ftp"]) == ("manual", 295)


def test_body_source_garmin(tmp_path):
    client = make_client(tmp_path)
    rider(client)
    assert client.put("/api/me/body-source", json={"source": "garmin"}).status_code == 409
    client.post("/api/me/garmin", json={"email": "a@b.c", "password": "pw"})
    me = client.put("/api/me/body-source", json={"source": "garmin"}).json()
    assert (me["bodySource"], me["ftp"], me["weight"]) == ("garmin", 281, 70.6)
    me = client.delete("/api/me/garmin").json()
    assert me["bodySource"] == "manual"


def test_body_source_rejects_unknown(tmp_path):
    client = make_client(tmp_path)
    rider(client)
    assert client.put("/api/me/body-source", json={"source": "strava"}).status_code == 422
    assert client.post("/api/me/body/sync").json()["bodySource"] == "manual"


def test_garmin_body_settings_shapes():
    from app.garmin import body_settings
    assert body_settings([{"functionalThresholdPower": 250.4}], {"weight": 68000}) == {"ftp": 250, "weight": 68.0}
    assert body_settings({}, {}, lambda: {"userData": {"weight": 71000}}) == {"ftp": 0, "weight": 71.0}
    assert body_settings(None, None) == {"ftp": 0, "weight": 0.0}


def test_events_keep_only_workouts_with_a_file_or_steps(tmp_path):
    fake = FakeIntervals()
    client = make_client(tmp_path, intervals=fake)
    rider(client)
    with_intervals(client)
    events = client.get("/api/me/intervals/events?oldest=2026-11-23&newest=2026-11-29").json()
    assert [e["id"] for e in events] == [1, 4]
    assert base64.b64decode(events[0]["workout_file_base64"]) == ZWO
    assert set(events[0]) == {"id", "name", "start_date_local", "workout_file_base64", "workout_doc"}
    assert set(events[1]) == {"id", "name", "start_date_local", "workout_doc"}
    assert dict(fake.requests[-1].url.params) == {
        "oldest": "2026-11-23", "newest": "2026-11-29", "category": "WORKOUT", "ext": "zwo", "resolve": "true",
    }


def test_events_never_pass_on_athlete_settings(tmp_path):
    client = make_client(tmp_path, intervals=FakeIntervals())
    rider(client)
    with_intervals(client)
    doc = client.get("/api/me/intervals/events?oldest=2026-11-23&newest=2026-11-29").json()[0]["workout_doc"]
    assert set(doc) == {"steps", "description", "duration", "ftp", "target"}
    assert doc["steps"] == DOC["steps"]
    assert "i123" not in json.dumps(doc)
    assert client.get("/api/me/intervals/events?oldest=x&newest=y").status_code == 400


def test_riders_use_their_own_keys(tmp_path):
    fake = FakeIntervals()
    client = make_client(tmp_path, intervals=fake)
    rider(client)
    with_intervals(client)
    rider(client, name="Anna")
    assert client.get("/api/me/intervals/events?oldest=2026-11-23&newest=2026-11-29").status_code == 409


def test_intervals_unreachable_is_502(tmp_path):
    def down(request):
        raise httpx.ConnectError("down", request=request)

    client = make_client(tmp_path, intervals=down)
    rider(client)
    assert client.put("/api/me/intervals", json={"apiKey": KEY}).status_code == 502


# --- garmin ---------------------------------------------------------------------------------

def test_garmin_login_without_mfa_saves_tokens(tmp_path):
    garmin = FakeGarmin()
    client = make_client(tmp_path, garmin=garmin)
    me = rider(client)
    result = client.post("/api/me/garmin", json={"email": "me@example.com", "password": "pw"}).json()
    assert result["status"] == "ok"
    assert result["me"]["garmin"]["connected"] is True
    assert garmin.credentials == ("me@example.com", "pw", True)
    assert garmin.dumps == [str(tmp_path / "data" / "garmin" / me["id"])]
    assert "pw" not in (tmp_path / "data" / "profiles.json").read_text()


def test_garmin_login_with_mfa(tmp_path):
    garmin = FakeGarmin(mfa=True)
    client = make_client(tmp_path, garmin=garmin)
    rider(client)
    assert client.post("/api/me/garmin", json={"email": "a@b.c", "password": "pw"}).json()["status"] == "mfa"
    assert client.get("/api/me").json()["garmin"]["connected"] is False
    assert client.post("/api/me/garmin/mfa", json={"code": "000000"}).status_code == 502
    assert client.post("/api/me/garmin/mfa", json={"code": "123456"}).json()["me"]["garmin"]["connected"] is True


def test_garmin_login_failure(tmp_path):
    client = make_client(tmp_path, garmin=FakeGarmin(fail=True))
    rider(client)
    response = client.post("/api/me/garmin", json={"email": "a@b.c", "password": "pw"})
    assert response.status_code == 502


def test_garmin_disconnect(tmp_path):
    client = make_client(tmp_path)
    rider(client)
    client.post("/api/me/garmin", json={"email": "a@b.c", "password": "pw"})
    assert client.delete("/api/me/garmin").json()["garmin"]["connected"] is False


# --- rides ------------------------------------------------------------------------------------

def test_rides_are_stored_per_rider(tmp_path):
    client = make_client(tmp_path)
    rider(client)
    ride = add_ride(client, {"name": "Sweet spot", "duration": 3600, "power": 240.4, "evil": "x"})
    assert ride["name"] == "Sweet spot" and ride["power"] == 240
    assert "evil" not in ride
    assert ride["uploads"] == {"garmin": "none", "intervals": "none"}
    assert client.get("/api/me/rides").json() == [ride]
    assert client.get(f"/api/me/rides/{ride['id']}/file").content == b"FITDATA"

    rider(client, name="Anna")
    assert client.get("/api/me/rides").json() == []
    assert client.get(f"/api/me/rides/{ride['id']}/file").status_code == 404


def test_ride_keeps_its_planned_workout(tmp_path):
    client = make_client(tmp_path)
    rider(client)
    ride = add_ride(client, {"name": "Easy spin", "duration": 3500, "plannedId": 98765, "plannedDuration": "3600"})
    assert ride["plannedId"] == "98765" and ride["plannedDuration"] == 3600
    assert "plannedId" not in add_ride(client, {"name": "Free ride", "duration": 600})
    assert len(add_ride(client, {"name": "x", "plannedId": "9" * 200})["plannedId"]) == 64


def test_ride_ids_cannot_escape(tmp_path):
    client = make_client(tmp_path)
    rider(client)
    assert client.get("/api/me/rides/..%2F..%2Fprofiles/file").status_code == 404
    assert client.delete("/api/me/rides/../index").status_code == 404


def test_empty_ride_is_rejected(tmp_path):
    client = make_client(tmp_path)
    rider(client)
    response = client.post("/api/me/rides", files={"file": ("ride.fit", b"")},
                           data={"riderId": client.get("/api/me").json()["id"]})
    assert response.status_code == 400


def test_delete_ride(tmp_path):
    client = make_client(tmp_path)
    rider(client)
    ride = add_ride(client)
    assert client.delete(f"/api/me/rides/{ride['id']}").status_code == 200
    assert client.get("/api/me/rides").json() == []


def test_upload_ride_to_garmin(tmp_path):
    garmin = FakeGarmin()
    client = make_client(tmp_path, garmin=garmin)
    me = rider(client)
    ride = add_ride(client)
    assert client.post(f"/api/me/rides/{ride['id']}/upload/garmin").status_code == 409

    client.post("/api/me/garmin", json={"email": "a@b.c", "password": "pw"})
    result = client.post(f"/api/me/rides/{ride['id']}/upload/garmin").json()
    assert result["uploads"]["garmin"] == "done"
    assert garmin.uploads == [b"FITDATA"]


def test_garmin_upload_after_restart_uses_saved_tokens(tmp_path):
    garmin = FakeGarmin()
    client = make_client(tmp_path, garmin=garmin)
    me = rider(client)
    client.post("/api/me/garmin", json={"email": "a@b.c", "password": "pw"})
    ride = add_ride(client)

    restarted = make_client(tmp_path, garmin=garmin)
    restarted.cookies = client.cookies
    assert restarted.post(f"/api/me/rides/{ride['id']}/upload/garmin").json()["uploads"]["garmin"] == "done"
    assert garmin.logins[-1] == str(tmp_path / "data" / "garmin" / me["id"])


def test_garmin_duplicate_counts_as_done(tmp_path):
    client = make_client(tmp_path, garmin=FakeGarmin(upload_error=RuntimeError("409 Client Error: Conflict")))
    rider(client)
    client.post("/api/me/garmin", json={"email": "a@b.c", "password": "pw"})
    ride = add_ride(client)
    assert client.post(f"/api/me/rides/{ride['id']}/upload/garmin").json()["uploads"]["garmin"] == "done"


def test_failed_upload_is_marked(tmp_path):
    client = make_client(tmp_path, garmin=FakeGarmin(upload_error=RuntimeError("500")))
    rider(client)
    client.post("/api/me/garmin", json={"email": "a@b.c", "password": "pw"})
    ride = add_ride(client)
    assert client.post(f"/api/me/rides/{ride['id']}/upload/garmin").status_code == 502
    assert client.get("/api/me/rides").json()[0]["uploads"]["garmin"] == "failed"


def test_upload_ride_to_intervals(tmp_path):
    fake = FakeIntervals()
    client = make_client(tmp_path, intervals=fake)
    rider(client)
    with_intervals(client)
    ride = add_ride(client, {"name": "Sweet spot 2x25"})
    assert client.post(f"/api/me/rides/{ride['id']}/upload/intervals").json()["uploads"]["intervals"] == "done"
    request = fake.requests[-1]
    assert request.url.path == "/api/v1/athlete/i123/activities"
    assert request.url.params["name"] == "Sweet spot 2x25"
    assert b"FITDATA" in request.content


def test_unknown_api_path_is_404(tmp_path):
    assert make_client(tmp_path).get("/api/rpc").status_code == 404


def test_ride_upload_requires_the_recording_owner(tmp_path):
    client = make_client(tmp_path)
    owner = rider(client)
    rider(client, name="Second rider")
    files = {"file": ("ride.fit", b"FITDATA")}
    assert client.post("/api/me/rides", files=files).status_code == 422
    response = client.post("/api/me/rides", files=files, data={"riderId": owner["id"]})
    assert response.status_code == 409
    assert client.get("/api/me/rides").json() == []


def test_same_recording_is_stored_once(tmp_path):
    client = make_client(tmp_path)
    me = rider(client)
    form = {"riderId": me["id"], "clientId": "5f0c6c1e-2b8a-4c4e-9a51-0d6b2f6a9e11",
            "summary": json.dumps({"name": "Sweet spot", "duration": 3600})}
    first = client.post("/api/me/rides", files={"file": ("ride.fit", b"FITDATA")}, data=form)
    again = client.post("/api/me/rides", files={"file": ("ride.fit", b"FITDATA")}, data=form)
    assert first.status_code == again.status_code == 200
    assert again.json()["id"] == first.json()["id"]
    assert len(client.get("/api/me/rides").json()) == 1
    assert len(list((tmp_path / "data" / "rides" / me["id"]).glob("*.fit"))) == 1


def test_invalid_client_id_is_rejected(tmp_path):
    client = make_client(tmp_path)
    me = rider(client)
    response = client.post("/api/me/rides", files={"file": ("ride.fit", b"FITDATA")},
                           data={"riderId": me["id"], "clientId": "../x"})
    assert response.status_code == 400
