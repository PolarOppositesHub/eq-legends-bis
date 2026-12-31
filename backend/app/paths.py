"""Resolve app / data / frontend paths for dev and packaged (PyInstaller / Electron) modes.

Env overrides:
  EQ_PACKAGED=1          Force packaged mode (serve static UI)
  EQ_APP_ROOT            App root (contains backend/, frontend/, data/)
  EQ_LEGENDS_ROOT        Tree with build_planner.py / item-urls.txt / decoded/
  EQ_DATA_ROOT           Decoded JSON directory
  EQ_FRONTEND_DIST       Built SPA directory (index.html + assets/)
  EQ_XLSX_DIR            Where to write/read EQ_Legends_BiS.xlsx
  EQ_IMAGES_DIR          Writable cache for eqlwiki item icons (item-images/)
"""
from __future__ import annotations

import os
import sys
from pathlib import Path


def _env_path(name: str) -> Path | None:
    v = (os.environ.get(name) or "").strip()
    return Path(v).expanduser().resolve() if v else None


def is_frozen() -> bool:
    return bool(getattr(sys, "frozen", False)) or hasattr(sys, "_MEIPASS")


def meipass() -> Path | None:
    p = getattr(sys, "_MEIPASS", None)
    return Path(p) if p else None


def app_root() -> Path:
    override = _env_path("EQ_APP_ROOT")
    if override:
        return override
    if is_frozen():
        exe = Path(sys.executable).resolve().parent
        for cand in (exe / "resources", exe.parent / "resources", exe):
            if (cand / "data" / "decoded").exists() or (cand / "frontend" / "dist").exists():
                return cand
        mp = meipass()
        if mp:
            return mp
        return exe
    # backend/app/paths.py -> parents[2] = app root
    return Path(__file__).resolve().parents[2]


# Eager constant for modules that import APP_ROOT at load time
APP_ROOT = app_root()


def _dir_writable(path: Path) -> bool:
    try:
        path.mkdir(parents=True, exist_ok=True)
        probe = path / ".eq_write_test"
        probe.write_text("ok", encoding="utf-8")
        probe.unlink(missing_ok=True)
        return True
    except Exception:
        return False


def image_seed_dirs() -> list[Path]:
    """Read-only / bundled icon seeds (may not be writable).

    Packaged Electron builds ship icons under resources/data/item-images while
    the writable cache lives in userData (EQ_IMAGES_DIR). Fresh installs must
    still be able to *read* the bundled seeds before any wiki fetch.
    """
    root = app_root()
    cands = [
        root / "data" / "item-images",
        root / "resources" / "data" / "item-images",
        root / "desktop" / "resources" / "data" / "item-images",
        Path.cwd() / "data" / "item-images",
    ]
    # Also check next to frozen exe / Electron resources
    if is_frozen():
        exe = Path(sys.executable).resolve().parent
        cands.extend(
            [
                exe / "data" / "item-images",
                exe / "resources" / "data" / "item-images",
                exe.parent / "resources" / "data" / "item-images",
            ]
        )
    out: list[Path] = []
    seen: set[str] = set()
    for cand in cands:
        try:
            p = cand.resolve()
        except Exception:
            p = cand
        key = str(p)
        if key in seen:
            continue
        seen.add(key)
        if p.is_dir():
            out.append(p)
    return out


def images_dir() -> Path:
    """Writable cache for item icons.

    Packaged installs cannot reliably write under resources/; prefer
    EQ_IMAGES_DIR or EQ_XLSX_DIR/item-images (Electron userData).
    """
    override = _env_path("EQ_IMAGES_DIR")
    if override and _dir_writable(override):
        return override
    xdir = _env_path("EQ_XLSX_DIR")
    if xdir:
        cand = xdir / "item-images"
        if _dir_writable(cand):
            return cand
    for cand in (
        app_root() / "data" / "item-images",
        app_root() / "resources" / "data" / "item-images",
        Path.cwd() / "data" / "item-images",
    ):
        if _dir_writable(cand):
            return cand
    # Last resort — may still fail on write; callers report the error.
    fallback = app_root() / "data" / "item-images"
    try:
        fallback.mkdir(parents=True, exist_ok=True)
    except Exception:
        pass
    return fallback


def legends_root() -> Path:
    override = _env_path("EQ_LEGENDS_ROOT")
    if override:
        return override
    root = app_root()
    # Prefer a tree that has both planner modules AND decoded/ (or item-urls).
    # In packaged builds, backend/vendor + EQ_DATA_ROOT is used.
    candidates = [
        root.parent / "eq-legends",
        Path("/workspace/eq-legends"),
        root / "resources" / "eq-legends",
        root / "eq-legends",
        root / "vendor" / "eq-legends",
        root / "backend" / "vendor",
    ]
    for cand in candidates:
        if (cand / "build_planner.py").exists() and (
            (cand / "decoded").exists() or (cand / "item-urls.txt").exists()
        ):
            return cand.resolve()
    for cand in candidates:
        if (cand / "build_planner.py").exists() or (cand / "decoded").exists():
            return cand.resolve()
    return Path("/workspace/eq-legends")


def decoded_dir() -> Path:
    override = _env_path("EQ_DATA_ROOT") or _env_path("EQ_LEGENDS_DATA")
    root = app_root()
    candidates = [
        root / "data" / "decoded",
        root / "resources" / "data" / "decoded",
        root / "desktop" / "resources" / "data" / "decoded",
        root / "decoded",
        legends_root() / "decoded",
        override if override and override.is_dir() else None,
    ]

    def _score(cand: Path | None) -> int:
        if not cand:
            return -1
        try:
            if not cand.exists():
                return -1
            files = list(cand.glob("*.json"))
            if not files:
                return -1
            score = len(files)
            names = {p.name for p in files}
            if "eqlwiki_mob_names.json" in names:
                score += 10000
            if "eqlwiki_item_names.json" in names:
                score += 1000
            if "catalog.json" in names:
                score += 100
            # Explicit env override gets a modest boost, but not enough to beat a
            # richer tree that includes the mob/item wiki indexes.
            if override and cand.resolve() == override.resolve():
                score += 50
            return score
        except OSError:
            return -1

    ranked = sorted(((c, _score(c)) for c in candidates), key=lambda x: -x[1])
    if ranked and ranked[0][1] >= 0 and ranked[0][0] is not None:
        return ranked[0][0].resolve()
    return (root / "data" / "decoded").resolve()


def frontend_dist() -> Path:
    override = _env_path("EQ_FRONTEND_DIST")
    if override:
        return override
    root = app_root()
    for cand in (
        root / "frontend" / "dist",
        root / "resources" / "frontend" / "dist",
        root / "ui",
        meipass() / "frontend" / "dist" if meipass() else None,
    ):
        if cand and cand.exists():
            return cand.resolve()
    return (root / "frontend" / "dist").resolve()


def xlsx_dir() -> Path:
    override = _env_path("EQ_XLSX_DIR")
    if override:
        return override
    if is_frozen() or os.environ.get("EQ_PACKAGED") == "1":
        for cand in (legends_root(), app_root(), Path.cwd()):
            if cand.exists():
                return cand.resolve()
    return legends_root()


def user_data_dir() -> Path | None:
    """Electron userData (or the sidecar's EQ_XLSX_DIR). None in a plain checkout."""
    for key in ("EQ_USER_DATA", "EQ_XLSX_DIR"):
        path = _env_path(key)
        if path:
            return path
    return None


def cache_write_dir(folder_name: str) -> Path:
    """Writable cache folder. Packaged resources/ under Program Files is often read-only."""
    name = (folder_name or "").strip() or "cache"
    user = user_data_dir()
    if user is not None:
        cand = user / name
        if _dir_writable(cand):
            return cand
    legacy = app_root() / "data" / name
    if _dir_writable(legacy):
        return legacy
    fallback = Path.home() / ".eq-legends-bis" / name
    try:
        fallback.mkdir(parents=True, exist_ok=True)
    except Exception:
        pass
    return fallback


def cache_read_dirs(folder_name: str) -> list[Path]:
    """Writable cache first, then the checkout / packaged seed copies."""
    name = (folder_name or "").strip() or "cache"
    out: list[Path] = []
    seen: set[str] = set()
    for cand in (
        cache_write_dir(name),
        app_root() / "data" / name,
        APP_ROOT / "data" / name,
        Path(__file__).resolve().parents[2] / "data" / name,
    ):
        try:
            key = str(cand.resolve())
        except Exception:
            key = str(cand)
        if key in seen:
            continue
        seen.add(key)
        out.append(cand)
    return out


def packaged_mode() -> bool:
    if os.environ.get("EQ_PACKAGED") == "1":
        return True
    if is_frozen():
        return True
    return frontend_dist().exists()


def apply_legends_roots() -> None:
    """Patch imported eq-legends modules so hardcoded ROOT/OUT point at resolved paths."""
    root = legends_root()
    out = decoded_dir()
    xdir = xlsx_dir()
    for mod_name in ("build_xlsx", "build_planner", "decode_local"):
        mod = sys.modules.get(mod_name)
        if not mod:
            continue
        if hasattr(mod, "ROOT"):
            mod.ROOT = root
        if hasattr(mod, "OUT"):
            mod.OUT = out
        if hasattr(mod, "XLSX"):
            mod.XLSX = xdir / "EQ_Legends_BiS.xlsx"
        if hasattr(mod, "XLSX_FIXED"):
            mod.XLSX_FIXED = xdir / "EQ_Legends_BiS_fixed.xlsx"
        if hasattr(mod, "VERIFY"):
            mod.VERIFY = xdir / "planner_verify.json"


def ensure_sys_path() -> Path:
    """Put legends root on sys.path so build_planner / build_xlsx import."""
    root = legends_root()
    s = str(root)
    if s not in sys.path:
        sys.path.insert(0, s)
    return root


def ensure_vendor_on_path() -> Path:
    """Alias used by engine.py — also prefer a vendored copy under app/vendor."""
    root = app_root()
    for cand in (
        root / "backend" / "vendor",
        root / "vendor" / "eq-legends",
        root / "resources" / "eq-legends",
        root / "eq-legends",
    ):
        if (cand / "build_planner.py").exists():
            s = str(cand.resolve())
            if s not in sys.path:
                sys.path.insert(0, s)
            os.environ.setdefault("EQ_LEGENDS_ROOT", s)
            return cand.resolve()
    return ensure_sys_path()
