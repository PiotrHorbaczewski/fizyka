import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import time
from contextlib import contextmanager
from datetime import datetime, timezone
from http.cookies import CookieError, SimpleCookie
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit


ROOT_DIR = Path(__file__).resolve().parent
STATIC_FILES = {"/index.html", "/auth.js", "/auth.css"}
SERVER_ADDRESS = "127.0.0.1"
MAX_REQUEST_SIZE = 2 * 1024 * 1024
SESSION_LIFETIME = 14 * 24 * 60 * 60
PASSWORD_ITERATIONS = 310_000
EMAIL_PATTERN = re.compile(r"^[^@\s]{1,64}@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$")
LOCAL_HOSTS = {"localhost", "127.0.0.1"}


def get_data_directory():
    override = os.environ.get("BLUEPACE_DATA_DIR")
    if override:
        return Path(override).expanduser()

    local_app_data = os.environ.get("LOCALAPPDATA")
    if local_app_data:
        return Path(local_app_data) / "BLUEPACE"
    return Path.home() / "AppData" / "Local" / "BLUEPACE"


DATA_DIR = get_data_directory()
DATABASE_PATH = DATA_DIR / "bluepace.sqlite3"


@contextmanager
def database():
    connection = sqlite3.connect(DATABASE_PATH, timeout=10)
    connection.row_factory = sqlite3.Row
    try:
        connection.execute("PRAGMA foreign_keys = ON")
        yield connection
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()


def initialise_database():
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    with database() as connection:
        connection.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY,
                email TEXT NOT NULL UNIQUE,
                salt BLOB NOT NULL,
                password_hash BLOB NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS sessions (
                token_hash BLOB PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                expires_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS saved_competitions (
                user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
                payload TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            """
        )


def derive_password(password, salt):
    return hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt, PASSWORD_ITERATIONS
    )


def validate_competitions(value):
    if not isinstance(value, list):
        return None, "Nieprawidłowa lista zawodów."

    normalized = []
    seen_ids = set()
    for competition in value:
        if not isinstance(competition, dict):
            return None, "Nieprawidłowe dane zawodów."
        competition_id = competition.get("id")
        name = competition.get("name")
        date = competition.get("date")
        starts = competition.get("starts")
        if (
            not isinstance(competition_id, str)
            or not competition_id
            or len(competition_id) > 128
            or competition_id in seen_ids
            or not isinstance(name, str)
            or len(name) > 160
            or not isinstance(date, str)
            or len(date) > 10
            or not isinstance(starts, list)
        ):
            return None, "Sprawdź dane zawodów i spróbuj ponownie."
        if date:
            try:
                datetime.strptime(date, "%Y-%m-%d")
            except ValueError:
                return None, "Data zawodów ma nieprawidłowy format."
        seen_ids.add(competition_id)

        normalized_starts = []
        for start in starts:
            if not isinstance(start, dict):
                return None, "Nieprawidłowe dane startu."
            start_id = start.get("id")
            label = start.get("label")
            target_time = start.get("targetTime")
            achieved_time = start.get("achievedTime")
            if (
                not isinstance(start_id, str)
                or not start_id
                or len(start_id) > 128
                or start_id in seen_ids
                or not isinstance(label, str)
                or len(label) > 120
                or not isinstance(target_time, str)
                or len(target_time) > 32
                or not isinstance(achieved_time, str)
                or len(achieved_time) > 32
            ):
                return None, "Sprawdź dane startów i spróbuj ponownie."
            seen_ids.add(start_id)
            normalized_starts.append(
                {
                    "id": start_id,
                    "label": label,
                    "targetTime": target_time,
                    "achievedTime": achieved_time,
                }
            )
        normalized.append(
            {
                "id": competition_id,
                "name": name,
                "date": date,
                "starts": normalized_starts,
            }
        )
    return normalized, None


class BluepaceHandler(SimpleHTTPRequestHandler):
    server_version = "BLUEPACE"
    sys_version = ""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT_DIR), **kwargs)

    def serve_static_file(self, head_only=False):
        path = urlsplit(self.path).path
        if path == "/":
            self.path = "/index.html"
        elif path not in STATIC_FILES:
            self.send_error(404, "Not found")
            return
        if head_only:
            super().do_HEAD()
        else:
            super().do_GET()

    def send_json(self, status, payload, extra_headers=None):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        for name, value in extra_headers or []:
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    def read_json(self):
        content_type = self.headers.get("Content-Type", "").split(";", 1)[0].strip().lower()
        if content_type != "application/json":
            self.send_json(415, {"error": "Żądanie musi zawierać dane JSON."})
            return None
        try:
            content_length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self.send_json(400, {"error": "Nieprawidłowy rozmiar żądania."})
            return None
        if content_length <= 0:
            self.send_json(400, {"error": "Brak danych żądania."})
            return None
        if content_length > MAX_REQUEST_SIZE:
            self.send_json(413, {"error": "Dane są zbyt duże."})
            return None
        try:
            payload = json.loads(self.rfile.read(content_length).decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self.send_json(400, {"error": "Nieprawidłowe dane JSON."})
            return None
        if not isinstance(payload, dict):
            self.send_json(400, {"error": "Nieprawidłowe dane żądania."})
            return None
        return payload

    def local_request_is_valid(self):
        host_header = self.headers.get("Host", "")
        try:
            host = urlsplit(f"//{host_header}").hostname
        except ValueError:
            return False
        if host not in LOCAL_HOSTS:
            return False
        origin = self.headers.get("Origin")
        if not origin:
            return True
        try:
            parsed_origin = urlsplit(origin)
            return (
                parsed_origin.scheme == "http"
                and parsed_origin.netloc.lower() == host_header.lower()
                and parsed_origin.hostname in LOCAL_HOSTS
            )
        except ValueError:
            return False

    def session_token(self):
        cookie = SimpleCookie()
        try:
            cookie.load(self.headers.get("Cookie", ""))
        except CookieError:
            return None
        morsel = cookie.get("bluepace_session")
        return morsel.value if morsel else None

    def authenticated_user(self):
        token = self.session_token()
        if not token:
            return None
        token_hash = hashlib.sha256(token.encode("utf-8")).digest()
        with database() as connection:
            row = connection.execute(
                """
                SELECT users.id, users.email, sessions.expires_at
                FROM sessions
                JOIN users ON users.id = sessions.user_id
                WHERE sessions.token_hash = ?
                """,
                (token_hash,),
            ).fetchone()
            if row is None:
                return None
            if row["expires_at"] <= int(time.time()):
                connection.execute(
                    "DELETE FROM sessions WHERE token_hash = ?", (token_hash,)
                )
                return None
        return {"id": row["id"], "email": row["email"]}

    def issue_session(self, user_id):
        token = secrets.token_urlsafe(32)
        token_hash = hashlib.sha256(token.encode("ascii")).digest()
        with database() as connection:
            connection.execute(
                "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)",
                (token_hash, user_id, int(time.time()) + SESSION_LIFETIME),
            )
        cookie = (
            f"bluepace_session={token}; Path=/; HttpOnly; SameSite=Lax; Secure; "
            f"Max-Age={SESSION_LIFETIME}"
        )
        return [("Set-Cookie", cookie)]

    def do_GET(self):
        path = urlsplit(self.path).path
        if not path.startswith("/api/"):
            self.serve_static_file()
            return
        if not self.local_request_is_valid():
            self.send_json(403, {"error": "Dostęp do lokalnego API jest niedozwolony."})
            return
        if path == "/api/session":
            self.send_json(200, {"user": self.authenticated_user()})
            return
        if path == "/api/competitions":
            user = self.authenticated_user()
            if user is None:
                self.send_json(401, {"error": "Zaloguj się, aby otworzyć zapisane zawody."})
                return
            with database() as connection:
                row = connection.execute(
                    "SELECT payload FROM saved_competitions WHERE user_id = ?",
                    (user["id"],),
                ).fetchone()
            competitions = json.loads(row["payload"]) if row else []
            self.send_json(
                200,
                {"competitions": competitions, "hasSaved": row is not None},
            )
            return
        self.send_json(404, {"error": "Nie znaleziono tej ścieżki API."})

    def do_HEAD(self):
        self.serve_static_file(head_only=True)

    def do_POST(self):
        path = urlsplit(self.path).path
        if not self.local_request_is_valid():
            self.send_json(403, {"error": "Dostęp do lokalnego API jest niedozwolony."})
            return
        if path not in {"/api/register", "/api/login", "/api/logout"}:
            self.send_json(404, {"error": "Nie znaleziono tej ścieżki API."})
            return

        payload = self.read_json()
        if payload is None:
            return
        if path == "/api/register":
            self.register(payload)
        elif path == "/api/login":
            self.login(payload)
        else:
            self.logout()

    def register(self, payload):
        email = payload.get("email")
        password = payload.get("password")
        if not isinstance(email, str) or not EMAIL_PATTERN.fullmatch(email.strip()):
            self.send_json(400, {"error": "Wpisz poprawny adres e-mail."})
            return
        if not isinstance(password, str) or not 10 <= len(password) <= 128:
            self.send_json(400, {"error": "Hasło musi mieć od 10 do 128 znaków."})
            return

        email = email.strip().lower()
        salt = secrets.token_bytes(16)
        password_hash = derive_password(password, salt)
        try:
            with database() as connection:
                cursor = connection.execute(
                    """
                    INSERT INTO users (email, salt, password_hash, created_at)
                    VALUES (?, ?, ?, ?)
                    """,
                    (
                        email,
                        salt,
                        password_hash,
                        datetime.now(timezone.utc).isoformat(timespec="seconds"),
                    ),
                )
                user_id = cursor.lastrowid
        except sqlite3.IntegrityError:
            self.send_json(409, {"error": "Konto z tym adresem e-mail już istnieje."})
            return

        headers = self.issue_session(user_id)
        self.send_json(201, {"user": {"id": user_id, "email": email}}, headers)

    def login(self, payload):
        email = payload.get("email")
        password = payload.get("password")
        if (
            not isinstance(email, str)
            or len(email) > 254
            or not EMAIL_PATTERN.fullmatch(email.strip())
            or not isinstance(password, str)
        ):
            self.send_json(400, {"error": "Wpisz e-mail i hasło."})
            return
        if not 10 <= len(password) <= 128:
            self.send_json(401, {"error": "Nieprawidłowy e-mail lub hasło."})
            return
        with database() as connection:
            row = connection.execute(
                "SELECT id, email, salt, password_hash FROM users WHERE email = ?",
                (email.strip().lower(),),
            ).fetchone()
        salt = row["salt"] if row else b"\0" * 16
        expected_hash = row["password_hash"] if row else b"\0" * 32
        valid_password = hmac.compare_digest(derive_password(password, salt), expected_hash)
        if row is None or not valid_password:
            self.send_json(401, {"error": "Nieprawidłowy e-mail lub hasło."})
            return

        headers = self.issue_session(row["id"])
        self.send_json(
            200,
            {"user": {"id": row["id"], "email": row["email"]}},
            headers,
        )

    def logout(self):
        token = self.session_token()
        if token:
            token_hash = hashlib.sha256(token.encode("utf-8")).digest()
            with database() as connection:
                connection.execute(
                    "DELETE FROM sessions WHERE token_hash = ?", (token_hash,)
                )
        self.send_json(
            200,
            {"ok": True},
            [
                (
                    "Set-Cookie",
                    "bluepace_session=; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=0",
                )
            ],
        )

    def do_PUT(self):
        path = urlsplit(self.path).path
        if not self.local_request_is_valid():
            self.send_json(403, {"error": "Dostęp do lokalnego API jest niedozwolony."})
            return
        if path != "/api/competitions":
            self.send_json(404, {"error": "Nie znaleziono tej ścieżki API."})
            return
        user = self.authenticated_user()
        if user is None:
            self.send_json(401, {"error": "Zaloguj się, aby zapisać zawody."})
            return

        payload = self.read_json()
        if payload is None:
            return
        competitions, error = validate_competitions(payload.get("competitions"))
        if error:
            self.send_json(400, {"error": error})
            return
        serialized = json.dumps(competitions, ensure_ascii=False, separators=(",", ":"))
        updated_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
        with database() as connection:
            connection.execute(
                """
                INSERT INTO saved_competitions (user_id, payload, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(user_id) DO UPDATE SET
                    payload = excluded.payload,
                    updated_at = excluded.updated_at
                """,
                (user["id"], serialized, updated_at),
            )
        self.send_json(200, {"ok": True})

    def log_message(self, format_string, *args):
        super().log_message(format_string, *args)


def main():
    initialise_database()
    port = int(os.environ.get("BLUEPACE_PORT", "5000"))
    server = ThreadingHTTPServer((SERVER_ADDRESS, port), BluepaceHandler)
    server.daemon_threads = True
    print(f"BLUEPACE działa lokalnie: http://localhost:{port}")
    print(f"Baza kont i zawodów: {DATABASE_PATH}")
    print("Zatrzymaj serwer klawiszami Ctrl+C.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nZamykanie BLUEPACE.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
