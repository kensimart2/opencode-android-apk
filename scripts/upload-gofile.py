#!/usr/bin/env python3
"""Upload a file to GoFile (https://gofile.io) and print the download page link.

Usage:
    python3 scripts/upload-gofile.py /path/to/opencode-android-v5.1.0-arm64-v8a.apk

Anonymous uploads are attempted first; set GOFILE_TOKEN in the environment to
authenticate (GoFile account API token) when guest uploads are rejected.
Only the Python standard library + curl (for the streaming multipart upload)
are required. Exit code 0 and the share link on stdout on success.
"""

import json
import os
import subprocess
import sys
import urllib.request


def _normalize_server(name: str) -> str:
    # Normalize variants ("store1", "store1.gofile.io", "https://store1.gofile.io/").
    server = name.strip().rstrip("/")
    for prefix in ("https://", "http://"):
        if server.startswith(prefix):
            server = server[len(prefix):]
    if server.endswith(".gofile.io"):
        server = server[: -len(".gofile.io")]
    return server


def parse_servers(payload) -> list:
    """Extract upload server names from a GoFile /servers payload (deduped, order preserved).

    Current API shape: {"data": {"servers": [{"name": "store-eu-par-6", "zone": "eu"}, ...]}}
    Legacy shape:      {"data": {"server": "store1"}}
    """
    data = payload.get("data") or {}
    out = []
    seen = set()

    def add(raw):
        if isinstance(raw, dict):
            name = (raw.get("name") or "").strip()
        elif isinstance(raw, str):
            name = raw.strip()
        else:
            name = ""
        if name:
            normalized = _normalize_server(name)
            if normalized not in seen:
                seen.add(normalized)
                out.append(normalized)

    legacy = data.get("server") or ""
    if isinstance(legacy, str) and legacy.strip():
        add(legacy)
    for key in ("servers", "serversAllZone"):
        for entry in data.get(key) or []:
            add(entry)
    if not out:
        raise RuntimeError(f"GoFile /servers returned no server: {payload!r}"[:500])
    return out


def parse_server(payload) -> str:
    return parse_servers(payload)[0]


def fetch_servers() -> list:
    with urllib.request.urlopen("https://api.gofile.io/servers", timeout=60) as resp:
        payload = json.load(resp)
    return parse_servers(payload)


def upload(path: str, server: str) -> str:
    url = f"https://{server}.gofile.io/contents/uploadFiles"
    cmd = ["curl", "-sS", "--fail-with-body", "--max-time", "1800",
           "-F", f"file=@{path}", url]
    token = os.environ.get("GOFILE_TOKEN", "").strip()
    if token:
        cmd[1:1] = ["-H", f"Authorization: Bearer {token}"]
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        detail = " | ".join(p.strip() for p in (proc.stderr.strip(), proc.stdout.strip()) if p)[:500]
        raise RuntimeError(f"curl upload failed (exit {proc.returncode}): {detail}")
    try:
        payload = json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        raise RuntimeError(f"GoFile upload returned non-JSON output: {proc.stdout[:500]!r}") from exc
    data = payload.get("data") or {}
    link = data.get("downloadPage") or data.get("directLink") or ""
    if payload.get("status") != "ok" or not link:
        raise RuntimeError(f"GoFile upload rejected: {json.dumps(payload)[:500]}")
    return link


def main(argv) -> int:
    if len(argv) != 2:
        print(__doc__, file=sys.stderr)
        return 2
    path = argv[1]
    if not os.path.isfile(path):
        print(f"error: file not found: {path}", file=sys.stderr)
        return 2
    try:
        # A listed server may reject uploads (e.g. HTTP 404) — try the next
        # ones in order before giving up. Attempts are fast when rejected
        # up-front; a successful attempt streams the whole file.
        servers = fetch_servers()
        errors = []
        link = ""
        for server in servers[:5]:
            try:
                link = upload(path, server)
                break
            except Exception as exc:
                errors.append(f"{server}: {exc}")
        if not link:
            raise RuntimeError("; ".join(errors)[:900])
    except Exception as exc:  # best-effort mirror: report and exit non-zero
        print(f"error: GoFile upload failed: {exc}", file=sys.stderr)
        if os.environ.get("GITHUB_ACTIONS"):
            # Surface the API error as a workflow annotation (visible without raw logs).
            print(f"::error::GoFile upload failed: {exc}", file=sys.stderr)
        return 1
    print(link)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
