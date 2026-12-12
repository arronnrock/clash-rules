#!/usr/bin/env python3
"""Loopback-only managed profile service; credentials stay in its state dir."""
import fcntl
import hmac
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit
from urllib.request import urlopen

BASE = Path(os.environ.get("SURGE_GATEWAY_HOME", "/var/lib/surge-profile-gateway"))
SOURCE = "http://127.0.0.1:3000/download/collection/All/Surge?noCache=true"


def refresh():
    BASE.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (BASE / "refresh.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        with urlopen(SOURCE, timeout=20) as response:
            nodes = response.read(4 * 1024 * 1024 + 1)
        if not nodes or len(nodes) > 4 * 1024 * 1024:
            raise ValueError("invalid node list size")
        with tempfile.TemporaryDirectory(dir=BASE) as tmp:
            path = Path(tmp)
            (path / "nodes").write_bytes(nodes)
            rendered = subprocess.run(
                [sys.executable, str(BASE / "render_surge.py"), str(BASE / "surge.conf"), str(path / "nodes")],
                check=True, capture_output=True, timeout=10,
            ).stdout
            (path / "profile").write_bytes(rendered)
            os.chmod(path / "profile", 0o600)
            os.replace(path / "profile", BASE / "profile.conf")


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def respond(self, body):
        parsed = urlsplit(self.path)
        if parsed.path != "/surge-v2.conf":
            self.send_error(404)
            return
        try:
            expected = (BASE / "token").read_text().strip()
            supplied = parse_qs(parsed.query).get("token", [""])[0]
            if not expected or not hmac.compare_digest(expected, supplied):
                self.send_error(404)
                return
            if body and self.headers.get("X-Proxy-Config-Health") != "1":
                refresh()
            managed = (BASE / "managed-url").read_text().strip()
            if not managed.startswith("https://"):
                raise ValueError("invalid managed URL")
            data = ("#!MANAGED-CONFIG " + managed + " interval=10800 strict=false\n").encode() + (BASE / "profile.conf").read_bytes()
        except Exception:
            self.send_error(503, "Surge node refresh failed; previous profile retained")
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("profile-update-interval", "1")
        self.end_headers()
        if body:
            self.wfile.write(data)

    def do_GET(self):
        self.respond(True)

    def do_HEAD(self):
        self.respond(False)


if __name__ == "__main__":
    if sys.argv[1:] == ["refresh"]:
        refresh()
    elif not sys.argv[1:]:
        ThreadingHTTPServer(("127.0.0.1", 23134), Handler).serve_forever()
    else:
        sys.exit("usage: gateway.py [refresh]")
