#!/usr/bin/env python3
from __future__ import annotations
import json
import os
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

ROOT = Path(__file__).resolve().parents[1]
RES = ROOT / 'desktop' / 'resources'
LEGENDS = Path(os.environ.get('EQ_LEGENDS_ROOT') or (ROOT.parent / 'eq-legends'))
DECODED = ROOT / 'data' / 'decoded'
if not (DECODED / 'catalog.json').exists():
    DECODED = LEGENDS / 'decoded'
REQUIRED_SEED = ROOT / 'packaging' / 'required-decoded'
REQUIRED_DECODED = ('eqlwiki_item_names.json', 'eqlwiki_mob_names.json', 'catalog.json')
MIN_ITEM_NAMES = 11962


def item_name_count(path: Path) -> int:
    """Count names in an eqlwiki item-name catalog. Missing or bad files are 0."""
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
    except (OSError, json.JSONDecodeError, UnicodeDecodeError):
        return 0
    if isinstance(data, dict):
        names = data.get('names')
        if isinstance(names, list):
            return len(names)
        count = data.get('count')
        return int(count) if isinstance(count, int) else 0
    if isinstance(data, list):
        return len(data)
    return 0


def best_decoded_source(name: str, dest: Path) -> Path | None:
    """Pick the catalog with the most item names so a stale seed cannot downgrade."""
    candidates = []
    for folder in (DECODED, REQUIRED_SEED, dest.parent):
        path = folder / name
        if path.exists():
            candidates.append(path)
    if not candidates:
        return None
    if name == 'eqlwiki_item_names.json':
        return max(candidates, key=item_name_count)
    for path in candidates:
        if path != dest:
            return path
    return candidates[0]


# Quest linkage data. 1.0.23 crashed when a required JSON file was left out of resources.
APP_DATA_FILES = (
    'pos_class_tests.json',
    'eqlwiki_quest_names.json',
    'eqlwiki_item_related_quests.json',
    'epic_quest_items.json',
)

def main():
    print('==> Bundling into', RES)
    (RES / 'data' / 'decoded').mkdir(parents=True, exist_ok=True)
    (RES / 'frontend').mkdir(parents=True, exist_ok=True)
    (RES / 'eq-legends').mkdir(parents=True, exist_ok=True)
    (RES / 'eq-api').mkdir(parents=True, exist_ok=True)
    print('  JSON from', DECODED)
    for src in DECODED.glob('*.json'):
        dst = RES / 'data' / 'decoded' / src.name
        try:
            if src.resolve() == dst.resolve():
                continue
        except OSError:
            pass
        shutil.copy2(src, dst)

    # Ensure Item Search / mob index catalogs exist (Windows packs previously missed these).
    # Never copy a shorter item-name list over a longer committed catalog.
    for req in REQUIRED_DECODED:
        dst_req = RES / 'data' / 'decoded' / req
        src_req = best_decoded_source(req, dst_req)
        if src_req is None and req != 'catalog.json':
            # catalog comes from DECODED only; item/mob catalogs must ship
            print('ERROR: required decoded file missing:', req)
            print('  looked in', DECODED, 'and', REQUIRED_SEED)
            return 1
        if src_req is not None:
            try:
                same = src_req.resolve() == dst_req.resolve()
            except OSError:
                same = False
            if not same:
                if req == 'eqlwiki_item_names.json' and dst_req.exists():
                    if item_name_count(src_req) < item_name_count(dst_req):
                        print('  kept existing', req, f'({item_name_count(dst_req)} names)')
                        continue
                shutil.copy2(src_req, dst_req)
            print('  required', req, '->', dst_req, f'({dst_req.stat().st_size} bytes)')

    for name in APP_DATA_FILES:
        src_data = ROOT / 'data' / name
        if not src_data.is_file():
            print('ERROR: required app data missing:', src_data)
            return 1
        dst_data = RES / 'data' / name
        shutil.copy2(src_data, dst_data)
        print('  required', name, '->', dst_data, f'({dst_data.stat().st_size} bytes)')

    races = ROOT / 'data' / 'races.json'
    if races.exists():
        shutil.copy2(races, RES / 'data' / 'races.json')
    help_md = ROOT / 'data' / 'HELP_BUTTON.md'
    if not help_md.exists():
        help_md = ROOT / 'frontend' / 'public' / 'HELP_BUTTON.md'
    if help_md.exists():
        shutil.copy2(help_md, RES / 'data' / 'HELP_BUTTON.md')
    # Zone research. Allowlist only, then the October update. Missing index fails the pack.
    from app.zone_pack import install_packaged_zones
    from app.catalog_update import merge_item_update

    zr = ROOT / 'data' / 'zone-research'
    if not (zr / 'zones_index.json').exists():
        zr = LEGENDS / 'zone-research'
    external = zr if (zr / 'zones_index.json').exists() else None
    dst_zr = RES / 'data' / 'zone-research'
    update = ROOT / 'packaging' / 'zone-updates' / '2026-10-nektropos'
    try:
        install_packaged_zones(dst_zr, external, update if update.is_dir() else None)
    except RuntimeError as exc:
        print('ERROR:', exc)
        return 1
    print('  zone-research ->', dst_zr)
    items_update = ROOT / 'packaging' / 'item-updates' / '2026-10-nektropos' / 'items.json'
    aggregate = RES / 'data' / 'decoded' / 'aggregate.json'
    if items_update.is_file() and aggregate.is_file():
        added = merge_item_update(aggregate, items_update)
        print('  nektropos items merged:', added)
    # Seed item icons so packaged installs show BiS pictures without first-run wiki fetches.
    icons_src = ROOT / 'data' / 'item-images'
    if icons_src.is_dir() and any(icons_src.glob('*.png')):
        icons_dst = RES / 'data' / 'item-images'
        if icons_dst.exists():
            shutil.rmtree(icons_dst)
        shutil.copytree(icons_src, icons_dst)
        print('  item-images ->', icons_dst, f'({sum(1 for _ in icons_dst.glob("*.png"))} png)')
    # Cast Buff / Quick Buff spell icons (eqlegendstools spellicons filenames).
    spell_icons_src = ROOT / 'data' / 'spell-icons'
    if spell_icons_src.is_dir() and any(spell_icons_src.glob('*.png')):
        spell_icons_dst = RES / 'data' / 'spell-icons'
        if spell_icons_dst.exists():
            shutil.rmtree(spell_icons_dst)
        shutil.copytree(spell_icons_src, spell_icons_dst)
        print('  spell-icons ->', spell_icons_dst, f'({sum(1 for _ in spell_icons_dst.glob("*.png"))} png)')
    stances_json = ROOT / 'data' / 'stances_artes.json'
    if stances_json.exists():
        shutil.copy2(stances_json, RES / 'data' / 'stances_artes.json')
        print('  stances_artes.json ->', RES / 'data' / 'stances_artes.json')
    buffs_json = ROOT / 'data' / 'spell_buffs.json'
    if buffs_json.exists():
        shutil.copy2(buffs_json, RES / 'data' / 'spell_buffs.json')
        print('  spell_buffs.json ->', RES / 'data' / 'spell_buffs.json')
    lr = ROOT / 'data' / 'log-research'
    if not lr.exists():
        lr = LEGENDS / 'log-research'
    if lr.exists() and (lr / 'HELP_BUTTON.md').exists():
        dst_lr = RES / 'data' / 'log-research'
        if dst_lr.exists():
            shutil.rmtree(dst_lr)
        # only ship help + patterns samples needed for docs (keep small)
        dst_lr.mkdir(parents=True, exist_ok=True)
        for name in ('HELP_BUTTON.md', 'patterns.md', 'commands.md', 'REPORT.md'):
            src = lr / name
            if src.exists():
                shutil.copy2(src, dst_lr / name)
        samp = lr / 'samples'
        if samp.exists():
            shutil.copytree(samp, dst_lr / 'samples', dirs_exist_ok=True)
        print('  log-research (subset) ->', dst_lr)
    dist = ROOT / 'frontend' / 'dist'
    if not dist.exists():
        print('ERROR: frontend/dist missing; build UI first')
        return 1
    shutil.copytree(dist, RES / 'frontend' / 'dist', dirs_exist_ok=True)
    vendor = ROOT / 'backend' / 'vendor'
    for name in ('build_planner.py', 'build_xlsx.py', 'decode_local.py', 'item-urls.txt'):
        src = LEGENDS / name
        if not src.exists() and (vendor / name).exists():
            src = vendor / name
        if src.exists():
            shutil.copy2(src, RES / 'eq-legends' / name)
    backend_dst = RES / 'backend'
    if backend_dst.exists():
        shutil.rmtree(backend_dst)
    def _ignore(_dir, names):
        skip = set()
        for n in names:
            if n == '__pycache__' or n.endswith('.pyc'):
                skip.add(n)
        return skip
    shutil.copytree(ROOT / 'backend', backend_dst, ignore=_ignore)
    splash_src_dir = ROOT / 'packaging' / 'splash'
    splash_dst_dir = RES / 'splash'
    splash_dst_dir.mkdir(parents=True, exist_ok=True)
    splash_mp4 = splash_src_dir / 'polar-opposites-intro.mp4'
    if splash_mp4.exists():
        shutil.copy2(splash_mp4, splash_dst_dir / splash_mp4.name)
        print('  splash', splash_mp4.name, '->', splash_dst_dir / splash_mp4.name, f'({splash_mp4.stat().st_size} bytes)')
    else:
        print('WARNING: startup splash MP4 missing:', splash_mp4)
    splash_html_src = splash_src_dir / 'splash.html'
    if not splash_html_src.exists():
        splash_html_src = ROOT / 'desktop' / 'splash.html'
    if splash_html_src.exists():
        shutil.copy2(splash_html_src, splash_dst_dir / 'splash.html')
        print('  splash splash.html ->', splash_dst_dir / 'splash.html')

    (RES / 'eq-api' / 'README.txt').write_text(
        'Place eq-api.exe here (from build-windows.ps1)\n', encoding='utf-8')

    missing = [n for n in ('eqlwiki_item_names.json', 'eqlwiki_mob_names.json')
               if not (RES / 'data' / 'decoded' / n).exists()]
    if missing:
        print('ERROR: pack resources missing after bundle:', missing)
        return 1
    bundled_names = RES / 'data' / 'decoded' / 'eqlwiki_item_names.json'
    name_count = item_name_count(bundled_names)
    if name_count < MIN_ITEM_NAMES:
        print('ERROR: bundled item names dropped below', MIN_ITEM_NAMES, ':', name_count)
        return 1
    print('  item names', name_count)
    print('Done.')
    return 0

if __name__ == '__main__':
    raise SystemExit(main())
