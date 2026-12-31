"""HTTP GET for eqlwiki with a hard deadline.

urllib's timeout does not always cover DNS or a stalled TLS handshake. A daemon
thread plus join keeps mob, item, and quest detail from hanging the UI.
"""
from __future__ import annotations

import threading
import urllib.request
from typing import Any


def ssl_context():
    try:
        import ssl
        import certifi

        return ssl.create_default_context(cafile=certifi.where())
    except Exception:
        try:
            import ssl

            return ssl.create_default_context()
        except Exception:
            return None


def http_get(
    url: str,
    *,
    timeout: float = 12.0,
    user_agent: str = "EQ-Legends-BiS",
    accept: str = "*/*",
) -> bytes | None:
    """Return response bytes, or None when the request fails or exceeds the deadline."""
    box: dict[str, Any] = {}

    def run() -> None:
        req = urllib.request.Request(url, headers={"User-Agent": user_agent, "Accept": accept})
        ctx = ssl_context()
        try:
            with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
                box["data"] = resp.read()
        except Exception:
            box["data"] = None

    thread = threading.Thread(target=run, name="eq-wiki-http", daemon=True)
    thread.start()
    thread.join(max(0.1, float(timeout)) + 1.0)
    if thread.is_alive():
        return None
    data = box.get("data")
    return bytes(data) if isinstance(data, (bytes, bytearray)) else None
