"""Verified backup and migration runner for practice.db (see rules / workflows).

    python scripts/db_migrate.py backup <tag>
    python scripts/db_migrate.py migrate <tag>

`backup` takes a logical snapshot with VACUUM INTO to
backups/practice.db.pre-<tag>-YYYYMMDD-HHMMSS.bak and verifies it against the
source (integrity_check, per-table row counts, schema hash, size, sha256).
Exit code != 0 means the backup could NOT be verified: stop there.

`migrate` refuses to run unless today's backup for <tag> exists and still passes
integrity_check; then it runs db.init_db() on the database (schema + `_migrate`,
which are idempotent) and prints the state before and after. It never deletes
or rewrites rows itself: that code lives in db.py.
"""
import argparse
import hashlib
import os
import sqlite3
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
APP = os.path.dirname(HERE)
DEFAULT_DB = os.path.join(APP, 'practice.db')
DEFAULT_BACKUPS = os.path.join(APP, 'backups')


def _state(db_path):
    """Integrity, per-table counts and a schema hash of a database (reads only)."""
    conn = sqlite3.connect(db_path)
    try:
        integ = conn.execute('PRAGMA integrity_check').fetchone()[0]
        tables = [r[0] for r in conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table'"
            " AND name NOT LIKE 'sqlite_%' ORDER BY name").fetchall()]
        counts = {}
        for t in tables:
            counts[t] = conn.execute('SELECT COUNT(*) FROM "' + t + '"').fetchone()[0]
        schema = conn.execute(
            "SELECT group_concat(sql, ';') FROM ("
            " SELECT sql FROM sqlite_master WHERE sql IS NOT NULL"
            " AND name NOT LIKE 'sqlite_%' ORDER BY type, name)").fetchone()[0] or ''
        return {
            'integrity': integ,
            'counts': counts,
            'schema_hash': hashlib.sha256(schema.encode('utf-8')).hexdigest()[:16],
        }
    finally:
        conn.close()


def _sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def cmd_backup(args):
    if not os.path.isfile(args.db):
        print('ERROR no database at ' + args.db)
        return 2
    os.makedirs(args.backups_dir, exist_ok=True)
    stamp = time.strftime('%Y%m%d-%H%M%S')
    target = os.path.join(args.backups_dir,
                          'practice.db.pre-%s-%s.bak' % (args.tag, stamp))
    if os.path.exists(target):
        print('ERROR backup already exists: ' + target)
        return 2
    src = sqlite3.connect(args.db)
    try:
        src.execute('VACUUM INTO ?', (target,))
    finally:
        src.close()
    size = os.path.getsize(target) if os.path.isfile(target) else 0
    if size <= 0:
        print('ERROR backup not written: ' + target)
        return 3
    bak = _state(target)
    src_state = _state(args.db)
    ok = (bak['integrity'] == 'ok'
          and bak['counts'] == src_state['counts']
          and bak['schema_hash'] == src_state['schema_hash'])
    print('backup:', target)
    print('  size:', size, 'bytes | sha256:', _sha256(target)[:16])
    print('  integrity:', bak['integrity'], '| tables:', len(bak['counts']),
          '| schema:', bak['schema_hash'])
    if not ok:
        print('ERROR backup does not match the source (counts, schema or integrity): STOP')
        return 4
    print('BACKUP_OK ' + target)
    return 0


def _todays_backup(args):
    prefix = 'practice.db.pre-%s-' % args.tag
    marker = '-%s-' % time.strftime('%Y%m%d')
    if not os.path.isdir(args.backups_dir):
        return None
    names = sorted(n for n in os.listdir(args.backups_dir)
                   if n.startswith(prefix) and n.endswith('.bak') and marker in n)
    return os.path.join(args.backups_dir, names[-1]) if names else None


def cmd_migrate(args):
    if not os.path.isfile(args.db):
        print('ERROR no database at ' + args.db)
        return 2
    backup = _todays_backup(args)
    if not backup:
        print('ERROR no backup for tag %r from today in %s: run "backup %s" first'
              % (args.tag, args.backups_dir, args.tag))
        return 3
    if _state(backup)['integrity'] != 'ok':
        print('ERROR the backup fails integrity_check: STOP (' + backup + ')')
        return 4
    print('verified backup in use:', backup)

    sys.path.insert(0, APP)
    import db  # noqa: E402  (imported here so `backup` does not load the app)

    before = _state(args.db)
    db.set_db_path(args.db)
    db.init_db()
    after = _state(args.db)
    print('schema hash:', before['schema_hash'], '->', after['schema_hash'])
    print('integrity after:', after['integrity'])
    if after['counts'] == before['counts']:
        print('row counts unchanged in every table')
    else:
        changed = {k: (before['counts'].get(k), v) for k, v in after['counts'].items()
                   if before['counts'].get(k) != v}
        removed = {k: v for k, v in before['counts'].items() if k not in after['counts']}
        print('row counts changed (only expected for a data migration):', changed, removed)
    if after['integrity'] != 'ok':
        print('ERROR integrity problem after migrating: restore the backup (with permission)')
        return 5
    print('MIGRATE_OK')
    return 0


def main():
    ap = argparse.ArgumentParser(description='Verified backup / migration for practice.db')
    sub = ap.add_subparsers(dest='cmd', required=True)
    for name in ('backup', 'migrate'):
        p = sub.add_parser(name)
        p.add_argument('tag', help='short topic tag, e.g. video or media-check')
        p.add_argument('--db', default=DEFAULT_DB)
        p.add_argument('--backups-dir', dest='backups_dir', default=DEFAULT_BACKUPS)
    args = ap.parse_args()
    args.db = os.path.abspath(args.db)
    args.backups_dir = os.path.abspath(args.backups_dir)
    return cmd_backup(args) if args.cmd == 'backup' else cmd_migrate(args)


if __name__ == '__main__':
    raise SystemExit(main())

