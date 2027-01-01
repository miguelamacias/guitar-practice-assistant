"""Guitar Practice Hub - servidor local (solo libreria estandar).

Sirve los archivos estaticos desde la carpeta padre (Guitar Resources) para que
los MP3 sigan accesibles, y expone una API REST sobre una base de datos SQLite.

Uso:  python server.py [puerto]
"""
import os
import io
import csv
import json
import random
import shutil
import sqlite3
import functools
import re
import sys
import tempfile
import time
import uuid
import mimetypes
import subprocess
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, unquote, parse_qs, quote
from datetime import datetime, timedelta, timezone

import media_duration          # header-only media duration (media_duration.py)

HERE = os.path.dirname(os.path.abspath(__file__))          # ...\PracticeAssistant
ROOT = os.path.dirname(HERE)                                # ...\Guitar Resources
DB_PATH = os.path.join(HERE, 'practice.db')
MAIN_DB_PATH = DB_PATH          # the real database: backups belong to it only
DEFAULT_PORT = 8001


# ---- Media paths ------------------------------------------------------------
# Local files live under ROOT ("Guitar Resources") and are stored ROOT-relative
# with forward slashes, so the whole folder can be copied to another machine,
# drive letter or Windows user and every link still resolves. Old absolute
# paths, file:// URLs and /api/media?path=... wrappers are still accepted on
# input and resolved here.

def _rel_inside_root(abs_path):
    """ROOT-relative form (forward slashes) of an absolute path, or None."""
    try:
        rel = os.path.relpath(os.path.abspath(abs_path), os.path.abspath(ROOT))
    except ValueError:                      # another drive
        return None
    if rel == os.pardir or rel.startswith(os.pardir + os.sep):
        return None
    return rel.replace('\\', '/')


def _js_encode(path):
    """The exact encoding encodeURIComponent() gives in the browser (/ -> %2F)."""
    return quote(path, safe="-_.!~*'()")


def media_abs(value):
    """Absolute local path for a stored media reference ('' if not local).

    Accepts ROOT-relative paths, absolute paths (also old ones pointing outside
    ROOT), file:// URLs and /api/media?path=... wrappers (relative or absolute
    URL, the path inside may be URL-encoded).
    """
    v = str(value or '').strip()
    if not v:
        return ''
    low = v.lower()
    if low.startswith(('/api/media', 'http://', 'https://')):
        parsed = urlparse(v)
        if not parsed.path.endswith('/api/media'):
            return ''
        qs = parse_qs(parsed.query)
        v = unquote((qs.get('path') or [''])[0]).strip()
    elif low.startswith('file://'):
        v = unquote(urlparse(v).path or '')
        if len(v) >= 3 and v[0] == '/' and v[2] == ':':
            v = v[1:]                          # /D:/x -> D:/x
    if not v:
        return ''
    if not os.path.isabs(v):
        v = os.path.join(ROOT, v)
    return os.path.abspath(v)


def media_store(value):
    """Canonical stored form of a media reference.

    http(s) URLs and non-path values stay as they are; a local path inside ROOT
    becomes ROOT-relative (forward slashes); /api/media?path=... keeps the
    wrapper with the inner path relative; a file:// URL becomes the plain
    relative path; a path outside ROOT stays absolute (and therefore is not
    portable).
    """
    v = str(value or '').strip()
    if not v:
        return v
    low = v.lower()
    if low.startswith(('http://', 'https://')):
        return v
    if low.startswith('/api/media'):
        qs = parse_qs(urlparse(v).query)
        inner = unquote((qs.get('path') or [''])[0])
        rel = _rel_inside_root(media_abs(inner)) if inner else None
        if rel is None:
            return v
        return '/api/media?path=' + _js_encode(rel)
    rel = _rel_inside_root(media_abs(v))
    return rel if rel is not None else v

# Controlled vocabulary for slot areas (settings key AREAS_KEY). The defaults are
# never written to the DB until the user edits areas in the Manager.
AREAS_KEY = 'practice_areas'
DEFAULT_AREAS = [
    {'id': 'knowledge', 'label': 'Knowledge', 'position': 0},
    {'id': 'technique', 'label': 'Technique', 'position': 1},
    {'id': 'repertoire', 'label': 'Repertoire', 'position': 2},
    {'id': 'rhythm', 'label': 'Rhythm', 'position': 3},
    {'id': 'improvisation', 'label': 'Improvisation', 'position': 4},
    {'id': 'ear_training', 'label': 'Ear Training', 'position': 5},
]
AREA_ID_RE = re.compile(r'^[a-z0-9_]+$')

SCHEMA = """
CREATE TABLE IF NOT EXISTS routines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    is_active INTEGER DEFAULT 0,
    position INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now')),
    finish_kind TEXT DEFAULT '',
    finish_url TEXT DEFAULT '',
    finish_label TEXT DEFAULT '',
    finish_bpm INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS catalog_exercises (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    -- Personal working note ("where I am with it"), unlike `description`, which
    -- explains the exercise. Shown and edited in the assistant and the Manager.
    note        TEXT NOT NULL DEFAULT '',
    created_at  TEXT DEFAULT (datetime('now')),
    updated_at  TEXT DEFAULT (datetime('now'))
);
-- Learning paths: an ordered subset of the catalog. A slot may point at one
-- path and then only picks exercises from it.
CREATE TABLE IF NOT EXISTS catalog_paths (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    position    INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT DEFAULT (datetime('now')),
    updated_at  TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS catalog_path_steps (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    path_id             INTEGER NOT NULL REFERENCES catalog_paths(id) ON DELETE CASCADE,
    catalog_exercise_id INTEGER NOT NULL REFERENCES catalog_exercises(id) ON DELETE CASCADE,
    position            INTEGER NOT NULL DEFAULT 0,
    note                TEXT NOT NULL DEFAULT '',
    UNIQUE(path_id, catalog_exercise_id)
);
CREATE INDEX IF NOT EXISTS idx_path_steps_path ON catalog_path_steps(path_id);
-- Resources belong to the exercise, not to the slot: a backing track or a
-- metronome preset travels with the material. One row per resource, shared by
-- as many exercises as need it.
CREATE TABLE IF NOT EXISTS resources (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    kind        TEXT NOT NULL DEFAULT '',
    url         TEXT NOT NULL DEFAULT '',
    bpm         INTEGER NOT NULL DEFAULT 0,
    label       TEXT NOT NULL DEFAULT '',
    cfg         TEXT NOT NULL DEFAULT '',      -- per-kind settings (JSON)
    created_at  TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS catalog_exercise_resources (
    catalog_exercise_id INTEGER NOT NULL REFERENCES catalog_exercises(id) ON DELETE CASCADE,
    resource_id         INTEGER NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
    position            INTEGER NOT NULL DEFAULT 0,
    UNIQUE(catalog_exercise_id, resource_id)
);
CREATE INDEX IF NOT EXISTS idx_cat_res_exercise
    ON catalog_exercise_resources(catalog_exercise_id);
CREATE TABLE IF NOT EXISTS exercises (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    routine_id INTEGER NOT NULL REFERENCES routines(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    duration_seconds INTEGER DEFAULT 0,
    position INTEGER DEFAULT 0,
    area_id TEXT NOT NULL DEFAULT '',
    catalog_exercise_id INTEGER REFERENCES catalog_exercises(id) ON DELETE SET NULL,
    catalog_path_id INTEGER REFERENCES catalog_paths(id) ON DELETE SET NULL,
    created_at TEXT DEFAULT (datetime('now'))
);
/* The icon strip: one group per icon, with the sections behind it. Declared before
   `sections` so its foreign key has a parent to point at. */
CREATE TABLE IF NOT EXISTS section_groups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL DEFAULT '',
    icon TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL DEFAULT 0,
    hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1))
);
CREATE TABLE IF NOT EXISTS sections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    key TEXT DEFAULT '',
    accent_color TEXT DEFAULT '',
    position INTEGER DEFAULT 0,
    hidden INTEGER NOT NULL DEFAULT 0,
    group_id INTEGER REFERENCES section_groups(id) ON DELETE SET NULL,
    url TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS section_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    section_id INTEGER NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
    kind TEXT DEFAULT '',
    label TEXT DEFAULT '',
    tag TEXT DEFAULT '',
    url TEXT DEFAULT '',
    position INTEGER DEFAULT 0,
    meta_json TEXT DEFAULT '',
    hidden INTEGER NOT NULL DEFAULT 0
);
-- Guitar setup and string maintenance. IDs stay integers like the rest of the
-- app; `date` is a local calendar date (YYYY-MM-DD), while timestamps are UTC.
CREATE TABLE IF NOT EXISTS guitars (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    name         TEXT NOT NULL COLLATE NOCASE UNIQUE,
    type         TEXT NOT NULL DEFAULT 'electric',
    string_count INTEGER NOT NULL DEFAULT 6,
    color_hex    TEXT NOT NULL DEFAULT '#ff9800',
    active       INTEGER NOT NULL DEFAULT 1,
    notes        TEXT NOT NULL DEFAULT '',
    created_at   TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS string_changes (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    guitar_id       INTEGER NOT NULL REFERENCES guitars(id) ON DELETE CASCADE,
    date            TEXT NOT NULL,
    type            TEXT NOT NULL DEFAULT 'full',
    changed_strings TEXT NOT NULL DEFAULT '[]',
    string_model    TEXT NOT NULL DEFAULT '',
    notes           TEXT NOT NULL DEFAULT '',
    created_at      TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_string_changes_guitar_date
    ON string_changes(guitar_id, date DESC);
CREATE INDEX IF NOT EXISTS idx_string_changes_date
    ON string_changes(date);
CREATE TABLE IF NOT EXISTS song_folders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    rel_path TEXT NOT NULL,
    source_key TEXT DEFAULT '',
    position INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS songs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    folder_id INTEGER NOT NULL REFERENCES song_folders(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    rel_path TEXT NOT NULL,
    position INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
);
CREATE TABLE IF NOT EXISTS lastfm_scrobbles (
    id TEXT PRIMARY KEY,
    path TEXT NOT NULL DEFAULT '',
    artist TEXT NOT NULL DEFAULT '',
    track TEXT NOT NULL DEFAULT '',
    album TEXT NOT NULL DEFAULT '',
    duration INTEGER NOT NULL DEFAULT 0,
    started_at INTEGER NOT NULL DEFAULT 0,
    played_seconds INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at INTEGER NOT NULL DEFAULT 0,
    last_error TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now')),
    sent_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_lastfm_scrobbles_queue
    ON lastfm_scrobbles(status, next_attempt_at);
-- ListenBrainz listens waiting to be sent: same shape as the Last.fm queue, its
-- own table so either service can be on, off or removed without touching the
-- other (docs/pending-LISTENBRAINZ_PLAN.md).
CREATE TABLE IF NOT EXISTS listenbrainz_listens (
    id TEXT PRIMARY KEY,
    path TEXT NOT NULL DEFAULT '',
    artist TEXT NOT NULL DEFAULT '',
    track TEXT NOT NULL DEFAULT '',
    album TEXT NOT NULL DEFAULT '',
    duration INTEGER NOT NULL DEFAULT 0,
    started_at INTEGER NOT NULL DEFAULT 0,
    played_seconds INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at INTEGER NOT NULL DEFAULT 0,
    last_error TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now')),
    sent_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_listenbrainz_listens_queue
    ON listenbrainz_listens(status, next_attempt_at);
CREATE TABLE IF NOT EXISTS fretboard_stats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    duration_seconds INTEGER NOT NULL,
    normalized REAL NOT NULL,
    played_at TEXT DEFAULT (datetime('now')),
    -- Per-run detail. The trainer already knows all of this at the end of a
    -- run; storing it now makes the evolution by mode/accuracy possible later.
    mode TEXT DEFAULT '',
    hits INTEGER DEFAULT 0,
    misses INTEGER DEFAULT 0,
    score INTEGER DEFAULT 0,
    best_streak INTEGER DEFAULT 0,
    avg_ms INTEGER DEFAULT 0,
    run_uid TEXT DEFAULT '',
    session_id INTEGER,
    item_position INTEGER,
    catalog_exercise_id INTEGER
);
CREATE TABLE IF NOT EXISTS fretboard_cell_stats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    string_no INTEGER NOT NULL,
    fret INTEGER NOT NULL,
    mode TEXT DEFAULT '',
    hits INTEGER DEFAULT 0,
    misses INTEGER DEFAULT 0,
    time_sum_ms INTEGER DEFAULT 0,
    UNIQUE(string_no, fret, mode)
);
-- Raw trainer attempts. The aggregate table above stays for fast reads; this
-- one keeps the time dimension so a cell can be followed day by day later.
CREATE TABLE IF NOT EXISTS fretboard_cell_attempts (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    run_uid     TEXT NOT NULL DEFAULT '',
    at          TEXT NOT NULL DEFAULT (datetime('now')),
    string_no   INTEGER NOT NULL,
    fret        INTEGER NOT NULL,
    mode        TEXT NOT NULL DEFAULT '',
    kind        TEXT NOT NULL DEFAULT '',        -- hit | miss
    time_ms     INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_fb_attempts_run
    ON fretboard_cell_attempts(run_uid);
CREATE INDEX IF NOT EXISTS idx_fb_attempts_at
    ON fretboard_cell_attempts(at);
-- Every playback (local audio or YouTube), not only Last.fm-eligible
-- scrobbles: practice loops are usually shorter than the scrobble minimum.
CREATE TABLE IF NOT EXISTS media_plays (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    play_uid         TEXT NOT NULL UNIQUE,
    session_id       INTEGER,
    item_position    INTEGER,
    kind             TEXT NOT NULL DEFAULT '',   -- audio | youtube
    ref              TEXT NOT NULL DEFAULT '',   -- media path or video id
    label            TEXT NOT NULL DEFAULT '',
    duration_seconds INTEGER NOT NULL DEFAULT 0,
    played_seconds   INTEGER NOT NULL DEFAULT 0,
    loops            INTEGER NOT NULL DEFAULT 0,
    ab_start         REAL NOT NULL DEFAULT 0,
    ab_end           REAL NOT NULL DEFAULT 0,
    completed        INTEGER NOT NULL DEFAULT 0,
    measured         INTEGER NOT NULL DEFAULT 1,
    started_at       TEXT NOT NULL DEFAULT (datetime('now')),
    ended_at         TEXT
);
CREATE INDEX IF NOT EXISTS idx_media_plays_session
    ON media_plays(session_id);
CREATE INDEX IF NOT EXISTS idx_media_plays_started
    ON media_plays(started_at);
-- Append-only interaction timeline. The session/item counters are the
-- authoritative aggregates; these rows keep the raw order for future reports.
CREATE TABLE IF NOT EXISTS practice_events (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    event_uid     TEXT NOT NULL UNIQUE,
    session_id    INTEGER,
    item_position INTEGER,
    at            TEXT NOT NULL DEFAULT (datetime('now')),
    type          TEXT NOT NULL DEFAULT '',
    value_num     REAL NOT NULL DEFAULT 0,
    value_text    TEXT NOT NULL DEFAULT '',
    payload       TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_practice_events_session
    ON practice_events(session_id);
CREATE INDEX IF NOT EXISTS idx_practice_events_type
    ON practice_events(type, at);
CREATE TABLE IF NOT EXISTS song_info_cache (
    cache_key   TEXT PRIMARY KEY,
    query       TEXT NOT NULL,
    status      INTEGER NOT NULL,
    payload     TEXT,
    fetched_at  TEXT NOT NULL DEFAULT (datetime('now')),
    retry_after TEXT
);
CREATE TABLE IF NOT EXISTS routine_sessions (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    routine_id        INTEGER,
    routine_name      TEXT NOT NULL DEFAULT '',
    kind              TEXT NOT NULL DEFAULT 'routine',  -- routine | free
    note              TEXT NOT NULL DEFAULT '',         -- free practice intent
    tz_offset_min     INTEGER NOT NULL DEFAULT 0,      -- browser offset when it started
    resume_count      INTEGER NOT NULL DEFAULT 0,      -- recovered after a reload
    abandon_reason    TEXT NOT NULL DEFAULT '',        -- new_session | sweep | ''
    status            TEXT NOT NULL DEFAULT 'open',   -- open | finished | abandoned
    started_at        TEXT NOT NULL,                  -- UTC 'YYYY-MM-DD HH:MM:SS'
    finished_at       TEXT,
    planned_seconds   INTEGER NOT NULL DEFAULT 0,     -- sum of the routine durations
    practiced_seconds INTEGER NOT NULL DEFAULT 0,     -- timer consumed
    real_seconds      INTEGER NOT NULL DEFAULT 0,     -- sum of the exercise clocks
    wall_seconds      INTEGER NOT NULL DEFAULT 0,     -- start -> finish (coffee included)
    n_total           INTEGER NOT NULL DEFAULT 0,
    n_timed           INTEGER NOT NULL DEFAULT 0,
    n_untimed         INTEGER NOT NULL DEFAULT 0,
    n_skipped         INTEGER NOT NULL DEFAULT 0,
    n_done            INTEGER NOT NULL DEFAULT 0,     -- timed + untimed
    n_partial         INTEGER NOT NULL DEFAULT 0      -- skipped, but with clock time
);
CREATE TABLE IF NOT EXISTS routine_session_items (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id      INTEGER NOT NULL REFERENCES routine_sessions(id) ON DELETE CASCADE,
    position        INTEGER NOT NULL,
    exercise_id     INTEGER,
    name            TEXT NOT NULL DEFAULT '',
    state           TEXT NOT NULL DEFAULT 'pending',  -- pending | timed | untimed | skipped
    planned_seconds INTEGER NOT NULL DEFAULT 0,
    played_seconds  INTEGER NOT NULL DEFAULT 0,       -- timer consumed
    elapsed_seconds INTEGER NOT NULL DEFAULT 0,       -- clock (Play -> leave, pauses out)
    started_at      TEXT,                             -- when Play was pressed
    finished_at     TEXT,
    area_id         TEXT NOT NULL DEFAULT '',         -- snapshot of the slot area
    area_label      TEXT NOT NULL DEFAULT '',         -- label at practice time
    catalog_exercise_id INTEGER
                    REFERENCES catalog_exercises(id) ON DELETE SET NULL,
    catalog_name    TEXT NOT NULL DEFAULT '',         -- snapshot of the exercise name
    catalog_path_id INTEGER REFERENCES catalog_paths(id) ON DELETE SET NULL,
    songbook_song_id INTEGER,                         -- song this item practises
    -- Tempo and tools used in this item (transparent capture; see
    -- docs/implemented-STATS_INSTRUMENTATION.md).
    metro_bpm_start INTEGER NOT NULL DEFAULT 0,
    metro_bpm_end   INTEGER NOT NULL DEFAULT 0,
    drums_bpm_start INTEGER NOT NULL DEFAULT 0,
    drums_bpm_end   INTEGER NOT NULL DEFAULT 0,
    bpm_target      INTEGER NOT NULL DEFAULT 0,
    tool_cfg        TEXT NOT NULL DEFAULT '',         -- small JSON snapshot
    used_metronome  INTEGER NOT NULL DEFAULT 0,
    used_drums      INTEGER NOT NULL DEFAULT 0,
    used_audio      INTEGER NOT NULL DEFAULT 0,
    used_youtube    INTEGER NOT NULL DEFAULT 0,
    used_fretboard  INTEGER NOT NULL DEFAULT 0,
    -- Attempt shape: how the item was worked on, not only its final state.
    play_count      INTEGER NOT NULL DEFAULT 0,
    pause_count     INTEGER NOT NULL DEFAULT 0,
    reset_count     INTEGER NOT NULL DEFAULT 0,
    repeat_count    INTEGER NOT NULL DEFAULT 0,
    completed_by    TEXT NOT NULL DEFAULT '',         -- timer | manual | skip
    UNIQUE(session_id, position)
);
CREATE INDEX IF NOT EXISTS idx_routine_sessions_started ON routine_sessions(started_at);
CREATE INDEX IF NOT EXISTS idx_sessions_kind ON routine_sessions(kind);
CREATE INDEX IF NOT EXISTS idx_session_items_session ON routine_session_items(session_id);
CREATE INDEX IF NOT EXISTS idx_session_items_name ON routine_session_items(name);
CREATE INDEX IF NOT EXISTS idx_catalog_exercises_name ON catalog_exercises(name);
-- Songbook: songs worked on as material (not the local `songs` index above).
CREATE TABLE IF NOT EXISTS songbook_songs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL DEFAULT '',
    artist TEXT NOT NULL DEFAULT '',
    duration_seconds INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'preview'
        CHECK (status IN ('preview', 'learning', 'polishing', 'performance_ready')),
    hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1)),
    bpm INTEGER NOT NULL DEFAULT 0,
    bpm_exact REAL,
    bpm_alt INTEGER,
    key_concert TEXT NOT NULL DEFAULT '',
    key_shapes TEXT NOT NULL DEFAULT '',
    capo INTEGER NOT NULL DEFAULT 0,
    tuning TEXT NOT NULL DEFAULT 'Standard',
    time_signature TEXT NOT NULL DEFAULT '4/4',
    difficulty INTEGER NOT NULL DEFAULT 0,
    notes TEXT NOT NULL DEFAULT '',
    chart_mode TEXT NOT NULL DEFAULT 'lyrics'
        CHECK (chart_mode IN ('lyrics', 'chords', 'free')),
    chart_text TEXT NOT NULL DEFAULT '',
    chords_text TEXT NOT NULL DEFAULT '',
    free_text TEXT NOT NULL DEFAULT '',
    metronome_cfg_json TEXT NOT NULL DEFAULT '',
    drums_cfg_json TEXT NOT NULL DEFAULT '',
    metadata_source TEXT NOT NULL DEFAULT '',
    metadata_confidence REAL,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS songbook_media (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    song_id INTEGER NOT NULL REFERENCES songbook_songs(id) ON DELETE CASCADE,
    -- No CHECK: the valid kinds live in SONGBOOK_MEDIA_KINDS (code), so a new
    -- kind does not need the table rebuilt.
    kind TEXT NOT NULL DEFAULT 'audio',
    role TEXT NOT NULL DEFAULT 'backing'
        CHECK (role IN ('backing', 'reference', 'chart', 'other')),
    url TEXT NOT NULL DEFAULT '',
    label TEXT NOT NULL DEFAULT '',
    duration_seconds INTEGER NOT NULL DEFAULT 0,
    -- Where the music actually starts in this file: a backing track with a
    -- count-in is a few seconds behind the original the sections were laid on.
    offset_seconds REAL NOT NULL DEFAULT 0,
    is_primary INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
    position INTEGER NOT NULL DEFAULT 0,
    meta_json TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_songbook_media_song
    ON songbook_media(song_id, position, id);
CREATE UNIQUE INDEX IF NOT EXISTS ux_songbook_media_primary
    ON songbook_media(song_id)
    WHERE role = 'backing' AND is_primary = 1;
CREATE TABLE IF NOT EXISTS songbook_sections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    song_id INTEGER NOT NULL REFERENCES songbook_songs(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'custom'
        CHECK (kind IN ('intro', 'verse', 'pre_chorus', 'chorus', 'solo',
                        'bridge', 'outro', 'custom')),
    position INTEGER NOT NULL DEFAULT 0,
    start_seconds REAL,
    end_seconds REAL,
    color TEXT NOT NULL DEFAULT '',
    chart_text TEXT NOT NULL DEFAULT '',
    chords_text TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    CHECK (start_seconds IS NULL OR start_seconds >= 0),
    CHECK (end_seconds IS NULL OR end_seconds > start_seconds)
);
CREATE INDEX IF NOT EXISTS idx_songbook_sections_song
    ON songbook_sections(song_id, position, id);
CREATE TABLE IF NOT EXISTS songbook_practice_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    song_id INTEGER NOT NULL REFERENCES songbook_songs(id) ON DELETE CASCADE,
    practiced_on TEXT NOT NULL,
    feel_score INTEGER NOT NULL DEFAULT 0 CHECK (feel_score BETWEEN 0 AND 5),
    sections_json TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    session_id INTEGER,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now')),
    UNIQUE(song_id, practiced_on)
);
CREATE INDEX IF NOT EXISTS idx_songbook_logs_song_date
    ON songbook_practice_logs(song_id, practiced_on DESC);
-- Notifications: user-defined notices with their own schedule, moments and texts.
-- Nothing it shows is fixed here: the columns are what the modal prints and what
-- decides when it appears. `triggers`, `weekdays` and `dates` are JSON lists.
CREATE TABLE IF NOT EXISTS reminders (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    label          TEXT NOT NULL DEFAULT '',     -- name in the Manager list
    title          TEXT NOT NULL DEFAULT '',     -- modal title
    body           TEXT NOT NULL DEFAULT '',     -- the message
    ok_text        TEXT NOT NULL DEFAULT '',     -- confirmation button
    schedule       TEXT NOT NULL DEFAULT 'weekly',  -- daily | weekly | dates
    weekdays       TEXT NOT NULL DEFAULT '',     -- [0..6] for weekly
    dates          TEXT NOT NULL DEFAULT '',     -- ['YYYY-MM-DD'] for dates
    triggers       TEXT NOT NULL DEFAULT '',     -- app_open | session_start | session_end
    round_trip     INTEGER NOT NULL DEFAULT 0,   -- a second, "back" notice
    return_trigger TEXT NOT NULL DEFAULT '',     -- moment of that second notice
    return_title   TEXT NOT NULL DEFAULT '',
    return_body    TEXT NOT NULL DEFAULT '',
    return_ok_text TEXT NOT NULL DEFAULT '',
    next_practice  INTEGER NOT NULL DEFAULT 0,   -- follow the next real practice
    enabled        INTEGER NOT NULL DEFAULT 1,
    position       INTEGER NOT NULL DEFAULT 0,
    created_at     TEXT DEFAULT (datetime('now')),
    updated_at     TEXT DEFAULT (datetime('now'))
);
"""


def db_connect():
    conn = sqlite3.connect(DB_PATH)
    conn.execute('PRAGMA foreign_keys=ON')
    conn.row_factory = sqlite3.Row
    return conn


def set_db_path(path):
    """Point every connection at another SQLite file.

    Used by `python server.py --sandbox` (practice_sandbox.db) so development
    and manual testing never write into practice.db.
    """
    global DB_PATH
    DB_PATH = path


# Tables of the session log (created in a later phase; these helpers already
# tolerate their absence so the debug endpoints work with any database).
SESSION_TABLES = ('routine_sessions', 'routine_session_items',
                  'media_plays', 'practice_events', 'fretboard_cell_attempts')

# Daily copies live in their own folder. Only the daily ones rotate: the
# hand-made "-pre-*" snapshots taken before a migration are never deleted.
BACKUP_DIR = os.path.join(HERE, 'backups')
BACKUP_KEEP = 7
BACKUP_RE = re.compile(r'^practice-backup-\d{8}\.db$')


def _vacuum_into(src_path, target_path):
    """Snapshot of a SQLite file through VACUUM INTO: one consistent file, no WAL."""
    conn = sqlite3.connect(src_path)
    try:
        conn.execute("VACUUM INTO '" + target_path.replace("'", "''") + "'")
        conn.commit()
    finally:
        conn.close()


def backup_db(keep=BACKUP_KEEP):
    """Daily consolidated copy of the real practice.db (VACUUM INTO + rotation).

    Sandbox copies are skipped: they are throw-away by definition.
    """
    if os.path.abspath(DB_PATH) != os.path.abspath(MAIN_DB_PATH):
        return None
    try:
        os.makedirs(BACKUP_DIR, exist_ok=True)
    except OSError:
        return None
    target = os.path.join(BACKUP_DIR,
                          'practice-backup-%s.db' % datetime.now().strftime('%Y%m%d'))
    if os.path.exists(target):
        return target
    try:
        _vacuum_into(DB_PATH, target)
    except sqlite3.Error:
        return None
    files = sorted(f for f in os.listdir(BACKUP_DIR) if BACKUP_RE.match(f))
    for name in files[:-max(1, int(keep))]:
        try:
            os.remove(os.path.join(BACKUP_DIR, name))
        except OSError:
            pass
    return target


# ---- Backups from the Manager (list, download, restore) ---------------------
# The copies live in BACKUP_DIR; the Manager can download any of them, take a
# fresh one on demand and restore one (the database being replaced is saved
# first, see restore_backup).

# Tables a file must have to be restorable: without them it is not this app's
# database, whatever integrity_check says.
REQUIRED_BACKUP_TABLES = ('routines', 'exercises', 'catalog_exercises', 'sections',
                          'section_items', 'settings', 'routine_sessions',
                          'routine_session_items')


def list_backups():
    """The .db files in backups/ (files only, subfolders such as id3 ignored)."""
    out = []
    try:
        names = os.listdir(BACKUP_DIR)
    except OSError:
        return out
    for name in names:
        if not name.lower().endswith('.db'):
            continue
        path = os.path.join(BACKUP_DIR, name)
        if not os.path.isfile(path):
            continue
        try:
            st = os.stat(path)
        except OSError:
            continue
        out.append({
            'name': name,
            'size': st.st_size,
            'mtime': datetime.fromtimestamp(st.st_mtime).strftime('%Y-%m-%d %H:%M:%S'),
        })
    out.sort(key=lambda b: (b['mtime'], b['name']), reverse=True)
    return out


def backup_name_ok(name):
    """A plain *.db file name (no folders, no other extension)."""
    name = str(name or '')
    return bool(name) and os.path.basename(name) == name and name.lower().endswith('.db')


def backup_file_path(name):
    """Absolute path of a backup in backups/, or None when it is not there."""
    if not backup_name_ok(name):
        return None
    base = os.path.abspath(BACKUP_DIR)
    path = os.path.abspath(os.path.join(base, name))
    if os.path.dirname(path) != base or not os.path.isfile(path):
        return None
    return path


def validate_backup_file(path):
    """'' when the file is a usable database, else an error code.

    Writes nothing: opens it, asks integrity_check and looks for the tables the
    app cannot live without.
    """
    if not os.path.isfile(path):
        return 'not_found'
    try:
        conn = sqlite3.connect(path)
    except sqlite3.Error:
        return 'not_a_database'
    try:
        try:
            integ = conn.execute('PRAGMA integrity_check').fetchone()[0]
        except sqlite3.Error:
            return 'not_a_database'
        if str(integ).lower() != 'ok':
            return 'integrity_failed'
        have = {r[0] for r in conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
        if any(t not in have for t in REQUIRED_BACKUP_TABLES):
            return 'missing_tables'
    finally:
        conn.close()
    return ''


def delete_backup(name):
    """Removes one copy from backups/ (the manager's Delete button).

    Only with the real database in use: the list always reads the real backups/
    folder, so a GPH_DB/sandbox server must never be able to delete the user's
    copies (unlike restore, which keeps a pre-restore copy as a safety net).
    {'deleted': name} or {'error': code}.
    """
    if os.path.abspath(DB_PATH) != os.path.abspath(MAIN_DB_PATH):
        return {'error': 'not_real_db'}
    path = backup_file_path(name)
    if not path:
        return {'error': 'not_found'}
    try:
        os.remove(path)
    except OSError:
        return {'error': 'delete_failed'}
    return {'deleted': os.path.basename(path)}


def backup_target_folder():
    """Folder for a new copy of the database in use: backups/ for the real one,
    the folder of the file itself for a GPH_DB/sandbox run, so copies made while
    testing never mix with the real backups."""
    if os.path.abspath(DB_PATH) == os.path.abspath(MAIN_DB_PATH):
        return BACKUP_DIR
    return os.path.dirname(os.path.abspath(DB_PATH))


def create_manual_backup():
    """A persistent copy of the database in use: practice-manual-<date>.db.

    Never rotated: the name is not practice-backup-YYYYMMDD.db, so backup_db()'s
    rotation leaves it alone (it stays until the file is deleted by hand).
    {'created': name, 'size': bytes, 'folder': path} or {'error': 'backup_failed'}.
    """
    folder = backup_target_folder()
    try:
        os.makedirs(folder, exist_ok=True)
    except OSError:
        return {'error': 'backup_failed'}
    stamp = datetime.now().strftime('%Y%m%d-%H%M%S')
    name = 'practice-manual-%s.db' % stamp
    n = 1
    while os.path.exists(os.path.join(folder, name)):
        name = 'practice-manual-%s-%d.db' % (stamp, n)
        n += 1
    target = os.path.join(folder, name)
    try:
        _vacuum_into(DB_PATH, target)
        size = os.path.getsize(target)
    except (sqlite3.Error, OSError):
        return {'error': 'backup_failed'}
    return {'created': name, 'size': size, 'folder': folder}


def snapshot_now():
    """A fresh copy of the database in use, taken right now, in a temp folder.

    It never waits for nor disturbs the daily copy and its rotation: the caller
    serves the file and deletes the folder. None on failure.
    """
    folder = tempfile.mkdtemp(prefix='gph-snapshot-')
    target = os.path.join(folder,
                          'practice-%s.db' % datetime.now().strftime('%Y%m%d-%H%M%S'))
    try:
        _vacuum_into(DB_PATH, target)
    except sqlite3.Error:
        shutil.rmtree(folder, ignore_errors=True)
        return None
    return target


def restore_backup(name):
    """Replaces the database in use with a copy from backups/.

    Order matters: the candidate is validated first (nothing is touched when it
    is not a usable database), the database being replaced is saved as
    practice-before-restore-<stamp>.db next to itself (backups/ for the real one,
    the folder of the copy for a GPH_DB run), its WAL is folded in, the file is
    swapped and init_db() runs so an older copy gets its migrations.

    {'restored': name, 'pre_restore': '<file name>'} or {'error': code}.
    """
    src = backup_file_path(name)
    if not src:
        return {'error': 'not_found'}
    err = validate_backup_file(src)
    if err:
        return {'error': err}
    folder = backup_target_folder()
    try:
        os.makedirs(folder, exist_ok=True)
    except OSError:
        return {'error': 'backup_failed'}
    stamp = datetime.now().strftime('%Y%m%d-%H%M%S')
    pre_name = 'practice-before-restore-%s.db' % stamp
    n = 1
    while os.path.exists(os.path.join(folder, pre_name)):
        pre_name = 'practice-before-restore-%s-%d.db' % (stamp, n)
        n += 1
    try:
        _vacuum_into(DB_PATH, os.path.join(folder, pre_name))
    except sqlite3.Error:
        return {'error': 'backup_failed'}
    # Fold the WAL into the file before swapping it; the -wal/-shm of the old
    # database go away with it.
    try:
        conn = sqlite3.connect(DB_PATH)
        try:
            conn.execute('PRAGMA wal_checkpoint(TRUNCATE)')
            conn.commit()
        finally:
            conn.close()
    except sqlite3.Error:
        return {'error': 'backup_failed'}
    try:
        shutil.copyfile(src, DB_PATH)
    except OSError:
        return {'error': 'restore_failed'}
    for suffix in ('-wal', '-shm'):
        try:
            os.remove(DB_PATH + suffix)
        except OSError:
            pass
    try:
        init_db()
    except sqlite3.Error:
        return {'error': 'migrate_failed', 'pre_restore': pre_name}
    return {'restored': os.path.basename(src), 'pre_restore': pre_name}


def _csv_local(value):
    """DB UTC text -> local 'YYYY-MM-DD HH:MM:SS' for spreadsheets."""
    if not value:
        return ''
    try:
        dt = datetime.strptime(str(value), '%Y-%m-%d %H:%M:%S').replace(tzinfo=timezone.utc)
        return dt.astimezone().strftime('%Y-%m-%d %H:%M:%S')
    except ValueError:
        return str(value)


def export_csv(conn, what='sessions'):
    """CSV text (semicolon separated, Excel friendly) for a manual backup."""
    buf = io.StringIO()
    out = csv.writer(buf, delimiter=';', lineterminator='\n')
    if what == 'items':
        out.writerow(['session_id', 'started_at', 'routine', 'position', 'exercise', 'state',
                      'planned_seconds', 'played_seconds', 'area_id', 'area_label',
                      'catalog_exercise_id', 'catalog_name', 'catalog_path_id',
                      'metro_bpm_start', 'metro_bpm_end', 'drums_bpm_start',
                      'drums_bpm_end', 'bpm_target', 'tool_cfg', 'used_metronome',
                      'used_drums', 'used_audio', 'used_youtube', 'used_fretboard',
                      'play_count', 'pause_count', 'reset_count', 'repeat_count',
                      'completed_by'])
        rows = conn.execute(
            'SELECT i.session_id, s.started_at, s.routine_name, i.position, i.name, i.state,'
            ' i.planned_seconds, i.played_seconds, i.area_id, i.area_label,'
            ' i.catalog_exercise_id, i.catalog_name, i.catalog_path_id, i.metro_bpm_start,'
            ' i.metro_bpm_end, i.drums_bpm_start, i.drums_bpm_end, i.bpm_target,'
            ' i.tool_cfg, i.used_metronome, i.used_drums, i.used_audio, i.used_youtube,'
            ' i.used_fretboard, i.play_count, i.pause_count, i.reset_count,'
            ' i.repeat_count, i.completed_by'
            ' FROM routine_session_items i JOIN routine_sessions s ON s.id = i.session_id'
            ' ORDER BY s.started_at, i.position').fetchall()
        for r in rows:
            out.writerow([r['session_id'], _csv_local(r['started_at']), r['routine_name'],
                          r['position'], r['name'], r['state'],
                          r['planned_seconds'], r['played_seconds'],
                          r['area_id'] or '', r['area_label'] or '',
                          r['catalog_exercise_id'], r['catalog_name'] or '',
                          r['catalog_path_id'], r['metro_bpm_start'], r['metro_bpm_end'],
                          r['drums_bpm_start'], r['drums_bpm_end'], r['bpm_target'],
                          r['tool_cfg'] or '', r['used_metronome'], r['used_drums'],
                          r['used_audio'], r['used_youtube'], r['used_fretboard'],
                          r['play_count'], r['pause_count'], r['reset_count'],
                          r['repeat_count'], r['completed_by'] or ''])
    else:
        out.writerow(['id', 'routine', 'kind', 'status', 'started_at', 'finished_at',
                      'planned_seconds', 'practiced_seconds', 'real_seconds', 'wall_seconds',
                      'n_total', 'n_timed', 'n_untimed', 'n_skipped', 'tz_offset_min',
                      'resume_count', 'abandon_reason'])
        for r in conn.execute('SELECT * FROM routine_sessions ORDER BY started_at, id').fetchall():
            out.writerow([r['id'], r['routine_name'], r['kind'], r['status'],
                          _csv_local(r['started_at']), _csv_local(r['finished_at']),
                          r['planned_seconds'], r['practiced_seconds'], r['real_seconds'],
                          r['wall_seconds'], r['n_total'], r['n_timed'], r['n_untimed'],
                          r['n_skipped'], r['tz_offset_min'], r['resume_count'],
                          r['abandon_reason'] or ''])
    return buf.getvalue()



# ---- Whole-database JSON export (/api/export/all.json) ----------------------
# Everything the user created in one portable file. Settings and content go
# always; the practice history only on request (it is the bulk of the weight)
# and the song cache never (it can be rebuilt by rescanning the folders).
EXPORT_TABLES = ('routines', 'exercises', 'catalog_exercises', 'catalog_paths',
                 'catalog_path_steps', 'resources', 'catalog_exercise_resources',
                 'section_groups', 'sections', 'section_items', 'guitars',
                 'string_changes', 'songbook_songs', 'songbook_sections',
                 'songbook_media', 'songbook_practice_logs', 'reminders',
                 'settings', 'song_folders', 'songs')
EXPORT_HISTORY_TABLES = ('routine_sessions', 'routine_session_items', 'media_plays',
                         'practice_events', 'fretboard_stats',
                         'fretboard_cell_attempts', 'fretboard_cell_stats',
                         'lastfm_scrobbles', 'listenbrainz_listens')
_VERSION_RE = re.compile(r"VERSION\s*=\s*'([^']+)'")


def _app_version():
    """VERSION from js/settings.js (its only home); '' when unreadable."""
    try:
        with open(os.path.join(HERE, 'js', 'settings.js'), 'r', encoding='utf-8') as f:
            m = _VERSION_RE.search(f.read())
        return m.group(1) if m else ''
    except OSError:
        return ''


def export_all_json(conn, include_sessions=False, skip_settings=()):
    """Logical dump of the user tables as one JSON-ready dict. Reads only.

    `settings` rows whose key is in skip_settings (the tokens and keys of the
    scrobbling services) are left out on purpose.
    """
    names = list(EXPORT_TABLES) + (list(EXPORT_HISTORY_TABLES) if include_sessions else [])
    skip = set(skip_settings or ())
    tables = {}
    for name in names:
        try:
            rows = conn.execute('SELECT * FROM "' + name + '"').fetchall()
        except sqlite3.Error:
            continue
        items = [dict(r) for r in rows]
        if name == 'settings':
            items = [r for r in items if r.get('key') not in skip]
        tables[name] = items
    return {
        'app': 'Guitar Practice Hub',
        'version': _app_version(),
        'exported_at': datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
        'include_history': bool(include_sessions),
        'tables': tables,
    }


def table_counts(conn, tables=SESSION_TABLES):
    """Rows per table; None when the table does not exist yet."""
    out = {}
    for t in tables:
        try:
            out[t] = conn.execute('SELECT COUNT(*) FROM ' + t).fetchone()[0]
        except sqlite3.Error:
            out[t] = None
    return out


def clear_tables(conn, tables=SESSION_TABLES):
    """Deletes every row of the given tables (sandbox debugging only)."""
    cleared = {}
    for t in tables:
        try:
            cleared[t] = conn.execute('DELETE FROM ' + t).rowcount
        except sqlite3.Error:
            cleared[t] = None
    conn.commit()
    return cleared


def init_db():
    # The daily copy must be taken BEFORE the schema migration: a backup
    # written afterwards would already contain the new columns and would not
    # be usable to roll back a bad migration. A brand-new database has nothing
    # to back up, so it is skipped.
    if os.path.exists(DB_PATH):
        backup_db()
    conn = sqlite3.connect(DB_PATH)
    conn.execute('PRAGMA journal_mode=WAL')
    conn.executescript(SCHEMA)
    _migrate(conn)
    conn.commit()
    conn.close()


def _migrate_songbook_section_kinds(conn):
    """Adds 'pre_chorus' to the CHECK of songbook_sections (legacy databases).

    SQLite cannot alter a CHECK, so the table is rebuilt with the same columns
    and rows (1:1) and the index is recreated. Idempotent: nothing happens once
    the stored SQL already knows the new kind.
    """
    row = conn.execute(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name='songbook_sections'"
    ).fetchone()
    # `init_db` uses a plain connection here: rows are tuples, not sqlite3.Row.
    sql = (row[0] if row else '') or ''
    if not sql or 'pre_chorus' in sql:
        return False
    conn.execute(
        'CREATE TABLE songbook_sections_new ('
        ' id INTEGER PRIMARY KEY AUTOINCREMENT,'
        ' song_id INTEGER NOT NULL REFERENCES songbook_songs(id) ON DELETE CASCADE,'
        " name TEXT NOT NULL DEFAULT '',"
        " kind TEXT NOT NULL DEFAULT 'custom'"
        " CHECK (kind IN ('intro', 'verse', 'pre_chorus', 'chorus', 'solo',"
        "                'bridge', 'outro', 'custom')),"
        ' position INTEGER NOT NULL DEFAULT 0,'
        ' start_seconds REAL,'
        ' end_seconds REAL,'
        " color TEXT NOT NULL DEFAULT '',"
        " chart_text TEXT NOT NULL DEFAULT '',"
        " notes TEXT NOT NULL DEFAULT '',"
        ' CHECK (start_seconds IS NULL OR start_seconds >= 0),'
        ' CHECK (end_seconds IS NULL OR end_seconds > start_seconds)'
        ')'
    )
    conn.execute(
        'INSERT INTO songbook_sections_new'
        ' (id, song_id, name, kind, position, start_seconds, end_seconds,'
        '  color, chart_text, notes)'
        ' SELECT id, song_id, name, kind, position, start_seconds, end_seconds,'
        '  color, chart_text, notes FROM songbook_sections'
    )
    conn.execute('DROP TABLE songbook_sections')
    conn.execute('ALTER TABLE songbook_sections_new RENAME TO songbook_sections')
    conn.execute(
        'CREATE INDEX IF NOT EXISTS idx_songbook_sections_song'
        ' ON songbook_sections(song_id, position, id)'
    )
    conn.commit()
    return True


def _migrate_songbook_media_kind_free(conn):
    """`songbook_media.kind` loses its CHECK: any kind is accepted now.

    SQLite cannot drop a CHECK, so the table is rebuilt with the same columns
    and rows (1:1), and its two indexes are recreated. The valid kinds live in
    `SONGBOOK_MEDIA_KINDS` (code), so adding one never rebuilds the table again.
    Idempotent: nothing happens once the stored SQL has no CHECK on `kind`.
    """
    row = conn.execute(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name='songbook_media'"
    ).fetchone()
    # `init_db` uses a plain connection here: rows are tuples, not sqlite3.Row.
    sql = (row[0] if row else '') or ''
    if not sql or 'CHECK (kind IN' not in sql:
        return False
    conn.execute(
        'CREATE TABLE songbook_media_new ('
        ' id INTEGER PRIMARY KEY AUTOINCREMENT,'
        ' song_id INTEGER NOT NULL REFERENCES songbook_songs(id) ON DELETE CASCADE,'
        " kind TEXT NOT NULL DEFAULT 'audio',"
        " role TEXT NOT NULL DEFAULT 'backing'"
        " CHECK (role IN ('backing', 'reference', 'chart', 'other')),"
        " url TEXT NOT NULL DEFAULT '',"
        " label TEXT NOT NULL DEFAULT '',"
        ' duration_seconds INTEGER NOT NULL DEFAULT 0,'
        ' offset_seconds REAL NOT NULL DEFAULT 0,'
        ' is_primary INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),'
        ' position INTEGER NOT NULL DEFAULT 0,'
        " meta_json TEXT NOT NULL DEFAULT ''"
        ')'
    )
    conn.execute(
        'INSERT INTO songbook_media_new'
        ' (id, song_id, kind, role, url, label, duration_seconds, offset_seconds,'
        '  is_primary, position, meta_json)'
        ' SELECT id, song_id, kind, role, url, label, duration_seconds,'
        '  offset_seconds, is_primary, position, meta_json FROM songbook_media'
    )
    conn.execute('DROP TABLE songbook_media')
    conn.execute('ALTER TABLE songbook_media_new RENAME TO songbook_media')
    conn.execute(
        'CREATE INDEX IF NOT EXISTS idx_songbook_media_song'
        ' ON songbook_media(song_id, position, id)'
    )
    conn.execute(
        'CREATE UNIQUE INDEX IF NOT EXISTS ux_songbook_media_primary'
        ' ON songbook_media(song_id)'
        " WHERE role = 'backing' AND is_primary = 1"
    )
    conn.commit()
    return True


def _migrate_songbook_chart_modes(conn):
    """`chart_mode` gains 'chords', and each mode keeps its own chart text.

    SQLite cannot alter a CHECK, so `songbook_songs` is rebuilt with the same
    columns plus `chords_text`/`free_text` and the new CHECK, copying the rows 1:1
    (only the columns both tables share). A song left in 'free' kept its chart in
    `chart_text`: it moves to `free_text`, so the lyrics whole-song block starts
    empty and the three modes are independent.
    Idempotent: once the stored SQL knows 'chords', nothing happens.
    """
    row = conn.execute(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name='songbook_songs'"
    ).fetchone()
    sql = (row[0] if row else '') or ''
    if not sql or "'chords'" in sql:
        return False
    new_cols = [
        ('id', 'INTEGER PRIMARY KEY AUTOINCREMENT'),
        ('title', "TEXT NOT NULL DEFAULT ''"),
        ('artist', "TEXT NOT NULL DEFAULT ''"),
        ('duration_seconds', 'INTEGER NOT NULL DEFAULT 0'),
        ('status', "TEXT NOT NULL DEFAULT 'preview'"
                   " CHECK (status IN ('preview', 'learning', 'polishing',"
                   " 'performance_ready'))"),
        ('hidden', 'INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1))'),
        ('bpm', 'INTEGER NOT NULL DEFAULT 0'),
        ('bpm_exact', 'REAL'),
        ('bpm_alt', 'INTEGER'),
        ('key_concert', "TEXT NOT NULL DEFAULT ''"),
        ('key_shapes', "TEXT NOT NULL DEFAULT ''"),
        ('capo', 'INTEGER NOT NULL DEFAULT 0'),
        ('tuning', "TEXT NOT NULL DEFAULT 'Standard'"),
        ('time_signature', "TEXT NOT NULL DEFAULT '4/4'"),
        ('difficulty', 'INTEGER NOT NULL DEFAULT 0'),
        ('notes', "TEXT NOT NULL DEFAULT ''"),
        ('chart_mode', "TEXT NOT NULL DEFAULT 'lyrics'"
                       " CHECK (chart_mode IN ('lyrics', 'chords', 'free'))"),
        ('chart_text', "TEXT NOT NULL DEFAULT ''"),
        ('chords_text', "TEXT NOT NULL DEFAULT ''"),
        ('free_text', "TEXT NOT NULL DEFAULT ''"),
        ('metronome_cfg_json', "TEXT NOT NULL DEFAULT ''"),
        ('drums_cfg_json', "TEXT NOT NULL DEFAULT ''"),
        ('metadata_source', "TEXT NOT NULL DEFAULT ''"),
        ('metadata_confidence', 'REAL'),
        ('created_at', "TEXT DEFAULT (datetime('now'))"),
        ('updated_at', "TEXT DEFAULT (datetime('now'))"),
    ]
    old_cols = [r[1] for r in conn.execute('PRAGMA table_info(songbook_songs)').fetchall()]
    shared = [name for name, _ddl in new_cols if name in old_cols]
    conn.execute('CREATE TABLE songbook_songs_new (%s)'
                 % ', '.join('%s %s' % (name, ddl) for name, ddl in new_cols))
    conn.execute('INSERT INTO songbook_songs_new (%s) SELECT %s FROM songbook_songs'
                 % (', '.join(shared), ', '.join(shared)))
    # A chart written in 'free' lived in `chart_text`: it becomes the free text.
    conn.execute("UPDATE songbook_songs_new"
                 " SET free_text = chart_text, chart_text = ''"
                 " WHERE chart_mode = 'free' AND chart_text <> ''")
    conn.execute('DROP TABLE songbook_songs')
    conn.execute('ALTER TABLE songbook_songs_new RENAME TO songbook_songs')
    conn.commit()
    return True


def _migrate_songbook_status_preview(conn):
    """`status` gains 'preview' (the step before Learning) and becomes the default.

    SQLite cannot alter a CHECK nor a DEFAULT, so `songbook_songs` is rebuilt with
    the same columns and rows 1:1. Every existing song keeps the status it already
    has; only the column default changes, so a new song starts in 'preview'.
    Idempotent: once the stored SQL knows 'preview', nothing happens.
    """
    row = conn.execute(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name='songbook_songs'"
    ).fetchone()
    sql = (row[0] if row else '') or ''
    if not sql or "'preview'" in sql:
        return False
    new_cols = [
        ('id', 'INTEGER PRIMARY KEY AUTOINCREMENT'),
        ('title', "TEXT NOT NULL DEFAULT ''"),
        ('artist', "TEXT NOT NULL DEFAULT ''"),
        ('duration_seconds', 'INTEGER NOT NULL DEFAULT 0'),
        ('status', "TEXT NOT NULL DEFAULT 'preview'"
                   " CHECK (status IN ('preview', 'learning', 'polishing',"
                   " 'performance_ready'))"),
        ('hidden', 'INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1))'),
        ('bpm', 'INTEGER NOT NULL DEFAULT 0'),
        ('bpm_exact', 'REAL'),
        ('bpm_alt', 'INTEGER'),
        ('key_concert', "TEXT NOT NULL DEFAULT ''"),
        ('key_shapes', "TEXT NOT NULL DEFAULT ''"),
        ('capo', 'INTEGER NOT NULL DEFAULT 0'),
        ('tuning', "TEXT NOT NULL DEFAULT 'Standard'"),
        ('time_signature', "TEXT NOT NULL DEFAULT '4/4'"),
        ('difficulty', 'INTEGER NOT NULL DEFAULT 0'),
        ('notes', "TEXT NOT NULL DEFAULT ''"),
        ('chart_mode', "TEXT NOT NULL DEFAULT 'lyrics'"
                       " CHECK (chart_mode IN ('lyrics', 'chords', 'free'))"),
        ('chart_text', "TEXT NOT NULL DEFAULT ''"),
        ('chords_text', "TEXT NOT NULL DEFAULT ''"),
        ('free_text', "TEXT NOT NULL DEFAULT ''"),
        ('metronome_cfg_json', "TEXT NOT NULL DEFAULT ''"),
        ('drums_cfg_json', "TEXT NOT NULL DEFAULT ''"),
        ('metadata_source', "TEXT NOT NULL DEFAULT ''"),
        ('metadata_confidence', 'REAL'),
        ('created_at', "TEXT DEFAULT (datetime('now'))"),
        ('updated_at', "TEXT DEFAULT (datetime('now'))"),
    ]
    old_cols = [r[1] for r in conn.execute('PRAGMA table_info(songbook_songs)').fetchall()]
    shared = [name for name, _ddl in new_cols if name in old_cols]
    conn.execute('CREATE TABLE songbook_songs_new (%s)'
                 % ', '.join('%s %s' % (name, ddl) for name, ddl in new_cols))
    conn.execute('INSERT INTO songbook_songs_new (%s) SELECT %s FROM songbook_songs'
                 % (', '.join(shared), ', '.join(shared)))
    conn.execute('DROP TABLE songbook_songs')
    conn.execute('ALTER TABLE songbook_songs_new RENAME TO songbook_songs')
    conn.commit()
    return True


def _migrate_songbook_drop_columns(conn):
    """Drops the Songbook columns nothing uses any more.

    `songbook_songs.bpm_target` (a goal), `songbook_songs.bpm_current` (derived
    from the last log), `songbook_practice_logs.bpm_achieved` (a tempo per log)
    and `songbook_practice_logs.difficulty_score` (a difficulty per log; the song
    has its own) are gone from the schema. Nothing else uses them (no index,
    trigger or view), so SQLite's DROP COLUMN is enough. Idempotent: each drop is
    skipped once its column is gone.
    """
    dropped = []
    for table, column in (('songbook_songs', 'bpm_target'),
                          ('songbook_songs', 'bpm_current'),
                          ('songbook_practice_logs', 'bpm_achieved'),
                          ('songbook_practice_logs', 'difficulty_score')):
        cols = [r[1] for r in conn.execute('PRAGMA table_info(' + table + ')').fetchall()]
        if cols and column in cols:
            conn.execute('ALTER TABLE %s DROP COLUMN %s' % (table, column))
            dropped.append(table + '.' + column)
    if dropped:
        conn.commit()
    return dropped


def _migrate_drop_section_columns(conn):
    """Drops the `sections` columns nothing uses any more: `kind`, `widget` and
    `subtitle`.

    `kind` and `widget` were left over from the days when a subsection could be a
    widget; the panel work moved that to `section_items.kind`, and both columns had
    stayed behind with a constant value (`list`, `''`). `subtitle` (the API's
    `description`) had no field in the Manager and was only painted on the board
    of a section with no group, which no data ever reached. No index, trigger or
    view reads them, so SQLite's DROP COLUMN is enough. Idempotent: each drop is
    skipped once its column is gone.
    """
    dropped = []
    for column in ('kind', 'widget', 'subtitle'):
        cols = [r[1] for r in conn.execute('PRAGMA table_info(sections)').fetchall()]
        if cols and column in cols:
            conn.execute('ALTER TABLE sections DROP COLUMN ' + column)
            dropped.append('sections.' + column)
    if dropped:
        conn.commit()
    return dropped


def _migrate_media_paths(conn):
    """Rewrites stored media references to ROOT-relative paths (idempotent).

    Local paths inside ROOT become relative so the folder can be copied to
    another machine, drive letter or user; http(s) URLs stay as they are.
    Covers the section items (url + the songs/videos lists of a folder), the
    exercise resources, the songbook media, routines.finish_url and the logs
    that keep a media reference. Rows already relative are left untouched.
    """
    changed = 0
    for r in conn.execute('SELECT id, url FROM section_items').fetchall():
        new = media_store(r[1] or '')
        if new != (r[1] or ''):
            conn.execute('UPDATE section_items SET url=? WHERE id=?', (new, r[0]))
            changed += 1
    for r in conn.execute('SELECT id, meta_json FROM section_items').fetchall():
        try:
            meta = json.loads(r[1] or '{}')
        except ValueError:
            continue
        if not isinstance(meta, dict):
            continue
        dirty = False
        for key in ('songs', 'videos'):
            for s in (meta.get(key) or []):
                if isinstance(s, dict) and s.get('path'):
                    new = media_store(s['path'])
                    if new != s['path']:
                        s['path'] = new
                        dirty = True
        if dirty:
            conn.execute('UPDATE section_items SET meta_json=? WHERE id=?',
                         (json.dumps(meta, ensure_ascii=False), r[0]))
            changed += 1
    for table, col in (('resources', 'url'), ('songbook_media', 'url'),
                       ('routines', 'finish_url'), ('lastfm_scrobbles', 'path'),
                       ('media_plays', 'ref')):
        try:
            rows = conn.execute(
                'SELECT id, "%s" FROM "%s"' % (col, table)).fetchall()
        except sqlite3.Error:
            continue
        for r in rows:
            new = media_store(r[1] or '')
            if new != (r[1] or ''):
                conn.execute(
                    'UPDATE "%s" SET "%s"=? WHERE id=?' % (table, col),
                    (new, r[0]))
                changed += 1
    # practice_events.payload is a JSON object with the media reference inside.
    try:
        rows = conn.execute('SELECT id, payload FROM practice_events').fetchall()
    except sqlite3.Error:
        rows = []
    for r in rows:
        try:
            data = json.loads(r[1] or '{}')
        except ValueError:
            continue
        if not isinstance(data, dict):
            continue
        dirty = False
        for key in ('ref', 'url', 'path'):
            if isinstance(data.get(key), str):
                new = media_store(data[key])
                if new != data[key]:
                    data[key] = new
                    dirty = True
        if dirty:
            conn.execute('UPDATE practice_events SET payload=? WHERE id=?',
                         (json.dumps(data, ensure_ascii=False), r[0]))
            changed += 1
    if changed:
        conn.commit()
    return changed


def _migrate_drop_exercise_load_only(conn):
    """`catalog_exercises.load_only` is gone: each resource carries its own two
    switches (it loads with the exercise and/or plays when the exercise plays).
    The column only existed for a day; a database that still has it just loses
    it. Idempotent: nothing happens once the column is not there.
    """
    have = [r[1] for r in conn.execute('PRAGMA table_info(catalog_exercises)').fetchall()]
    if 'load_only' not in have:
        return False
    conn.execute('ALTER TABLE catalog_exercises DROP COLUMN load_only')
    conn.commit()
    return True


def _migrate_resource_switches(conn):
    """The old per-resource "Start on play" off (`cfg.auto = false`) becomes the
    pair of switches: it loaded with the exercise and never started. A resource
    without the key keeps the defaults the app reads per kind (it plays with the
    exercise). Idempotent: only rows whose `cfg` still carries `auto`.
    """
    rows = conn.execute(
        "SELECT id, cfg FROM resources WHERE cfg LIKE '%\"auto\"%'").fetchall()
    changed = 0
    for r in rows:
        try:
            cfg = json.loads(r[1] or '{}')
        except (TypeError, ValueError):
            continue
        if not isinstance(cfg, dict) or 'auto' not in cfg:
            continue
        auto = cfg.pop('auto')
        cfg['load'] = auto is False
        cfg['play'] = bool(auto)
        conn.execute('UPDATE resources SET cfg=? WHERE id=?', (_cfg_text(cfg), r[0]))
        changed += 1
    if changed:
        conn.commit()
    return changed


def _migrate(conn):
    """Anade columnas nuevas a tablas existentes (bases de datos antiguas)."""
    # Session log: wall clock and per-exercise clock (added after 3-b).
    def add_cols(table, pairs):
        try:
            have = [r[1] for r in conn.execute('PRAGMA table_info(' + table + ')').fetchall()]
        except sqlite3.Error:
            return
        if not have:
            return
        for name, ddl in pairs:
            if name not in have:
                conn.execute('ALTER TABLE %s ADD COLUMN %s %s' % (table, name, ddl))

    add_cols('sections', [('hidden', 'INTEGER NOT NULL DEFAULT 0'),
                          ('group_id', 'INTEGER'),
                          ('url', "TEXT NOT NULL DEFAULT ''")])
    # `kind` and `widget` are gone from `sections` for good: nothing read or wrote
    # them since the panel work, and the `add_cols` above used to bring them back
    # on every start (a zombie pair). The drop runs after it, so a database that
    # still carries them ends up clean.
    _migrate_drop_section_columns(conn)
    add_cols('section_items', [('hidden', 'INTEGER NOT NULL DEFAULT 0')])
    # Songbook media: the alignment of each track against the song (a backing
    # track with a count-in starts later than the original).
    add_cols('songbook_media', [('offset_seconds', 'REAL NOT NULL DEFAULT 0')])
    add_cols('routine_session_items', [('elapsed_seconds', 'INTEGER NOT NULL DEFAULT 0'),
                                       ('started_at', 'TEXT')])
    add_cols('routine_sessions', [('real_seconds', 'INTEGER NOT NULL DEFAULT 0'),
                                  ('wall_seconds', 'INTEGER NOT NULL DEFAULT 0'),
                                  ('n_done', 'INTEGER NOT NULL DEFAULT 0'),
                                  ('n_partial', 'INTEGER NOT NULL DEFAULT 0'),
                                  # Free practice: sessions with no routine and a
                                  # note about what they were for.
                                  ('kind', "TEXT NOT NULL DEFAULT 'routine'"),
                                  ('note', "TEXT NOT NULL DEFAULT ''")])
    # Slots get an area and a pointer into the global exercise catalog; session
    # items keep a snapshot of both so the history survives renames/deletions.
    # Those columns are nullable-with-NULL-default, the only shape SQLite accepts
    # for ADD COLUMN ... REFERENCES.
    add_cols('exercises', [('area_id', "TEXT NOT NULL DEFAULT ''"),
                           ('catalog_exercise_id',
                            'INTEGER REFERENCES catalog_exercises(id) ON DELETE SET NULL'),
                           ('catalog_path_id',
                            'INTEGER REFERENCES catalog_paths(id) ON DELETE SET NULL')])
    # Catalog hygiene: archiving instead of deleting, and a classification hint
    # (the area that counts in the statistics is still the slot's).
    add_cols('catalog_exercises', [('archived', 'INTEGER NOT NULL DEFAULT 0'),
                                   ('area_id', "TEXT NOT NULL DEFAULT ''"),
                                   ('note', "TEXT NOT NULL DEFAULT ''")])
    add_cols('routine_session_items', [
        ('area_id', "TEXT NOT NULL DEFAULT ''"),
        ('catalog_exercise_id',
         'INTEGER REFERENCES catalog_exercises(id) ON DELETE SET NULL'),
        ('catalog_name', "TEXT NOT NULL DEFAULT ''"),
        ('area_label', "TEXT NOT NULL DEFAULT ''"),
        ('catalog_path_id',
         'INTEGER REFERENCES catalog_paths(id) ON DELETE SET NULL'),
        ('metro_bpm_start', 'INTEGER NOT NULL DEFAULT 0'),
        ('metro_bpm_end', 'INTEGER NOT NULL DEFAULT 0'),
        ('drums_bpm_start', 'INTEGER NOT NULL DEFAULT 0'),
        ('drums_bpm_end', 'INTEGER NOT NULL DEFAULT 0'),
        ('bpm_target', 'INTEGER NOT NULL DEFAULT 0'),
        ('tool_cfg', "TEXT NOT NULL DEFAULT ''"),
        ('used_metronome', 'INTEGER NOT NULL DEFAULT 0'),
        ('used_drums', 'INTEGER NOT NULL DEFAULT 0'),
        ('used_audio', 'INTEGER NOT NULL DEFAULT 0'),
        ('used_youtube', 'INTEGER NOT NULL DEFAULT 0'),
        ('used_fretboard', 'INTEGER NOT NULL DEFAULT 0'),
        ('play_count', 'INTEGER NOT NULL DEFAULT 0'),
        ('pause_count', 'INTEGER NOT NULL DEFAULT 0'),
        ('reset_count', 'INTEGER NOT NULL DEFAULT 0'),
        ('repeat_count', 'INTEGER NOT NULL DEFAULT 0'),
        ('completed_by', "TEXT NOT NULL DEFAULT ''"),
        # The Songbook song this slot practises, when its resource is one. It is what
        # makes a song count as practised (date and time) without touching the manual
        # log; only routine items carry it, so practice outside a routine never adds up.
        ('songbook_song_id', 'INTEGER'),
    ])
    add_cols('routine_sessions', [
        ('tz_offset_min', 'INTEGER NOT NULL DEFAULT 0'),
        ('resume_count', 'INTEGER NOT NULL DEFAULT 0'),
        ('abandon_reason', "TEXT NOT NULL DEFAULT ''"),
    ])
    # Material age: old slots stay NULL (unknown), new ones are stamped by
    # create_exercise/duplicate_routine. ADD COLUMN cannot use datetime('now').
    add_cols('exercises', [('created_at', 'TEXT')])
    add_cols('fretboard_stats', [
        ('mode', "TEXT DEFAULT ''"),
        ('hits', 'INTEGER DEFAULT 0'),
        ('misses', 'INTEGER DEFAULT 0'),
        ('score', 'INTEGER DEFAULT 0'),
        ('best_streak', 'INTEGER DEFAULT 0'),
        ('avg_ms', 'INTEGER DEFAULT 0'),
        ('run_uid', "TEXT DEFAULT ''"),
        ('session_id', 'INTEGER'),
        ('item_position', 'INTEGER'),
        ('catalog_exercise_id', 'INTEGER'),
    ])
    for stmt in ('CREATE INDEX IF NOT EXISTS idx_exercises_area ON exercises(area_id)',
                 'CREATE INDEX IF NOT EXISTS idx_exercises_path ON exercises(catalog_path_id)',
                 'CREATE INDEX IF NOT EXISTS idx_session_items_area'
                 ' ON routine_session_items(area_id)',
                 'CREATE INDEX IF NOT EXISTS idx_session_items_path'
                 ' ON routine_session_items(catalog_path_id)',
                 'CREATE INDEX IF NOT EXISTS idx_session_items_catalog'
                 ' ON routine_session_items(catalog_exercise_id)',
                 'CREATE UNIQUE INDEX IF NOT EXISTS idx_fb_stats_run_uid'
                 " ON fretboard_stats(run_uid) WHERE run_uid <> ''"):
        try:
            conn.execute(stmt)
        except sqlite3.Error:
            pass
    rcols = [r[1] for r in conn.execute('PRAGMA table_info(routines)').fetchall()]
    for rname, rddl in [('finish_kind', "TEXT DEFAULT ''"), ('finish_url', "TEXT DEFAULT ''"),
                        ('finish_label', "TEXT DEFAULT ''"), ('finish_bpm', 'INTEGER DEFAULT 0')]:
        if rname not in rcols:
            conn.execute('ALTER TABLE routines ADD COLUMN %s %s' % (rname, rddl))
    _migrate_songbook_section_kinds(conn)
    add_cols('songbook_sections', [('chords_text', "TEXT NOT NULL DEFAULT ''")])
    _migrate_songbook_chart_modes(conn)
    _migrate_songbook_status_preview(conn)
    _migrate_songbook_drop_columns(conn)
    _migrate_songbook_media_kind_free(conn)
    # Media references become ROOT-relative so the folder is portable.
    _migrate_media_paths(conn)
    # fretboard_cell_stats: `mode` joins the unique key so each mode keeps its own
    # timings (the grade uses a different speed scale per mode). Old rows -> ''.
    ccols = [r[1] for r in conn.execute('PRAGMA table_info(fretboard_cell_stats)').fetchall()]
    if ccols and 'mode' not in ccols:
        conn.execute('ALTER TABLE fretboard_cell_stats RENAME TO fretboard_cell_stats_old')
        conn.execute(
            'CREATE TABLE fretboard_cell_stats ('
            'id INTEGER PRIMARY KEY AUTOINCREMENT, string_no INTEGER NOT NULL, fret INTEGER NOT NULL, '
            "mode TEXT DEFAULT '', hits INTEGER DEFAULT 0, misses INTEGER DEFAULT 0, "
            'time_sum_ms INTEGER DEFAULT 0, UNIQUE(string_no, fret, mode))'
        )
        conn.execute(
            'INSERT INTO fretboard_cell_stats(string_no, fret, mode, hits, misses, time_sum_ms) '
            "SELECT string_no, fret, '', hits, misses, time_sum_ms FROM fretboard_cell_stats_old"
        )
        conn.execute('DROP TABLE fretboard_cell_stats_old')
        conn.commit()
    # The single pedalboard reminder becomes one row of the notifications module.
    _migrate_rig_reminder(conn)
    # Per-resource switches: the short-lived exercise-level `load_only` column goes
    # and the old per-resource "Start on play" flag becomes `load` + `play`.
    _migrate_drop_exercise_load_only(conn)
    _migrate_resource_switches(conn)


# ------------------------- API (lectura) -------------------------

def _resource_labels(conn):
    """(full, short) label maps for section items, from one query.

    `full` is "Section: TAG - label", what the Manager picker and the exercise's
    resource line show (the section gives context there). `short` is
    "TAG - label", exactly the text the item itself shows and the one used when
    you click it in its section: that is what the player and the scrobbler want.

    The label stored on a resource is only a snapshot taken when the exercise was
    saved, so it misses later edits of the section/item (the tag above all).
    The live section data wins, so already saved resources get the full title.
    """
    full, short = {}, {}
    # Songbook songs own the `songbook:<id>` identity of their resources. They
    # never collide with section URLs, and a hidden song still resolves: the
    # resource shows its saved label instead of an empty line.
    try:
        for r in conn.execute('SELECT id, title, artist FROM songbook_songs').fetchall():
            text = (r['title'] or '').strip() or SONGBOOK_DEFAULT_TEXT
            artist = (r['artist'] or '').strip()
            if artist:
                text += ' \u2014 ' + artist
            full['songbook:%d' % r['id']] = text
            short['songbook:%d' % r['id']] = text
    except Exception:  # noqa: BLE001
        pass
    try:
        # A section resource addresses the board (`section:<id>`) or one of its
        # folders (`section:<id>#<item id>`): the live section title and item
        # text win here like any other resource, so a rename shows up.
        for r in conn.execute('SELECT id, title FROM sections').fetchall():
            full['section:%d' % r['id']] = 'Section: ' + (
                (r['title'] or '').strip() or 'Section')
        rows = conn.execute(
            'SELECT i.id AS item_id, s.id AS sec_id, s.title AS sec_title,'
            ' i.kind, i.label, i.tag, i.url '
            'FROM section_items i JOIN sections s ON s.id = i.section_id'
        ).fetchall()
    except Exception:  # noqa: BLE001
        return full, short
    for r in rows:
        url = (r['url'] or '').strip()
        tag = (r['tag'] or '').strip()
        label = (r['label'] or '').strip()
        base = label or tag
        if not base:
            continue
        text = base if (not tag or base.startswith(tag)) else (tag + ' - ' + base)
        if r['kind'] in ('folder', 'video_folder'):
            sec_title = (r['sec_title'] or '').strip() or 'Section'
            full['section:%d#%d' % (r['sec_id'], r['item_id'])] = (
                'Section: ' + sec_title + ': ' + text)
            continue
        if not url:
            continue
        full_text = ((r['sec_title'] + ': ') if r['sec_title'] else '') + text
        keys = [url]
        if r['kind'] in ('song', 'video'):
            # Same encoding the panel uses (encodeURIComponent) for /api/media.
            keys.append('/api/media?path=' + quote(url, safe="!'()*"))
        for key in keys:
            full[key] = full_text
            short[key] = text
    return full, short


def _label_for(labels, url, fallback):
    return labels.get((url or '').strip()) or (fallback or '')


def _with_labels(resources, labels, short_labels=None):
    """Same list with the labels refreshed from the live section data.

    `label` keeps the section prefix (the resource line of the exercise shows
    it) and `label_short` is the item's own text, which is what the player and
    the scrobbler display, exactly like clicking the item in its section.
    """
    out = []
    for r in resources:
        url = (r.get('url') or '').strip()
        label = labels.get(url) or (r.get('label') or '')
        out.append({
            'kind': r.get('kind') or '',
            'url': url,
            'bpm': int(r.get('bpm') or 0),
            'label': label,
            'label_short': (short_labels or {}).get(url) or label,
            'cfg': r.get('cfg') if isinstance(r.get('cfg'), dict) else {},
        })
    return out


def _exercise_payload(e, labels, catalog=None, areas_map=None, paths=None,
                      resources_map=None, short_labels=None):
    """Exercise dict for the app: `recursos` plus the legacy single-resource keys.

    `catalog` is a {id: {id, name, description}} map, `areas_map` an
    {area_id: label} map, `paths` an {id: name} map of the learning paths and
    `resources_map` a {catalog_exercise_id: [resource]} map, all resolved once
    per call by the caller.

    Resources belong to the catalog exercise: the slot only says *which*
    exercise is played, so the list travels with the material and rotating a
    slot brings its own backing track along.
    """
    cid = e['catalog_exercise_id'] if 'catalog_exercise_id' in e.keys() else None
    pid = e['catalog_path_id'] if 'catalog_path_id' in e.keys() else None
    aid = (e['area_id'] if 'area_id' in e.keys() else '') or ''
    res = _with_labels(((resources_map or {}).get(cid) or []) if cid is not None else [],
                       labels, short_labels)
    first = res[0] if res else {'kind': '', 'url': '', 'bpm': 0, 'label': ''}
    return {
        'id': e['id'], 'nombre': e['name'],
        'tiempo': e['duration_seconds'],
        'recursos': res,
        'recurso_kind': first['kind'], 'recurso_url': first['url'],
        'recurso_bpm': first['bpm'], 'recurso_label': first['label'],
        'area_id': aid,
        'area': (areas_map or {}).get(aid, ''),
        'catalog_exercise_id': cid,
        'catalog_exercise': (catalog or {}).get(cid) if cid is not None else None,
        'catalog_path_id': pid,
        'catalog_path': ({'id': pid, 'name': (paths or {}).get(pid, '')}
                         if pid is not None else None),
    }


def api_state(conn):
    row = conn.execute(
        'SELECT id, name, description, finish_kind, finish_url, finish_label, finish_bpm '
        'FROM routines WHERE is_active=1 ORDER BY id LIMIT 1'
    ).fetchone()
    if row is None:
        row = conn.execute(
            'SELECT id, name, description, finish_kind, finish_url, finish_label, finish_bpm '
            'FROM routines ORDER BY id LIMIT 1'
        ).fetchone()

    active = None
    if row is not None:
        rid, name, desc = row['id'], row['name'], row['description']
        labels, short_labels = _resource_labels(conn)
        exs = conn.execute(
            'SELECT id, name, duration_seconds, area_id, catalog_exercise_id, '
            'catalog_path_id '
            'FROM exercises WHERE routine_id=? ORDER BY position, id',
            (rid,),
        ).fetchall()
        catalog = _catalog_map(conn, [e['catalog_exercise_id'] for e in exs])
        resources_map = _resource_rows(conn, [e['catalog_exercise_id'] for e in exs])
        areas_map = area_map(conn)
        paths = path_names(conn)
        active = {
            'id': rid,
            'nombre': name,
            'descripcion': desc,
            'finish_kind': row['finish_kind'] or '',
            'finish_url': row['finish_url'] or '',
            'finish_label': _label_for(labels, row['finish_url'], row['finish_label']),
            'finish_bpm': row['finish_bpm'] or 0,
            'ejercicios': [_exercise_payload(e, labels, catalog, areas_map, paths,
                                             resources_map, short_labels)
                           for e in exs],
        }

    # `songSources` used to ride along on every /api/state (one query per folder) and
    # nothing in the app ever read it: the Songbook keeps its own index.
    return {'activeRoutine': active}


def api_routines(conn):
    rows = conn.execute(
        'SELECT r.id, r.name, r.description, r.is_active, '
        "COALESCE((SELECT SUM(duration_seconds) FROM exercises e WHERE e.routine_id=r.id), 0) AS total_seconds "
        'FROM routines r ORDER BY r.position, r.id'
    ).fetchall()
    return [
        {'id': r['id'], 'name': r['name'], 'description': r['description'],
         'is_active': bool(r['is_active']), 'total_seconds': r['total_seconds']}
        for r in rows
    ]


# ------------------------- API (escritura: gestor) -------------------------

def _routine_full(conn, rid):
    r = conn.execute(
        'SELECT id, name, description, is_active, finish_kind, finish_url, finish_label, finish_bpm '
        'FROM routines WHERE id=?', (rid,)
    ).fetchone()
    if r is None:
        return None
    labels, short_labels = _resource_labels(conn)
    exs = conn.execute(
        'SELECT id, name, duration_seconds, position, '
        'area_id, catalog_exercise_id, catalog_path_id FROM exercises '
        'WHERE routine_id=? ORDER BY position, id',
        (rid,),
    ).fetchall()
    catalog = _catalog_map(conn, [e['catalog_exercise_id'] for e in exs])
    resources_map = _resource_rows(conn, [e['catalog_exercise_id'] for e in exs])
    paths = path_names(conn)
    out_exs = []
    for e in exs:
        res = _with_labels(((resources_map.get(e['catalog_exercise_id'])) or [])
                           if e['catalog_exercise_id'] is not None else [], labels,
                           short_labels)
        first = res[0] if res else {'kind': '', 'url': '', 'bpm': 0, 'label': ''}
        cid = e['catalog_exercise_id']
        pid = e['catalog_path_id']
        out_exs.append({
            'id': e['id'], 'name': e['name'],
            'duration_seconds': e['duration_seconds'], 'position': e['position'],
            'resources': res,
            'resource_kind': first['kind'], 'resource_url': first['url'],
            'resource_bpm': first['bpm'], 'resource_label': first['label'],
            'area_id': e['area_id'] or '',
            'catalog_exercise_id': cid,
            'catalog_exercise': catalog.get(cid) if cid is not None else None,
            'catalog_path_id': pid,
            'catalog_path': ({'id': pid, 'name': paths.get(pid, '')}
                             if pid is not None else None),
        })
    return {
        'id': r['id'], 'name': r['name'], 'description': r['description'],
        'is_active': bool(r['is_active']),
        'finish_kind': r['finish_kind'] or '', 'finish_url': r['finish_url'] or '',
        'finish_label': _label_for(labels, r['finish_url'], r['finish_label']),
        'finish_bpm': r['finish_bpm'] or 0,
        'exercises': out_exs,
    }


def create_routine(conn, data):
    name = (data.get('name') or 'New Routine').strip()
    desc = data.get('description') or ''
    count = conn.execute('SELECT COUNT(*) FROM routines').fetchone()[0]
    pos = conn.execute('SELECT COALESCE(MAX(position), -1) + 1 FROM routines').fetchone()[0]
    active = 1 if count == 0 else 0
    cur = conn.execute(
        'INSERT INTO routines(name, description, is_active, position) VALUES(?,?,?,?)',
        (name, desc, active, pos),
    )
    conn.commit()
    return _routine_full(conn, cur.lastrowid)


def update_routine(conn, rid, data):
    if conn.execute('SELECT id FROM routines WHERE id=?', (rid,)).fetchone() is None:
        return None
    if data.get('name') is not None:
        conn.execute("UPDATE routines SET name=?, updated_at=datetime('now') WHERE id=?",
                     (data['name'], rid))
    if data.get('description') is not None:
        conn.execute("UPDATE routines SET description=?, updated_at=datetime('now') WHERE id=?",
                     (data['description'], rid))
    if data.get('finish_kind') is not None:
        conn.execute('UPDATE routines SET finish_kind=? WHERE id=?', (data['finish_kind'], rid))
    if data.get('finish_url') is not None:
        conn.execute('UPDATE routines SET finish_url=? WHERE id=?',
                     (media_store(data['finish_url']), rid))
    if data.get('finish_label') is not None:
        conn.execute('UPDATE routines SET finish_label=? WHERE id=?', (data['finish_label'], rid))
    if data.get('finish_bpm') is not None:
        conn.execute('UPDATE routines SET finish_bpm=? WHERE id=?', (int(data['finish_bpm'] or 0), rid))
    conn.commit()
    return _routine_full(conn, rid)


def delete_routine(conn, rid):
    conn.execute('DELETE FROM routines WHERE id=?', (rid,))
    conn.commit()
    if conn.execute('SELECT COUNT(*) FROM routines WHERE is_active=1').fetchone()[0] == 0:
        first = conn.execute('SELECT id FROM routines ORDER BY position, id LIMIT 1').fetchone()
        if first is not None:
            conn.execute('UPDATE routines SET is_active=1 WHERE id=?', (first['id'],))
            conn.commit()
    return {'deleted': rid}


def activate_routine(conn, rid):
    conn.execute('UPDATE routines SET is_active=0')
    conn.execute("UPDATE routines SET is_active=1, updated_at=datetime('now') WHERE id=?", (rid,))
    conn.commit()
    return {'active': rid}


def duplicate_routine(conn, rid):
    r = conn.execute('SELECT name, description, finish_kind, finish_url, finish_label,'
                     ' finish_bpm FROM routines WHERE id=?', (rid,)).fetchone()
    if r is None:
        return None
    name = (r['name'] or 'Routine') + ' - copy'
    desc = r['description'] or ''
    pos = conn.execute('SELECT COALESCE(MAX(position), -1) + 1 FROM routines').fetchone()[0]
    cur = conn.execute(
        'INSERT INTO routines(name, description, is_active, position, finish_kind,'
        ' finish_url, finish_label, finish_bpm) VALUES(?,?,0,?,?,?,?,?)',
        (name, desc, pos, r['finish_kind'] or '', r['finish_url'] or '',
         r['finish_label'] or '', r['finish_bpm'] or 0),
    )
    nid = cur.lastrowid
    exs = conn.execute(
        'SELECT name, duration_seconds, position, area_id, catalog_exercise_id,'
        ' catalog_path_id FROM exercises WHERE routine_id=? ORDER BY position, id', (rid,)
    ).fetchall()
    for e in exs:
        # The copy points at the same catalog exercises, so it also gets their
        # resources: that is what makes a duplicated routine usable as is.
        conn.execute(
            'INSERT INTO exercises(routine_id, name, duration_seconds, position, area_id,'
            ' catalog_exercise_id, catalog_path_id, created_at) VALUES(?,?,?,?,?,?,?,?)',
            (nid, e['name'], e['duration_seconds'], e['position'], e['area_id'] or '',
             e['catalog_exercise_id'], e['catalog_path_id'], _utc_now()),
        )
    conn.commit()
    return _routine_full(conn, nid)


def _clean_cfg(cfg):
    """Widget state saved with a resource (metronome / drums).

    Kept flat and small: strings, numbers and booleans only. Unknown or empty
    values are dropped, so a hand-crafted payload cannot store junk.
    """
    if not isinstance(cfg, dict):
        return {}
    out = {}
    for k, v in cfg.items():
        key = str(k)[:16]
        if not key:
            continue
        if isinstance(v, bool):
            out[key] = v
        elif isinstance(v, (int, float)):
            out[key] = v
        elif isinstance(v, str):
            v = v.strip()[:24]
            if v:
                out[key] = v
    return out


def _clean_resources(arr):
    out = []
    for r in (arr or []):
        if not isinstance(r, dict):
            continue
        kind = (r.get('kind') or '').strip()
        if not kind:
            continue
        try:
            bpm = int(r.get('bpm') or 0)
        except Exception:  # noqa: BLE001
            bpm = 0
        out.append({
            'kind': kind,
            'url': r.get('url') or '',
            'bpm': bpm,
            'label': r.get('label') or '',
            'cfg': _clean_cfg(r.get('cfg')),
        })
    # Only keep the settings object when it actually holds something: an empty one
    # means "nothing forced", and dropping it keeps the JSON readable.
    for item in out:
        if not item['cfg']:
            del item['cfg']
    return out


def create_exercise(conn, rid, data):
    if conn.execute('SELECT id FROM routines WHERE id=?', (rid,)).fetchone() is None:
        return None
    meta, err = _slot_meta(conn, data)
    if err:
        return {'error': err}
    name = (data.get('name') or 'New Exercise').strip()
    dur = int(data.get('duration_seconds') or 0)
    pos = conn.execute(
        'SELECT COALESCE(MAX(position), -1) + 1 FROM exercises WHERE routine_id=?', (rid,)
    ).fetchone()[0]
    conn.execute(
        'INSERT INTO exercises(routine_id, name, duration_seconds, position, '
        'area_id, catalog_exercise_id, catalog_path_id, created_at) VALUES(?,?,?,?,?,?,?,?)',
        (rid, name, dur, pos,
         meta.get('area_id', ''), meta.get('catalog_exercise_id'),
         meta.get('catalog_path_id'), _utc_now()),
    )
    conn.commit()
    return _routine_full(conn, rid)


def update_exercise(conn, eid, data):
    if conn.execute('SELECT id FROM exercises WHERE id=?', (eid,)).fetchone() is None:
        return None
    meta, err = _slot_meta(conn, data)
    if err:
        return {'error': err}
    if 'area_id' in meta:
        conn.execute('UPDATE exercises SET area_id=? WHERE id=?', (meta['area_id'], eid))
    if 'catalog_exercise_id' in meta:
        conn.execute('UPDATE exercises SET catalog_exercise_id=? WHERE id=?',
                     (meta['catalog_exercise_id'], eid))
    if 'catalog_path_id' in meta:
        conn.execute('UPDATE exercises SET catalog_path_id=? WHERE id=?',
                     (meta['catalog_path_id'], eid))
    if data.get('name') is not None:
        conn.execute('UPDATE exercises SET name=? WHERE id=?', (data['name'], eid))
    if data.get('duration_seconds') is not None:
        conn.execute('UPDATE exercises SET duration_seconds=? WHERE id=?',
                     (int(data['duration_seconds']), eid))

    if 'resources' in data:
        # Compatibility shim: resources belong to the catalog exercise, so a
        # stale client still posting them to the slot lands on the right row.
        cid = conn.execute('SELECT catalog_exercise_id FROM exercises WHERE id=?',
                           (eid,)).fetchone()['catalog_exercise_id']
        if cid is not None:
            set_exercise_resources(conn, cid, data.get('resources'))
    conn.commit()
    return {'updated': eid}


def delete_exercise(conn, eid):
    conn.execute('DELETE FROM exercises WHERE id=?', (eid,))
    conn.commit()
    return {'deleted': eid}


def reorder_exercises(conn, rid, order):
    for idx, eid in enumerate(order):
        conn.execute('UPDATE exercises SET position=? WHERE id=? AND routine_id=?',
                     (idx, int(eid), rid))
    conn.commit()
    return _routine_full(conn, rid)


# ------------------------- API (secciones, items, media, dialogos) -------------------------

WIDGETS = [
    {'key': 'metronome', 'name': 'Metronome'},
    {'key': 'drums', 'name': 'Drum Machine'},
    {'key': 'notes', 'name': 'Notes'},
    {'key': 'delay', 'name': 'Delay Calculator'},
    {'key': 'transposer', 'name': 'Chord Transposer'},
    {'key': 'song', 'name': 'Song Info (BPM/Key)'},
    {'key': 'guitars', 'name': 'Guitar Maintenance'},
    {'key': 'scrobble', 'name': 'Scrobbler'},
]
AUDIO_EXTS = ('.mp3', '.m4a', '.wav', '.ogg', '.flac')
# Video files a folder lists and a "Local video" item may pick. The browser plays
# what its codecs allow; the player shows "Can't play this file" for the rest.
VIDEO_EXTS = ('.mp4', '.m4v', '.webm', '.mov', '.mkv', '.avi', '.ogv',
              '.wmv', '.mpg', '.mpeg')
COLORS = ['#ff9800', '#2196f3', '#4caf50', '#f44336', '#e91e63',
          '#9c27b0', '#009688', '#3f51b5', '#ffc107', '#00bcd4']


def _scan_folder(path, exts=AUDIO_EXTS):
    """Every file under `path` (subfolders included) with one of `exts`.

    `dur` is the length in seconds read from the file header (0 when the
    format is not understood). It is stored with the item's meta, so the
    listing never touches the files again.
    """
    songs = []
    try:
        for root, dirs, files in os.walk(path):
            dirs.sort()
            for fn in sorted(files):
                if fn.lower().endswith(exts):
                    fp = os.path.join(root, fn)
                    songs.append({'path': _rel_inside_root(fp) or fp,
                                  'rel': os.path.relpath(fp, path),
                                  'title': os.path.splitext(fn)[0],
                                  'dur': media_duration.duration_seconds(fp)})
    except Exception:  # noqa: BLE001
        pass
    return songs


def _is_media_allowed(conn, target):
    ap = os.path.abspath(target)
    root = os.path.abspath(ROOT)
    if ap == root or ap.startswith(root + os.sep):
        return True
    try:
        rows = conn.execute('SELECT kind, url FROM section_items').fetchall()
    except Exception:  # noqa: BLE001
        return False
    for r in rows:
        url = (r['url'] or '').strip()
        if not url:
            continue
        if r['kind'] in ('folder', 'video_folder'):
            fp = media_abs(url)
            if fp and (ap == fp or ap.startswith(fp + os.sep)):
                return True
        elif r['kind'] in ('song', 'audio', 'video'):
            up = media_abs(url)
            if up and ap == up:
                return True
    return False


def _item_media_duration(kind, url):
    """Duration of a single playable item when it is a local file; 0 otherwise.

    Folders already carry `dur` per child in their meta; a loose song/audio/
    video row reads its header on the spot (a few hundred bytes, ~1 ms each).
    YouTube and external URLs are not touched: their length is not local.
    """
    if kind not in ('song', 'audio', 'video'):
        return 0
    ab = media_abs(url)
    if not ab or not os.path.isfile(ab):
        return 0
    return media_duration.duration_seconds(ab)


def api_sections(conn):
    secs = conn.execute(
        'SELECT id, title, accent_color, position, hidden,'
        ' group_id, key FROM sections'
        ' ORDER BY position, id'
    ).fetchall()
    out = []
    for s in secs:
        items = conn.execute(
            'SELECT id, kind, label, tag, url, position, meta_json, hidden FROM section_items '
            'WHERE section_id=? ORDER BY position, id', (s['id'],)
        ).fetchall()
        out.append({
            'id': s['id'], 'title': s['title'],
            'color': s['accent_color'], 'position': s['position'],
            'hidden': s['hidden'],
            'group_id': s['group_id'],
            'key': s['key'] or '',
            'items': [_section_item_dict(i) for i in items],
        })
    return out


def _section_item_dict(item):
    meta = json.loads(item['meta_json'] or '{}')
    dur = _item_media_duration(item['kind'], item['url'])
    if dur:
        meta['dur'] = dur
    return {'id': item['id'], 'kind': item['kind'], 'label': item['label'],
            'tag': item['tag'], 'url': item['url'], 'position': item['position'],
            'hidden': item['hidden'], 'meta': meta}


GUITAR_TYPES = ('electric', 'acoustic', 'classical', 'bass', 'twelve', 'other')
GUITAR_DEFAULT_STRINGS = {
    'electric': 6, 'acoustic': 6, 'classical': 6,
    'bass': 4, 'twelve': 12, 'other': 6,
}
GUITAR_COLOR_RE = re.compile(r'^#[0-9a-fA-F]{6}$')


def _guitar_row_dict(row):
    changed = []
    if row['last_partial_changed']:
        try:
            changed = json.loads(row['last_partial_changed'])
            changed = [int(x) for x in changed] if isinstance(changed, list) else []
        except (TypeError, ValueError):
            changed = []
    return {
        'id': row['id'], 'name': row['name'], 'type': row['type'],
        'string_count': row['string_count'], 'color_hex': row['color_hex'],
        'active': 1 if row['active'] else 0, 'notes': row['notes'] or '',
        'created_at': row['created_at'], 'updated_at': row['updated_at'],
        'changes_count': row['changes_count'] or 0,
        'last_full_date': row['last_full_date'],
        'last_partial': ({
            'date': row['last_partial_date'],
            'changed_strings': changed,
            'string_model': row['last_partial_model'] or '',
        } if row['last_partial_date'] else None),
    }


def _guitar_query(where=''):
    return (
        'SELECT g.*,'
        ' (SELECT COUNT(*) FROM string_changes c WHERE c.guitar_id=g.id) AS changes_count,'
        ' (SELECT MAX(c.date) FROM string_changes c'
        "   WHERE c.guitar_id=g.id AND c.type='full') AS last_full_date,"
        ' (SELECT c.date FROM string_changes c'
        "   WHERE c.guitar_id=g.id AND c.type='partial'"
        '   ORDER BY c.date DESC, c.id DESC LIMIT 1) AS last_partial_date,'
        ' (SELECT c.changed_strings FROM string_changes c'
        "   WHERE c.guitar_id=g.id AND c.type='partial'"
        '   ORDER BY c.date DESC, c.id DESC LIMIT 1) AS last_partial_changed,'
        ' (SELECT c.string_model FROM string_changes c'
        "   WHERE c.guitar_id=g.id AND c.type='partial'"
        '   ORDER BY c.date DESC, c.id DESC LIMIT 1) AS last_partial_model'
        ' FROM guitars g ' + where
    )


def list_guitars(conn, include_archived=False):
    where = '' if include_archived else 'WHERE g.active=1'
    rows = conn.execute(_guitar_query(where) +
                        ' ORDER BY g.name COLLATE NOCASE, g.id', ()).fetchall()
    return [_guitar_row_dict(r) for r in rows]


def get_guitar(conn, gid):
    row = conn.execute(_guitar_query('WHERE g.id=?'), (gid,)).fetchone()
    return _guitar_row_dict(row) if row else None


def create_guitar(conn, data):
    name = str(data.get('name') or '').strip()[:100]
    if not name:
        return {'error': 'missing_name'}
    gtype = str(data.get('type') or 'electric').strip().lower()
    if gtype not in GUITAR_TYPES:
        return {'error': 'bad_type'}
    try:
        count = int(data.get('string_count', GUITAR_DEFAULT_STRINGS[gtype]))
    except (TypeError, ValueError):
        return {'error': 'bad_string_count'}
    if count <= 0 or count > 24:
        return {'error': 'bad_string_count'}
    color = str(data.get('color_hex') or '#ff9800').strip()
    if not GUITAR_COLOR_RE.match(color):
        return {'error': 'bad_color'}
    try:
        cur = conn.execute(
            'INSERT INTO guitars(name, type, string_count, color_hex, active, notes)'
            ' VALUES(?,?,?,?,?,?)',
            (name, gtype, count, color, 1 if data.get('active', True) else 0,
             str(data.get('notes') or '')[:2000]))
        conn.commit()
    except sqlite3.IntegrityError:
        conn.rollback()
        return {'error': 'name_exists'}
    return get_guitar(conn, cur.lastrowid)


def update_guitar(conn, gid, data):
    row = conn.execute('SELECT * FROM guitars WHERE id=?', (gid,)).fetchone()
    if row is None:
        return None
    name = str(data.get('name', row['name']) or '').strip()[:100]
    if not name:
        return {'error': 'missing_name'}
    gtype = str(data.get('type', row['type']) or row['type']).strip().lower()
    if gtype not in GUITAR_TYPES:
        return {'error': 'bad_type'}
    try:
        count = int(data.get('string_count', row['string_count']))
    except (TypeError, ValueError):
        return {'error': 'bad_string_count'}
    if count <= 0 or count > 24:
        return {'error': 'bad_string_count'}
    if count != row['string_count']:
        changes = conn.execute('SELECT COUNT(*) n FROM string_changes WHERE guitar_id=?',
                               (gid,)).fetchone()['n']
        if changes:
            return {'error': 'string_count_locked'}
    color = str(data.get('color_hex', row['color_hex']) or row['color_hex']).strip()
    if not GUITAR_COLOR_RE.match(color):
        return {'error': 'bad_color'}
    active = row['active'] if data.get('active') is None else (1 if data.get('active') else 0)
    notes = str(data.get('notes', row['notes']) or '')[:2000]
    try:
        conn.execute(
            'UPDATE guitars SET name=?, type=?, string_count=?, color_hex=?,'
            ' active=?, notes=?, updated_at=? WHERE id=?',
            (name, gtype, count, color, active, notes, _utc_now(), gid))
        conn.commit()
    except sqlite3.IntegrityError:
        conn.rollback()
        return {'error': 'name_exists'}
    return get_guitar(conn, gid)


def delete_guitar(conn, gid):
    row = conn.execute('SELECT id FROM guitars WHERE id=?', (gid,)).fetchone()
    if row is None:
        return None
    changes = conn.execute('SELECT COUNT(*) n FROM string_changes WHERE guitar_id=?',
                           (gid,)).fetchone()['n']
    if changes:
        return {'error': 'has_history'}
    conn.execute('DELETE FROM guitars WHERE id=?', (gid,))
    conn.commit()
    return {'deleted': gid}


def _change_date(value):
    try:
        d = datetime.strptime(str(value or '')[:10], '%Y-%m-%d').date()
    except (TypeError, ValueError):
        return None
    if d > datetime.now().date():
        return None
    return d.isoformat()


def _clean_changed_strings(value, count, kind):
    if not isinstance(value, list):
        return None, 'bad_strings'
    out = []
    for raw in value:
        try:
            n = int(raw)
        except (TypeError, ValueError):
            return None, 'bad_strings'
        if n < 1 or n > count or n in out:
            return None, 'bad_strings'
        out.append(n)
    out.sort()
    if kind == 'partial':
        if not out:
            return None, 'missing_strings'
        if len(out) >= count:
            return None, 'all_strings'
    else:
        out = []
    return out, None


def _change_dict(row):
    try:
        changed = json.loads(row['changed_strings'] or '[]')
        changed = [int(x) for x in changed] if isinstance(changed, list) else []
    except (TypeError, ValueError):
        changed = []
    keys = row.keys()
    return {
        'id': row['id'], 'guitar_id': row['guitar_id'],
        'guitar_name': row['guitar_name'] if 'guitar_name' in keys else '',
        'guitar_color': row['guitar_color'] if 'guitar_color' in keys else '',
        'date': row['date'], 'type': row['type'],
        'changed_strings': changed, 'string_model': row['string_model'] or '',
        'notes': row['notes'] or '', 'created_at': row['created_at'],
        'updated_at': row['updated_at'],
    }


def add_string_change(conn, gid, data):
    guitar = conn.execute('SELECT * FROM guitars WHERE id=?', (gid,)).fetchone()
    if guitar is None:
        return None
    if not guitar['active']:
        return {'error': 'not_active'}
    date = _change_date(data.get('date'))
    if not date:
        return {'error': 'bad_date'}
    kind = str(data.get('type') or 'full').strip().lower()
    if kind not in ('full', 'partial'):
        return {'error': 'bad_type'}
    changed, err = _clean_changed_strings(data.get('changed_strings') or [],
                                         guitar['string_count'], kind)
    if err:
        return {'error': err}
    model = str(data.get('string_model') or '').strip()[:200]
    if kind == 'full' and not model:
        return {'error': 'missing_model'}
    cur = conn.execute(
        'INSERT INTO string_changes(guitar_id, date, type, changed_strings, string_model, notes)'
        ' VALUES(?,?,?,?,?,?)',
        (gid, date, kind, json.dumps(changed), model,
         str(data.get('notes') or '')[:2000]))
    conn.commit()
    row = conn.execute(
        'SELECT c.*, g.name guitar_name, g.color_hex guitar_color FROM string_changes c'
        ' JOIN guitars g ON g.id=c.guitar_id WHERE c.id=?', (cur.lastrowid,)).fetchone()
    return _change_dict(row)


def update_string_change(conn, cid, data):
    row = conn.execute(
        'SELECT c.*, g.name guitar_name, g.color_hex guitar_color, g.string_count'
        ' FROM string_changes c JOIN guitars g ON g.id=c.guitar_id WHERE c.id=?',
        (cid,)).fetchone()
    if row is None:
        return None
    date = _change_date(data.get('date', row['date']))
    if not date:
        return {'error': 'bad_date'}
    kind = str(data.get('type', row['type']) or row['type']).strip().lower()
    if kind not in ('full', 'partial'):
        return {'error': 'bad_type'}
    raw_changed = data.get('changed_strings')
    if raw_changed is None:
        try:
            raw_changed = json.loads(row['changed_strings'] or '[]')
        except (TypeError, ValueError):
            raw_changed = []
    changed, err = _clean_changed_strings(raw_changed, row['string_count'], kind)
    if err:
        return {'error': err}
    model = str(data.get('string_model', row['string_model']) or '').strip()[:200]
    if kind == 'full' and not model:
        return {'error': 'missing_model'}
    conn.execute(
        'UPDATE string_changes SET date=?, type=?, changed_strings=?, string_model=?,'
        ' notes=?, updated_at=? WHERE id=?',
        (date, kind, json.dumps(changed), model,
         str(data.get('notes', row['notes']) or '')[:2000], _utc_now(), cid))
    conn.commit()
    out = conn.execute(
        'SELECT c.*, g.name guitar_name, g.color_hex guitar_color FROM string_changes c'
        ' JOIN guitars g ON g.id=c.guitar_id WHERE c.id=?', (cid,)).fetchone()
    return _change_dict(out)


def delete_string_change(conn, cid):
    if conn.execute('SELECT id FROM string_changes WHERE id=?', (cid,)).fetchone() is None:
        return None
    conn.execute('DELETE FROM string_changes WHERE id=?', (cid,))
    conn.commit()
    return {'deleted': cid}


def list_string_changes(conn, guitar_id=None, date_from=None, date_to=None,
                        active_only=False, limit=1000, offset=0):
    where, args = [], []
    if guitar_id not in (None, ''):
        where.append('c.guitar_id=?')
        args.append(int(guitar_id))
    if date_from:
        where.append('c.date >= ?')
        args.append(str(date_from)[:10])
    if date_to:
        where.append('c.date <= ?')
        args.append(str(date_to)[:10])
    if active_only:
        where.append('g.active=1')
    sql = ('SELECT c.*, g.name guitar_name, g.color_hex guitar_color'
           ' FROM string_changes c JOIN guitars g ON g.id=c.guitar_id')
    if where:
        sql += ' WHERE ' + ' AND '.join(where)
    sql += ' ORDER BY c.date DESC, c.id DESC LIMIT ? OFFSET ?'
    args.append(max(1, min(5000, int(limit or 1000))))
    args.append(max(0, int(offset or 0)))
    return [_change_dict(r) for r in conn.execute(sql, args).fetchall()]


def list_string_models(conn):
    rows = conn.execute(
        "SELECT TRIM(string_model) value, MAX(date) last_used, COUNT(*) use_count"
        " FROM string_changes WHERE TRIM(string_model) <> ''"
        " GROUP BY lower(TRIM(string_model))"
        " ORDER BY last_used DESC, use_count DESC, value COLLATE NOCASE"
        " LIMIT 100").fetchall()
    return [{'value': r['value'], 'last_used': r['last_used'],
             'use_count': r['use_count']} for r in rows]


def _section_group(conn, data):
    """The group of a section: None when absent, the id when it exists."""
    raw = data.get('group_id')
    if raw in (None, '', 0, '0'):
        return None
    try:
        gid = int(raw)
    except (TypeError, ValueError):
        return None
    row = conn.execute('SELECT id FROM section_groups WHERE id=?', (gid,)).fetchone()
    return gid if row else None


def api_section_groups(conn):
    """Groups of the icon strip, with how many sections sit behind each one."""
    rows = conn.execute(
        'SELECT id, name, icon, color, position, hidden FROM section_groups'
        ' ORDER BY position, id').fetchall()
    counts = {r['group_id']: r['n'] for r in conn.execute(
        'SELECT group_id, COUNT(*) n FROM sections WHERE group_id IS NOT NULL'
        ' GROUP BY group_id').fetchall()}
    return [{'id': r['id'], 'name': r['name'] or '', 'icon': r['icon'] or '',
             'color': r['color'] or '', 'position': r['position'],
             'hidden': r['hidden'], 'sections': counts.get(r['id'], 0)}
            for r in rows]


def create_section_group(conn, data):
    name = (data.get('name') or 'New group').strip()[:120]
    icon = (data.get('icon') or '').strip()[:40]
    color = (data.get('color') or '').strip()[:20]
    pos = conn.execute(
        'SELECT COALESCE(MAX(position), -1) + 1 FROM section_groups').fetchone()[0]
    cur = conn.execute(
        'INSERT INTO section_groups(name, icon, color, position) VALUES(?,?,?,?)',
        (name, icon, color, pos))
    conn.commit()
    return {'id': cur.lastrowid}


def update_section_group(conn, gid, data):
    if conn.execute('SELECT id FROM section_groups WHERE id=?', (gid,)).fetchone() is None:
        return None
    if data.get('name') is not None:
        conn.execute('UPDATE section_groups SET name=? WHERE id=?',
                     ((str(data['name']).strip()[:120] or 'Group'), gid))
    if data.get('icon') is not None:
        conn.execute('UPDATE section_groups SET icon=? WHERE id=?',
                     (str(data['icon']).strip()[:40], gid))
    if data.get('color') is not None:
        conn.execute('UPDATE section_groups SET color=? WHERE id=?',
                     (str(data['color']).strip()[:20], gid))
    if data.get('hidden') is not None:
        conn.execute('UPDATE section_groups SET hidden=? WHERE id=?',
                     (1 if data['hidden'] else 0, gid))
    conn.commit()
    return {'updated': gid}


def delete_section_group(conn, gid):
    """Deletes the group; its sections stay, without a group (they get their own
    icon in the strip). Nothing else is touched."""
    conn.execute('UPDATE sections SET group_id=NULL WHERE group_id=?', (gid,))
    conn.execute('DELETE FROM section_groups WHERE id=?', (gid,))
    conn.commit()
    return {'deleted': gid}


def reorder_section_groups(conn, order):
    if not isinstance(order, list):
        return {'error': 'invalid_order'}
    for pos, raw in enumerate(order):
        try:
            gid = int(raw)
        except (TypeError, ValueError):
            continue
        conn.execute('UPDATE section_groups SET position=? WHERE id=?', (pos, gid))
    conn.commit()
    return {'ok': True}


def create_section(conn, data):
    title = (data.get('title') or 'New Section').strip()
    color = data.get('color') or COLORS[0]
    group_id = _section_group(conn, data)
    pos = conn.execute('SELECT COALESCE(MAX(position), -1) + 1 FROM sections').fetchone()[0]
    cur = conn.execute(
        'INSERT INTO sections(title, accent_color, position, group_id)'
        ' VALUES(?,?,?,?)',
        (title, color, pos, group_id),
    )
    conn.commit()
    return {'id': cur.lastrowid}


def update_section(conn, sid, data):
    row = conn.execute('SELECT id FROM sections WHERE id=?', (sid,)).fetchone()
    if row is None:
        return None
    if 'group_id' in data:
        conn.execute('UPDATE sections SET group_id=? WHERE id=?',
                     (_section_group(conn, data), sid))
    if data.get('title') is not None:
        conn.execute('UPDATE sections SET title=? WHERE id=?', (data['title'], sid))
    if data.get('color') is not None:
        conn.execute('UPDATE sections SET accent_color=? WHERE id=?', (data['color'], sid))
    if data.get('hidden') is not None:
        conn.execute('UPDATE sections SET hidden=? WHERE id=?',
                     (1 if data['hidden'] else 0, sid))
    conn.commit()
    return {'updated': sid}


def delete_section(conn, sid):
    conn.execute('DELETE FROM sections WHERE id=?', (sid,))
    conn.commit()
    return {'deleted': sid}


def reorder_sections(conn, order=None):
    """Persists the section order: one position per section, in one transaction,
    so a half-applied order is impossible. The board lays the sections out by
    group, so the flat list is all it needs (the lanes are gone)."""
    for idx, sid in enumerate(order or []):
        try:
            sid = int(sid)
        except (TypeError, ValueError):
            continue
        conn.execute('UPDATE sections SET position=? WHERE id=?', (idx, sid))
    conn.commit()
    return {'ok': True}


def create_section_item(conn, sid, data):
    if conn.execute('SELECT id FROM sections WHERE id=?', (sid,)).fetchone() is None:
        return None
    kind = data.get('kind') or 'external'
    label = data.get('label') or ''
    tag = data.get('tag') or ''
    url = media_store(data.get('url') or '')
    meta = data.get('meta') or {}
    if kind == 'folder' and url:
        meta['songs'] = _scan_folder(media_abs(url))
    elif kind == 'video_folder' and url:
        meta['videos'] = _scan_folder(media_abs(url), VIDEO_EXTS)
    pos = conn.execute(
        'SELECT COALESCE(MAX(position), -1) + 1 FROM section_items WHERE section_id=?', (sid,)
    ).fetchone()[0]
    conn.execute(
        'INSERT INTO section_items(section_id, kind, label, tag, url, position, meta_json) '
        'VALUES(?,?,?,?,?,?,?)',
        (sid, kind, label, tag, url, pos, json.dumps(meta, ensure_ascii=False)),
    )
    conn.commit()
    return {'ok': True}


def update_item(conn, iid, data):
    row = conn.execute('SELECT kind, url, meta_json FROM section_items WHERE id=?', (iid,)).fetchone()
    if row is None:
        return None
    kind = data.get('kind', row['kind'])
    url = data.get('url', row['url'])
    if data.get('url') is not None:
        url = media_store(url)
    if data.get('label') is not None:
        conn.execute('UPDATE section_items SET label=? WHERE id=?', (data['label'], iid))
    if data.get('tag') is not None:
        conn.execute('UPDATE section_items SET tag=? WHERE id=?', (data['tag'], iid))
    if data.get('kind') is not None:
        conn.execute('UPDATE section_items SET kind=? WHERE id=?', (kind, iid))
    if data.get('url') is not None:
        conn.execute('UPDATE section_items SET url=? WHERE id=?', (url, iid))
    if data.get('hidden') is not None:
        conn.execute('UPDATE section_items SET hidden=? WHERE id=?',
                     (1 if data['hidden'] else 0, iid))
    if data.get('meta') is not None:
        conn.execute('UPDATE section_items SET meta_json=? WHERE id=?',
                     (json.dumps(data['meta'], ensure_ascii=False), iid))
    elif kind == 'folder' and url and url != row['url']:
        conn.execute('UPDATE section_items SET meta_json=? WHERE id=?',
                     (json.dumps({'songs': _scan_folder(media_abs(url))},
                                 ensure_ascii=False), iid))
    elif kind == 'video_folder' and url and url != row['url']:
        conn.execute('UPDATE section_items SET meta_json=? WHERE id=?',
                     (json.dumps({'videos': _scan_folder(media_abs(url), VIDEO_EXTS)},
                                 ensure_ascii=False), iid))
    conn.commit()
    return {'updated': iid}


def delete_item(conn, iid):
    conn.execute('DELETE FROM section_items WHERE id=?', (iid,))
    conn.commit()
    return {'deleted': iid}


def reorder_items(conn, sid, order):
    for idx, iid in enumerate(order):
        conn.execute('UPDATE section_items SET position=? WHERE id=? AND section_id=?',
                     (idx, int(iid), sid))
    conn.commit()
    return {'ok': True}


def move_item(conn, iid, section_id, position=None):
    """Move one item to another section, preserving its id and every field.

    Only `section_id` and the positions change; the URL/meta that tie a section
    item to an exercise resource are untouched. Positions in both sections are
    normalized in the same transaction.
    """
    row = conn.execute('SELECT section_id FROM section_items WHERE id=?', (iid,)).fetchone()
    if row is None:
        return None
    try:
        target = int(section_id)
    except (TypeError, ValueError):
        return {'error': 'bad_section'}
    if conn.execute('SELECT id FROM sections WHERE id=?', (target,)).fetchone() is None:
        return {'error': 'not_found'}
    old = row['section_id']
    if old == target:
        return {'ok': True, 'moved': iid, 'section_id': target}
    order = [r['id'] for r in conn.execute(
        'SELECT id FROM section_items WHERE section_id=? ORDER BY position, id',
        (target,)).fetchall()]
    try:
        pos = len(order) if position is None else int(position)
    except (TypeError, ValueError):
        pos = len(order)
    pos = max(0, min(len(order), pos))
    order.insert(pos, iid)
    conn.execute('UPDATE section_items SET section_id=? WHERE id=?', (target, iid))
    for idx, item_id in enumerate(order):
        conn.execute('UPDATE section_items SET position=? WHERE id=?', (idx, item_id))
    for idx, item_id in enumerate(conn.execute(
            'SELECT id FROM section_items WHERE section_id=? ORDER BY position, id',
            (old,)).fetchall()):
        conn.execute('UPDATE section_items SET position=? WHERE id=?', (idx, item_id['id']))
    conn.commit()
    return {'ok': True, 'moved': iid, 'section_id': target}


def refresh_item_folder(conn, iid):
    row = conn.execute('SELECT kind, url, meta_json FROM section_items WHERE id=?', (iid,)).fetchone()
    if row is None or row['kind'] not in ('folder', 'video_folder'):
        return None
    # An audio folder lists `songs`, a video folder lists `videos`; both keep
    # the custom titles the user gave to each entry.
    key, exts = (('songs', AUDIO_EXTS) if row['kind'] == 'folder'
                 else ('videos', VIDEO_EXTS))
    old = json.loads(row['meta_json'] or '{}').get(key, [])
    titles = {media_store(s.get('path') or ''): s.get('title') for s in old}
    new = _scan_folder(media_abs(row['url'] or ''), exts)
    for s in new:
        if titles.get(s['path']):
            s['title'] = titles[s['path']]
    conn.execute('UPDATE section_items SET meta_json=? WHERE id=?',
                 (json.dumps({key: new}, ensure_ascii=False), iid))
    conn.commit()
    return {key: new}


# ------------------------- Areas + exercise catalog -------------------------

def clean_areas(value):
    """settings value -> (areas, error). Missing or empty means the defaults."""
    if value is None or value == '':
        return [dict(a) for a in DEFAULT_AREAS], None
    try:
        data = json.loads(value) if isinstance(value, str) else value
    except (TypeError, ValueError):
        return None, 'invalid_json'
    if not isinstance(data, list):
        return None, 'invalid_json'
    out, seen = [], set()
    for idx, item in enumerate(data):
        if not isinstance(item, dict):
            return None, 'invalid_json'
        aid = str(item.get('id') or '').strip()
        label = str(item.get('label') or '').strip()
        if not AREA_ID_RE.match(aid) or aid in seen:
            return None, 'invalid_area_id'
        if not label:
            return None, 'invalid_label'
        try:
            pos = int(item.get('position', idx))
        except (TypeError, ValueError):
            return None, 'invalid_position'
        seen.add(aid)
        out.append({'id': aid, 'label': label[:80], 'position': pos})
    out.sort(key=lambda a: (a['position'], a['id']))
    return out, None


def areas(conn):
    """Area list in display order (DEFAULT_AREAS when nothing is stored)."""
    got, _err = clean_areas(get_setting(conn, AREAS_KEY))
    return got if got is not None else [dict(a) for a in DEFAULT_AREAS]


def area_map(conn):
    """{area_id: label} for labels shown in the app."""
    return {a['id']: a['label'] for a in areas(conn)}


def areas_in_use(conn):
    """{area_id: [{exercise_id, routine_id, name}]} for slots with an area."""
    out = {}
    for r in conn.execute(
        "SELECT id, routine_id, name, area_id FROM exercises WHERE area_id <> ''"
    ).fetchall():
        out.setdefault(r['area_id'], []).append({
            'exercise_id': r['id'], 'routine_id': r['routine_id'],
            'name': r['name'] or '',
        })
    return out


# ------------------------- Resources (catalog side) ------------------------

def _resource_rows(conn, cids):
    """{catalog_exercise_id: [resource, ...]} in one query.

    A resource carries its own settings (`cfg`): the metronome preset of an
    exercise is part of the exercise's material, so it travels with it.
    """
    clean = sorted({int(c) for c in cids if c is not None})
    out = {c: [] for c in clean}
    if not clean:
        return out
    marks = ','.join('?' * len(clean))
    rows = conn.execute(
        'SELECT l.catalog_exercise_id AS cid, r.id, r.kind, r.url, r.bpm, r.label, r.cfg'
        ' FROM catalog_exercise_resources l'
        ' JOIN resources r ON r.id = l.resource_id'
        ' WHERE l.catalog_exercise_id IN (' + marks + ')'
        ' ORDER BY l.catalog_exercise_id, l.position, r.id', clean).fetchall()
    for r in rows:
        cfg = {}
        if r['cfg']:
            try:
                cfg = json.loads(r['cfg'])
            except (TypeError, ValueError):
                cfg = {}
            if not isinstance(cfg, dict):
                cfg = {}
        out.setdefault(r['cid'], []).append({
            'id': r['id'], 'kind': r['kind'] or '', 'url': r['url'] or '',
            'bpm': r['bpm'] or 0, 'label': r['label'] or '', 'cfg': cfg,
        })
    return out


def _cfg_text(cfg):
    """Settings stored as canonical JSON, or '' when there is nothing forced."""
    clean = _clean_cfg(cfg)
    return json.dumps(clean, ensure_ascii=False, sort_keys=True) if clean else ''


def set_exercise_resources(conn, cid, resources):
    """Replaces the resource list of one catalog exercise.

    Rows are shared: an identical resource (same kind, url, bpm, label and
    settings) already in the table is reused, so two exercises pointing at the
    same backing track do not duplicate it.

    Song resources are canonicalised (`songbook:<id>` + clean `cfg`) and
    refused when they point at a missing song, a hidden one that is not already
    referenced, or a media of another song. Nothing is written on error.
    """
    clean = _canonical_song_resources(conn, _clean_resources(resources))
    err = validate_song_resources(conn, cid, clean)
    if err:
        return {'error': err}
    conn.execute('DELETE FROM catalog_exercise_resources WHERE catalog_exercise_id=?', (cid,))
    for pos, res in enumerate(clean):
        res['url'] = media_store(res.get('url') or '')
        cfg_text = _cfg_text(res.get('cfg'))
        row = conn.execute(
            'SELECT id FROM resources WHERE kind=? AND url=? AND bpm=? AND label=? AND cfg=?',
            (res['kind'], res['url'], res['bpm'], res['label'], cfg_text)).fetchone()
        if row is not None:
            rid = row['id']
        else:
            rid = conn.execute(
                'INSERT INTO resources(kind, url, bpm, label, cfg) VALUES(?,?,?,?,?)',
                (res['kind'], res['url'], res['bpm'], res['label'], cfg_text)).lastrowid
        conn.execute('INSERT OR IGNORE INTO catalog_exercise_resources'
                     '(catalog_exercise_id, resource_id, position) VALUES(?,?,?)',
                     (cid, rid, pos))
    drop_orphan_resources(conn)
    conn.commit()


def drop_orphan_resources(conn):
    """Removes resources nobody points at (they would only accumulate)."""
    conn.execute('DELETE FROM resources WHERE id NOT IN'
                 ' (SELECT resource_id FROM catalog_exercise_resources)')


def _catalog_dict(row):
    keys = row.keys()
    return {'id': row['id'], 'name': row['name'] or '',
            'description': row['description'] or '',
            'note': (row['note'] or '') if 'note' in keys else '',
            'archived': bool(row['archived']) if 'archived' in keys else False,
            'area_id': (row['area_id'] or '') if 'area_id' in keys else '',
            'created_at': row['created_at'], 'updated_at': row['updated_at']}


def _catalog_map(conn, ids):
    """{id: {id, name, description, note}} for the given ids (None entries dropped)."""
    clean = sorted({int(i) for i in ids if i is not None})
    if not clean:
        return {}
    marks = ','.join('?' * len(clean))
    rows = conn.execute(
        'SELECT id, name, description, note FROM catalog_exercises'
        ' WHERE id IN (' + marks + ')', clean).fetchall()
    return {r['id']: {'id': r['id'], 'name': r['name'] or '',
                      'description': r['description'] or '',
                      'note': r['note'] or ''} for r in rows}


def get_catalog_exercise(conn, cid):
    row = conn.execute(
        'SELECT id, name, description, note, archived, area_id, created_at, updated_at'
        ' FROM catalog_exercises WHERE id=?', (cid,)).fetchone()
    if row is None:
        return None
    item = _catalog_dict(row)
    item['resources'] = _resource_rows(conn, [cid]).get(cid, [])
    return item


def catalog_exists(conn, cid):
    return conn.execute('SELECT 1 FROM catalog_exercises WHERE id=?',
                        (cid,)).fetchone() is not None


def list_catalog(conn, q=''):
    """Catalog plus derived metrics, aggregated in SQL (no per-row queries)."""
    query = (q or '').strip()
    like = '%' + query + '%'
    rows = conn.execute(
        'SELECT c.id, c.name, c.description, c.note, c.archived, c.area_id, c.created_at,'
        ' c.updated_at,'
        ' (SELECT COUNT(*) FROM routine_session_items i'
        '   WHERE i.catalog_exercise_id = c.id AND i.elapsed_seconds > 0) AS practices,'
        ' (SELECT COALESCE(SUM(i.elapsed_seconds), 0) FROM routine_session_items i'
        '   WHERE i.catalog_exercise_id = c.id) AS seconds,'
        " (SELECT MAX(date(s.started_at, 'localtime'))"
        '   FROM routine_session_items i JOIN routine_sessions s ON s.id = i.session_id'
        '   WHERE i.catalog_exercise_id = c.id) AS last_practiced_on'
        ' FROM catalog_exercises c'
        " WHERE (? = '' OR c.name LIKE ?)"
        ' ORDER BY c.name COLLATE NOCASE, c.id', (query, like)).fetchall()
    slots = {}
    for r in conn.execute(
        'SELECT DISTINCT i.catalog_exercise_id AS cid,'
        ' COALESCE(e.name, i.name) AS slot_name'
        ' FROM routine_session_items i LEFT JOIN exercises e ON e.id = i.exercise_id'
        ' WHERE i.catalog_exercise_id IS NOT NULL ORDER BY slot_name').fetchall():
        slots.setdefault(r['cid'], []).append(r['slot_name'] or '')
    used = {}
    for r in conn.execute(
        'SELECT DISTINCT catalog_exercise_id AS cid, area_id'
        ' FROM routine_session_items'
        " WHERE catalog_exercise_id IS NOT NULL AND area_id <> ''"
        ' ORDER BY area_id').fetchall():
        used.setdefault(r['cid'], []).append(r['area_id'])
    # Which learning paths each exercise is a step of, in path order: outside the
    # Paths panel this is the only hint of the chapter an exercise belongs to.
    in_paths = {}
    for r in conn.execute(
        'SELECT s.catalog_exercise_id AS cid, p.id AS pid, p.name AS pname'
        ' FROM catalog_path_steps s JOIN catalog_paths p ON p.id = s.path_id'
        ' ORDER BY p.position, p.id, s.position').fetchall():
        in_paths.setdefault(r['cid'], []).append({'id': r['pid'], 'name': r['pname'] or ''})
    out = []
    labels = area_map(conn)
    order = {a['id']: a.get('position', 0) for a in areas(conn)}
    resources_map = _resource_rows(conn, [r['id'] for r in rows])
    for r in rows:
        item = _catalog_dict(r)
        item.update({
            'practices': r['practices'] or 0,
            'seconds': r['seconds'] or 0,
            'last_practiced_on': r['last_practiced_on'] or '',
            'slots': slots.get(r['id'], []),
            'areas': used.get(r['id'], []),
            'paths': in_paths.get(r['id'], []),
            # Classification for browsing: never used for statistics.
            'area': labels.get(item['area_id'], ''),
            'resources': resources_map.get(r['id'], []),
        })
        out.append(item)
    # Area first (in the user's order), then name: the lists and the assistant
    # picker can group without sorting again. Unclassified exercises go last.
    out.sort(key=lambda i: (order.get(i['area_id'], 999) if i['area_id'] else 1000,
                            (i['name'] or '').lower()))
    return out


def catalog_detail(conn, cid):
    """One catalog exercise with the slots using it and its latest practices."""
    item = get_catalog_exercise(conn, cid)
    if item is None:
        return None
    used = [{'exercise_id': r['id'], 'routine_id': r['routine_id'],
             'routine_name': r['routine_name'] or '', 'name': r['name'] or ''}
            for r in conn.execute(
                'SELECT e.id, e.routine_id, r.name AS routine_name, e.name'
                ' FROM exercises e JOIN routines r ON r.id = e.routine_id'
                ' WHERE e.catalog_exercise_id=? ORDER BY r.position, e.position, e.id',
                (cid,)).fetchall()]
    recent = [{'session_id': r['session_id'], 'started_at': _db_to_iso(r['started_at']),
               'exercise_id': r['exercise_id'], 'name': r['name'] or '',
               'area_id': r['area_id'] or '', 'seconds': r['elapsed_seconds'] or 0}
              for r in conn.execute(
                  'SELECT i.session_id, s.started_at, i.exercise_id, i.name, i.area_id,'
                  ' i.elapsed_seconds'
                  ' FROM routine_session_items i'
                  ' JOIN routine_sessions s ON s.id = i.session_id'
                  ' WHERE i.catalog_exercise_id=? AND i.elapsed_seconds > 0'
                  ' ORDER BY s.started_at DESC LIMIT 10', (cid,)).fetchall()]
    area_ids = []
    for r in recent:
        if r['area_id'] and r['area_id'] not in area_ids:
            area_ids.append(r['area_id'])
    item['used_in'] = used
    item['areas'] = area_ids
    # The paths this exercise is a step of, in path order: the editor's "Used in"
    # shows them next to the slots, or the chapter would only be visible in the
    # Paths panel.
    item['paths'] = [{'id': r['id'], 'name': r['name'] or ''}
                     for r in conn.execute(
                         'SELECT p.id, p.name FROM catalog_path_steps s'
                         ' JOIN catalog_paths p ON p.id = s.path_id'
                         ' WHERE s.catalog_exercise_id = ?'
                         ' ORDER BY p.position, p.id', (cid,)).fetchall()]
    item['recent'] = recent
    return item


def _catalog_fields(conn, data):
    """Validated fields of a catalog exercise -> (fields, error).

    `archived` and `area_id` are optional: the keys only appear when the caller
    sends them, so saving a name never touches either flag.
    """
    name = str(data.get('name') or '').strip()
    if not name or len(name) > 200:
        return None, 'invalid_name'
    desc = str(data.get('description') or '').strip()
    if len(desc) > 2000:
        return None, 'invalid_description'
    note = str(data.get('note') or '').strip()
    if len(note) > 1000:
        return None, 'invalid_note'
    out = {'name': name, 'description': desc, 'note': note}
    if 'archived' in data:
        out['archived'] = 1 if data.get('archived') else 0
    if 'area_id' in data:
        aid = str(data.get('area_id') or '').strip()
        if aid and aid not in area_map(conn):
            return None, 'unknown_area'
        out['area_id'] = aid
    return out, None


def create_catalog_exercise(conn, data):
    fields, err = _catalog_fields(conn, data)
    if err:
        return {'error': err}
    if 'resources' in data:
        err = validate_song_resources(conn, None, data.get('resources'))
        if err:
            return {'error': err}
    cur = conn.execute('INSERT INTO catalog_exercises(name, description, note,'
                       ' archived, area_id) VALUES(?, ?, ?, ?, ?)',
                       (fields['name'], fields['description'], fields['note'],
                        fields.get('archived', 0), fields.get('area_id', '')))
    conn.commit()
    cid = cur.lastrowid
    if 'resources' in data:
        set_exercise_resources(conn, cid, data.get('resources'))
    return get_catalog_exercise(conn, cid)


def update_catalog_exercise(conn, cid, data):
    row = conn.execute(
        'SELECT name, description, note FROM catalog_exercises WHERE id=?',
        (cid,)).fetchone()
    if row is None:
        return None
    # Partial update: a client that only sends `resources` (the assistant saves
    # the BPM and the widget settings while practising) keeps the rest as is.
    merged = {'name': row['name'] or '', 'description': row['description'] or '',
              'note': row['note'] or ''}
    for key in ('name', 'description', 'note', 'archived', 'area_id'):
        if key in data:
            merged[key] = data[key]
    fields, err = _catalog_fields(conn, merged)
    if err:
        return {'error': err}
    if 'resources' in data:
        err = validate_song_resources(conn, cid, data.get('resources'))
        if err:
            return {'error': err}
    sets = ['name=?', 'description=?', 'note=?', "updated_at=datetime('now')"]
    args = [fields['name'], fields['description'], fields['note']]
    if 'archived' in fields:
        sets.append('archived=?')
        args.append(fields['archived'])
    if 'area_id' in fields:
        sets.append('area_id=?')
        args.append(fields['area_id'])
    args.append(cid)
    conn.execute('UPDATE catalog_exercises SET ' + ', '.join(sets) + ' WHERE id=?', args)
    conn.commit()
    # Only when the caller sends the list: a rename must never wipe resources.
    if 'resources' in data:
        set_exercise_resources(conn, cid, data.get('resources'))
    return get_catalog_exercise(conn, cid)


def delete_catalog_exercise(conn, cid):
    if not catalog_exists(conn, cid):
        return None
    slots = conn.execute('SELECT COUNT(*) n FROM exercises WHERE catalog_exercise_id=?',
                         (cid,)).fetchone()['n']
    # ON DELETE SET NULL clears the slot pointers; item snapshots keep their
    # catalog_name, so the history stays readable.
    conn.execute('DELETE FROM catalog_exercises WHERE id=?', (cid,))
    # The links went with the exercise (ON DELETE CASCADE); its exclusive
    # resources are now orphans.
    drop_orphan_resources(conn)
    conn.commit()
    return {'deleted': cid, 'slots_cleared': slots}


# ------------------------- Learning paths (catalog) ------------------------

def _path_dict(row):
    return {'id': row['id'], 'name': row['name'] or '',
            'description': row['description'] or '',
            'position': row['position'] or 0,
            'created_at': row['created_at'], 'updated_at': row['updated_at']}


def path_exists(conn, pid):
    return conn.execute('SELECT 1 FROM catalog_paths WHERE id=?',
                        (pid,)).fetchone() is not None


def path_names(conn):
    """{id: name} for the slot payloads (one query per call, like the catalog)."""
    return {r['id']: r['name'] or '' for r in
            conn.execute('SELECT id, name FROM catalog_paths').fetchall()}


def _path_steps_map(conn, ids=None):
    """{path_id: [step, ...]} in one query; `ids` limits the paths to load."""
    sql = ('SELECT s.path_id, s.catalog_exercise_id, s.position, s.note,'
           " COALESCE(c.name, '') AS name"
           ' FROM catalog_path_steps s'
           ' LEFT JOIN catalog_exercises c ON c.id = s.catalog_exercise_id')
    args = []
    if ids is not None:
        ids = [int(i) for i in ids]
        if not ids:
            return {}
        sql += ' WHERE s.path_id IN (' + ','.join('?' * len(ids)) + ')'
        args = ids
    sql += ' ORDER BY s.path_id, s.position, s.id'
    out = {}
    for r in conn.execute(sql, args).fetchall():
        out.setdefault(r['path_id'], []).append({
            'catalog_exercise_id': r['catalog_exercise_id'],
            'name': r['name'],
            'position': r['position'],
            'note': r['note'] or '',
        })
    return out


def get_path(conn, pid):
    row = conn.execute('SELECT * FROM catalog_paths WHERE id=?', (pid,)).fetchone()
    if row is None:
        return None
    item = _path_dict(row)
    item['steps'] = _path_steps_map(conn, [pid]).get(pid, [])
    item['slots'] = conn.execute('SELECT COUNT(*) n FROM exercises'
                                 ' WHERE catalog_path_id=?', (pid,)).fetchone()['n']
    return item


def list_paths(conn):
    """Every path with its ordered steps and how many slots use it."""
    rows = conn.execute('SELECT * FROM catalog_paths ORDER BY position, id').fetchall()
    steps = _path_steps_map(conn)
    used = {r['catalog_path_id']: r['n'] for r in conn.execute(
        'SELECT catalog_path_id, COUNT(*) n FROM exercises'
        ' WHERE catalog_path_id IS NOT NULL GROUP BY catalog_path_id').fetchall()}
    out = []
    for row in rows:
        item = _path_dict(row)
        item['steps'] = steps.get(row['id'], [])
        item['slots'] = used.get(row['id'], 0)
        out.append(item)
    return out


def _path_fields(data):
    """Validated name/description of a path -> (fields, error)."""
    name = str(data.get('name') or '').strip()
    if not name or len(name) > 120:
        return None, 'invalid_name'
    desc = str(data.get('description') or '').strip()
    if len(desc) > 2000:
        return None, 'invalid_description'
    return {'name': name, 'description': desc}, None


def create_path(conn, data):
    fields, err = _path_fields(data)
    if err:
        return {'error': err}
    pos = conn.execute('SELECT COALESCE(MAX(position), -1) + 1'
                       ' FROM catalog_paths').fetchone()[0]
    cur = conn.execute('INSERT INTO catalog_paths(name, description, position)'
                       ' VALUES(?,?,?)',
                       (fields['name'], fields['description'], pos))
    conn.commit()
    return get_path(conn, cur.lastrowid)


def update_path(conn, pid, data):
    if not path_exists(conn, pid):
        return None
    fields, err = _path_fields(data)
    if err:
        return {'error': err}
    conn.execute("UPDATE catalog_paths SET name=?, description=?,"
                 " updated_at=datetime('now') WHERE id=?",
                 (fields['name'], fields['description'], pid))
    conn.commit()
    return get_path(conn, pid)


def delete_path(conn, pid):
    if not path_exists(conn, pid):
        return None
    slots = conn.execute('SELECT COUNT(*) n FROM exercises WHERE catalog_path_id=?',
                         (pid,)).fetchone()['n']
    # ON DELETE CASCADE removes its steps and ON DELETE SET NULL clears the slots,
    # which fall back to the whole catalog.
    conn.execute('DELETE FROM catalog_paths WHERE id=?', (pid,))
    conn.commit()
    return {'deleted': pid, 'slots_cleared': slots}


def set_path_steps(conn, pid, steps):
    """Replaces the whole step list (the position is the order of the list)."""
    if not path_exists(conn, pid):
        return None
    if not isinstance(steps, list):
        return {'error': 'invalid_steps'}
    clean = []
    seen = set()
    for raw in steps:
        if not isinstance(raw, dict):
            return {'error': 'invalid_steps'}
        try:
            cid = int(raw.get('catalog_exercise_id'))
        except (TypeError, ValueError):
            return {'error': 'unknown_exercise'}
        if not catalog_exists(conn, cid):
            return {'error': 'unknown_exercise'}
        if cid in seen:
            return {'error': 'duplicate_step'}
        seen.add(cid)
        note = str(raw.get('note') or '').strip()
        if len(note) > 200:
            return {'error': 'invalid_note'}
        clean.append((cid, note))
    conn.execute('DELETE FROM catalog_path_steps WHERE path_id=?', (pid,))
    for pos, (cid, note) in enumerate(clean):
        conn.execute('INSERT INTO catalog_path_steps(path_id, catalog_exercise_id,'
                     ' position, note) VALUES(?,?,?,?)', (pid, cid, pos, note))
    conn.execute("UPDATE catalog_paths SET updated_at=datetime('now') WHERE id=?",
                 (pid,))
    conn.commit()
    return get_path(conn, pid)


def _slot_meta(conn, data):
    """Validates the area / catalog / path pointers of a slot payload.

    Returns ({only the keys present in `data`}, error). A catalog exercise that
    is not part of the chosen path is allowed on purpose: the Manager warns about
    it instead of blocking the save.
    """
    out = {}
    if 'area_id' in data:
        aid = str(data.get('area_id') or '').strip()
        if aid and aid not in area_map(conn):
            return None, 'unknown_area'
        out['area_id'] = aid
    if 'catalog_exercise_id' in data:
        raw = data.get('catalog_exercise_id')
        if raw in (None, '', 0, '0'):
            out['catalog_exercise_id'] = None
        else:
            try:
                cid = int(raw)
            except (TypeError, ValueError):
                return None, 'unknown_exercise'
            if not catalog_exists(conn, cid):
                return None, 'unknown_exercise'
            out['catalog_exercise_id'] = cid
    if 'catalog_path_id' in data:
        raw = data.get('catalog_path_id')
        if raw in (None, '', 0, '0'):
            out['catalog_path_id'] = None
        else:
            try:
                pid = int(raw)
            except (TypeError, ValueError):
                return None, 'unknown_path'
            if not path_exists(conn, pid):
                return None, 'unknown_path'
            out['catalog_path_id'] = pid
    return out, None


# ------------------------- Settings (clave/valor) -------------------------

def get_setting(conn, key):
    row = conn.execute('SELECT value FROM settings WHERE key=?', (key,)).fetchone()
    return row['value'] if row else None


def set_setting(conn, key, value):
    conn.execute('INSERT OR REPLACE INTO settings(key, value) VALUES(?, ?)', (key, value))
    conn.commit()
    return {'ok': True}


# ----------------------------- Notifications ------------------------------
# A notification is user-defined: when it is due (daily, weekly or a few dates), at
# which moment it shows (opening the app, starting or finishing a session) and what it
# says. Everything it prints is editable; nothing in the text comes from the code
# except a generic fallback for a field left empty.

REMINDER_SCHEDULES = ('daily', 'weekly', 'dates')
REMINDER_MOMENTS = ('app_open', 'session_start', 'session_end')
REMINDER_DEFAULT_TITLE = 'Reminder'
REMINDER_DEFAULT_OK = 'Got it'
REMINDER_DATE_RE = re.compile(r'^\d{4}-\d{2}-\d{2}$')
REMINDER_COLUMNS = ('label', 'title', 'body', 'ok_text', 'schedule', 'weekdays',
                    'dates', 'triggers', 'round_trip', 'return_trigger',
                    'return_title', 'return_body', 'return_ok_text',
                    'next_practice', 'enabled', 'position')


def _reminder_json(value, kind='str'):
    """JSON list out of a row or a payload, as a plain python list."""
    if isinstance(value, str):
        try:
            value = json.loads(value or '[]')
        except (TypeError, ValueError):
            return []
    if not isinstance(value, list):
        return []
    out = []
    for item in value:
        if kind == 'int':
            try:
                num = int(item)
            except (TypeError, ValueError):
                continue
            if num not in out:
                out.append(num)
        else:
            text = str(item or '').strip()
            if text and text not in out:
                out.append(text)
    return out


def _reminder_dict(row):
    """One reminder as the clients see it (lists parsed, booleans real)."""
    return {
        'id': row['id'],
        'label': row['label'] or '',
        'title': row['title'] or '',
        'body': row['body'] or '',
        'ok_text': row['ok_text'] or '',
        'schedule': row['schedule'] or 'weekly',
        'weekdays': [d for d in _reminder_json(row['weekdays'], 'int') if 0 <= d <= 6],
        'dates': [d for d in _reminder_json(row['dates']) if REMINDER_DATE_RE.match(d)],
        'triggers': [m for m in _reminder_json(row['triggers']) if m in REMINDER_MOMENTS],
        'round_trip': bool(row['round_trip']),
        'return_trigger': row['return_trigger'] or '',
        'return_title': row['return_title'] or '',
        'return_body': row['return_body'] or '',
        'return_ok_text': row['return_ok_text'] or '',
        'next_practice': bool(row['next_practice']),
        'enabled': bool(row['enabled']),
        'position': row['position'] or 0,
    }


def list_reminders(conn):
    rows = conn.execute('SELECT * FROM reminders ORDER BY position, id').fetchall()
    return [_reminder_dict(r) for r in rows]


def _reminder_values(data):
    """Validated columns of a reminder payload -> (values, error).

    The client sends the whole reminder: a missing field takes its default here, so
    two clients cannot half-write the same row.
    """
    if not isinstance(data, dict):
        return None, 'invalid_payload'
    schedule = str(data.get('schedule') or 'weekly').strip().lower()
    if schedule not in REMINDER_SCHEDULES:
        return None, 'invalid_schedule'
    weekdays = [d for d in _reminder_json(data.get('weekdays'), 'int') if 0 <= d <= 6]
    dates = [d for d in _reminder_json(data.get('dates')) if REMINDER_DATE_RE.match(d)]
    triggers = [m for m in _reminder_json(data.get('triggers')) if m in REMINDER_MOMENTS]
    if not triggers:
        return None, 'invalid_triggers'
    if schedule == 'weekly' and not weekdays:
        return None, 'invalid_weekdays'
    if schedule == 'dates' and not dates:
        return None, 'invalid_dates'
    for day in dates:
        try:
            datetime.strptime(day, '%Y-%m-%d')
        except ValueError:
            return None, 'invalid_dates'
    round_trip = 1 if data.get('round_trip') else 0
    return_trigger = str(data.get('return_trigger') or '').strip().lower()
    if round_trip and return_trigger not in REMINDER_MOMENTS:
        return None, 'invalid_return_trigger'
    return {
        'label': str(data.get('label') or '').strip()[:80],
        'title': (str(data.get('title') or '').strip()[:120] or REMINDER_DEFAULT_TITLE),
        'body': str(data.get('body') or '').strip()[:2000],
        'ok_text': (str(data.get('ok_text') or '').strip()[:60] or REMINDER_DEFAULT_OK),
        'schedule': schedule,
        'weekdays': json.dumps(sorted(weekdays)) if weekdays else '',
        'dates': json.dumps(sorted(dates)) if dates else '',
        'triggers': json.dumps(triggers),
        'round_trip': round_trip,
        'return_trigger': return_trigger if round_trip else '',
        'return_title': str(data.get('return_title') or '').strip()[:120],
        'return_body': str(data.get('return_body') or '').strip()[:2000],
        'return_ok_text': str(data.get('return_ok_text') or '').strip()[:60],
        'next_practice': 1 if data.get('next_practice') else 0,
        # Absent means on: the Manager always sends it, a bare POST creates a live one.
        'enabled': 0 if ('enabled' in data and not data.get('enabled')) else 1,
        'position': _as_int(data.get('position'), 0, 0, 9999),
    }, None


def create_reminder(conn, data):
    values, err = _reminder_values(data)
    if err:
        return {'error': err}
    conn.execute('INSERT INTO reminders(' + ', '.join(REMINDER_COLUMNS) + ')'
                 ' VALUES(' + ', '.join('?' for _ in REMINDER_COLUMNS) + ')',
                 [values[c] for c in REMINDER_COLUMNS])
    conn.commit()
    return {'reminders': list_reminders(conn)}


def update_reminder(conn, rid, data):
    if conn.execute('SELECT id FROM reminders WHERE id=?', (rid,)).fetchone() is None:
        return None
    values, err = _reminder_values(data)
    if err:
        return {'error': err}
    conn.execute('UPDATE reminders SET '
                 + ', '.join(c + '=?' for c in REMINDER_COLUMNS)
                 + ", updated_at=datetime('now') WHERE id=?",
                 [values[c] for c in REMINDER_COLUMNS] + [rid])
    conn.commit()
    return {'reminders': list_reminders(conn)}


def delete_reminder(conn, rid):
    cur = conn.execute('DELETE FROM reminders WHERE id=?', (rid,))
    conn.commit()
    if not cur.rowcount:
        return None
    return {'reminders': list_reminders(conn)}


def _migrate_rig_reminder(conn):
    """The old single pedalboard reminder becomes a row of this module.

    Reads the four `rig_reminder_*` settings, writes one reminder with the same texts
    and deletes them, so it runs once: the next start finds nothing to migrate and any
    later edit of the reminder is never overwritten. Without a weekday the old
    reminder never fired, so the new one is created disabled but with its texts kept.
    """
    try:
        # `init_db` connects without a row factory: rows are tuples here.
        rows = {r[0]: r[1] for r in conn.execute(
            "SELECT key, value FROM settings WHERE key LIKE 'rig_reminder_%'").fetchall()}
    except sqlite3.Error:
        return 0
    if not rows:
        return 0
    day = str(rows.get('rig_reminder_day') or '').strip()
    weekdays = [int(day)] if day.isdigit() and 0 <= int(day) <= 6 else []
    on = str(rows.get('rig_reminder_enabled') or '').strip() == '1' and bool(weekdays)
    values = {
        'label': 'Pedalboard',
        'title': 'Pedalboard check',
        'body': (str(rows.get('rig_reminder_end_text') or '').strip()
                 or 'Switch the pedalboard to LINE-IN before packing up.'),
        'ok_text': 'I switched it',
        'schedule': 'weekly',
        'weekdays': json.dumps(weekdays) if weekdays else '',
        'dates': '',
        'triggers': json.dumps(['session_end']),
        'round_trip': 1,
        'return_trigger': 'session_start',
        'return_title': 'Pedalboard check',
        'return_body': (str(rows.get('rig_reminder_start_text') or '').strip()
                        or 'Switch the pedalboard to AMP mode.'),
        'return_ok_text': 'I switched it',
        # The old "next routine, even the day after" was exactly this.
        'next_practice': 1,
        'enabled': 1 if on else 0,
        'position': 0,
    }
    conn.execute('INSERT INTO reminders(' + ', '.join(REMINDER_COLUMNS) + ')'
                 ' VALUES(' + ', '.join('?' for _ in REMINDER_COLUMNS) + ')',
                 [values[c] for c in REMINDER_COLUMNS])
    conn.execute("DELETE FROM settings WHERE key LIKE 'rig_reminder_%'")
    conn.commit()
    return 1


# ------------------------- Last.fm scrobble queue -------------------------

def lastfm_enqueue_scrobble(conn, item):
    """Insert one pending scrobble. Returns True when it was new."""
    cur = conn.execute(
        'INSERT OR IGNORE INTO lastfm_scrobbles'
        '(id, path, artist, track, album, duration, started_at, played_seconds) '
        'VALUES(?,?,?,?,?,?,?,?)',
        (item['id'], item.get('path', ''), item['artist'], item['track'],
         item['album'], int(item.get('duration') or 0),
         int(item.get('started_at') or 0), int(item.get('played_seconds') or 0)),
    )
    conn.commit()
    return cur.rowcount > 0


def lastfm_pending(conn, limit=50, now=None):
    if now is None:
        now = int(time.time())
    rows = conn.execute(
        'SELECT * FROM lastfm_scrobbles '
        "WHERE status IN ('pending','needs_auth') AND next_attempt_at<=? "
        'ORDER BY created_at, id LIMIT ?',
        (int(now), max(1, min(50, int(limit)))),
    ).fetchall()
    return [dict(r) for r in rows]


def lastfm_update_scrobble(conn, sid, status, error='', attempts=None, next_attempt_at=0):
    if attempts is None:
        conn.execute(
            "UPDATE lastfm_scrobbles SET status=?, last_error=?, next_attempt_at=?, "
            "sent_at=CASE WHEN ?='sent' THEN datetime('now') ELSE sent_at END "
            "WHERE id=?",
            (status, error or '', int(next_attempt_at or 0), status, sid),
        )
    else:
        conn.execute(
            "UPDATE lastfm_scrobbles SET status=?, last_error=?, attempts=?, "
            "next_attempt_at=?, sent_at=CASE WHEN ?='sent' THEN datetime('now') ELSE sent_at END "
            "WHERE id=?",
            (status, error or '', int(attempts), int(next_attempt_at or 0), status, sid),
        )
    conn.commit()


def lastfm_queue_counts(conn):
    out = {'pending': 0, 'sent': 0, 'ignored': 0, 'failed': 0, 'needs_auth': 0}
    for r in conn.execute('SELECT status, COUNT(*) AS n FROM lastfm_scrobbles GROUP BY status'):
        if r['status'] in out:
            out[r['status']] = int(r['n'])
    out['total'] = sum(out.values())
    return out


def scrobble_timestamp_taken(conn, ts):
    """True when a queued row in either service already carries that started_at."""
    for table in ('lastfm_scrobbles', 'listenbrainz_listens'):
        row = conn.execute(
            "SELECT 1 FROM " + table + " WHERE started_at=? "
            "AND status IN ('pending','needs_auth') LIMIT 1", (int(ts),)).fetchone()
        if row is not None:
            return True
    return False


def lastfm_get_scrobble(conn, sid):
    row = conn.execute('SELECT * FROM lastfm_scrobbles WHERE id=?',
                       (str(sid),)).fetchone()
    return dict(row) if row else None


def lastfm_recent_sent(conn, limit=25):
    """Latest scrobbles this app got confirmed by Last.fm (newest first)."""
    rows = conn.execute(
        "SELECT artist, track, album, started_at FROM lastfm_scrobbles "
        "WHERE status='sent' AND started_at>0 "
        "ORDER BY started_at DESC, rowid DESC LIMIT ?",
        (max(1, min(50, int(limit))),)).fetchall()
    return [{'artist': r['artist'], 'track': r['track'], 'album': r['album'],
             'played_at': int(r['started_at'])} for r in rows]


# ------------------------- ListenBrainz listen queue -------------------------

def lb_enqueue_listen(conn, item):
    """Insert one pending listen. Returns True when it was new."""
    cur = conn.execute(
        'INSERT OR IGNORE INTO listenbrainz_listens'
        '(id, path, artist, track, album, duration, started_at, played_seconds) '
        'VALUES(?,?,?,?,?,?,?,?)',
        (item['id'], item.get('path', ''), item['artist'], item['track'],
         item['album'], int(item.get('duration') or 0),
         int(item.get('started_at') or 0), int(item.get('played_seconds') or 0)),
    )
    conn.commit()
    return cur.rowcount > 0


def lb_pending(conn, limit=50, now=None):
    if now is None:
        now = int(time.time())
    rows = conn.execute(
        'SELECT * FROM listenbrainz_listens '
        "WHERE status IN ('pending','needs_auth') AND next_attempt_at<=? "
        'ORDER BY created_at, id LIMIT ?',
        (int(now), max(1, min(50, int(limit)))),
    ).fetchall()
    return [dict(r) for r in rows]


def lb_update_listen(conn, sid, status, error='', attempts=None, next_attempt_at=0):
    if attempts is None:
        conn.execute(
            "UPDATE listenbrainz_listens SET status=?, last_error=?, next_attempt_at=?, "
            "sent_at=CASE WHEN ?='sent' THEN datetime('now') ELSE sent_at END "
            "WHERE id=?",
            (status, error or '', int(next_attempt_at or 0), status, sid),
        )
    else:
        conn.execute(
            "UPDATE listenbrainz_listens SET status=?, last_error=?, attempts=?, "
            "next_attempt_at=?, sent_at=CASE WHEN ?='sent' THEN datetime('now') ELSE sent_at END "
            "WHERE id=?",
            (status, error or '', int(attempts), int(next_attempt_at or 0), status, sid),
        )
    conn.commit()


def lb_queue_counts(conn):
    out = {'pending': 0, 'sent': 0, 'failed': 0, 'needs_auth': 0}
    for r in conn.execute('SELECT status, COUNT(*) AS n FROM listenbrainz_listens GROUP BY status'):
        if r['status'] in out:
            out[r['status']] = int(r['n'])
    out['total'] = sum(out.values())
    return out


def lb_get_listen(conn, sid):
    row = conn.execute('SELECT * FROM listenbrainz_listens WHERE id=?',
                       (str(sid),)).fetchone()
    return dict(row) if row else None


def mp3_references(conn):
    """Every MP3 reference the app already holds, as stored (not resolved).

    Gathered from the section items (local songs, web audio and the songs of
    audio folders), the exercise/catalog resources and the songbook media.
    Callers resolve each value with media_abs() and dedupe by absolute path;
    non-local or non-MP3 values fall out there.
    """
    out = []

    def add(value):
        value = str(value or '').strip()
        if value:
            out.append(value)

    for r in conn.execute("SELECT kind, url, meta_json FROM section_items "
                          "WHERE kind IN ('song','audio','folder')"):
        if r['kind'] == 'folder':
            try:
                meta = json.loads(r['meta_json'] or '{}')
            except (ValueError, TypeError):
                meta = {}
            for s in (meta.get('songs') or []):
                if isinstance(s, dict):
                    add(s.get('path') or s.get('url'))
        else:
            add(r['url'])
    for r in conn.execute('SELECT url FROM resources'):
        add(r['url'])
    for r in conn.execute('SELECT url FROM songbook_media'):
        add(r['url'])
    return out


# ------------------------- Cache de "Song Info" (BPM/Key) -------------------------

def get_song_cache(conn, cache_key):
    row = conn.execute('SELECT * FROM song_info_cache WHERE cache_key=?', (cache_key,)).fetchone()
    return dict(row) if row else None


def set_song_cache(conn, cache_key, query, status, payload, retry_after=None):
    conn.execute(
        'INSERT OR REPLACE INTO song_info_cache'
        '(cache_key, query, status, payload, fetched_at, retry_after)'
        " VALUES(?,?,?,?,datetime('now'),?)",
        (cache_key, query or '', int(status),
         json.dumps(payload, ensure_ascii=False) if payload is not None else None,
         retry_after))
    conn.commit()
    return {'ok': True}


def add_fretboard_stat(conn, duration_seconds, normalized, mode='', hits=0,
                       misses=0, score=0, best_streak=0, avg_ms=0, run_uid='',
                       session_id=None, item_position=None,
                       catalog_exercise_id=None):
    """One trainer run. `run_uid` makes a retried POST idempotent."""
    try:
        dur = max(0, int(duration_seconds or 0))
        val = float(normalized or 0)
    except (TypeError, ValueError):
        return {'error': 'bad_data'}
    md = (mode or '').strip().lower()
    if md not in ('identify', 'locate', 'zone'):
        md = ''
    run_uid = str(run_uid or '').strip()[:64]
    conn.execute(
        'INSERT OR IGNORE INTO fretboard_stats(duration_seconds, normalized, played_at,'
        ' mode, hits, misses, score, best_streak, avg_ms, run_uid, session_id,'
        ' item_position, catalog_exercise_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
        (dur, val,
         datetime.now(timezone.utc).replace(tzinfo=None).isoformat(timespec='seconds') + 'Z', md,
         _as_int(hits, 0, 0), _as_int(misses, 0, 0),
         _as_int(score, 0, -100000, 100000), _as_int(best_streak, 0, 0),
         _as_int(avg_ms, 0, 0), run_uid, _as_id(session_id),
         _as_int(item_position, 0, 0), _as_id(catalog_exercise_id)),
    )
    conn.commit()
    return {'ok': True, 'run_uid': run_uid}


def get_fretboard_stats(conn):
    """Overall average plus the detail of the runs recorded since 2026-11-17.

    `last`/`avg`/`count` keep their old meaning (every run, including the
    legacy rows that only had duration + normalized). `summary`, `runs` and
    `by_mode` describe the runs that carry accuracy/streak/response time.
    """
    rows = conn.execute(
        'SELECT normalized FROM fretboard_stats ORDER BY id DESC'
    ).fetchall()
    vals = [r['normalized'] for r in rows]
    out = {
        'last': round(vals[0], 3) if vals else None,
        'avg': round(sum(vals) / len(vals), 3) if vals else None,
        'count': len(vals),
        'summary': {'runs': 0, 'hits': 0, 'misses': 0, 'accuracy': None,
                    'best_streak': 0, 'avg_ms': 0, 'last_played_at': None},
        'runs': [],
        'by_mode': [],
    }
    try:
        s = conn.execute(
            "SELECT COUNT(*) runs, COALESCE(SUM(hits),0) hits,"
            " COALESCE(SUM(misses),0) misses, COALESCE(MAX(best_streak),0) best,"
            " COALESCE(AVG(avg_ms),0) avg_ms, MAX(played_at) last_at"
            " FROM fretboard_stats WHERE hits + misses > 0").fetchone()
    except sqlite3.Error:
        return out
    total = (s['hits'] or 0) + (s['misses'] or 0)
    out['summary'] = {
        'runs': s['runs'] or 0,
        'hits': s['hits'] or 0,
        'misses': s['misses'] or 0,
        'accuracy': round((s['hits'] or 0) / total, 3) if total else None,
        'best_streak': s['best'] or 0,
        'avg_ms': int(round(s['avg_ms'] or 0)),
        'last_played_at': s['last_at'],
    }
    out['runs'] = [dict(r) for r in conn.execute(
        'SELECT played_at, mode, hits, misses, score, best_streak, avg_ms,'
        ' duration_seconds, normalized, session_id, item_position'
        ' FROM fretboard_stats WHERE hits + misses > 0'
        ' ORDER BY id DESC LIMIT 30').fetchall()]
    modes = []
    for r in conn.execute(
            "SELECT mode, COUNT(*) runs, COALESCE(SUM(hits),0) hits,"
            " COALESCE(SUM(misses),0) misses, COALESCE(MAX(best_streak),0) best,"
            " COALESCE(AVG(avg_ms),0) avg_ms, COALESCE(AVG(normalized),0) avg_norm"
            " FROM fretboard_stats WHERE hits + misses > 0"
            " GROUP BY mode ORDER BY runs DESC, mode").fetchall():
        n = (r['hits'] or 0) + (r['misses'] or 0)
        modes.append({
            'mode': r['mode'] or '',
            'runs': r['runs'] or 0,
            'hits': r['hits'] or 0,
            'misses': r['misses'] or 0,
            'accuracy': round((r['hits'] or 0) / n, 3) if n else None,
            'best_streak': r['best'] or 0,
            'avg_ms': int(round(r['avg_ms'] or 0)),
            'avg_norm': round(r['avg_norm'] or 0, 3),
        })
    out['by_mode'] = modes
    return out


def add_cell_attempt(conn, string_no, fret, kind, time_ms, mode='', run_uid=''):
    try:
        s = int(string_no)
        fr = int(fret)
        tm = int(time_ms or 0)
    except (TypeError, ValueError):
        return {'error': 'bad_data'}
    if tm < 0:
        tm = 0
    md = (mode or '').strip().lower()
    if md not in ('identify', 'locate', 'zone'):
        md = ''
    kind = 'hit' if kind == 'hit' else 'miss'
    run_uid = str(run_uid or '').strip()[:64]
    # Raw attempt: keeps the time dimension the aggregate table cannot hold.
    conn.execute(
        'INSERT INTO fretboard_cell_attempts(run_uid, at, string_no, fret, mode, kind,'
        ' time_ms) VALUES(?,?,?,?,?,?,?)',
        (run_uid, _utc_now(), s, fr, md, kind, tm),
    )
    row = conn.execute(
        'SELECT id FROM fretboard_cell_stats WHERE string_no=? AND fret=? AND mode=?', (s, fr, md)
    ).fetchone()
    if row is None:
        hits = 1 if kind == 'hit' else 0
        misses = 1 if kind == 'miss' else 0
        conn.execute(
            'INSERT INTO fretboard_cell_stats(string_no, fret, mode, hits, misses, time_sum_ms) '
            'VALUES(?,?,?,?,?,?)',
            (s, fr, md, hits, misses, tm if kind == 'hit' else 0),
        )
    elif kind == 'hit':
        conn.execute(
            'UPDATE fretboard_cell_stats SET hits=hits+1, time_sum_ms=time_sum_ms+? WHERE id=?',
            (tm, row['id']),
        )
    else:
        conn.execute(
            'UPDATE fretboard_cell_stats SET misses=misses+1 WHERE id=?', (row['id'],)
        )
    conn.commit()
    return {'ok': True}


def get_cell_stats(conn):
    rows = conn.execute(
        'SELECT string_no, fret, mode, hits, misses, time_sum_ms FROM fretboard_cell_stats'
    ).fetchall()
    return [
        {'string_no': r['string_no'], 'fret': r['fret'], 'mode': r['mode'] or '',
         'hits': r['hits'], 'misses': r['misses'], 'time_sum_ms': r['time_sum_ms']}
        for r in rows
    ]


def _media_ref_variants(kind, ref):
    """Accept the player's canonical ref and the URL form used by old seeds."""
    refs = [ref]
    parsed = urlparse(ref)
    if parsed.path == '/api/media' or parsed.path.endswith('/api/media'):
        path = (parse_qs(parsed.query).get('path') or [''])[0]
        if path and path not in refs:
            refs.append(path)
    elif kind in ('audio', 'video') and not ref.startswith('/api/media') and not ref.lower().startswith(
            ('http://', 'https://')):
        full = '/api/media?path=' + quote(ref, safe="!'()*")
        if full not in refs:
            refs.append(full)
    if kind == 'youtube':
        match = re.search(r'(?:v=|youtu\.be/|embed/)([A-Za-z0-9_-]{11})', ref)
        if match and match.group(1) not in refs:
            refs.append(match.group(1))
        elif re.fullmatch(r'[A-Za-z0-9_-]{11}', ref):
            for url in ('https://www.youtube.com/watch?v=' + ref,
                        'https://youtu.be/' + ref):
                if url not in refs:
                    refs.append(url)
    return refs


def get_media_stats(conn, kind, ref):
    """Read-only aggregate for one track (audio or video path, YouTube video id)."""
    kind = str(kind or '').strip().lower()
    if kind not in ('audio', 'youtube', 'video'):
        return {'error': 'bad_kind'}
    ref = str(ref or '').strip()[:1000]
    if not ref:
        return {'error': 'missing_ref'}

    refs = _media_ref_variants(kind, ref)
    marks = ','.join('?' for _ in refs)
    args = [kind] + refs
    agg = conn.execute(
        'SELECT COUNT(*) AS plays, '
        'COALESCE(SUM(played_seconds), 0) AS listened, '
        'COALESCE(SUM(CASE WHEN measured = 1 THEN played_seconds ELSE 0 END), 0) AS measured, '
        'COALESCE(SUM(loops), 0) AS loops, '
        'COALESCE(SUM(completed), 0) AS completed, '
        'MAX(started_at) AS last '
        'FROM media_plays WHERE kind = ? AND ref IN (' + marks + ')',
        args
    ).fetchone()
    last_ab = conn.execute(
        'SELECT ab_start, ab_end FROM media_plays '
        'WHERE kind = ? AND ref IN (' + marks + ') AND ab_end > ab_start '
        'ORDER BY started_at DESC, id DESC LIMIT 1',
        args
    ).fetchone()

    listened = int(agg['listened'] or 0)
    measured = int(agg['measured'] or 0)
    last = agg['last']
    if last and not re.search(r'(?:[zZ]|[+-]\d{2}:?\d{2})$', last):
        last = last.replace(' ', 'T') + 'Z'
    return {
        'ok': True,
        'kind': kind,
        'ref': ref,
        'plays': int(agg['plays'] or 0),
        'listened_seconds': listened,
        'measured_seconds': measured,
        'estimated_seconds': listened - measured,
        'last_played_at': last,
        'loops': int(agg['loops'] or 0),
        'completed': int(agg['completed'] or 0),
        'last_ab_start': round(float(last_ab['ab_start']), 2) if last_ab else None,
        'last_ab_end': round(float(last_ab['ab_end']), 2) if last_ab else None,
    }


def add_media_play(conn, data):
    """One playback of a local track/video or a YouTube video (idempotent by play_uid)."""
    kind = str(data.get('kind') or '').strip().lower()
    if kind not in ('audio', 'youtube', 'video'):
        return {'error': 'bad_data'}
    play_uid = str(data.get('play_uid') or '').strip()[:64] or uuid.uuid4().hex
    pos = data.get('item_position')
    pos = None if pos in (None, '') else _as_int(pos, 0, 0)
    conn.execute(
        'INSERT OR IGNORE INTO media_plays(play_uid, session_id, item_position, kind,'
        ' ref, label, duration_seconds, played_seconds, loops, ab_start, ab_end,'
        ' completed, measured, started_at, ended_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        (play_uid, _as_id(data.get('session_id')), pos, kind,
         str(data.get('ref') or '')[:1000], str(data.get('label') or '')[:300],
         _as_int(data.get('duration_seconds'), 0, 0),
         _as_int(data.get('played_seconds'), 0, 0),
         _as_int(data.get('loops'), 0, 0),
         _as_float(data.get('ab_start'), 0.0, 0.0),
         _as_float(data.get('ab_end'), 0.0, 0.0),
         1 if data.get('completed') else 0,
         1 if data.get('measured', 1) else 0,
         _iso_to_db(data.get('started_at')) or _utc_now(),
         _iso_to_db(data.get('ended_at')) or _utc_now()),
    )
    conn.commit()
    return {'ok': True, 'play_uid': play_uid}


def add_practice_event(conn, data):
    """Append-only interaction event (idempotent by event_uid)."""
    etype = str(data.get('type') or '').strip().lower()
    if not re.fullmatch(r'[a-z0-9_]{1,40}', etype or ''):
        etype = 'unknown'
    event_uid = str(data.get('event_uid') or '').strip()[:64] or uuid.uuid4().hex
    pos = data.get('item_position')
    pos = None if pos in (None, '') else _as_int(pos, 0, 0)
    payload = data.get('payload')
    if isinstance(payload, (dict, list)):
        try:
            payload = json.dumps(payload, ensure_ascii=False)
        except (TypeError, ValueError):
            payload = ''
    else:
        payload = str(payload or '')
    conn.execute(
        'INSERT OR IGNORE INTO practice_events(event_uid, session_id, item_position, at,'
        ' type, value_num, value_text, payload) VALUES(?,?,?,?,?,?,?,?)',
        (event_uid, _as_id(data.get('session_id')), pos,
         _iso_to_db(data.get('at')) or _utc_now(), etype,
         _as_float(data.get('value_num'), 0.0),
         str(data.get('value_text') or '')[:200], payload[:2000]))
    conn.commit()
    return {'ok': True, 'event_uid': event_uid}



# ------------------------- Session log (practice history) -------------------------
# Everything is stored in UTC as 'YYYY-MM-DD HH:MM:SS'; the browser sends and
# receives ISO strings, so both conversions live here.

SESSION_STATES = ('pending', 'timed', 'untimed', 'skipped', 'extra')


def _iso_to_db(value):
    """ISO 8601 from the browser (Z or offset) -> 'YYYY-MM-DD HH:MM:SS' UTC."""
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(str(value).strip().replace('Z', '+00:00'))
    except ValueError:
        return None
    if dt.tzinfo is not None:
        dt = dt.astimezone(timezone.utc).replace(tzinfo=None)
    return dt.strftime('%Y-%m-%d %H:%M:%S')


def _db_to_iso(value):
    """'YYYY-MM-DD HH:MM:SS' UTC -> ISO with Z for the browser."""
    return (str(value).replace(' ', 'T') + 'Z') if value else None


def _utc_now():
    return datetime.now(timezone.utc).replace(tzinfo=None).strftime('%Y-%m-%d %H:%M:%S')


def set_session_item_exercise(conn, sid, position, catalog_exercise_id):
    """Replaces the exercise of an item with no routine slot (free material or
    extra practice), while its attempt has not started.

    A routine item keeps the exercise of its slot (the slot endpoint moves it,
    changeSlotExercise in the app); an extra item has no slot, so the item itself
    is the only record. Like a slot pick, the catalog area only fills an item that
    has no area of its own.
    """
    row = conn.execute('SELECT status FROM routine_sessions WHERE id=?',
                       (sid,)).fetchone()
    if row is None:
        return None
    if row['status'] != 'open':
        return {'error': 'session_closed'}
    try:
        position = int(position)
    except (TypeError, ValueError):
        return {'error': 'not_found'}
    item = conn.execute(
        'SELECT exercise_id, area_id, started_at, played_seconds, elapsed_seconds'
        ' FROM routine_session_items WHERE session_id=? AND position=?',
        (sid, position)).fetchone()
    if item is None:
        return {'error': 'not_found'}
    if item['exercise_id'] is not None:
        return {'error': 'not_free'}
    if (item['started_at'] is not None or (item['played_seconds'] or 0) > 0
            or (item['elapsed_seconds'] or 0) > 0):
        return {'error': 'started'}
    cid = _as_id(catalog_exercise_id)
    if cid is None:
        return {'error': 'unknown_exercise'}
    cat = conn.execute('SELECT id, name, area_id FROM catalog_exercises WHERE id=?',
                       (cid,)).fetchone()
    if cat is None:
        return {'error': 'unknown_exercise'}
    name = cat['name'] or ''
    area_id = item['area_id'] or ''
    if not area_id and cat['area_id']:
        area_id = cat['area_id']
    labels = area_map(conn)
    conn.execute(
        'UPDATE routine_session_items SET name=?, catalog_exercise_id=?,'
        ' catalog_name=?, catalog_path_id=NULL, area_id=?, area_label=?'
        ' WHERE session_id=? AND position=?',
        (name, cid, name, area_id, labels.get(area_id, ''), sid, position))
    conn.commit()
    return {'ok': True, 'session_id': sid, 'position': position,
            'catalog_exercise_id': cid, 'name': name, 'area_id': area_id}


def delete_empty_session(conn, sid):
    """Discards an open session where nothing was practised (0 s, nothing started
    or marked): the row is deleted instead of finishing or abandoning it, because
    there is nothing to record. A session with any practice is history and is
    refused here; it finishes or is abandoned the normal way.
    """
    row = conn.execute('SELECT status FROM routine_sessions WHERE id=?',
                       (sid,)).fetchone()
    if row is None:
        return None
    if row['status'] != 'open':
        return {'error': 'session_closed'}
    used = conn.execute(
        'SELECT COUNT(*) n FROM routine_session_items'
        " WHERE session_id=? AND (state <> 'pending' OR started_at IS NOT NULL"
        ' OR played_seconds > 0 OR elapsed_seconds > 0)', (sid,)).fetchone()['n']
    if used:
        return {'error': 'has_practice'}
    conn.execute('DELETE FROM routine_session_items WHERE session_id=?', (sid,))
    conn.execute('DELETE FROM practice_events WHERE session_id=?', (sid,))
    conn.execute('DELETE FROM routine_sessions WHERE id=?', (sid,))
    conn.commit()
    return {'ok': True, 'deleted': sid}


def set_session_item_area(conn, sid, position, area_id):
    """Area a free-practice material or an extra-practice item counts in, for this
    session only.

    The catalog exercise is never touched: the user chose the area for the log,
    not to classify the exercise. A routine item keeps the area of its slot; an
    extra item has no slot (the routine is over), so it takes its own, the same
    way a free material does.
    """
    row = conn.execute('SELECT status, kind FROM routine_sessions WHERE id=?',
                       (sid,)).fetchone()
    if row is None:
        return None
    if row['status'] != 'open':
        return {'error': 'session_closed'}
    try:
        position = int(position)
    except (TypeError, ValueError):
        return {'error': 'not_found'}
    if (row['kind'] or 'routine') != 'free':
        item = conn.execute(
            'SELECT exercise_id FROM routine_session_items'
            ' WHERE session_id=? AND position=?', (sid, position)).fetchone()
        if item is None:
            return {'error': 'not_found'}
        # A routine item belongs to its slot: its area is not edited here.
        if item['exercise_id'] is not None:
            return {'error': 'not_free'}
    area = str(area_id or '').strip()
    labels = area_map(conn)
    if area and area not in labels:
        return {'error': 'unknown_area'}
    cur = conn.execute(
        'UPDATE routine_session_items SET area_id=?, area_label=?'
        ' WHERE session_id=? AND position=?',
        (area, labels.get(area, ''), sid, position))
    if cur.rowcount == 0:
        return {'error': 'not_found'}
    conn.commit()
    return {'ok': True, 'session_id': sid, 'position': position, 'area_id': area}


def _as_int(value, default=0, lo=None, hi=None):
    try:
        n = int(float(value))
    except (TypeError, ValueError):
        n = default
    if lo is not None and n < lo:
        n = lo
    if hi is not None and n > hi:
        n = hi
    return n


def _as_float(value, default=0.0, lo=None):
    try:
        n = float(value)
    except (TypeError, ValueError):
        n = default
    if lo is not None and n < lo:
        n = lo
    return n


def _as_id(value):
    if value in (None, '', 0, '0'):
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _clean_path_id(conn, value):
    pid = _as_id(value)
    return pid if pid is not None and path_exists(conn, pid) else None


def _json_or_empty(text):
    try:
        obj = json.loads(text or '')
    except (TypeError, ValueError):
        return {}
    return obj if isinstance(obj, dict) else {}


def _clean_tool_cfg(value):
    """Small JSON snapshot of the metronome/drum-machine settings."""
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except (TypeError, ValueError):
            return ''
    if not isinstance(value, dict):
        return ''
    clean = _clean_cfg(value)
    return json.dumps(clean, ensure_ascii=False, sort_keys=True) if clean else ''


# Columns written for every item, in one place so start, append and the
# offline-recovery insert cannot drift apart.
ITEM_COLUMNS = (
    'exercise_id', 'name', 'state', 'planned_seconds', 'played_seconds',
    'elapsed_seconds', 'started_at', 'finished_at', 'area_id', 'area_label',
    'catalog_exercise_id', 'catalog_name', 'catalog_path_id', 'songbook_song_id',
    'metro_bpm_start', 'metro_bpm_end', 'drums_bpm_start', 'drums_bpm_end',
    'bpm_target', 'tool_cfg', 'used_metronome', 'used_drums', 'used_audio',
    'used_youtube', 'used_fretboard', 'play_count', 'pause_count',
    'reset_count', 'repeat_count', 'completed_by',
)


def _clean_item_payload(conn, it):
    """Normalized values for every column of one session item."""
    state = it.get('state') or 'pending'
    if state not in SESSION_STATES:
        state = 'pending'
    completed = str(it.get('completed_by') or '').strip().lower()
    if completed not in ('timer', 'manual', 'skip'):
        completed = ''
    return {
        'exercise_id': _as_id(it.get('exercise_id')),
        'name': str(it.get('name') or '').strip()[:300],
        'state': state,
        'planned_seconds': _as_int(it.get('planned_seconds'), 0, 0),
        'played_seconds': _as_int(it.get('played_seconds'), 0, 0),
        'elapsed_seconds': _as_int(it.get('elapsed_seconds'), 0, 0),
        'started_at': _iso_to_db(it.get('started_at')),
        'finished_at': _iso_to_db(it.get('finished_at')),
        'area_id': str(it.get('area_id') or '').strip()[:80],
        'area_label': str(it.get('area_label') or '').strip()[:80],
        'catalog_exercise_id': _as_id(it.get('catalog_exercise_id')),
        'catalog_name': str(it.get('catalog_name') or '').strip()[:300],
        'catalog_path_id': _clean_path_id(conn, it.get('catalog_path_id')),
        'songbook_song_id': _as_id(it.get('songbook_song_id')),
        'metro_bpm_start': _as_int(it.get('metro_bpm_start'), 0, 0, 400),
        'metro_bpm_end': _as_int(it.get('metro_bpm_end'), 0, 0, 400),
        'drums_bpm_start': _as_int(it.get('drums_bpm_start'), 0, 0, 400),
        'drums_bpm_end': _as_int(it.get('drums_bpm_end'), 0, 0, 400),
        'bpm_target': _as_int(it.get('bpm_target'), 0, 0, 400),
        'tool_cfg': _clean_tool_cfg(it.get('tool_cfg')),
        'used_metronome': 1 if it.get('used_metronome') else 0,
        'used_drums': 1 if it.get('used_drums') else 0,
        'used_audio': 1 if it.get('used_audio') else 0,
        'used_youtube': 1 if it.get('used_youtube') else 0,
        'used_fretboard': 1 if it.get('used_fretboard') else 0,
        'play_count': _as_int(it.get('play_count'), 0, 0, 100000),
        'pause_count': _as_int(it.get('pause_count'), 0, 0, 100000),
        'reset_count': _as_int(it.get('reset_count'), 0, 0, 100000),
        'repeat_count': _as_int(it.get('repeat_count'), 0, 0, 100000),
        'completed_by': completed,
    }


def _insert_session_item(conn, sid, position, it):
    values = _clean_item_payload(conn, it)
    placeholders = ', '.join('?' for _ in ITEM_COLUMNS)
    conn.execute(
        'INSERT INTO routine_session_items(session_id, position, '
        + ', '.join(ITEM_COLUMNS) + ') VALUES(?, ?, ' + placeholders + ')',
        [sid, position] + [values[c] for c in ITEM_COLUMNS])


def _session_row(row):
    return {
        'id': row['id'],
        'routine_id': row['routine_id'],
        'routine_name': row['routine_name'] or '',
        'kind': row['kind'] if 'kind' in row.keys() else 'routine',
        'note': row['note'] if 'note' in row.keys() else '',
        'status': row['status'],
        'started_at': _db_to_iso(row['started_at']),
        'finished_at': _db_to_iso(row['finished_at']),
        'planned_seconds': row['planned_seconds'],
        'practiced_seconds': row['practiced_seconds'],
        'real_seconds': row['real_seconds'] if 'real_seconds' in row.keys() else 0,
        'wall_seconds': row['wall_seconds'] if 'wall_seconds' in row.keys() else 0,
        'n_total': row['n_total'],
        'n_timed': row['n_timed'],
        'n_untimed': row['n_untimed'],
        'n_skipped': row['n_skipped'],
        'n_done': row['n_done'] if 'n_done' in row.keys() else (row['n_timed'] + row['n_untimed']),
        'n_partial': row['n_partial'] if 'n_partial' in row.keys() else 0,
        'tz_offset_min': row['tz_offset_min'] if 'tz_offset_min' in row.keys() else 0,
        'resume_count': row['resume_count'] if 'resume_count' in row.keys() else 0,
        'abandon_reason': row['abandon_reason'] if 'abandon_reason' in row.keys() else '',
    }


def _session_items(conn, sid):
    rows = conn.execute(
        'SELECT position, exercise_id, name, state, planned_seconds, played_seconds,'
        ' elapsed_seconds, started_at, finished_at, area_id, area_label,'
        ' catalog_exercise_id, catalog_name, catalog_path_id, songbook_song_id,'
        ' metro_bpm_start,'
        ' metro_bpm_end, drums_bpm_start, drums_bpm_end, bpm_target, tool_cfg,'
        ' used_metronome, used_drums, used_audio, used_youtube, used_fretboard,'
        ' play_count, pause_count, reset_count, repeat_count, completed_by'
        ' FROM routine_session_items WHERE session_id=? ORDER BY position', (sid,)).fetchall()
    return [{
        'position': r['position'],
        'exercise_id': r['exercise_id'],
        'name': r['name'],
        'state': r['state'],
        'planned_seconds': r['planned_seconds'],
        'played_seconds': r['played_seconds'],
        'elapsed_seconds': r['elapsed_seconds'] if 'elapsed_seconds' in r.keys() else 0,
        'started_at': _db_to_iso(r['started_at']),
        'finished_at': _db_to_iso(r['finished_at']),
        'area_id': (r['area_id'] if 'area_id' in r.keys() else '') or '',
        'area_label': (r['area_label'] if 'area_label' in r.keys() else '') or '',
        'catalog_exercise_id': r['catalog_exercise_id']
                              if 'catalog_exercise_id' in r.keys() else None,
        'catalog_name': (r['catalog_name'] if 'catalog_name' in r.keys() else '') or '',
        'catalog_path_id': r['catalog_path_id']
                          if 'catalog_path_id' in r.keys() else None,
        'songbook_song_id': r['songbook_song_id']
                            if 'songbook_song_id' in r.keys() else None,
        'metro_bpm_start': r['metro_bpm_start'] if 'metro_bpm_start' in r.keys() else 0,
        'metro_bpm_end': r['metro_bpm_end'] if 'metro_bpm_end' in r.keys() else 0,
        'drums_bpm_start': r['drums_bpm_start'] if 'drums_bpm_start' in r.keys() else 0,
        'drums_bpm_end': r['drums_bpm_end'] if 'drums_bpm_end' in r.keys() else 0,
        'bpm_target': r['bpm_target'] if 'bpm_target' in r.keys() else 0,
        'tool_cfg': _json_or_empty(r['tool_cfg'] if 'tool_cfg' in r.keys() else ''),
        'used_metronome': r['used_metronome'] if 'used_metronome' in r.keys() else 0,
        'used_drums': r['used_drums'] if 'used_drums' in r.keys() else 0,
        'used_audio': r['used_audio'] if 'used_audio' in r.keys() else 0,
        'used_youtube': r['used_youtube'] if 'used_youtube' in r.keys() else 0,
        'used_fretboard': r['used_fretboard'] if 'used_fretboard' in r.keys() else 0,
        'play_count': r['play_count'] if 'play_count' in r.keys() else 0,
        'pause_count': r['pause_count'] if 'pause_count' in r.keys() else 0,
        'reset_count': r['reset_count'] if 'reset_count' in r.keys() else 0,
        'repeat_count': r['repeat_count'] if 'repeat_count' in r.keys() else 0,
        'completed_by': (r['completed_by'] if 'completed_by' in r.keys() else '') or '',
    } for r in rows]


def _session_full(conn, sid):
    # Reading one session also settles the ones left open for too long: a stale
    # pointer in the browser must not resume a routine started yesterday.
    sweep_open_sessions(conn)
    row = conn.execute('SELECT * FROM routine_sessions WHERE id=?', (sid,)).fetchone()
    if row is None:
        return None
    out = _session_row(row)
    out['items'] = _session_items(conn, sid)
    return out


def _apply_item(conn, sid, item):
    """Writes one item state; False when the position does not exist.

    The area/exercise snapshot is captured from the slot on the first "touched"
    write (Play, mark done, any time), kept afterwards, and dropped when the
    client resets the item to zero. See docs/SLOTS_AND_EXERCISES_PLAN.md 6.1.

    A free-practice material has no slot: its area and catalog link are what the
    user picked, so resetting discards the attempt but keeps them.

    The telemetry columns (tempo, tool flags, attempt counters) are written only
    when they arrive in the payload: an old client keeps working and never
    zeroes data written by a newer one. `finished_at` follows the same rule.
    """
    state = item.get('state') or 'pending'
    if state not in SESSION_STATES:
        return False
    position = int(item.get('position') or 0)
    played = max(0, int(item.get('played_seconds') or 0))
    elapsed = max(0, int(item.get('elapsed_seconds') or 0))
    started = _iso_to_db(item.get('started_at'))
    row = conn.execute(
        'SELECT i.exercise_id, i.area_id, i.area_label, i.catalog_exercise_id,'
        ' i.catalog_name, i.catalog_path_id, i.finished_at,'
        " COALESCE(s.kind, 'routine') AS kind, e.catalog_path_id AS slot_path_id"
        ' FROM routine_session_items i'
        ' JOIN routine_sessions s ON s.id = i.session_id'
        ' LEFT JOIN exercises e ON e.id = i.exercise_id'
        ' WHERE i.session_id=? AND i.position=?', (sid, position)).fetchone()
    if row is None:
        return False
    free = (row['kind'] or 'routine') == 'free'
    area_id = row['area_id'] or ''
    area_label = (row['area_label'] if 'area_label' in row.keys() else '') or ''
    cid = row['catalog_exercise_id']
    cname = row['catalog_name'] or ''
    path_id = row['catalog_path_id'] if 'catalog_path_id' in row.keys() else None
    touched = started is not None or state != 'pending' or played > 0 or elapsed > 0
    if not touched and not free:
        # Reset: the attempt is discarded, so is its snapshot.
        area_id, area_label, cid, cname, path_id = '', '', None, '', None
    elif not area_id and cid is None and not cname and row['exercise_id']:
        slot = conn.execute(
            'SELECT area_id, catalog_exercise_id, catalog_path_id'
            ' FROM exercises WHERE id=?', (row['exercise_id'],)).fetchone()
        if slot is not None:
            area_id = slot['area_id'] or ''
            cid = slot['catalog_exercise_id']
            if path_id is None:
                path_id = slot['catalog_path_id']
            if cid is not None:
                cat = conn.execute('SELECT name FROM catalog_exercises WHERE id=?',
                                   (cid,)).fetchone()
                cname = (cat['name'] if cat else '') or ''
    if 'area_label' in item:
        area_label = str(item.get('area_label') or '').strip()[:80]
    if not area_label and area_id:
        area_label = area_map(conn).get(area_id, '')
    if 'catalog_path_id' in item:
        path_id = _clean_path_id(conn, item.get('catalog_path_id'))
    # A missing key keeps the stored value (a clock sync does not touch it); an
    # explicit null still clears it, which is what Reset needs.
    finished = _iso_to_db(item.get('finished_at')) if 'finished_at' in item else row['finished_at']
    cur = conn.execute(
        'UPDATE routine_session_items SET state=?, played_seconds=?, elapsed_seconds=?,'
        ' started_at=?, finished_at=?, area_id=?, area_label=?, catalog_exercise_id=?,'
        ' catalog_name=?, catalog_path_id=? WHERE session_id=? AND position=?',
        (state, played, elapsed, started, finished,
         area_id, area_label, cid, cname, path_id, sid, position))
    optional_keys = (
        'metro_bpm_start', 'metro_bpm_end', 'drums_bpm_start', 'drums_bpm_end',
        'bpm_target', 'tool_cfg', 'used_metronome', 'used_drums', 'used_audio',
        'used_youtube', 'used_fretboard', 'play_count', 'pause_count',
        'reset_count', 'repeat_count', 'completed_by', 'songbook_song_id')
    present = [k for k in optional_keys if k in item]
    if present:
        clean = _clean_item_payload(conn, item)
        conn.execute(
            'UPDATE routine_session_items SET '
            + ', '.join(k + '=?' for k in present)
            + ' WHERE session_id=? AND position=?',
            [clean[k] for k in present] + [sid, position])
    return cur.rowcount > 0


def _session_totals(conn, sid, finished_at, wall_override=None):
    """Item counters plus the wall clock for a session that stopped at `finished_at`.

    `wall_override` (seconds) wins when the client knows the real wall time: a
    routine can be parked on the welcome screen and resumed later, so the span
    between start and finish is not the time spent on it any more.
    """
    c = conn.execute(
        # `extra` are the items practised after the routine: they add real time
        # (played/real below) but they are not routine exercises, so the item
        # counters ignore them.
        "SELECT COALESCE(SUM(state<>'extra'),0) n, COALESCE(SUM(state='timed'),0) t,"
        " COALESCE(SUM(state='untimed'),0) u,"
        " COALESCE(SUM(state='skipped'),0) s, COALESCE(SUM(played_seconds),0) played,"
        " COALESCE(SUM(elapsed_seconds),0) real,"
        " COALESCE(SUM(CASE WHEN state='skipped' AND elapsed_seconds>0 THEN 1 ELSE 0 END),0) part"
        " FROM routine_session_items WHERE session_id=?", (sid,)).fetchone()
    row = conn.execute('SELECT started_at FROM routine_sessions WHERE id=?', (sid,)).fetchone()
    wall = 0
    if wall_override is not None:
        wall = max(0, int(wall_override))
    elif row and row['started_at'] and finished_at:
        try:
            start = datetime.strptime(str(row['started_at']), '%Y-%m-%d %H:%M:%S')
            end = datetime.strptime(str(finished_at), '%Y-%m-%d %H:%M:%S')
            wall = max(0, int((end - start).total_seconds()))
        except ValueError:
            wall = 0
    return c, wall


def _last_activity(conn, sid, fallback):
    """Moment the session really stopped: end of the last exercise that was played."""
    best = str(fallback or '')
    for r in conn.execute(
            'SELECT started_at, elapsed_seconds FROM routine_session_items'
            ' WHERE session_id=? AND started_at IS NOT NULL', (sid,)).fetchall():
        try:
            when = (datetime.strptime(str(r['started_at']), '%Y-%m-%d %H:%M:%S')
                    + timedelta(seconds=max(0, int(r['elapsed_seconds'] or 0))))
        except ValueError:
            continue
        when = when.strftime('%Y-%m-%d %H:%M:%S')
        if when > best:
            best = when
    return best or _utc_now()


def _abandon_session(conn, sid, reason=''):
    """Closes a session that was left open. The wall clock stops at the last exercise."""
    row = conn.execute('SELECT started_at FROM routine_sessions WHERE id=?', (sid,)).fetchone()
    if row is None:
        return False
    if reason not in ('new_session', 'sweep'):
        reason = ''
    end = _last_activity(conn, sid, row['started_at'])
    c, wall = _session_totals(conn, sid, end)
    conn.execute(
        "UPDATE routine_sessions SET status='abandoned', finished_at=?, n_timed=?, n_untimed=?,"
        " n_skipped=?, n_done=?, n_partial=?, practiced_seconds=?, real_seconds=?,"
        " wall_seconds=?, abandon_reason=? WHERE id=?",
        (end, c['t'], c['u'], c['s'], c['t'] + c['u'], c['part'], c['played'], c['real'],
         wall, reason, sid))
    conn.commit()
    return True


def sweep_open_sessions(conn, hours=8):
    """Auto-abandons the sessions left open for more than `hours` (no scheduler needed)."""
    limit = (datetime.now(timezone.utc).replace(tzinfo=None)
             - timedelta(hours=max(1, int(hours)))).strftime('%Y-%m-%d %H:%M:%S')
    rows = conn.execute("SELECT id FROM routine_sessions WHERE status='open' AND started_at < ?",
                        (limit,)).fetchall()
    for r in rows:
        _abandon_session(conn, r['id'], 'sweep')
    return len(rows)


def _close_session(conn, sid, finished_at, wall_seconds=None):
    """Recomputes the counters from the items and marks the session finished."""
    c, wall = _session_totals(conn, sid, finished_at, wall_seconds)
    conn.execute(
        "UPDATE routine_sessions SET status='finished', finished_at=?, n_total=?, n_timed=?,"
        " n_untimed=?, n_skipped=?, n_done=?, n_partial=?, practiced_seconds=?,"
        " real_seconds=?, wall_seconds=?, abandon_reason='' WHERE id=?",
        (finished_at, c['n'], c['t'], c['u'], c['s'], c['t'] + c['u'], c['part'],
         c['played'], c['real'], wall, sid))
    conn.commit()


def start_session(conn, data):
    """Opens a session with a snapshot of the routine's exercises.

    `kind` is 'routine' or 'free'. A free practice session has no routine: the
    client sends the materials it is working on, without a plan, and a note with
    the intent of the session.
    """
    items = data.get('items') or []
    kind = 'free' if str(data.get('kind') or '').strip() == 'free' else 'routine'
    note = str(data.get('note') or '').strip()[:2000]
    started = _iso_to_db(data.get('started_at')) or _utc_now()
    # A new routine means the previous one is over: any open row gets closed here,
    # and rows older than 8 h are swept too (a session left open never finishes).
    for row in conn.execute("SELECT id FROM routine_sessions WHERE status='open'").fetchall():
        _abandon_session(conn, row['id'], 'new_session')
    planned = sum(max(0, int(i.get('planned_seconds') or 0)) for i in items)
    name = (data.get('routine_name') or '').strip()
    if kind == 'free' and not name:
        name = 'Free practice'
    tz_offset = _as_int(data.get('tz_offset_min'), 0, -840, 840)
    resume_count = _as_int(data.get('resume_count'), 0, 0)
    cur = conn.execute(
        "INSERT INTO routine_sessions (routine_id, routine_name, kind, note, status,"
        " started_at, planned_seconds, n_total, tz_offset_min, resume_count,"
        " abandon_reason) VALUES (?,?,?,?, 'open', ?, ?, ?, ?, ?, '')",
        (None if kind == 'free' else data.get('routine_id'), name, kind, note,
         started, planned, len(items), tz_offset, resume_count))
    sid = cur.lastrowid
    for pos, it in enumerate(items):
        # The area and the catalog exercise are snapshotted here: a free material
        # has no slot to read them from later.
        _insert_session_item(conn, sid, pos, it)
    conn.commit()
    return _session_full(conn, sid)


def append_session_item(conn, sid, data):
    """Adds one material to an open session (free practice: "+ Add material")."""
    row = conn.execute('SELECT status, kind FROM routine_sessions WHERE id=?',
                       (sid,)).fetchone()
    if row is None:
        return None
    if row['status'] != 'open':
        return {'error': 'session_closed'}
    pos = conn.execute(
        'SELECT COALESCE(MAX(position), -1) + 1 FROM routine_session_items'
        ' WHERE session_id=?', (sid,)).fetchone()[0]
    _insert_session_item(conn, sid, pos, data)
    conn.execute('UPDATE routine_sessions SET n_total=? WHERE id=?', (pos + 1, sid))
    conn.commit()
    return {'ok': True, 'session_id': sid, 'position': pos}



def upsert_session_item(conn, sid, data):
    """Crash protection: one exercise changes state while the session is open."""
    row = conn.execute('SELECT status FROM routine_sessions WHERE id=?', (sid,)).fetchone()
    if row is None:
        return None
    if row['status'] != 'open':
        return {'error': 'session_closed'}
    if not _apply_item(conn, sid, data):
        return {'error': 'unknown_position'}
    conn.commit()
    return {'ok': True, 'session_id': sid,
            'position': int(data.get('position') or 0),
            'state': data.get('state') or 'pending'}


def _insert_missing_item(conn, sid, item):
    """Creates the row of an item that never reached the session.

    A free material can be added while the session row is still being created
    (the app started offline and the start request is still queued): those items
    exist only in the client until the finish payload arrives.
    """
    name = (item.get('name') or '').strip()
    if not name:
        return False
    try:
        position = int(item.get('position'))
    except (TypeError, ValueError):
        return False
    if position < 0:
        return False
    _insert_session_item(conn, sid, position, item)
    conn.execute('UPDATE routine_sessions SET n_total ='
                 ' (SELECT COUNT(*) FROM routine_session_items WHERE session_id=?)'
                 ' WHERE id=?', (sid, sid))
    return True


def _apply_final_item(conn, sid, item):
    """Finish-time write: the stored totals are a floor.

    A client that reloads mid-session gets its in-memory clock back only from
    the rows; if it still arrives without them (another browser, wiped storage),
    it would report 0 or the planned time for exercises it played before. The
    row already knows better, so the biggest figure wins. An explicit Reset
    still works: it writes 0 through the normal item endpoint beforehand.
    """
    try:
        position = int(item.get('position') or 0)
    except (TypeError, ValueError):
        position = 0
    row = conn.execute(
        'SELECT elapsed_seconds, played_seconds, started_at'
        ' FROM routine_session_items WHERE session_id=? AND position=?',
        (sid, position)).fetchone()
    if row is not None:
        item = dict(item)
        item['elapsed_seconds'] = max(int(row['elapsed_seconds'] or 0),
                                      max(0, int(item.get('elapsed_seconds') or 0)))
        item['played_seconds'] = max(int(row['played_seconds'] or 0),
                                     max(0, int(item.get('played_seconds') or 0)))
        if not _iso_to_db(item.get('started_at')) and row['started_at']:
            item['started_at'] = row['started_at']
    return _apply_item(conn, sid, item)


def finish_session(conn, sid, data):
    """Closes the session. The items sent here win (they are the final states)."""
    row = conn.execute('SELECT status FROM routine_sessions WHERE id=?', (sid,)).fetchone()
    if row is None:
        return None
    if row['status'] == 'finished':
        return _session_full(conn, sid)          # idempotent
    for item in (data.get('items') or []):
        if not _apply_final_item(conn, sid, item) and _insert_missing_item(conn, sid, item):
            _apply_final_item(conn, sid, item)
    # The note of a free session can still arrive with the last write.
    if 'note' in data:
        conn.execute('UPDATE routine_sessions SET note=? WHERE id=?',
                     (str(data.get('note') or '').strip()[:2000], sid))
    # Times the browser recovered an open session after a reload.
    if 'resume_count' in data:
        conn.execute('UPDATE routine_sessions SET resume_count=? WHERE id=?',
                     (_as_int(data.get('resume_count'), 0, 0), sid))
    # The client tracks the wall time of the routine (it can be parked on the
    # welcome screen), so its figure wins over the start -> finish span.
    wall = data.get('wall_seconds')
    try:
        wall = max(0, int(float(wall))) if wall is not None else None
    except (TypeError, ValueError):
        wall = None
    _close_session(conn, sid, _iso_to_db(data.get('finished_at')) or _utc_now(), wall)
    return _session_full(conn, sid)


def list_sessions(conn, date_from=None, date_to=None, limit=50, offset=0, kind=None):
    sweep_open_sessions(conn)
    where = ' WHERE 1=1'
    args = []
    if date_from:
        where += ' AND started_at >= ?'
        args.append(_iso_to_db(date_from) or date_from)
    if date_to:
        where += ' AND started_at <= ?'
        args.append(_iso_to_db(date_to) or date_to)
    if kind in ('routine', 'free'):
        where += ' AND kind = ?'
        args.append(kind)
    total = conn.execute('SELECT COUNT(*) n FROM routine_sessions' + where, args).fetchone()['n']
    limit = max(1, min(500, int(limit)))
    offset = max(0, int(offset))
    rows = conn.execute('SELECT * FROM routine_sessions' + where +
                        ' ORDER BY started_at DESC, id DESC LIMIT ? OFFSET ?',
                        args + [limit, offset]).fetchall()
    sessions = [_session_row(r) for r in rows]
    # Per-session make-up for the log: real time per area (the session mix bar)
    # and the extra practice, which is real time but not one of the routine's
    # items, so the item counters never see it.
    if sessions:
        ids = [s['id'] for s in sessions]
        marks = ','.join('?' * len(ids))
        by_id = {s['id']: s for s in sessions}
        for s in sessions:
            s['areas'] = []
            s['n_extra'] = 0
            s['extra_seconds'] = 0
        for r in conn.execute(
                "SELECT session_id, COALESCE(area_id, '') AS area_id,"
                ' COALESCE(SUM(elapsed_seconds), 0) AS seconds'
                ' FROM routine_session_items'
                ' WHERE session_id IN (' + marks + ') AND elapsed_seconds > 0'
                " GROUP BY session_id, COALESCE(area_id, '')"
                ' ORDER BY seconds DESC', ids).fetchall():
            by_id[r['session_id']]['areas'].append(
                {'area_id': r['area_id'], 'seconds': r['seconds']})
        for r in conn.execute(
                'SELECT session_id, COUNT(*) AS n,'
                ' COALESCE(SUM(elapsed_seconds), 0) AS seconds'
                ' FROM routine_session_items WHERE session_id IN (' + marks + ')'
                " AND state = 'extra' GROUP BY session_id", ids).fetchall():
            by_id[r['session_id']]['n_extra'] = r['n']
            by_id[r['session_id']]['extra_seconds'] = r['seconds']
    return {'sessions': sessions, 'total': total,
            'limit': limit, 'offset': offset}

def session_stats(conn, days=30, area_id=None, routine_id=None):
    """Aggregates for the History panel (one request, computed in SQL).

    `area_id` and `routine_id` only filter the derived pivot blocks (by_area,
    by_exercise, by_slot, by_routine); the KPIs keep describing the whole
    window.
    """
    sweep_open_sessions(conn)
    days = max(1, min(365, int(days)))
    since = (datetime.now(timezone.utc).replace(tzinfo=None)
             - timedelta(days=days)).strftime('%Y-%m-%d %H:%M:%S')
    t = conn.execute(
        "SELECT COUNT(*) n, COALESCE(SUM(real_seconds),0) real,"
        " COALESCE(SUM(wall_seconds),0) wall, COALESCE(SUM(planned_seconds),0) planned"
        " FROM routine_sessions WHERE started_at >= ?", (since,)).fetchone()
    daily = [{'date': r['d'], 'sessions': r['n'], 'seconds': r['sec']} for r in conn.execute(
        "SELECT date(started_at, 'localtime') d, COUNT(*) n, COALESCE(SUM(practiced_seconds),0) sec"
        " FROM routine_sessions WHERE status='finished' AND started_at >= ?"
        " GROUP BY d ORDER BY d", (since,)).fetchall()]
    # One row per calendar day with any session, whatever its status, counting
    # the real practice time: the activity calendar must light the same days
    # as the "days practised" figure below (real_seconds > 0).
    activity = [{'date': r['d'], 'sessions': r['n'], 'seconds': r['sec']} for r in conn.execute(
        "SELECT date(started_at, 'localtime') d, COUNT(*) n, COALESCE(SUM(real_seconds),0) sec"
        " FROM routine_sessions WHERE started_at >= ?"
        " GROUP BY d ORDER BY d", (since,)).fetchall()]
    # Days with real practice vs natural days of the window (never more days
    # than the log actually covers, so a 1 year range on a new log is honest).
    days_practised = conn.execute(
        "SELECT COUNT(DISTINCT date(started_at, 'localtime')) n FROM routine_sessions"
        " WHERE started_at >= ? AND real_seconds > 0", (since,)).fetchone()['n']
    first = conn.execute('SELECT MIN(started_at) f FROM routine_sessions').fetchone()['f']
    days_total = days
    if first:
        try:
            span = (datetime.now(timezone.utc).replace(tzinfo=None).date()
                    - datetime.strptime(str(first)[:10], '%Y-%m-%d').date()).days + 1
            days_total = max(1, min(days, span))
        except ValueError:
            pass
    heatmap = [{'weekday': r['w'], 'hour': r['h'], 'sessions': r['n']} for r in conn.execute(
        "SELECT CAST(strftime('%w', started_at, 'localtime') AS INTEGER) w,"
        " CAST(strftime('%H', started_at, 'localtime') AS INTEGER) h, COUNT(*) n"
        " FROM routine_sessions WHERE status='finished' AND started_at >= ?"
        " GROUP BY w, h ORDER BY w, h", (since,)).fetchall()]
    # Slot rankings group by slot id, not by the stored name: the live name comes
    # from the exercises table, so renaming a slot does not split one line in two
    # (same rule as by_slot). A deleted slot falls back to its snapshot name and
    # keeps each item separate (no exercise id to join on).
    # Rankings. Both use the real clock (elapsed_seconds) so the slot and the
    # exercise versions mean the same thing and agree with the Breakdown.
    top_time = [{'exercise_id': r['eid'], 'name': r['name'], 'seconds': r['sec']}
                for r in conn.execute(
        "SELECT COALESCE(i.exercise_id, -i.id) AS eid,"
        " COALESCE(MAX(e.name), MAX(i.name)) AS name,"
        " COALESCE(SUM(i.elapsed_seconds),0) sec"
        " FROM routine_session_items i"
        " JOIN routine_sessions r ON r.id = i.session_id"
        " LEFT JOIN exercises e ON e.id = i.exercise_id"
        " WHERE r.started_at >= ? AND COALESCE(e.name, i.name, '') <> ''"
        " GROUP BY COALESCE(i.exercise_id, -i.id)"
        " ORDER BY sec DESC LIMIT 5", (since,)).fetchall()]
    top_time_exercise = [{'catalog_exercise_id': r['cid'], 'name': r['name'] or '',
                          'seconds': r['sec']} for r in conn.execute(
        "SELECT i.catalog_exercise_id cid,"
        " COALESCE(c.name, MAX(i.catalog_name), '') name,"
        " COALESCE(SUM(i.elapsed_seconds),0) sec"
        " FROM routine_session_items i"
        " JOIN routine_sessions r ON r.id = i.session_id"
        " LEFT JOIN catalog_exercises c ON c.id = i.catalog_exercise_id"
        " WHERE r.started_at >= ? AND i.catalog_exercise_id IS NOT NULL"
        " GROUP BY i.catalog_exercise_id ORDER BY sec DESC LIMIT 5",
        (since,)).fetchall()]
    # ---- Derived pivot: same window, split by area / exercise / slot --------
    # Only items with real clock time count, so a skipped slot adds neither
    # seconds nor a session to its area.
    filters, fargs = [], []
    if area_id is not None and str(area_id) != '':
        filters.append('AND i.area_id = ?')
        # The UI sends "_unassigned" for the pre-catalog group (empty area).
        fargs.append('' if str(area_id) == '_unassigned' else str(area_id))
    if routine_id:
        filters.append('AND s.routine_id = ?')
        fargs.append(int(routine_id))
    extra = ' '.join(filters)
    area_rows = conn.execute(
        'SELECT i.area_id AS area_id, COALESCE(SUM(i.elapsed_seconds), 0) AS seconds,'
        ' COUNT(DISTINCT i.session_id) AS sessions'
        ' FROM routine_session_items i JOIN routine_sessions s ON s.id = i.session_id'
        ' WHERE s.started_at >= ? AND i.elapsed_seconds > 0 ' + extra +
        ' GROUP BY i.area_id ORDER BY seconds DESC', [since] + fargs).fetchall()
    total_area = sum(r['seconds'] or 0 for r in area_rows)
    by_area, unassigned = [], None
    for r in area_rows:
        item = {'area_id': r['area_id'] or '',
                'seconds': r['seconds'] or 0,
                'sessions': r['sessions'] or 0,
                'share': round((r['seconds'] or 0) / total_area, 3) if total_area else 0}
        if item['area_id']:
            by_area.append(item)
        else:
            unassigned = item
    seen = {a['area_id'] for a in by_area}
    for a in areas(conn):
        if a['id'] not in seen:
            by_area.append({'area_id': a['id'], 'seconds': 0, 'sessions': 0, 'share': 0})
    if unassigned:
        by_area.append(unassigned)          # "Unassigned" always sorts last
    by_exercise = [{'catalog_exercise_id': r['cid'], 'name': r['name'] or '',
                    'seconds': r['seconds'] or 0, 'sessions': r['sessions'] or 0,
                    'last_practiced_on': r['last_on'] or ''}
                   for r in conn.execute(
                       'SELECT i.catalog_exercise_id AS cid,'
                       " COALESCE(c.name, MAX(i.catalog_name), '') AS name,"
                       ' COALESCE(SUM(i.elapsed_seconds), 0) AS seconds,'
                       ' COUNT(DISTINCT i.session_id) AS sessions,'
                       " MAX(date(s.started_at, 'localtime')) AS last_on"
                       ' FROM routine_session_items i'
                       ' JOIN routine_sessions s ON s.id = i.session_id'
                       ' LEFT JOIN catalog_exercises c ON c.id = i.catalog_exercise_id'
                       ' WHERE s.started_at >= ? AND i.catalog_exercise_id IS NOT NULL'
                       ' AND i.elapsed_seconds > 0 ' + extra +
                       ' GROUP BY i.catalog_exercise_id ORDER BY seconds DESC',
                       [since] + fargs).fetchall()]
    by_slot = [{'exercise_id': r['exercise_id'], 'name': r['name'] or '',
                'area_id': r['area_id'] or '', 'seconds': r['seconds'] or 0,
                'sessions': r['sessions'] or 0}
               for r in conn.execute(
                   'SELECT i.exercise_id AS exercise_id,'
                   ' COALESCE(MAX(e.name), MAX(i.name)) AS name,'
                   " COALESCE(MAX(e.area_id), '') AS area_id,"
                   ' COALESCE(SUM(i.elapsed_seconds), 0) AS seconds,'
                   ' COUNT(DISTINCT i.session_id) AS sessions'
                   ' FROM routine_session_items i'
                   ' JOIN routine_sessions s ON s.id = i.session_id'
                   ' LEFT JOIN exercises e ON e.id = i.exercise_id'
                   ' WHERE s.started_at >= ? AND i.elapsed_seconds > 0 ' + extra +
                   ' GROUP BY i.exercise_id ORDER BY seconds DESC',
                   [since] + fargs).fetchall()]
    # ---- Derived pivot: sessions per routine (free practice as one bucket) --
    # Same rule as the other pivots: only sessions with real clock time count.
    # The routine filter narrows it to that routine; the area filter keeps the
    # sessions that have clock time in that area.
    rfilter, rargs = [], []
    if area_id is not None and str(area_id) != '':
        rfilter.append('AND EXISTS (SELECT 1 FROM routine_session_items i'
                       ' WHERE i.session_id = s.id AND i.elapsed_seconds > 0'
                       ' AND i.area_id = ?)')
        rargs.append('' if str(area_id) == '_unassigned' else str(area_id))
    if routine_id:
        rfilter.append('AND s.routine_id = ?')
        rargs.append(int(routine_id))
    rtextra = ' '.join(rfilter)
    routine_rows = conn.execute(
        'SELECT s.routine_id AS rid,'
        " CASE WHEN s.kind = 'free' THEN 'free' ELSE 'routine' END AS kind,"
        " COALESCE(MAX(rt.name), MAX(s.routine_name), '') AS name,"
        ' COUNT(*) AS sessions, COALESCE(SUM(s.real_seconds), 0) AS seconds,'
        " MAX(date(s.started_at, 'localtime')) AS last_on"
        ' FROM routine_sessions s'
        ' LEFT JOIN routines rt ON rt.id = s.routine_id'
        ' WHERE s.started_at >= ? AND s.real_seconds > 0 ' + rtextra +
        " GROUP BY CASE WHEN s.kind = 'free' THEN 'free'"
        " ELSE 'r' || COALESCE(s.routine_id, -1) END"
        ' ORDER BY sessions DESC, seconds DESC', [since] + rargs).fetchall()
    total_routine = sum(r['seconds'] or 0 for r in routine_rows)
    by_routine = []
    for r in routine_rows:
        name = r['name'] or ''
        if r['kind'] == 'free' and not name:
            name = 'Free practice'
        by_routine.append({
            'routine_id': r['rid'], 'kind': r['kind'], 'name': name,
            'sessions': r['sessions'] or 0, 'seconds': r['seconds'] or 0,
            'share': round((r['seconds'] or 0) / total_routine, 3)
            if total_routine else 0,
            'last_practiced_on': r['last_on'] or ''})
    return {
        'totals': {
            'sessions': t['n'], 'real_seconds': t['real'],
            'wall_seconds': t['wall'], 'planned_seconds': t['planned'],
            'days_practised': days_practised, 'days_total': days_total,
        },
        'daily': daily,
        'activity': activity,
        'heatmap': heatmap,
        'top_time': top_time,
        'top_time_exercise': top_time_exercise,
        'by_area': by_area,
        'by_exercise': by_exercise,
        'by_slot': by_slot,
        'by_routine': by_routine,
    }


# Sandbox seed material: a small catalog plus a name-prefix guess for areas, so
# the new views have something to show. Never used against the real database.
CATALOG_SEED = [
    ('Major scale, 3 notes per string', 'Seven positions, two octaves, alternate picking'),
    ('Minor pentatonic boxes', 'Five shapes, then connect them across the neck'),
    ('Spider exercise', '1-2-3-4 permutation up and down every string'),
    ('Chord transitions', 'Switch between two shapes on the click, no gaps'),
    ('Functional harmony', 'ii-V-I in all keys, arpeggios over each chord'),
    ('16th note groove', 'Single chord, accent on the backbeat'),
    ('Blues scale phrasing', 'Call and response over a twelve bar loop'),
    ('Interval recognition', 'Sing back the interval before naming it'),
]
AREA_BY_PREFIX = [
    ('theory', 'knowledge'), ('knowledge', 'knowledge'), ('functional', 'knowledge'),
    ('technique', 'technique'), ('spider', 'technique'), ('warm', 'technique'),
    ('repertoire', 'repertoire'), ('rhythm', 'rhythm'), ('groove', 'rhythm'),
    ('improv', 'improvisation'), ('blues', 'improvisation'),
    ('ear', 'ear_training'), ('interval', 'ear_training'),
]


def _seed_catalog(conn, rnd):
    """Sandbox only: fill the catalog and point the seeded slots at it."""
    if conn.execute('SELECT COUNT(*) FROM catalog_exercises').fetchone()[0] == 0:
        for name, desc in CATALOG_SEED:
            conn.execute('INSERT INTO catalog_exercises(name, description) VALUES(?, ?)',
                         (name, desc))
    catalog = conn.execute('SELECT id FROM catalog_exercises ORDER BY id').fetchall()
    if not catalog:
        return
    for slot in conn.execute('SELECT id, name, area_id, catalog_exercise_id FROM exercises'
                             ).fetchall():
        area = slot['area_id'] or ''
        if not area:
            low = (slot['name'] or '').lower()
            for prefix, aid in AREA_BY_PREFIX:
                if prefix in low:
                    area = aid
                    break
            if area:
                conn.execute('UPDATE exercises SET area_id=? WHERE id=?', (area, slot['id']))
        if area and slot['catalog_exercise_id'] is None:
            pick = catalog[rnd.randrange(len(catalog))]
            conn.execute('UPDATE exercises SET catalog_exercise_id=? WHERE id=?',
                         (pick['id'], slot['id']))
    conn.commit()


def seed_sessions(conn, days=60, sessions=40):
    """Fake but plausible history for the sandbox DB (never the real one)."""
    rnd = random.Random(7)
    routines = conn.execute('SELECT id, name FROM routines ORDER BY id').fetchall()
    if not routines:
        return {'error': 'no_routines'}
    _seed_catalog(conn, rnd)
    cat_names = {r['id']: r['name'] for r in
                 conn.execute('SELECT id, name FROM catalog_exercises').fetchall()}
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    created = 0
    for _ in range(max(1, min(500, int(sessions)))):
        routine = rnd.choice(routines)
        exs = conn.execute('SELECT id, name, duration_seconds, area_id, catalog_exercise_id'
                           ' FROM exercises WHERE routine_id=?'
                           ' ORDER BY position, id', (routine['id'],)).fetchall()
        if not exs:
            continue
        day = now - timedelta(days=rnd.randint(0, max(1, int(days))))
        started = day.replace(hour=rnd.randint(8, 21),
                              minute=rnd.choice([0, 10, 15, 30, 45]), second=0, microsecond=0)
        states, played_total, real_total, n_timed = [], 0, 0, 0
        for e in exs:
            dur = int(e['duration_seconds'] or 0)
            roll = rnd.random()
            if roll < 0.62:
                state, played = 'timed', dur
                elapsed = dur + rnd.randint(0, 90)          # a bit of extra after 00:00
            elif roll < 0.80:
                state, played = 'untimed', int(dur * rnd.choice([0.1, 0.2, 0.35]))
                elapsed = dur                               # declared: the plan counts
            elif roll < 0.95:
                state, played = 'skipped', 0
                elapsed = int(dur * rnd.choice([0, 0, 0.15, 0.3, 0.45]))
            else:
                state, played, elapsed = 'pending', 0, 0
            played_total += played
            real_total += elapsed
            if state == 'timed':
                n_timed += 1
            states.append((e, state, played, elapsed))
        abandoned = rnd.random() < 0.12
        wall = real_total + rnd.randint(120, 900)            # pauses / browsing
        finished = started + timedelta(seconds=wall)         # even when left open, it stopped there
        cur = conn.execute(
            'INSERT INTO routine_sessions (routine_id, routine_name, status, started_at, finished_at,'
            ' planned_seconds, practiced_seconds, real_seconds, wall_seconds) VALUES (?,?,?,?,?,?,?,?,?)',
            (routine['id'], routine['name'], 'abandoned' if abandoned else 'finished',
             started.strftime('%Y-%m-%d %H:%M:%S'),
             finished.strftime('%Y-%m-%d %H:%M:%S'),
             sum(int(e['duration_seconds'] or 0) for e in exs), played_total,
             real_total, wall))
        sid = cur.lastrowid
        for pos, (e, state, played, elapsed) in enumerate(states):
            touched = state != 'pending'
            cid = e['catalog_exercise_id'] if touched else None
            conn.execute(
                'INSERT INTO routine_session_items (session_id, position, exercise_id, name, state,'
                ' planned_seconds, played_seconds, elapsed_seconds, area_id,'
                ' catalog_exercise_id, catalog_name) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
                (sid, pos, e['id'], e['name'], state, int(e['duration_seconds'] or 0), played,
                 elapsed, (e['area_id'] or '') if touched else '', cid,
                 cat_names.get(cid, '') if cid else ''))
        conn.execute(
            'UPDATE routine_sessions SET n_total=?, n_timed=?, n_untimed=?, n_skipped=?,'
            ' n_done=?, n_partial=? WHERE id=?',
            (len(states), n_timed,
             sum(1 for _e, s, _p, _el in states if s == 'untimed'),
             sum(1 for _e, s, _p, _el in states if s == 'skipped'),
             n_timed + sum(1 for _e, s, _p, _el in states if s == 'untimed'),
             sum(1 for _e, s, _p, el in states if s == 'skipped' and el > 0), sid))
        created += 1
    conn.commit()
    return {'sessions': created, 'days': days}


def active_session(conn, hours=8):
    """The session still open from the last few hours.

    Used by the app to recover a routine in progress after the browser storage
    was cleared, instead of leaving the row open until it is auto-abandoned.
    """
    limit = (datetime.now(timezone.utc).replace(tzinfo=None)
             - timedelta(hours=max(1, int(hours)))).strftime('%Y-%m-%d %H:%M:%S')
    sweep_open_sessions(conn, hours)
    row = conn.execute(
        "SELECT id FROM routine_sessions WHERE status='open' AND started_at >= ?"
        " ORDER BY started_at DESC LIMIT 1", (limit,)).fetchone()
    return _session_full(conn, row['id']) if row else None


def get_settings_prefix(conn, prefix):
    """All settings whose key starts with `prefix` (the app's prefs mirror)."""
    out = {}
    for r in conn.execute('SELECT key, value FROM settings WHERE key LIKE ?',
                          (str(prefix) + '%',)).fetchall():
        out[r['key']] = r['value']
    return out


# ------------------------- Songbook (songs, media, sections, logs) --------
#
# A song is its own unit of work: metadata, media (with one primary backing),
# timed sections, a chord chart, tool settings and one practice log per day.
# Nothing here is shared with `songs`/`song_folders`, which index local files.
# See docs/implemented-SONGBOOK_PLAN.md.

SONGBOOK_STATUSES = ('preview', 'learning', 'polishing', 'performance_ready')
SONGBOOK_CHART_MODES = ('lyrics', 'chords', 'free')
SONGBOOK_MEDIA_KINDS = ('audio', 'youtube', 'external', 'file', 'video')
SONGBOOK_MEDIA_ROLES = ('backing', 'reference', 'chart', 'other')
SONGBOOK_SECTION_KINDS = ('intro', 'verse', 'pre_chorus', 'chorus', 'solo',
                          'bridge', 'outro', 'custom')
# Section colours. No purple or magenta: the Songbook accent is #ba68c8, so the
# sections have to stand out against it. No orange either: the app accent is
# #ff8040 (chorus used to be exactly that). Checked with CIEDE2000: the chromatic
# kinds are all >= 21 apart from each other, the only closer pair is the two
# neutrals (outro/custom, 16), and every colour is >= 19.7 away from both accents.
SONGBOOK_SECTION_COLORS = {
    'intro': '#4fc3f7', 'verse': '#7bd88f', 'pre_chorus': '#ffd54f',
    'chorus': '#d32f2f', 'solo': '#c6ff00', 'bridge': '#26a69a',
    'outro': '#9a9a9a', 'custom': '#607d8b',
}
SONGBOOK_MAX_MEDIA = 100
SONGBOOK_MAX_SECTIONS = 100
SONGBOOK_MAX_LOG_SECTIONS = 50
SONGBOOK_MAX_SECONDS = 86400          # a section longer than a day is a typo
SONGBOOK_MAX_BPM = 400                # the metronome itself still caps at 240
SONGBOOK_MAX_CHART = 50000
SONGBOOK_DEFAULT_TEXT = 'Untitled'    # a section without a name is still a block
SONGBOOK_WHOLE_SONG = 'Whole song'    # log item 0: the song played end to end

# Columns of a song, in the order `create_songbook_song` writes them.
SONGBOOK_SONG_COLUMNS = (
    'title', 'artist', 'duration_seconds', 'status', 'hidden', 'bpm', 'bpm_exact',
    'bpm_alt', 'key_concert', 'key_shapes', 'capo', 'tuning',
    'time_signature', 'difficulty', 'notes', 'chart_mode', 'chart_text',
    'chords_text', 'free_text',
    'metronome_cfg_json', 'drums_cfg_json', 'metadata_source', 'metadata_confidence',
)

_SB_HEX_RE = re.compile(r'^#[0-9a-fA-F]{6}$')
_SB_DATE_RE = re.compile(r'^\d{4}-\d{2}-\d{2}$')


def _json_dict(text):
    """JSON object stored in a TEXT column -> dict (never raises)."""
    if not text:
        return {}
    try:
        value = json.loads(text)
    except (TypeError, ValueError):
        return {}
    return value if isinstance(value, dict) else {}


def _json_list(text):
    """JSON array stored in a TEXT column -> list (never raises)."""
    if not text:
        return []
    try:
        value = json.loads(text)
    except (TypeError, ValueError):
        return []
    return value if isinstance(value, list) else []


def _sb_bounded_int(value, low, high):
    """(value, ok): an integer inside the range; (0, False) when invalid."""
    try:
        number = int(round(float(value)))
    except (TypeError, ValueError):
        return 0, False
    if number < low or number > high:
        return 0, False
    return number, True


def _sb_optional_int(value, low, high):
    """(value, ok): a nullable integer inside the range."""
    if value is None or value == '':
        return None, True
    number, ok = _sb_bounded_int(value, low, high)
    return (number, True) if ok else (None, False)


def _sb_optional_float(value, low, high):
    """(value, ok): a nullable float inside the range."""
    if value is None or value == '':
        return None, True
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None, False
    if number < low or number > high:
        return None, False
    return number, True


def _sb_seconds(value):
    """(seconds, ok) for a nullable section boundary."""
    if value is None or value == '':
        return None, True
    try:
        number = round(float(value), 3)
    except (TypeError, ValueError):
        return None, False
    if number < 0 or number > SONGBOOK_MAX_SECONDS:
        return None, False
    return number, True


def _sb_widget_cfg(value):
    """Widget settings of the song, stored like a resource `cfg`."""
    if isinstance(value, str):
        value = _json_dict(value) or None
    return _cfg_text(value)


def _sb_song_fields(data):
    """Validated `songbook_songs` columns from a write payload -> (fields, error).

    Only the keys present in the payload come back, so a partial update never
    touches the rest.
    """
    if not isinstance(data, dict):
        return None, 'invalid_payload'
    out = {}

    if 'title' in data:
        title = str(data.get('title') or '').strip()
        if not title or len(title) > 200:
            return None, 'invalid_title'
        out['title'] = title
    for key, limit in (('artist', 200), ('tuning', 40), ('key_concert', 12),
                       ('key_shapes', 12), ('time_signature', 12),
                       ('metadata_source', 40)):
        if key in data:
            value = str(data.get(key) or '').strip()
            if len(value) > limit:
                return None, 'invalid_' + key
            out[key] = value
    if 'notes' in data:
        notes = str(data.get('notes') or '')
        if len(notes) > 5000:
            return None, 'invalid_notes'
        out['notes'] = notes
    for key, error in (('chart_text', 'invalid_chart_text'),
                       ('chords_text', 'invalid_chords_text'),
                       ('free_text', 'invalid_free_text')):
        if key in data:
            text = str(data.get(key) or '')
            if len(text) > SONGBOOK_MAX_CHART:
                return None, error
            out[key] = text
    for key, low, high in (('duration_seconds', 0, SONGBOOK_MAX_SECONDS),
                           ('bpm', 0, SONGBOOK_MAX_BPM),
                           ('capo', 0, 12), ('difficulty', 0, 5)):
        if key in data:
            number, ok = _sb_bounded_int(data.get(key), low, high)
            if not ok:
                return None, 'invalid_' + key
            out[key] = number
    for key, low, high, nullable in (('bpm_alt', 1, SONGBOOK_MAX_BPM, True),
                                     ('bpm_exact', 0, SONGBOOK_MAX_BPM, True)):
        if key in data:
            parser = _sb_optional_int if key == 'bpm_alt' else _sb_optional_float
            number, ok = parser(data.get(key), low, high)
            if not ok:
                return None, 'invalid_' + key
            out[key] = number
    if 'metadata_confidence' in data:
        number, ok = _sb_optional_float(data.get('metadata_confidence'), 0, 1)
        if not ok:
            return None, 'invalid_metadata_confidence'
        out['metadata_confidence'] = number
    if 'status' in data:
        status = str(data.get('status') or '').strip()
        if status not in SONGBOOK_STATUSES:
            return None, 'invalid_status'
        out['status'] = status
    if 'hidden' in data:
        out['hidden'] = 1 if data.get('hidden') else 0
    if 'chart_mode' in data:
        chart_mode = str(data.get('chart_mode') or '').strip()
        if chart_mode not in SONGBOOK_CHART_MODES:
            return None, 'invalid_chart_mode'
        out['chart_mode'] = chart_mode
    for key, column in (('metronome_cfg', 'metronome_cfg_json'),
                        ('drums_cfg', 'drums_cfg_json')):
        if key in data:
            out[column] = _sb_widget_cfg(data.get(key))
    return out, None


def _sb_media_items(data):
    """Validated media list of a write payload -> (items, error).

    One backing may be primary. When the payload leaves them all unmarked, the
    first backing with a URL takes over: deleting the primary promotes the next
    one instead of leaving the song without a backing.
    """
    if 'media' not in data:
        return None, None
    raw = data.get('media')
    if raw is None:
        raw = []
    if not isinstance(raw, list) or len(raw) > SONGBOOK_MAX_MEDIA:
        return None, 'invalid_media'
    items = []
    for it in raw:
        if not isinstance(it, dict):
            return None, 'invalid_media'
        kind = str(it.get('kind') or 'audio').strip().lower()
        if kind not in SONGBOOK_MEDIA_KINDS:
            return None, 'invalid_media_kind'
        role = str(it.get('role') or 'backing').strip().lower()
        if role not in SONGBOOK_MEDIA_ROLES:
            return None, 'invalid_media_role'
        url = str(it.get('url') or '').strip()
        if len(url) > 2000:
            return None, 'invalid_media_url'
        label = str(it.get('label') or '').strip()[:200]
        duration, ok = _sb_bounded_int(it.get('duration_seconds') or 0, 0,
                                       SONGBOOK_MAX_SECONDS)
        if not ok:
            return None, 'invalid_media_duration'
        # Where the music starts in this file: a backing track with a count-in is a
        # few seconds behind the original, and the sections are laid on the song.
        try:
            offset = float(it.get('offset_seconds') or 0)
        except (TypeError, ValueError):
            return None, 'invalid_media_offset'
        if not (0 <= offset <= SONGBOOK_MAX_SECONDS):
            return None, 'invalid_media_offset'
        offset = round(offset, 2)
        primary = 1 if it.get('is_primary') else 0
        if primary and role != 'backing':
            return None, 'invalid_primary_role'
        if primary and not url:
            return None, 'primary_requires_url'
        items.append({'kind': kind, 'role': role, 'url': url, 'label': label,
                      'duration_seconds': duration, 'offset_seconds': offset,
                      'is_primary': primary,
                      'meta_json': _sb_widget_cfg(it.get('meta'))})
    backings = [i for i in items if i['role'] == 'backing']
    if sum(1 for i in backings if i['is_primary']) > 1:
        return None, 'multiple_primary'
    if backings and not any(i['is_primary'] for i in backings):
        for item in backings:
            if item['url']:
                item['is_primary'] = 1
                break
    return items, None


def _sb_section_items(data):
    """Validated section list of a write payload -> (items, error).

    Overlaps are allowed on purpose: two sections may share time, so the only
    range rule is that `end` is after `start` when both exist.
    """
    if 'sections' not in data:
        return None, None
    raw = data.get('sections')
    if raw is None:
        raw = []
    if not isinstance(raw, list) or len(raw) > SONGBOOK_MAX_SECTIONS:
        return None, 'invalid_sections'
    items = []
    for it in raw:
        if not isinstance(it, dict):
            return None, 'invalid_sections'
        kind = str(it.get('kind') or 'custom').strip().lower()
        if kind not in SONGBOOK_SECTION_KINDS:
            return None, 'invalid_section_kind'
        name = str(it.get('name') or '').strip()[:200] or SONGBOOK_DEFAULT_TEXT
        start, ok = _sb_seconds(it.get('start_seconds'))
        if not ok:
            return None, 'invalid_section_start'
        end, ok = _sb_seconds(it.get('end_seconds'))
        if not ok:
            return None, 'invalid_section_end'
        if start is not None and end is not None and end <= start:
            return None, 'invalid_section_range'
        color = str(it.get('color') or '').strip()
        if color and not _SB_HEX_RE.match(color):
            return None, 'invalid_section_color'
        chart = str(it.get('chart_text') or '')
        if len(chart) > SONGBOOK_MAX_CHART:
            return None, 'invalid_section_chart'
        chords = str(it.get('chords_text') or '')
        if len(chords) > SONGBOOK_MAX_CHART:
            return None, 'invalid_section_chords'
        notes = str(it.get('notes') or '')
        if len(notes) > 5000:
            return None, 'invalid_section_notes'
        # The id is the identity the app and the logs lean on (folded blocks, last
        # visited section, log rows), so a save keeps it: `_sb_sync_sections`
        # updates that row instead of recreating the whole list.
        section_id = None
        if it.get('id') not in (None, ''):
            section_id, ok = _sb_bounded_int(it.get('id'), 1, 2 ** 31 - 1)
            if not ok:
                return None, 'invalid_section_id'
        items.append({'id': section_id, 'name': name, 'kind': kind,
                      'start_seconds': start, 'end_seconds': end, 'color': color,
                      'chart_text': chart, 'chords_text': chords,
                      'notes': notes})
    return items, None


def _sb_song_dict(row):
    """One `songbook_songs` row as the API object (no collections)."""
    return {
        'id': row['id'],
        'title': row['title'] or '',
        'artist': row['artist'] or '',
        'duration_seconds': row['duration_seconds'] or 0,
        'status': row['status'] or 'preview',
        'hidden': bool(row['hidden']),
        'bpm': row['bpm'] or 0,
        'bpm_exact': row['bpm_exact'],
        'bpm_alt': row['bpm_alt'],
        'key_concert': row['key_concert'] or '',
        'key_shapes': row['key_shapes'] or '',
        'capo': row['capo'] or 0,
        'tuning': row['tuning'] or '',
        'time_signature': row['time_signature'] or '',
        'difficulty': row['difficulty'] or 0,
        'notes': row['notes'] or '',
        'chart_mode': row['chart_mode'] or 'lyrics',
        'chart_text': row['chart_text'] or '',
        'chords_text': row['chords_text'] or '',
        'free_text': row['free_text'] or '',
        'metronome_cfg': _json_dict(row['metronome_cfg_json']),
        'drums_cfg': _json_dict(row['drums_cfg_json']),
        'metadata_source': row['metadata_source'] or '',
        'metadata_confidence': row['metadata_confidence'],
        'created_at': row['created_at'],
        'updated_at': row['updated_at'],
    }


def _sb_media_dict(row):
    return {
        'id': row['id'], 'song_id': row['song_id'],
        'kind': row['kind'] or 'audio', 'role': row['role'] or 'backing',
        'url': row['url'] or '', 'label': row['label'] or '',
        'duration_seconds': row['duration_seconds'] or 0,
        'offset_seconds': float(row['offset_seconds'] or 0),
        'is_primary': bool(row['is_primary']),
        'position': row['position'] or 0,
        'meta': _json_dict(row['meta_json']),
    }


def _sb_section_dict(row):
    kind = row['kind'] or 'custom'
    return {
        'id': row['id'], 'song_id': row['song_id'],
        'name': row['name'] or '', 'kind': kind,
        'position': row['position'] or 0,
        'start_seconds': row['start_seconds'],
        'end_seconds': row['end_seconds'],
        'color': row['color'] or '',
        'color_default': SONGBOOK_SECTION_COLORS.get(
            kind, SONGBOOK_SECTION_COLORS['custom']),
        'chart_text': row['chart_text'] or '',
        'chords_text': row['chords_text'] or '',
        'notes': row['notes'] or '',
    }


def _sb_log_dict(row):
    """One practice log; `sections` keeps the names of the day they were saved."""
    snapshots = []
    for it in _json_list(row['sections_json']):
        if not isinstance(it, dict):
            continue
        sid, ok = _sb_bounded_int(it.get('id'), 0, 2 ** 31)
        snapshots.append({'id': sid if ok else 0,
                          'name': str(it.get('name') or '')[:200]})
    return {
        'id': row['id'], 'song_id': row['song_id'],
        'practiced_on': row['practiced_on'],
        'feel_score': row['feel_score'] or 0,
        'sections': snapshots,
        'notes': row['notes'] or '',
        'session_id': row['session_id'],
        'created_at': row['created_at'],
        'updated_at': row['updated_at'],
    }


def songbook_song_exists(conn, sid):
    return conn.execute('SELECT 1 FROM songbook_songs WHERE id=?',
                        (sid,)).fetchone() is not None


def _sb_primary_media_map(conn):
    """{song_id: {id, kind, label}} with the primary backing (first as fallback)."""
    out = {}
    for r in conn.execute(
            "SELECT id, song_id, kind, label FROM songbook_media"
            " WHERE role = 'backing'"
            ' ORDER BY song_id, is_primary DESC, position, id').fetchall():
        out.setdefault(r['song_id'], {'id': r['id'], 'kind': r['kind'] or '',
                                      'label': r['label'] or ''})
    return out


def _sb_backings_count_map(conn):
    out = {}
    for r in conn.execute(
            "SELECT song_id, COUNT(*) n FROM songbook_media WHERE role = 'backing'"
            ' GROUP BY song_id').fetchall():
        out[r['song_id']] = r['n']
    return out


# Practice data of a song comes from two places and they are kept apart on purpose:
# the logs are manual (how many times it was logged) and the routine items are
# automatic (when it was practised and how long). Both subqueries expect the song
# table aliased as `s`.
_SB_PRACTICE_SQL = (
    ' (SELECT MAX(d) FROM ('
    '   SELECT MAX(l.practiced_on) AS d FROM songbook_practice_logs l'
    '    WHERE l.song_id = s.id'
    '   UNION ALL'
    "   SELECT MAX(date(i.started_at, 'localtime')) AS d FROM routine_session_items i"
    '    WHERE i.songbook_song_id = s.id)) AS last_practiced_on,'
    ' (SELECT COALESCE(SUM(i.played_seconds), 0) FROM routine_session_items i'
    '   WHERE i.songbook_song_id = s.id) AS practised_seconds'
)


def list_songbook_songs(conn, include_hidden=False, status='', q=''):
    """Cards of the songbook: logs and routine practice, kept apart."""
    query = (q or '').strip()
    like = '%' + query + '%'
    if status not in SONGBOOK_STATUSES:
        status = ''
    rows = conn.execute(
        'SELECT s.*,'
        ' (SELECT COUNT(*) FROM songbook_practice_logs l WHERE l.song_id = s.id)'
        '   AS practice_count,'
        + _SB_PRACTICE_SQL +
        ' FROM songbook_songs s'
        ' WHERE (? = 1 OR s.hidden = 0)'
        "   AND (? = '' OR s.status = ?)"
        "   AND (? = '' OR s.title LIKE ? OR s.artist LIKE ?)"
        ' ORDER BY s.hidden, s.title COLLATE NOCASE, s.id',
        (1 if include_hidden else 0, status, status, query, like, like)).fetchall()
    primaries = _sb_primary_media_map(conn)
    backings = _sb_backings_count_map(conn)
    return [_sb_card_dict(row, primaries.get(row['id']), backings.get(row['id'], 0))
            for row in rows]


def _sb_card_dict(row, primary, backings_count):
    """One song as the listing/card shape (also the response summary)."""
    return {
        'id': row['id'],
        'title': row['title'] or '',
        'artist': row['artist'] or '',
        'duration_seconds': row['duration_seconds'] or 0,
        'status': row['status'] or 'preview',
        'hidden': bool(row['hidden']),
        'bpm': row['bpm'] or 0,
        'key_concert': row['key_concert'] or '',
        'key_shapes': row['key_shapes'] or '',
        'capo': row['capo'] or 0,
        'tuning': row['tuning'] or '',
        'primary_media': primary,
        'backings_count': backings_count,
        'last_practiced_on': row['last_practiced_on'],
        'practice_count': row['practice_count'] or 0,
        'practised_seconds': (row['practised_seconds']
                              if 'practised_seconds' in row.keys() else 0) or 0,
    }


def _sb_card(conn, sid):
    """The listing row of one song (summaries of the log endpoints)."""
    row = conn.execute(
        'SELECT s.*, (SELECT COUNT(*) FROM songbook_practice_logs l'
        '   WHERE l.song_id = s.id) AS practice_count,'
        + _SB_PRACTICE_SQL +
        ' FROM songbook_songs s WHERE s.id=?', (sid,)).fetchone()
    if row is None:
        return None
    return _sb_card_dict(row, _sb_primary_media_map(conn).get(sid),
                         _sb_backings_count_map(conn).get(sid, 0))


def _sb_last_practiced(conn, sid):
    """The later of the last manual log and the last routine practice of a song."""
    row = conn.execute(
        'SELECT MAX(d) AS d FROM ('
        ' SELECT MAX(practiced_on) AS d FROM songbook_practice_logs WHERE song_id=?'
        ' UNION ALL'
        " SELECT MAX(date(started_at, 'localtime')) AS d FROM routine_session_items"
        '  WHERE songbook_song_id=?)', (sid, sid)).fetchone()
    return (row['d'] if row is not None else None) or None


def songbook_song_logs(conn, sid, limit=50):
    """Logs of one song, newest first."""
    lim = max(1, min(200, int(limit or 50)))
    rows = conn.execute(
        'SELECT * FROM songbook_practice_logs WHERE song_id=?'
        ' ORDER BY practiced_on DESC, id DESC LIMIT ?', (sid, lim)).fetchall()
    return [_sb_log_dict(r) for r in rows]


def songbook_song_usage(conn, sid):
    """Catalog exercises whose resources point at this song (delete warning)."""
    out = []
    rows = conn.execute(
        "SELECT c.id AS cid, c.name AS name, r.url, r.cfg FROM resources r"
        ' JOIN catalog_exercise_resources l ON l.resource_id = r.id'
        ' JOIN catalog_exercises c ON c.id = l.catalog_exercise_id'
        " WHERE r.kind = 'song' ORDER BY c.name COLLATE NOCASE, c.id").fetchall()
    seen = set()
    for r in rows:
        song_id, _media_id = _song_resource_ids(
            {'kind': 'song', 'url': r['url'], 'cfg': _json_dict(r['cfg'])})
        if song_id != sid or r['cid'] in seen:
            continue
        seen.add(r['cid'])
        out.append({'catalog_exercise_id': r['cid'], 'name': r['name'] or ''})
    return out


def songbook_song_detail(conn, sid):
    """Full song: metadata, media, sections, logs and the exercises using it."""
    row = conn.execute('SELECT * FROM songbook_songs WHERE id=?', (sid,)).fetchone()
    if row is None:
        return None
    song = _sb_song_dict(row)
    song['practice_count'] = conn.execute(
        'SELECT COUNT(*) c FROM songbook_practice_logs WHERE song_id=?',
        (sid,)).fetchone()['c']
    # The later of the two: a practice in a routine counts even before it is logged.
    song['last_practiced_on'] = _sb_last_practiced(conn, sid)
    # Up to the maximum the log list allows: the clients page it ten at a time.
    logs = songbook_song_logs(conn, sid, 200)
    media = [_sb_media_dict(r) for r in conn.execute(
        'SELECT * FROM songbook_media WHERE song_id=?'
        ' ORDER BY position, id', (sid,)).fetchall()]
    sections = [_sb_section_dict(r) for r in conn.execute(
        'SELECT * FROM songbook_sections WHERE song_id=?'
        ' ORDER BY position, id', (sid,)).fetchall()]
    return {
        'song': song,
        'media': media,
        'sections': sections,
        'latest_log': logs[0] if logs else None,
        'logs': logs,
        'used_in': songbook_song_usage(conn, sid),
    }


def _sb_replace_media(conn, sid, items):
    conn.execute('DELETE FROM songbook_media WHERE song_id=?', (sid,))
    for pos, it in enumerate(items or []):
        try:
            offset = float(it.get('offset_seconds') or 0)
        except (TypeError, ValueError):
            offset = 0.0
        # A track cannot start before the file: the offset is how much later the
        # music starts, so it only has a meaning from 0 up.
        offset = min(3600.0, max(0.0, round(offset, 2)))
        conn.execute(
            'INSERT INTO songbook_media(song_id, kind, role, url, label,'
            ' duration_seconds, offset_seconds, is_primary, position, meta_json)'
            ' VALUES(?,?,?,?,?,?,?,?,?,?)',
            (sid, it['kind'], it['role'], media_store(it.get('url') or ''), it['label'],
             it['duration_seconds'], offset, it['is_primary'], pos, it['meta_json']))


def _sb_sync_sections(conn, sid, items):
    """Upserts the section list, keeping the ids that already exist.

    Ids are what the app and the logs lean on (folded chart blocks, the last
    visited section, the sections a practice log points at), so a save updates the
    rows it still has and only deletes the ones missing from the payload: the
    selection does not jump back to the first section after saving, and nothing
    that pointed at a section is orphaned by an edit.
    """
    live = {r[0] for r in conn.execute(
        'SELECT id FROM songbook_sections WHERE song_id=?', (sid,)).fetchall()}
    keep = set()
    for pos, it in enumerate(items or []):
        target = it.get('id')
        if target in live and target not in keep:
            conn.execute(
                'UPDATE songbook_sections SET name=?, kind=?, position=?,'
                ' start_seconds=?, end_seconds=?, color=?, chart_text=?,'
                ' chords_text=?, notes=? WHERE id=? AND song_id=?',
                (it['name'], it['kind'], pos, it['start_seconds'], it['end_seconds'],
                 it['color'], it['chart_text'], it['chords_text'], it['notes'],
                 target, sid))
            keep.add(target)
            continue
        # New row, or an id that does not belong to this song: insert it.
        conn.execute(
            'INSERT INTO songbook_sections(song_id, name, kind, position,'
            ' start_seconds, end_seconds, color, chart_text, chords_text, notes)'
            ' VALUES(?,?,?,?,?,?,?,?,?,?)',
            (sid, it['name'], it['kind'], pos, it['start_seconds'],
             it['end_seconds'], it['color'], it['chart_text'],
             it['chords_text'], it['notes']))
    for dead in live - keep:
        conn.execute('DELETE FROM songbook_sections WHERE id=?', (dead,))


def create_songbook_song(conn, data):
    """New song (title required) plus its media and sections in one transaction."""
    fields, err = _sb_song_fields(data)
    if err:
        return {'error': err}
    if not fields.get('title'):
        return {'error': 'invalid_title'}
    media, err = _sb_media_items(data)
    if err:
        return {'error': err}
    sections, err = _sb_section_items(data)
    if err:
        return {'error': err}
    cols = [c for c in SONGBOOK_SONG_COLUMNS if c in fields]
    sid = conn.execute(
        'INSERT INTO songbook_songs(%s) VALUES(%s)'
        % (', '.join(cols), ', '.join('?' * len(cols))),
        [fields[c] for c in cols]).lastrowid
    _sb_replace_media(conn, sid, media)
    _sb_sync_sections(conn, sid, sections)
    conn.commit()
    return songbook_song_detail(conn, sid)


def update_songbook_song(conn, sid, data):
    """Partial update: `media`/`sections` are replaced only when present."""
    if not songbook_song_exists(conn, sid):
        return None
    fields, err = _sb_song_fields(data)
    if err:
        return {'error': err}
    media, err = _sb_media_items(data)
    if err:
        return {'error': err}
    sections, err = _sb_section_items(data)
    if err:
        return {'error': err}
    cols = [c for c in SONGBOOK_SONG_COLUMNS if c in fields]
    sets = ['%s=?' % c for c in cols]
    sets.append("updated_at=datetime('now')")
    conn.execute('UPDATE songbook_songs SET %s WHERE id=?' % ', '.join(sets),
                 [fields[c] for c in cols] + [sid])
    if media is not None:
        _sb_replace_media(conn, sid, media)
    if sections is not None:
        _sb_sync_sections(conn, sid, sections)
    conn.commit()
    return songbook_song_detail(conn, sid)


def set_songbook_song_visibility(conn, sid, hidden):
    """Hide/unhide a song. Reversible: nothing is deleted."""
    if not songbook_song_exists(conn, sid):
        return None
    hidden = 1 if hidden else 0
    conn.execute("UPDATE songbook_songs SET hidden=?, updated_at=datetime('now')"
                 ' WHERE id=?', (hidden, sid))
    conn.commit()
    return {'id': sid, 'hidden': bool(hidden)}


def delete_songbook_song(conn, sid):
    """Delete a song: media, sections and logs go with it (ON DELETE CASCADE).

    Resources of catalog exercises that pointed at it are kept on purpose: the
    exercise has to show the reference as unavailable instead of losing it
    silently.
    """
    if not songbook_song_exists(conn, sid):
        return None
    used_in = songbook_song_usage(conn, sid)
    conn.execute('DELETE FROM songbook_songs WHERE id=?', (sid,))
    conn.commit()
    return {'deleted': sid, 'used_in': used_in}


def _sb_log_sections(conn, sid, value):
    """(snapshots, error) for the `sections` of a log: ids or {id, name}."""
    if value is None:
        return [], None
    if not isinstance(value, list) or len(value) > SONGBOOK_MAX_LOG_SECTIONS:
        return None, 'invalid_log_sections'
    names = {r['id']: (r['name'] or '') for r in conn.execute(
        'SELECT id, name FROM songbook_sections WHERE song_id=?', (sid,)).fetchall()}
    out = []
    for it in value:
        raw = it.get('id') if isinstance(it, dict) else it
        section_id, ok = _sb_bounded_int(raw, 0, 2 ** 31)
        if not ok:
            return None, 'invalid_log_sections'
        if section_id == 0:
            # 0 is the whole song (it has no live row): the name is fixed here so
            # a log can say "Whole song" next to the sections that were worked.
            out.append({'id': 0, 'name': SONGBOOK_WHOLE_SONG})
            continue
        name = str(it.get('name') or '') if isinstance(it, dict) else ''
        out.append({'id': section_id,
                    'name': (name or names.get(section_id, ''))[:200]})
    return out, None


def upsert_songbook_song_log(conn, sid, data):
    """One log per day: saving the same date edits that row instead of adding."""
    if not songbook_song_exists(conn, sid):
        return None
    if not isinstance(data, dict):
        return {'error': 'invalid_payload'}
    practiced_on = str(data.get('practiced_on') or '').strip()[:10]
    if not _SB_DATE_RE.match(practiced_on):
        return {'error': 'invalid_practiced_on'}
    try:
        datetime.strptime(practiced_on, '%Y-%m-%d')
    except ValueError:
        return {'error': 'invalid_practiced_on'}
    feel, ok = _sb_bounded_int(data.get('feel_score') or 0, 0, 5)
    if not ok:
        return {'error': 'invalid_feel_score'}
    sections, err = _sb_log_sections(conn, sid, data.get('sections'))
    if err:
        return {'error': err}
    notes = str(data.get('notes') or '')
    if len(notes) > 5000:
        return {'error': 'invalid_notes'}
    session_id, ok = _sb_optional_int(data.get('session_id'), 1, 2 ** 31)
    if not ok:
        return {'error': 'invalid_session_id'}
    conn.execute(
        'INSERT INTO songbook_practice_logs(song_id, practiced_on,'
        ' feel_score, sections_json, notes, session_id)'
        ' VALUES(?,?,?,?,?,?)'
        ' ON CONFLICT(song_id, practiced_on) DO UPDATE SET'
        ' feel_score=excluded.feel_score,'
        ' sections_json=excluded.sections_json, notes=excluded.notes,'
        " session_id=excluded.session_id, updated_at=datetime('now')",
        (sid, practiced_on, feel,
         json.dumps(sections, ensure_ascii=False) if sections else '',
         notes, session_id))
    conn.commit()
    logs = songbook_song_logs(conn, sid)
    row = conn.execute(
        'SELECT * FROM songbook_practice_logs WHERE song_id=? AND practiced_on=?',
        (sid, practiced_on)).fetchone()
    return {'log': _sb_log_dict(row),
            'latest_log': logs[0] if logs else None,
            'logs': logs,
            'song': _sb_card(conn, sid)}


def delete_songbook_song_log(conn, sid, log_id):
    """Delete one practice log of a song; the id has to belong to that song."""
    row = conn.execute(
        'SELECT id FROM songbook_practice_logs WHERE id=? AND song_id=?',
        (log_id, sid)).fetchone()
    if not row:
        return None
    conn.execute('DELETE FROM songbook_practice_logs WHERE id=?', (log_id,))
    conn.commit()
    logs = songbook_song_logs(conn, sid)
    return {'deleted': log_id, 'logs': logs,
            'latest_log': logs[0] if logs else None}


# ------------------------- Song resources of catalog exercises ------------
#
# A song is offered as one resource per mode (`cfg.mode` = study | backing):
# kind 'song', url 'songbook:<id>' and cfg {song_id, mode, media_id?}.
# `media_id` is omitted when the current primary is meant, so two exercises
# pointing at the same song and mode share one `resources` row.

def _song_resource_ids(res):
    """(song_id, media_id) of a `song` resource -> (None, None) when not one."""
    if not isinstance(res, dict) or (res.get('kind') or '').strip() != 'song':
        return None, None
    cfg = res.get('cfg')
    cfg = _json_dict(cfg) if isinstance(cfg, str) else (cfg if isinstance(cfg, dict) else {})
    raw_sid = cfg.get('song_id')
    if raw_sid is None:
        url = (res.get('url') or '').strip()
        if url.startswith('songbook:'):
            raw_sid = url[len('songbook:'):]
    sid, ok = _sb_bounded_int(raw_sid, 1, 2 ** 31)
    if not ok:
        return None, None
    mid, _ok = _sb_optional_int(cfg.get('media_id'), 1, 2 ** 31)
    return sid, mid


def _song_resource_pairs(conn, cid):
    """{(song_id, media_id)} already saved on a catalog exercise."""
    pairs = set()
    for r in conn.execute(
            'SELECT r.url, r.cfg FROM catalog_exercise_resources l'
            ' JOIN resources r ON r.id = l.resource_id'
            " WHERE l.catalog_exercise_id=? AND r.kind='song'", (cid,)).fetchall():
        sid, mid = _song_resource_ids(
            {'kind': 'song', 'url': r['url'], 'cfg': _json_dict(r['cfg'])})
        if sid is not None:
            pairs.add((sid, mid))
    return pairs


def validate_song_resources(conn, cid, resources):
    """Error code for a song resource that points nowhere (None when fine).

    Resources already saved on the exercise are exempt: hiding a song (or
    deleting one of its media) must never make an existing exercise impossible
    to save again; the reference is kept and shown as unavailable instead.
    """
    saved = _song_resource_pairs(conn, cid) if cid is not None else set()
    for res in _clean_resources(resources):
        sid, mid = _song_resource_ids(res)
        if sid is None:
            continue
        existing = any(pair[0] == sid for pair in saved)
        row = conn.execute('SELECT hidden FROM songbook_songs WHERE id=?',
                           (sid,)).fetchone()
        if row is None:
            return 'song_not_found'
        if row['hidden'] and not existing:
            return 'song_hidden'
        if mid is not None and not existing:
            owned = conn.execute(
                'SELECT 1 FROM songbook_media WHERE id=? AND song_id=?',
                (mid, sid)).fetchone()
            if owned is None:
                return 'invalid_song_media'
    return None


def _canonical_song_resources(conn, resources):
    """Song resources get a stable identity: `songbook:<id>` plus a clean `cfg`."""
    out = []
    for res in resources:
        sid, mid = _song_resource_ids(res)
        if sid is None:
            out.append(res)
            continue
        row = conn.execute('SELECT title, artist FROM songbook_songs WHERE id=?',
                           (sid,)).fetchone()
        label = (res.get('label') or '').strip()
        if not label and row is not None:
            label = (row['title'] or '').strip() or SONGBOOK_DEFAULT_TEXT
            if (row['artist'] or '').strip():
                label += ' \u2014 ' + row['artist'].strip()
        src = res.get('cfg') if isinstance(res.get('cfg'), dict) else {}
        mode = str(src.get('mode') or '').strip()
        cfg = {'song_id': sid, 'mode': 'backing' if mode == 'backing' else 'study'}
        if mid is not None:
            cfg['media_id'] = mid
        # The per-resource switches are not part of the song identity: keep them
        # (load with the exercise, play when the exercise plays).
        if isinstance(src.get('load'), bool):
            cfg['load'] = src['load']
        if isinstance(src.get('play'), bool):
            cfg['play'] = src['play']
        out.append({'kind': 'song', 'url': 'songbook:%d' % sid,
                    'bpm': 0, 'label': label, 'cfg': _clean_cfg(cfg)})
    return out
