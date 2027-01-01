#!/usr/bin/env python3
"""Upload a file to GoFile (https://gofile.io) and print the download page link.

Usage:
    python3 scripts/upload-gofile.py /path/to/opencode-android-v5.1.0-arm64-v8a.apk

Current GoFile flow (verified against live clients in 2026):
  1. Create a guest account: POST https://api.gofile.io/accounts  -> data.token
     (or set GOFILE_TOKEN in the environment to use an existing account token;
      the token is sent, never printed)
  2. Upload: POST https://upload.gofile.io/uploadfile as multipart/form-data
     with fields token=<account token> and file=<the file>, plus header
     Authorization: Bearer <account token>. Regional hosts
     (upload-na-phx.gofile.io, upload-eu-par.gofile.io, ...) are tried as
     fallbacks when the primary host rejects the request up-front.

Only the Python standard library + curl (for the streaming multipart upload)
are required. Exit code 0 and the share link on stdout on success. When run
under GitHub Actions, failures are also emitted as ::error:: annotations.
"""

import json
import os
import subprocess
import sys
import urllib.request

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

UPLOAD_URLS = (
    "https://upload.gofile.io/uploadfile",
    "https://upload-na-phx.gofile.io/uploadfile",
    "https://upload-eu-par.gofile.io/uploadfile",
    "https://upload-ap-sgp.gofile.io/uploadfile",
)

ACCOUNTS_URL = "https://api.gofile.io/accounts"


def parse_account_token(payload) -> str:
    data = payload.get("data") or {}
    token = data.get("token") or ""
    if payload.get("status") != "ok" or not isinstance(token, str) or not token.strip():
        raise RuntimeError(f"GoFile account creation returned no token: {json.dumps(payload)[:400]}")
    return token.strip()


def parse_download_link(payload) -> str:
    data = payload.get("data") or {}
    link = data.get("downloadPage") or ""
    if not link and data.get("code"):
        link = f"https://gofile.io/d/{data['code']}"
    if payload.get("status") != "ok" or not link:
        raise RuntimeError(f"GoFile upload rejected: {json.dumps(payload)[:400]}")
    return link


def create_guest_account() -> str:
    body = json.dumps({}).encode("utf-8")
    req = urllib.request.Request(
        ACCOUNTS_URL,
        data=body,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "User-Agent": USER_AGENT,
            "Accept-Language": "en-US,en;q=0.9",
        },
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        payload = json.load(resp)
    return parse_account_token(payload)


def upload(path: str, token: str, url: str) -> str:
    cmd = [
        "curl", "-sS", "--fail-with-body", "--max-time", "1800",
        "-H", f"Authorization: Bearer {token}",
        "-H", f"User-Agent: {USER_AGENT}",
        "-F", f"token={token}",
        "-F", f"file=@{path};type=application/octet-stream",
        url,
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        detail = " | ".join(p.strip() for p in (proc.stderr.strip(), proc.stdout.strip()) if p)[:400]
        raise RuntimeError(f"curl upload to {url} failed (exit {proc.returncode}): {detail}")
    try:
        payload = json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        raise RuntimeError(f"GoFile upload returned non-JSON output: {proc.stdout[:400]!r}") from exc
    return parse_download_link(payload)


def main(argv) -> int:
    if len(argv) != 2:
        print(__doc__, file=sys.stderr)
        return 2
    path = argv[1]
    if not os.path.isfile(path):
        print(f"error: file not found: {path}", file=sys.stderr)
        return 2
    try:
        token = os.environ.get("GOFILE_TOKEN", "").strip() or create_guest_account()
        errors = []
        link = ""
        for url in UPLOAD_URLS:
            try:
                link = upload(path, token, url)
                break
            except Exception as exc:
                errors.append(str(exc))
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
