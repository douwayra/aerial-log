from __future__ import annotations

import ctypes
import ipaddress
import json
import logging
import mimetypes
import os
import re
import sys
import threading
import urllib.error
import urllib.parse
import urllib.request
import uuid
import webbrowser
from functools import partial
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path, PurePosixPath
from typing import Any

from api.report import MAX_REQUEST_BYTES, ReportInputError, build_pdf


APP_ID = "aerial-log-desktop"
APP_NAME = "Aerial Log"
INSTANCE_ID = os.environ.get("AERIAL_LOG_INSTANCE_ID") or uuid.uuid4().hex
DEFAULT_PORT = 8765
PORT_SCAN_COUNT = 32
ASSET_ROOT = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent)).resolve()
APP_DATA_ROOT = Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData" / "Local"))
APP_DATA_DIR = APP_DATA_ROOT / "Aerial Log"
PORT_FILE = APP_DATA_DIR / "server-port.txt"
LOG_FILE = APP_DATA_DIR / "logs" / "aerial-log.log"

_LOG = logging.getLogger(APP_ID)


def _send_json(handler: BaseHTTPRequestHandler, status: int, payload: dict[str, Any]) -> None:
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Content-Length", str(len(body)))
    handler.send_header("Cache-Control", "no-store")
    handler.send_header("X-Content-Type-Options", "nosniff")
    handler.end_headers()
    handler.wfile.write(body)


def _is_same_origin(handler: BaseHTTPRequestHandler) -> bool:
    origin = handler.headers.get("Origin")
    host = handler.headers.get("Host")
    if not origin or not host:
        return True
    try:
        parsed = urllib.parse.urlsplit(origin)
    except ValueError:
        return False
    return parsed.scheme == "http" and parsed.netloc.casefold() == host.casefold()


class LocalRequestHandler(BaseHTTPRequestHandler):
    server_version = "AerialLogDesktop/1.0"
    sys_version = ""

    def __init__(self, *args: Any, static_root: Path, **kwargs: Any) -> None:
        self.static_root = static_root
        super().__init__(*args, **kwargs)

    def log_message(self, format: str, *args: Any) -> None:
        _LOG.info("%s - %s", self.address_string(), format % args)

    def _is_loopback(self) -> bool:
        try:
            return ipaddress.ip_address(self.client_address[0]).is_loopback
        except ValueError:
            return False

    def _send_error_json(self, status: int, message: str) -> None:
        _send_json(self, status, {"error": message})

    def _serve_static_file(self, url_path: str) -> None:
        decoded_path = urllib.parse.unquote(url_path)
        relative = PurePosixPath(decoded_path.lstrip("/"))
        if any(part in {"", ".", ".."} for part in relative.parts):
            self.send_error(404)
            return

        candidate = (self.static_root / Path(*relative.parts)).resolve()
        try:
            if os.path.commonpath((str(self.static_root), str(candidate))) != str(self.static_root):
                self.send_error(404)
                return
        except ValueError:
            self.send_error(404)
            return

        if candidate.is_dir():
            candidate = candidate / "index.html"
        if not candidate.is_file():
            self.send_error(404)
            return

        try:
            content = candidate.read_bytes()
        except OSError:
            _LOG.exception("Unable to read static asset %s", candidate)
            self.send_error(500)
            return

        content_type = mimetypes.guess_type(candidate.name)[0] or "application/octet-stream"
        if candidate.suffix.lower() in {".js", ".mjs"}:
            content_type = "text/javascript"
        elif candidate.suffix.lower() == ".css":
            content_type = "text/css"
        elif candidate.suffix.lower() == ".html":
            content_type = "text/html"

        self.send_response(200)
        self.send_header("Content-Type", f"{content_type}; charset=utf-8" if content_type.startswith(
            ("text/", "application/javascript")
        ) else content_type)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(content)

    def do_GET(self) -> None:
        if not self._is_loopback():
            self._send_error_json(403, "Accès local uniquement.")
            return

        url_path = urllib.parse.urlsplit(self.path).path
        if url_path == "/api/health":
            _send_json(self, 200, {
                "status": "ok",
                "mode": "offline",
                "application": APP_ID,
                "instanceId": INSTANCE_ID,
                "addr": f"{self.server.server_address[0]}:{self.server.server_address[1]}",
                "dataDir": str(APP_DATA_DIR),
            })
            return
        if url_path == "/api/report":
            self.send_response(405)
            self.send_header("Allow", "POST")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if url_path == "/api/shutdown":
            self.send_response(405)
            self.send_header("Allow", "POST")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if url_path == "/":
            self.send_response(302)
            self.send_header("Location", "/AeralPilot/")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        self._serve_static_file(url_path)

    def do_POST(self) -> None:
        if not self._is_loopback() or not _is_same_origin(self):
            self._send_error_json(403, "Accès local uniquement.")
            return

        url_path = urllib.parse.urlsplit(self.path).path
        if url_path == "/api/shutdown":
            _send_json(self, 202, {"status": "stopping"})
            threading.Thread(target=self.server.shutdown, daemon=True).start()
            return
        if url_path != "/api/report":
            self._send_error_json(404, "Route locale introuvable.")
            return
        if "application/json" not in self.headers.get("Content-Type", "").lower():
            self._send_error_json(415, "Envoyez les données du rapport au format JSON.")
            return

        try:
            content_length = int(self.headers.get("Content-Length", ""))
        except ValueError:
            self._send_error_json(411, "La taille de la requête est manquante ou invalide.")
            return
        if content_length < 1 or content_length > MAX_REQUEST_BYTES:
            self._send_error_json(413, "Le rapport dépasse la taille autorisée.")
            return

        raw_body = self.rfile.read(content_length)
        if len(raw_body) != content_length:
            self._send_error_json(400, "La requête reçue est incomplète.")
            return

        try:
            payload = json.loads(raw_body)
            pdf = build_pdf(payload)
        except (json.JSONDecodeError, UnicodeDecodeError):
            self._send_error_json(400, "Le contenu JSON du rapport est invalide.")
            return
        except ReportInputError as error:
            self._send_error_json(400, str(error))
            return
        except Exception:
            _LOG.exception("Local PDF generation failed")
            self._send_error_json(500, "Impossible de générer le rapport PDF localement.")
            return

        file_name = re.sub(
            r"[^A-Za-z0-9._-]+", "_", payload["fileName"]
        ).strip("._") or "aerial-log"
        filename = f"{file_name}_{payload['module']}_rapport.pdf"
        fallback_name = re.sub(r"[^A-Za-z0-9._-]", "_", filename)
        self.send_response(200)
        self.send_header("Content-Type", "application/pdf")
        self.send_header(
            "Content-Disposition",
            f'attachment; filename="{fallback_name}"; '
            f"filename*=UTF-8''{urllib.parse.quote(filename)}",
        )
        self.send_header("Content-Length", str(len(pdf)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(pdf)


class LocalHTTPServer(ThreadingHTTPServer):
    daemon_threads = True


def create_server(static_root: Path, port: int = 0) -> LocalHTTPServer:
    request_handler = partial(LocalRequestHandler, static_root=static_root.resolve())
    return LocalHTTPServer(("127.0.0.1", port), request_handler)


def _load_saved_port() -> int | None:
    try:
        port = int(PORT_FILE.read_text(encoding="ascii").strip())
    except (OSError, ValueError):
        return None
    return port if 1024 <= port <= 65535 else None


def _is_existing_instance(port: int) -> bool:
    url = f"http://127.0.0.1:{port}/api/health"
    try:
        with urllib.request.urlopen(url, timeout=0.5) as response:
            health = json.load(response)
    except (OSError, urllib.error.URLError, json.JSONDecodeError):
        return False
    return health.get("application") == APP_ID


def _save_port(port: int) -> None:
    APP_DATA_DIR.mkdir(parents=True, exist_ok=True)
    temporary_path = PORT_FILE.with_suffix(".tmp")
    temporary_path.write_text(str(port), encoding="ascii")
    temporary_path.replace(PORT_FILE)


def _show_error(message: str) -> None:
    try:
        ctypes.windll.user32.MessageBoxW(None, message, APP_NAME, 0x10)
    except (AttributeError, OSError):
        _LOG.error("%s", message)


def _configure_logging() -> None:
    log_path = LOG_FILE
    try:
        log_path.parent.mkdir(parents=True, exist_ok=True)
    except OSError:
        log_path = Path(__file__).resolve().with_name("aerial-log.log")
    logging.basicConfig(
        filename=str(log_path),
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(message)s",
        encoding="utf-8",
    )


def run() -> int:
    _configure_logging()
    saved_port = _load_saved_port()
    ports = list(dict.fromkeys(
        ([saved_port] if saved_port is not None else [])
        + list(range(DEFAULT_PORT, DEFAULT_PORT + PORT_SCAN_COUNT))
    ))

    server: LocalHTTPServer | None = None
    for port in ports:
        try:
            server = create_server(ASSET_ROOT, port)
            break
        except OSError:
            if port == saved_port and _is_existing_instance(port):
                if os.environ.get("AERIAL_LOG_NO_BROWSER") != "1":
                    webbrowser.open(f"http://127.0.0.1:{port}/")
                return 0

    if server is None:
        _show_error("Impossible de démarrer Aerial Log : aucun port local disponible.")
        return 1

    port = server.server_address[1]
    try:
        _save_port(port)
    except OSError:
        server.server_close()
        _LOG.exception("Unable to save the local server port")
        _show_error("Impossible d’enregistrer la configuration locale d’Aerial Log.")
        return 1

    url = f"http://127.0.0.1:{port}/"
    _LOG.info("Starting offline server at %s", url)
    try:
        if os.environ.get("AERIAL_LOG_NO_BROWSER") != "1" and not webbrowser.open(url):
            _show_error(f"Le navigateur n’a pas pu être ouvert automatiquement.\nOuvrez : {url}")
        server.serve_forever()
    except (OSError, KeyboardInterrupt):
        _LOG.exception("The offline server stopped unexpectedly")
        _show_error("Le serveur local Aerial Log s’est arrêté de manière inattendue.")
        return 1
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(run())
    except Exception:
        _configure_logging()
        _LOG.exception("Aerial Log failed to start")
        _show_error("Aerial Log n’a pas pu démarrer. Consultez le journal local pour plus de détails.")
        raise SystemExit(1)
