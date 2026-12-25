#!/usr/bin/env python3
"""
Project R V3.0.0 — Cross-Platform Patch & Container Watcher
Watches Fortnite Content/Paks directories for new season updates, container diffs,
and dynamic AES key drops (config/aes_drop.json / aes_drop.txt).

Supports Windows, macOS (Apple Silicon & Intel), and Linux (headless / Proton).
Standard-library only (Python 3.10+) with optional watchdog acceleration.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import struct
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

SCRIPT_VERSION = "3.0.0"
PAK_FOOTER_MAGIC = 0x5A6F12E1
UTOC_CONTAINER_MAGIC = 0x636F7475  # 'toc\0'


class TerminalColor:
    CYAN = "\033[96m"
    GREEN = "\033[92m"
    YELLOW = "\033[93m"
    RED = "\033[91m"
    BLUE = "\033[94m"
    BOLD = "\033[1m"
    RESET = "\033[0m"

    @classmethod
    def wrap(cls, text: str, color: str, enabled: bool = True) -> str:
        return f"{color}{text}{cls.RESET}" if enabled else text


def log_info(msg: str, colorize: bool = True) -> None:
    tag = TerminalColor.wrap("[ProjectR-Watcher]", TerminalColor.CYAN, colorize)
    print(f"{tag} {msg}", flush=True)


def log_success(msg: str, colorize: bool = True) -> None:
    tag = TerminalColor.wrap("[SUCCESS]", TerminalColor.GREEN, colorize)
    print(f"{tag} {msg}", flush=True)


def log_warn(msg: str, colorize: bool = True) -> None:
    tag = TerminalColor.wrap("[WARN]", TerminalColor.YELLOW, colorize)
    print(f"{tag} {msg}", flush=True)


def log_error(msg: str, colorize: bool = True) -> None:
    tag = TerminalColor.wrap("[ERROR]", TerminalColor.RED, colorize)
    print(f"{tag} {msg}", file=sys.stderr, flush=True)


def normalize_aes_key(raw: str) -> Optional[str]:
    clean = raw.strip()
    if clean.startswith("0x") or clean.startswith("0X"):
        clean = clean[2:]
    if len(clean) == 64 and all(c in "0123456789abcdefABCDEF" for c in clean):
        return clean.upper()
    return None


class ContainerHeaderInfo:
    def __init__(
        self,
        filepath: Path,
        kind: str,
        size_bytes: int,
        is_encrypted: bool,
        guid: Optional[str] = None,
        version: int = 0,
    ) -> None:
        self.filepath = filepath
        self.filename = filepath.name
        self.kind = kind
        self.size_bytes = size_bytes
        self.is_encrypted = is_encrypted
        self.guid = guid
        self.version = version


def inspect_pak_file(p: Path) -> Optional[ContainerHeaderInfo]:
    """Inspects standard Unreal Engine .pak footer (last 128 to 220 bytes)."""
    try:
        size = p.stat().st_size
        if size < 220:
            return None
        with open(p, "rb") as f:
            # Read last 220 bytes
            f.seek(max(0, size - 220), os.SEEK_SET)
            buf = f.read(220)
            if len(buf) < 32:
                return None

            # Scan for magic 0x5A6F12E1
            found_idx = -1
            for i in range(len(buf) - 4, -1, -1):
                magic = struct.unpack_from("<I", buf, i)[0]
                if magic == PAK_FOOTER_MAGIC:
                    found_idx = i
                    break

            is_enc = False
            version = 0
            guid = None

            if found_idx != -1 and found_idx >= 4:
                # Read version byte/word
                version = struct.unpack_from("<i", buf, found_idx - 4)[0]
                # In pak versions >= 8, encryption flag is stored in the footer
                if found_idx >= 5:
                    is_enc = buf[found_idx - 5] != 0
            else:
                # Fallback: check filename heuristic
                if "pakchunk" in p.name.lower() and "optional" not in p.name.lower():
                    is_enc = True

            # Derive synthetic or container GUID from filename hash if not present
            guid = hashlib.md5(p.name.encode("utf-8")).hexdigest().upper()

            return ContainerHeaderInfo(
                filepath=p,
                kind="PAK",
                size_bytes=size,
                is_encrypted=is_enc,
                guid=guid,
                version=version,
            )
    except Exception as e:
        return None


def inspect_utoc_file(p: Path) -> Optional[ContainerHeaderInfo]:
    """Inspects Unreal Engine IoStore .utoc header."""
    try:
        size = p.stat().st_size
        if size < 32:
            return None
        with open(p, "rb") as f:
            header_bytes = f.read(32)
            if len(header_bytes) < 32:
                return None

            # First 16 bytes is container GUID / magic
            guid_bytes = header_bytes[0:16]
            guid_hex = guid_bytes.hex().upper()

            # IoStore containers are typically encrypted if not global
            is_enc = not p.name.lower().startswith("global")

            return ContainerHeaderInfo(
                filepath=p,
                kind="UTOC",
                size_bytes=size,
                is_encrypted=is_enc,
                guid=guid_hex,
                version=3,
            )
    except Exception:
        return None


class PatchWatcher:
    def __init__(
        self,
        paks_dir: Path,
        backend_url: str,
        drop_dir: Path,
        poll_interval: float = 2.0,
        colorize: bool = True,
        verbose: bool = False,
    ) -> None:
        self.paks_dir = paks_dir
        self.backend_url = backend_url.rstrip("/")
        self.drop_dir = drop_dir
        self.poll_interval = poll_interval
        self.colorize = colorize
        self.verbose = verbose

        self.known_files: Dict[str, Tuple[int, float]] = {}  # name -> (size, mtime)
        self.stabilizing_files: Dict[str, Tuple[int, float]] = {}  # name -> (size, first_seen_time)
        self.last_drop_mtime: float = 0.0

    def print_banner(self) -> None:
        sys_info = f"{platform.system()} ({platform.machine()}) | Python {platform.python_version()}"
        banner = f"""
================================================================================
  Project R V{SCRIPT_VERSION} — Cross-Platform Patch & Container Watcher
  Host Environment: {sys_info}
  Watching Paks:    {self.paks_dir}
  Backend API:      {self.backend_url}
  Drop Folder:      {self.drop_dir}
================================================================================
"""
        print(TerminalColor.wrap(banner.strip(), TerminalColor.BLUE, self.colorize), flush=True)

    def scan_paks_directory(self) -> List[ContainerHeaderInfo]:
        """Scans directory and returns containers that have stabilized in file size."""
        if not self.paks_dir.exists():
            return []

        results: List[ContainerHeaderInfo] = []
        current_time = time.time()

        for entry in self.paks_dir.iterdir():
            if not entry.is_file():
                continue
            ext = entry.suffix.lower()
            if ext not in [".pak", ".utoc"]:
                continue

            try:
                stat = entry.stat()
                size = stat.st_size
                mtime = stat.st_mtime
            except OSError:
                continue

            fname = entry.name

            # Check if file is stabilizing (avoiding reading while Epic Launcher writes)
            if fname not in self.known_files:
                if fname not in self.stabilizing_files:
                    self.stabilizing_files[fname] = (size, current_time)
                    if self.verbose:
                        log_info(f"New container detected, waiting for size stabilization: {fname}", self.colorize)
                    continue
                else:
                    prev_size, first_seen = self.stabilizing_files[fname]
                    if size != prev_size:
                        # File is actively being written!
                        self.stabilizing_files[fname] = (size, current_time)
                        if self.verbose:
                            log_info(f"Container still writing: {fname} ({size / 1024 / 1024:.1f} MB)", self.colorize)
                        continue
                    elif current_time - first_seen < 2.0:
                        # Wait at least 2 seconds of stable size
                        continue
                    else:
                        # Stabilized!
                        del self.stabilizing_files[fname]

            self.known_files[fname] = (size, mtime)

            info = inspect_pak_file(entry) if ext == ".pak" else inspect_utoc_file(entry)
            if info:
                results.append(info)

        return results

    def check_key_drops(self) -> Optional[Dict[str, Any]]:
        """Checks for new AES keys dropped into config/aes_drop.json or config/aes_drop.txt."""
        drop_json = self.drop_dir / "aes_drop.json"
        drop_txt = self.drop_dir / "aes_drop.txt"

        target_file = None
        if drop_json.exists():
            target_file = drop_json
        elif drop_txt.exists():
            target_file = drop_txt

        if not target_file:
            return None

        try:
            mtime = target_file.stat().st_mtime
            if mtime <= self.last_drop_mtime:
                return None
            self.last_drop_mtime = mtime

            content = target_file.read_text(encoding="utf-8").strip()
            if not content:
                return None

            if target_file.suffix.lower() == ".json":
                parsed = json.loads(content)
                return parsed if isinstance(parsed, dict) else None
            else:
                # Parse text format: 0x... or GUID:KEY pairs
                lines = [line.strip() for line in content.splitlines() if line.strip()]
                payload: Dict[str, Any] = {"dynamic_keys": {}}
                for line in lines:
                    if ":" in line:
                        guid, key = line.split(":", 1)
                        norm_k = normalize_aes_key(key)
                        if norm_k:
                            payload["dynamic_keys"][guid.strip().upper()] = norm_k
                    else:
                        norm_k = normalize_aes_key(line)
                        if norm_k:
                            payload["main_key"] = norm_k
                return payload
        except Exception as e:
            log_warn(f"Failed parsing key drop file {target_file}: {e}", self.colorize)
            return None

    def notify_backend_aes_reload(self, drop_data: Optional[Dict[str, Any]] = None) -> bool:
        """Pushes new keys or triggers reload on Project R Backend."""
        url = f"{self.backend_url}/api/admin/aes/reload"
        body = json.dumps(drop_data or {"drop_folder_rescan": True}).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=body,
            headers={"Content-Type": "application/json", "User-Agent": f"ProjectR-Watcher/{SCRIPT_VERSION}"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=5) as resp:
                if resp.status == 200:
                    data = json.loads(resp.read().decode("utf-8"))
                    log_success(f"Backend AES reload triggered: {data.get('message', 'OK')}", self.colorize)
                    return True
        except urllib.error.URLError as e:
            if self.verbose:
                log_warn(f"Backend not reachable at {url} ({e})", self.colorize)
        except Exception as e:
            log_warn(f"Error communicating with backend: {e}", self.colorize)
        return False

    def run_once(self) -> None:
        containers = self.scan_paks_directory()
        log_info(f"Discovered {len(containers)} containers in {self.paks_dir}", self.colorize)
        encrypted_count = sum(1 for c in containers if c.is_encrypted)
        log_info(f"Container breakdown: {len(containers) - encrypted_count} unencrypted, {encrypted_count} encrypted", self.colorize)

        drop = self.check_key_drops()
        if drop:
            log_info(f"New AES key drop detected: {list(drop.keys())}", self.colorize)
            self.notify_backend_aes_reload(drop)

    def run_loop(self) -> None:
        self.print_banner()
        log_info("Starting live monitoring loop. Press Ctrl+C to stop.", self.colorize)

        # Initial scan
        initial_containers = self.scan_paks_directory()
        enc_count = sum(1 for c in initial_containers if c.is_encrypted)
        log_success(
            f"Initial scan complete: {len(initial_containers)} containers ({enc_count} encrypted).",
            self.colorize,
        )

        while True:
            try:
                # Check for new or modified containers
                containers = self.scan_paks_directory()

                # Check for dropped keys
                drop = self.check_key_drops()
                if drop:
                    log_info(f"Detected key drop! Dispatching to Project R backend...", self.colorize)
                    self.notify_backend_aes_reload(drop)

                time.sleep(self.poll_interval)
            except KeyboardInterrupt:
                print()
                log_info("Watcher stopped by user. Exiting cleanly.", self.colorize)
                break
            except Exception as e:
                log_error(f"Error in watcher loop: {e}", self.colorize)
                time.sleep(self.poll_interval)


def find_default_paks_dir() -> Path:
    """Auto-detects typical Fortnite Paks directories across OSes."""
    cwd = Path.cwd()
    candidates = [
        cwd / "Paks",
        cwd / "FortniteGame" / "Content" / "Paks",
        cwd / "ProjectR_Data" / "Paks",
    ]

    sys_name = platform.system()
    if sys_name == "Windows":
        candidates.extend([
            Path("C:/Program Files/Epic Games/Fortnite/FortniteGame/Content/Paks"),
            Path("D:/Games/Fortnite/FortniteGame/Content/Paks"),
        ])
    elif sys_name == "Darwin":
        candidates.extend([
            Path.home() / "Games" / "Fortnite" / "FortniteGame" / "Content" / "Paks",
            Path.home() / "Library" / "Application Support" / "CrossOver" / "Bottles" / "Fortnite",
        ])
    elif sys_name == "Linux":
        candidates.extend([
            Path.home() / ".local" / "share" / "wineprefixes" / "fortnite" / "drive_c" / "FortniteGame" / "Content" / "Paks",
            Path.home() / "Games" / "fortnite" / "drive_c" / "FortniteGame" / "Content" / "Paks",
        ])

    for c in candidates:
        if c.exists() and c.is_dir():
            return c

    # Fallback to local Paks folder
    fallback = cwd / "Paks"
    fallback.mkdir(parents=True, exist_ok=True)
    return fallback


def main() -> int:
    parser = argparse.ArgumentParser(
        description=f"Project R V{SCRIPT_VERSION} — Cross-Platform Patch & Container Watcher",
        formatter_class=argparse.ArgumentDefaultsHelpFormatter,
    )
    parser.add_argument(
        "--paks-dir",
        type=Path,
        default=find_default_paks_dir(),
        help="Path to Fortnite Content/Paks directory to monitor",
    )
    parser.add_argument(
        "--backend-url",
        type=str,
        default=os.environ.get("PROJECTR_BACKEND_URL", "http://127.0.0.1:3000"),
        help="Project R HTTP backend URL",
    )
    parser.add_argument(
        "--drop-dir",
        type=Path,
        default=Path("config"),
        help="Directory to monitor for aes_drop.json or aes_drop.txt",
    )
    parser.add_argument(
        "--poll-interval",
        type=float,
        default=2.0,
        help="Polling interval in seconds",
    )
    parser.add_argument(
        "--once",
        action="store_true",
        help="Perform a single scan and exit immediately",
    )
    parser.add_argument(
        "--no-color",
        action="store_true",
        help="Disable ANSI color output in terminal",
    )
    parser.add_argument(
        "-v", "--verbose",
        action="store_true",
        help="Enable detailed diagnostic logging",
    )
    parser.add_argument(
        "--version",
        action="version",
        version=f"Project R Watcher v{SCRIPT_VERSION}",
    )

    args = parser.parse_args()

    args.drop_dir.mkdir(parents=True, exist_ok=True)
    args.paks_dir.mkdir(parents=True, exist_ok=True)

    watcher = PatchWatcher(
        paks_dir=args.paks_dir,
        backend_url=args.backend_url,
        drop_dir=args.drop_dir,
        poll_interval=args.poll_interval,
        colorize=not args.no_color,
        verbose=args.verbose,
    )

    if args.once:
        watcher.print_banner()
        watcher.run_once()
        return 0

    watcher.run_loop()
    return 0


if __name__ == "__main__":
    sys.exit(main())
