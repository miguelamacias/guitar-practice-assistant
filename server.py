"""Guitar Practice Hub - servidor local (solo libreria estandar).

Capa HTTP: sirve estaticos desde la carpeta padre y expone la API REST/SQLite.
La capa de datos (esquema, seed y CRUD) vive en db.py.

Uso:  python server.py [puerto]
"""
import os, sys, re, functools, mimetypes, subprocess, threading, json, unicodedata, webbrowser
import base64, hashlib, shutil, traceback
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, unquote, parse_qs, urlencode, quote
from urllib.request import Request, urlopen
from urllib.error import HTTPError
from datetime import datetime, timedelta

from db import (
    ROOT, DEFAULT_PORT, db_connect, init_db, _is_media_allowed,
    api_state, api_routines, _routine_full, create_routine, update_routine,
    delete_routine, activate_routine, duplicate_routine,
    create_exercise, update_exercise, delete_exercise, reorder_exercises,
    WIDGETS, api_sections, create_section, update_section, delete_section,
    api_section_groups, create_section_group, update_section_group,
    delete_section_group, reorder_section_groups,
    reorder_sections, create_section_item, update_item, delete_item,
    reorder_items, refresh_item_folder, move_item, get_setting, set_setting,
    add_fretboard_stat, get_fretboard_stats,
    add_cell_attempt, get_cell_stats,
    add_media_play, get_media_stats, add_practice_event,
    get_song_cache, set_song_cache,
    table_counts, clear_tables,
    start_session, upsert_session_item, append_session_item, finish_session, list_sessions,
    set_session_item_area, set_session_item_exercise, delete_empty_session,
    session_stats, _session_full, seed_sessions, active_session,
    export_csv, export_all_json, get_settings_prefix,
    list_backups, backup_name_ok, backup_file_path, restore_backup, snapshot_now,
    create_manual_backup, delete_backup,
    AREAS_KEY, areas, clean_areas, areas_in_use,
    list_catalog, catalog_detail,
    create_catalog_exercise, update_catalog_exercise, delete_catalog_exercise,
    list_paths, get_path, create_path, update_path, delete_path, set_path_steps,
    list_guitars, get_guitar, create_guitar, update_guitar, delete_guitar,
    add_string_change, update_string_change, delete_string_change,
    list_string_changes, list_string_models,
    list_songbook_songs, songbook_song_detail, songbook_song_exists,
    create_songbook_song, update_songbook_song, delete_songbook_song,
    set_songbook_song_visibility, songbook_song_logs,
    upsert_songbook_song_log, delete_songbook_song_log,
    list_reminders, create_reminder, update_reminder, delete_reminder,
)
import db as dbmod
import lastfm
import listenbrainz
import scrobbling
import winflash

HERE = os.path.dirname(os.path.abspath(__file__))
MAIN_DB = os.path.join(HERE, 'practice.db')
SANDBOX_DB = os.path.join(HERE, 'practice_sandbox.db')
LASTFM_WORKER = None
LB_WORKER = None


def _wake_scrobblers(result):
    """Wake the workers of the services that got a new queued row."""
    queued = result.get('queued') if isinstance(result, dict) else None
    if not isinstance(queued, dict):
        return
    if queued.get('lastfm') and LASTFM_WORKER:
        LASTFM_WORKER.wake()
    if queued.get('listenbrainz') and LB_WORKER:
        LB_WORKER.wake()
ID3_BACKUP_DIR = os.path.join(HERE, 'backups', 'id3')
# ID3 edits are reversible for the same day only: a corrupt file is noticed
# immediately, so old full-MP3 copies are deleted at the next daily sweep.
ID3_BACKUP_RE = re.compile(r'-(\d{8}-\d{6}-\d{6})\.bak$', re.I)
# Extensions `/api/open` may hand to the OS. Opening a file runs whatever the system
# associates with it, so anything executable or scripted stays out of the list: a
# stray local page could otherwise ask the server to launch anything it liked.
OPEN_EXTS = ('.pdf', '.gp', '.gpx', '.gp3', '.gp4', '.gp5', '.musicxml', '.mxl',
             '.txt', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.xlsx',
             # Video: a codec the browser cannot play falls back to the system app.
             '.mp4', '.m4v', '.webm', '.mov', '.mkv', '.avi', '.ogv', '.wmv',
             '.mpg', '.mpeg')


def _sandbox_mode():
    """True when the server is NOT using the real practice.db."""
    try:
        return os.path.abspath(dbmod.DB_PATH) != os.path.abspath(MAIN_DB)
    except Exception:  # noqa: BLE001
        return False


def _prune_id3_backups():
    """Delete ID3 backups from previous calendar days.

    Full-MP3 copies are only a same-day safety net. The timestamp is read from
    the file name because `copy2` preserves the original MP3 mtime. Unknown
    files in the folder are never touched, and sandbox runs skip the sweep.
    """
    if _sandbox_mode() or not os.path.isdir(ID3_BACKUP_DIR):
        return 0
    cutoff = datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)
    removed = 0
    try:
        names = os.listdir(ID3_BACKUP_DIR)
    except OSError:
        return 0
    for name in names:
        match = ID3_BACKUP_RE.search(name)
        if not match:
            continue
        try:
            stamp = datetime.strptime(match.group(1), '%Y%m%d-%H%M%S-%f')
        except ValueError:
            continue
        if stamp >= cutoff:
            continue
        try:
            os.remove(os.path.join(ID3_BACKUP_DIR, name))
            removed += 1
        except OSError:
            pass
    return removed


def _start_id3_backup_cleaner():
    """Run the daily ID3 cleanup even if the server stays open overnight."""
    def loop():
        while True:
            now = datetime.now()
            next_midnight = (now + timedelta(days=1)).replace(
                hour=0, minute=0, second=0, microsecond=0)
            wait_seconds = max(60.0, (next_midnight - now).total_seconds())
            threading.Event().wait(wait_seconds)
            try:
                _prune_id3_backups()
            except Exception:  # noqa: BLE001
                pass

    threading.Thread(target=loop, name='id3-backup-cleaner',
                     daemon=True).start()

# ------------------------- Song Info (FreqBlog) helpers -------------------------

FREQBLOG_BASE = 'https://api.freqblog.com'
API_KEY_SETTING = 'freqblog_api_key'


def _freqblog_get(path, params, api_key, timeout=30):
    """GET a la API de FreqBlog. Devuelve (status, headers, body|None).

    status 0 = error de red / timeout. No usa CORS: es server-to-server.
    """
    url = FREQBLOG_BASE + path
    if params:
        url += '?' + urlencode(params)
    req = Request(url, headers={'X-Api-Key': api_key, 'Accept': 'application/json'})
    try:
        with urlopen(req, timeout=timeout) as r:
            raw = r.read().decode('utf-8') or 'null'
            try:
                return r.status, dict(r.headers or {}), json.loads(raw)
            except Exception:  # noqa: BLE001
                return r.status, dict(r.headers or {}), None
    except HTTPError as e:
        body = None
        try:
            body = json.loads((e.read().decode('utf-8') or 'null'))
        except Exception:  # noqa: BLE001
            pass
        return e.code, dict(getattr(e, 'headers', {}) or {}), body
    except Exception as e:  # noqa: BLE001
        return 0, {}, {'error': 'network', 'detail': str(e)}


def _norm_query(s):
    """Clave de cache estable: minusculas, sin acentos, solo [a-z0-9-]."""
    s = unicodedata.normalize('NFKD', (s or '').lower())
    s = ''.join(c for c in s if not unicodedata.combining(c))
    s = re.sub(r'[^a-z0-9]+', '-', s).strip('-')
    return s or 'query'


def _fb_detail(body):
    if isinstance(body, dict):
        return (body.get('detail') or body.get('error_code')
                or body.get('error') or body.get('reason') or '')
    return ''


def _header(headers, name, default=None):
    for k, v in (headers or {}).items():
        if str(k).lower() == name.lower():
            return v
    return default


def _retry_seconds(headers, default=2):
    try:
        return max(1, int(float(_header(headers, 'Retry-After', default))))
    except Exception:  # noqa: BLE001
        return default


def _retry_at_iso(headers, default_days=7):
    """Fecha (UTC) hasta la que no merece la pena reintentar un 404."""
    days = default_days
    raw = _header(headers, 'Retry-After')
    if raw:
        try:
            days = max(1, int(round(float(raw) / 86400.0)))
        except Exception:  # noqa: BLE001
            pass
    return (datetime.utcnow() + timedelta(days=days)).strftime('%Y-%m-%dT%H:%M:%S')


def _now_iso():
    return datetime.utcnow().strftime('%Y-%m-%dT%H:%M:%S')


def _human_key(raw):
    """'F-Minor' -> 'Fm' · 'C-Major' -> 'C' · 'Unknown'/'' -> ''."""
    k = (raw or '').strip()
    if not k:
        return ''
    m = re.match(r'^([A-G][#b]?)\s*[- ]?\s*(Major|Minor)$', k, re.I)
    if m:
        return m.group(1) + ('m' if m.group(2).lower() == 'minor' else '')
    if k.lower() in ('unknown', 'none'):
        return ''
    return k


def _song_payload(d):
    """JSON reducido que consume el widget (nunca incluye la API key)."""
    d = d or {}
    bpm = d.get('bpm_snapped')
    if bpm is None and d.get('bpm') is not None:
        try:
            bpm = int(round(float(d['bpm'])))
        except Exception:  # noqa: BLE001
            bpm = None
    raw_key = str(d.get('key') or '')
    return {
        'status': 'ok',
        'bpm': bpm,
        'bpm_exact': d.get('bpm'),
        'bpm_alt': d.get('bpm_alt'),
        'key': _human_key(raw_key),
        'key_raw': raw_key,
        'key_confidence': d.get('key_confidence'),
        'camelot': d.get('camelot'),
        'feature_source': d.get('feature_source'),
        'matched': {
            'track': d.get('track_name') or '',
            'artist': d.get('artist_name') or '',
            'album': d.get('album_name') or '',
            'duration_ms': d.get('duration_ms'),
            'isrc': d.get('isrc') or '',
        },
    }

def pick_dialog(mode, audio_only=False, video_only=False):
    """Native file/folder dialog.

    `audio_only` puts the audio filter first: only a Local song is expected to be
    audio. A Local file can be a PDF, a chart or a spreadsheet, and an audio-first
    filter hides exactly those. `video_only` does the same for a Local video.
    """
    if mode == 'folder':
        code = (
            "import tkinter as tk\nfrom tkinter import filedialog\n"
            "r=tk.Tk(); r.withdraw(); r.attributes('-topmost', True)\n"
            "p=filedialog.askdirectory(title='Select backing tracks folder')\n"
            "print(p or '')\n"
        )
    elif audio_only:
        code = (
            "import tkinter as tk\nfrom tkinter import filedialog\n"
            "r=tk.Tk(); r.withdraw(); r.attributes('-topmost', True)\n"
            "p=filedialog.askopenfilename(title='Select file', "
            "filetypes=[('Audio','*.mp3 *.m4a *.wav *.ogg *.flac'),('All files','*.*')])\n"
            "print(p or '')\n"
        )
    elif video_only:
        code = (
            "import tkinter as tk\nfrom tkinter import filedialog\n"
            "r=tk.Tk(); r.withdraw(); r.attributes('-topmost', True)\n"
            "p=filedialog.askopenfilename(title='Select video', "
            "filetypes=[('Video','*.mp4 *.m4v *.webm *.mov *.mkv *.avi *.ogv"
            " *.wmv *.mpg *.mpeg'),('All files','*.*')])\n"
            "print(p or '')\n"
        )
    else:
        code = (
            "import tkinter as tk\nfrom tkinter import filedialog\n"
            "r=tk.Tk(); r.withdraw(); r.attributes('-topmost', True)\n"
            "p=filedialog.askopenfilename(title='Select file')\n"
            "print(p or '')\n"
        )
    flags = 0x08000000 if os.name == 'nt' else 0  # CREATE_NO_WINDOW
    try:
        out = subprocess.run([sys.executable, '-c', code],
                             capture_output=True, text=True, creationflags=flags)
        lines = (out.stdout or '').strip().splitlines()
        return lines[-1] if lines and lines[-1] else None
    except Exception:  # noqa: BLE001
        return None


def _dialog_file_payload(path):
    """Result of the native file picker, with ID3 tags when it is an MP3.

    The manager uses ``artist``/``title`` to prefill the Tag and Label inputs
    of a Local song / Local file item. Reading the file here avoids a second
    request and works even before the item exists in the database (the
    /api/media allow-list only knows saved items).
    """
    out = {'path': path}
    if path and path.lower().endswith('.mp3') and os.path.isfile(path):
        tags = lastfm.read_mp3_tags(path)
        out.update({
            'artist': (tags.get('artist') or '').strip(),
            'title': (tags.get('title') or '').strip(),
            'album': (tags.get('album') or '').strip(),
        })
    return out


class BadBody(Exception):
    """A request body that is not a JSON object. `_route_api` answers 400."""


class Handler(SimpleHTTPRequestHandler):
    """Sirve estaticos desde ROOT y atiende /api/* con JSON."""

    def _send_json(self, obj, code=200, filename=None):
        """JSON answer; with `filename` the browser saves it instead of showing it."""
        body = json.dumps(obj, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        if filename:
            self.send_header('Content-Disposition', 'attachment; filename="%s"' % filename)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _send_download(self, path, filename):
        """An attachment download of a file on disk (database backups)."""
        try:
            size = os.path.getsize(path)
            fh = open(path, 'rb')
        except OSError:
            return self._send_json({'error': 'not_found'}, 404)
        with fh:
            self.send_response(200)
            self.send_header('Content-Type', 'application/octet-stream')
            self.send_header('Content-Disposition',
                             'attachment; filename="%s"' % str(filename).replace('"', ''))
            self.send_header('Content-Length', str(size))
            self.end_headers()
            try:
                remaining = size
                while remaining > 0:
                    chunk = fh.read(min(65536, remaining))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
            except Exception:  # noqa: BLE001
                pass

    def _send_csv(self, filename, text):
        """CSV download; the BOM makes Excel read the accents right."""
        body = ('\ufeff' + text).encode('utf-8')
        self.send_response(200)
        self.send_header('Content-Type', 'text/csv; charset=utf-8')
        self.send_header('Content-Disposition', 'attachment; filename="%s"' % filename)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self):
        """The request body as a JSON object.

        An empty body is `{}` (several POSTs carry no payload). A body that is not
        valid JSON, or not an object, raises `BadBody` and `_route_api` answers 400:
        returning `{}` for both cases used to turn a broken request into a row with
        default values ("New Section" out of nothing).
        """
        try:
            length = int(self.headers.get('Content-Length') or 0)
        except (TypeError, ValueError):
            length = 0
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw.decode('utf-8'))
        except Exception as exc:  # noqa: BLE001
            raise BadBody('invalid json: %s' % exc)
        if not isinstance(data, dict):
            raise BadBody('the body must be a JSON object, not %s' % type(data).__name__)
        return data

    # ------------------------- Song Info (FreqBlog) -------------------------

    def _api_key(self, conn):
        return (get_setting(conn, API_KEY_SETTING) or '').strip()

    def _song_search(self, conn):
        qs = parse_qs(urlparse(self.path).query)
        q = (qs.get('q') or [''])[0].strip()
        if not q:
            return self._send_json({'error': 'missing_q'}, 422)
        api_key = self._api_key(conn)
        if not api_key:
            return self._send_json({'error': 'no_api_key'}, 400)
        status, _h, body = _freqblog_get('/search', {'q': q, 'limit': 5}, api_key, timeout=20)
        if status != 200:
            code = status if status in (401, 429) else 502
            return self._send_json({'error': 'upstream', 'status': status,
                                    'detail': _fb_detail(body)}, code)
        cands = []
        for r in ((body or {}).get('results') or [])[:5]:
            cands.append({
                'track': r.get('track_name') or '',
                'artist': r.get('artist_name') or '',
                'album': r.get('album_name') or '',
                'duration_ms': r.get('duration_ms'),
                'isrc': r.get('isrc') or '',
                'mbid': r.get('mbid') or '',
            })
        return self._send_json({'q': q, 'candidates': cands})

    def _song_info(self, conn):
        qs = parse_qs(urlparse(self.path).query)
        track = (qs.get('track') or [''])[0].strip()
        artist = (qs.get('artist') or [''])[0].strip()
        isrc = (qs.get('isrc') or [''])[0].strip().upper()
        if not track and not isrc:
            return self._send_json({'error': 'missing_track'}, 422)
        cache_key = isrc or _norm_query(artist + ' ' + track)
        cached = get_song_cache(conn, cache_key)
        if cached:
            try:
                payload = json.loads(cached.get('payload') or '{}')
            except Exception:  # noqa: BLE001
                payload = {}
            if cached['status'] == 200:
                payload['cached'] = True
                return self._send_json(payload)
            if cached['status'] == 404 and (cached.get('retry_after') or '') > _now_iso():
                payload['cached'] = True
                return self._send_json(payload, 404)
        api_key = self._api_key(conn)
        if not api_key:
            return self._send_json({'error': 'no_api_key'}, 400)
        params = {'wait': 25}
        if track:
            params['track'] = track
        if artist:
            params['artist'] = artist
        if isrc and not track:
            params['isrc'] = isrc
        status, headers, body = _freqblog_get('/lookup', params, api_key, timeout=32)
        if status == 200:
            payload = _song_payload(body)
            set_song_cache(conn, cache_key, (track or isrc), 200, payload)
            payload['cached'] = False
            return self._send_json(payload)
        if status == 202:
            return self._send_json({'status': 'pending', 'retry_after': 3,
                                    'poll_url': (body or {}).get('poll_url') or ''}, 202)
        if status == 404:
            payload = {'status': 'not_found', 'detail': _fb_detail(body), 'terminal': True}
            set_song_cache(conn, cache_key, (track or isrc), 404, payload,
                           retry_after=_retry_at_iso(headers))
            return self._send_json(payload, 404)
        if status == 401:
            return self._send_json({'status': 'unauthorized', 'detail': _fb_detail(body)}, 401)
        if status == 429:
            return self._send_json({'status': 'rate_limited',
                                    'retry_after': _retry_seconds(headers)}, 429)
        return self._send_json({'status': 'error', 'code': status,
                                'detail': _fb_detail(body) or 'network'}, 502)

    def _song_key_check(self, conn):
        api_key = self._api_key(conn)
        if not api_key:
            return self._send_json({'ok': False, 'error': 'no_api_key'}, 400)
        status, _h, body = _freqblog_get('/me/stats', {}, api_key, timeout=15)
        if status == 200:
            return self._send_json({'ok': True, 'stats': body})
        if status == 401:
            return self._send_json({'ok': False, 'error': 'invalid_key',
                                    'detail': _fb_detail(body)}, 401)
        return self._send_json({'ok': False, 'error': 'upstream', 'status': status,
                                'detail': _fb_detail(body)}, 502)

    def _songbook_media_error(self, conn, data):
        """Validate the local paths of a songbook media payload (None when fine).

        Files are stored as `/api/media?path=...` URLs, so the media server's
        allow-list is exactly the check that decides what can be played later.
        """
        media = (data or {}).get('media')
        if media is None:
            return None
        if not isinstance(media, list):
            return 'invalid_media'
        for it in media:
            if not isinstance(it, dict):
                continue
            url = str(it.get('url') or '')
            if not url.startswith('/api/media?'):
                continue
            target = (parse_qs(urlparse(url).query).get('path') or [''])[0]
            if not target:
                return 'invalid_media_url'
            if not _is_media_allowed(conn, target):
                return 'forbidden_media_path'
        return None

    def end_headers(self):
        # HTML/JS/CSS/API: never cached. Audio and covers: no header (as before). Icons:
        # cacheable on purpose, because a site icon received with `no-store` is dropped
        # by Firefox and its bookmarks then fall back to the default globe.
        if getattr(self, '_icon_cache', False):
            self.send_header('Cache-Control', 'public, max-age=604800')
        elif not getattr(self, '_cache_ok', False):
            self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def guess_type(self, path):
        """Static files are UTF-8: say it in the header, do not rely on <meta>."""
        guess = super().guess_type(path)
        if (guess.startswith('text/') or guess == 'application/javascript') \
                and 'charset' not in guess:
            guess += '; charset=utf-8'
        return guess

    def _backup_restore(self):
        """POST /api/backup/restore: swaps the database file on disk.

        Runs before the request connection is opened: nothing may hold the file
        while it is replaced. Single user, one connection per request, so the
        swap is safe (restore_backup saves the current database first).
        """
        try:
            data = self._read_json()
        except BadBody as exc:
            return self._send_json({'error': 'bad_json', 'detail': str(exc)}, 400)
        name = data.get('name')
        if not backup_name_ok(name):
            return self._send_json({'error': 'bad_name'}, 400)
        try:
            r = restore_backup(name)
        except Exception as exc:  # noqa: BLE001
            traceback.print_exc()
            return self._send_json({'error': 'restore_failed', 'detail': str(exc)}, 500)
        err = r.get('error')
        if err:
            code = {'not_found': 404, 'not_a_database': 422, 'integrity_failed': 422,
                    'missing_tables': 422}.get(err, 500)
            return self._send_json(r, code)
        return self._send_json(r)

    def _route_api(self, method):
        self._cache_ok = False
        path = urlparse(self.path).path
        if path == '/api/backup/restore' and method == 'POST':
            return self._backup_restore()
        conn = db_connect()
        try:
            data = self._read_json() if method in ('POST', 'PUT', 'PATCH') else {}

            if path == '/api/ping':
                return self._send_json({'ok': True})
            if path == '/api/health' and method == 'GET':
                return self._send_json({
                    'ok': True,
                    'db': os.path.basename(dbmod.DB_PATH),
                    'path': dbmod.DB_PATH,
                    'sandbox': _sandbox_mode(),
                })
            # Debug endpoints: refused unless the server runs on a sandbox DB,
            # so a stray call can never touch the real practice.db.
            if path.startswith('/api/debug/'):
                if not _sandbox_mode():
                    return self._send_json({'error': 'not_sandbox'}, 403)
                if path == '/api/debug/state' and method == 'GET':
                    return self._send_json({
                        'db': os.path.basename(dbmod.DB_PATH),
                        'sandbox': True,
                        'tables': table_counts(conn),
                    })
                if path == '/api/debug/reset' and method == 'POST':
                    cleared = clear_tables(conn)
                    if all(v is None for v in cleared.values()):
                        return self._send_json({'error': 'no_session_tables'}, 409)
                    return self._send_json({'cleared': cleared})
                if path == '/api/debug/seed' and method == 'POST':
                    qs = parse_qs(urlparse(self.path).query)
                    r = seed_sessions(conn,
                                      days=int((qs.get('days') or ['60'])[0] or 60),
                                      sessions=int((qs.get('sessions') or ['40'])[0] or 40))
                    return self._send_json(r, 409 if 'error' in r else 200)
                return self._send_json({'error': 'not_found'}, 404)
            if path == '/api/state' and method == 'GET':
                return self._send_json(api_state(conn))

            # ---- Session log (practice history) ---------------------------
            if path == '/api/sessions' and method == 'GET':
                qs = parse_qs(urlparse(self.path).query)
                return self._send_json(list_sessions(
                    conn,
                    date_from=(qs.get('from') or [None])[0],
                    date_to=(qs.get('to') or [None])[0],
                    limit=int((qs.get('limit') or ['50'])[0] or 50),
                    offset=int((qs.get('offset') or ['0'])[0] or 0),
                    kind=(qs.get('kind') or [None])[0]))
            if path == '/api/sessions/stats' and method == 'GET':
                qs = parse_qs(urlparse(self.path).query)
                return self._send_json(session_stats(
                    conn,
                    int((qs.get('days') or ['30'])[0] or 30),
                    area_id=(qs.get('area_id') or [None])[0],
                    routine_id=(qs.get('routine_id') or [None])[0]))

            # ---- Global exercise catalog ------------------------------------
            if path == '/api/catalog':
                if method == 'GET':
                    qs = parse_qs(urlparse(self.path).query)
                    return self._send_json(
                        {'exercises': list_catalog(conn, (qs.get('q') or [''])[0])})
                if method == 'POST':
                    r = create_catalog_exercise(conn, data)
                    if 'error' in r:
                        return self._send_json(r, 422)
                    return self._send_json(r, 201)
            m = re.fullmatch(r'/api/catalog/(\d+)', path)
            if m:
                cid = int(m.group(1))
                if method == 'GET':
                    r = catalog_detail(conn, cid)
                    return self._send_json(r if r else {'error': 'not_found'},
                                           200 if r else 404)
                if method == 'PUT':
                    r = update_catalog_exercise(conn, cid, data)
                    if r is None:
                        return self._send_json({'error': 'not_found'}, 404)
                    if 'error' in r:
                        return self._send_json(r, 422)
                    return self._send_json(r)
                if method == 'DELETE':
                    r = delete_catalog_exercise(conn, cid)
                    return self._send_json(r if r else {'error': 'not_found'},
                                           200 if r else 404)
            # ---- Learning paths: an ordered subset of the catalog ----------
            if path == '/api/paths':
                if method == 'GET':
                    return self._send_json({'paths': list_paths(conn)})
                if method == 'POST':
                    r = create_path(conn, data)
                    if 'error' in r:
                        return self._send_json(r, 422)
                    return self._send_json(r, 201)
            m = re.fullmatch(r'/api/paths/(\d+)', path)
            if m:
                pid = int(m.group(1))
                if method == 'GET':
                    r = get_path(conn, pid)
                    return self._send_json(r if r else {'error': 'not_found'},
                                           200 if r else 404)
                if method == 'PUT':
                    r = update_path(conn, pid, data)
                    if r is None:
                        return self._send_json({'error': 'not_found'}, 404)
                    if 'error' in r:
                        return self._send_json(r, 422)
                    return self._send_json(r)
                if method == 'DELETE':
                    r = delete_path(conn, pid)
                    return self._send_json(r if r else {'error': 'not_found'},
                                           200 if r else 404)
            m = re.fullmatch(r'/api/paths/(\d+)/steps', path)
            if m and method == 'PUT':
                r = set_path_steps(conn, int(m.group(1)), (data or {}).get('steps'))
                if r is None:
                    return self._send_json({'error': 'not_found'}, 404)
                if 'error' in r:
                    return self._send_json(r, 422)
                return self._send_json(r)
            if path == '/api/sessions/active' and method == 'GET':
                r = active_session(conn)
                return self._send_json(r if r else {'session': None})
            if path == '/api/prefs' and method == 'GET':
                return self._send_json(get_settings_prefix(conn, 'ui_'))
            m = re.fullmatch(r'/api/export/(sessions|items)\.csv', path)
            if m and method == 'GET':
                return self._send_csv('practice-' + m.group(1) + '.csv',
                                      export_csv(conn, m.group(1)))
            if path == '/api/export/all.json' and method == 'GET':
                # Everything in one file: settings/content always, the practice
                # history with ?sessions=1, the scrobbling secrets never.
                qs = parse_qs(urlparse(self.path).query)
                include = str((qs.get('sessions') or ['0'])[0]).lower() in ('1', 'true', 'yes')
                skip = set(lastfm.SECRET_SETTINGS) | set(listenbrainz.SECRET_SETTINGS)
                payload = export_all_json(conn, include_sessions=include, skip_settings=skip)
                return self._send_json(
                    payload, 200,
                    filename='practice-all%s.json' % ('-with-history' if include else ''))

            # Backups (Data & backups in the Manager): the copies in backups/,
            # a fresh one on demand and the restore (handled above, before the
            # request connection exists).
            if path == '/api/backup/list' and method == 'GET':
                return self._send_json({'files': list_backups()})
            if path == '/api/backup/download' and method == 'GET':
                name = (parse_qs(urlparse(self.path).query).get('name') or [''])[0]
                if not backup_name_ok(name):
                    return self._send_json({'error': 'bad_name'}, 400)
                target = backup_file_path(name)
                if not target:
                    return self._send_json({'error': 'not_found'}, 404)
                return self._send_download(target, os.path.basename(target))
            if path == '/api/backup/create' and method == 'POST':
                # A copy that stays: it shows up in the list and can be restored.
                r = create_manual_backup()
                if r.get('error'):
                    return self._send_json(r, 500)
                return self._send_json(r, 201)
            if path == '/api/backup/delete' and method == 'POST':
                # Removes one copy for good (refused unless the real db is in use).
                name = data.get('name')
                if not backup_name_ok(name):
                    return self._send_json({'error': 'bad_name'}, 400)
                r = delete_backup(name)
                if r.get('error'):
                    code = {'not_found': 404, 'not_real_db': 409}.get(r['error'], 500)
                    return self._send_json(r, code)
                return self._send_json(r)
            if path == '/api/backup/snapshot' and method == 'GET':
                snap = snapshot_now()
                if not snap:
                    return self._send_json({'error': 'backup_failed'}, 500)
                try:
                    return self._send_download(snap, os.path.basename(snap))
                finally:
                    shutil.rmtree(os.path.dirname(snap), ignore_errors=True)
            if path == '/api/sessions/start' and method == 'POST':
                r = start_session(conn, data)
                return self._send_json(r if r else {'error': 'bad_request'}, 201 if r else 400)
            m = re.fullmatch(r'/api/sessions/(\d+)', path)
            if m and method == 'GET':
                r = _session_full(conn, int(m.group(1)))
                return self._send_json(r if r else {'error': 'not_found'}, 200 if r else 404)
            if m and method == 'DELETE':
                r = delete_empty_session(conn, int(m.group(1)))
                if r is None:
                    return self._send_json({'error': 'not_found'}, 404)
                if 'error' in r:
                    return self._send_json(r, 409)
                return self._send_json(r)
            m = re.fullmatch(r'/api/sessions/(\d+)/item', path)
            if m and method == 'PUT':
                r = upsert_session_item(conn, int(m.group(1)), data)
                if r is None:
                    return self._send_json({'error': 'not_found'}, 404)
                if 'error' in r:
                    return self._send_json(r, 409)
                return self._send_json(r)
            m = re.fullmatch(r'/api/sessions/(\d+)/item/(\d+)/area', path)
            if m and method in ('PUT', 'POST'):
                r = set_session_item_area(conn, int(m.group(1)), int(m.group(2)),
                                          data.get('area_id'))
                if r is None:
                    return self._send_json({'error': 'not_found'}, 404)
                if 'error' in r:
                    return self._send_json(r, 404 if r['error'] == 'not_found'
                                           else (422 if r['error'] == 'unknown_area' else 409))
                return self._send_json(r)
            m = re.fullmatch(r'/api/sessions/(\d+)/item/(\d+)/exercise', path)
            if m and method in ('PUT', 'POST'):
                r = set_session_item_exercise(conn, int(m.group(1)), int(m.group(2)),
                                              data.get('catalog_exercise_id'))
                if r is None:
                    return self._send_json({'error': 'not_found'}, 404)
                if 'error' in r:
                    return self._send_json(r, 404 if r['error'] == 'not_found'
                                           else (422 if r['error'] == 'unknown_exercise' else 409))
                return self._send_json(r)
            m = re.fullmatch(r'/api/sessions/(\d+)/items', path)
            if m and method == 'POST':
                r = append_session_item(conn, int(m.group(1)), data)
                if r is None:
                    return self._send_json({'error': 'not_found'}, 404)
                if 'error' in r:
                    return self._send_json(r, 409)
                return self._send_json(r, 201)
            m = re.fullmatch(r'/api/sessions/(\d+)/finish', path)
            if m and method == 'POST':
                r = finish_session(conn, int(m.group(1)), data)
                return self._send_json(r if r else {'error': 'not_found'}, 200 if r else 404)
            if path == '/api/routines':
                if method == 'GET':
                    return self._send_json(api_routines(conn))
                if method == 'POST':
                    return self._send_json(create_routine(conn, data), 201)

            m = re.fullmatch(r'/api/routines/(\d+)', path)
            if m:
                rid = int(m.group(1))
                if method == 'GET':
                    r = _routine_full(conn, rid)
                    return self._send_json(r if r else {'error': 'not_found'}, 200 if r else 404)
                if method == 'PUT':
                    r = update_routine(conn, rid, data)
                    return self._send_json(r if r else {'error': 'not_found'}, 200 if r else 404)
                if method == 'DELETE':
                    return self._send_json(delete_routine(conn, rid))

            m = re.fullmatch(r'/api/routines/(\d+)/activate', path)
            if m and method == 'POST':
                return self._send_json(activate_routine(conn, int(m.group(1))))

            m = re.fullmatch(r'/api/routines/(\d+)/exercises', path)
            if m and method == 'POST':
                r = create_exercise(conn, int(m.group(1)), data)
                if r is None:
                    return self._send_json({'error': 'not_found'}, 404)
                if 'error' in r:
                    return self._send_json(r, 422)
                return self._send_json(r)

            m = re.fullmatch(r'/api/routines/(\d+)/reorder', path)
            if m and method == 'POST':
                r = reorder_exercises(conn, int(m.group(1)), data.get('order', []))
                return self._send_json(r if r else {'error': 'not_found'}, 200 if r else 404)

            m = re.fullmatch(r'/api/exercises/(\d+)', path)
            if m:
                eid = int(m.group(1))
                if method == 'PUT':
                    r = update_exercise(conn, eid, data)
                    if r is None:
                        return self._send_json({'error': 'not_found'}, 404)
                    if 'error' in r:
                        return self._send_json(r, 422)
                    return self._send_json(r)
                if method == 'DELETE':
                    return self._send_json(delete_exercise(conn, eid))

            # ---- Guitars / string maintenance ----------------------------
            if path == '/api/guitars':
                if method == 'GET':
                    qs = parse_qs(urlparse(self.path).query)
                    all_g = (qs.get('include_archived') or ['0'])[0] in ('1', 'true', 'yes')
                    return self._send_json(list_guitars(conn, include_archived=all_g))
                if method == 'POST':
                    r = create_guitar(conn, data)
                    if 'error' in r:
                        return self._send_json(r, 409 if r['error'] == 'name_exists' else 422)
                    return self._send_json(r, 201)
            if path == '/api/string-models' and method == 'GET':
                return self._send_json(list_string_models(conn))
            if path == '/api/string-changes' and method == 'GET':
                qs = parse_qs(urlparse(self.path).query)
                try:
                    gid = (qs.get('guitar_id') or [None])[0]
                    limit = int((qs.get('limit') or ['1000'])[0])
                    offset = int((qs.get('offset') or ['0'])[0])
                    r = list_string_changes(
                        conn, guitar_id=gid,
                        date_from=(qs.get('from') or [None])[0],
                        date_to=(qs.get('to') or [None])[0],
                        active_only=(qs.get('active_only') or ['0'])[0] in ('1', 'true', 'yes'),
                        limit=limit, offset=offset)
                except (TypeError, ValueError):
                    return self._send_json({'error': 'bad_request'}, 422)
                return self._send_json(r)
            m = re.fullmatch(r'/api/guitars/(\d+)', path)
            if m:
                gid = int(m.group(1))
                if method == 'GET':
                    r = get_guitar(conn, gid)
                    return self._send_json(r if r else {'error': 'not_found'}, 200 if r else 404)
                if method == 'PUT':
                    r = update_guitar(conn, gid, data)
                    if r is None:
                        return self._send_json({'error': 'not_found'}, 404)
                    if 'error' in r:
                        code = 409 if r['error'] in ('name_exists', 'string_count_locked') else 422
                        return self._send_json(r, code)
                    return self._send_json(r)
                if method == 'DELETE':
                    r = delete_guitar(conn, gid)
                    if r is None:
                        return self._send_json({'error': 'not_found'}, 404)
                    if 'error' in r:
                        return self._send_json(r, 409 if r['error'] == 'has_history' else 422)
                    return self._send_json(r)
            m = re.fullmatch(r'/api/guitars/(\d+)/changes', path)
            if m:
                gid = int(m.group(1))
                if method == 'GET':
                    qs = parse_qs(urlparse(self.path).query)
                    try:
                        limit = int((qs.get('limit') or ['500'])[0])
                        offset = int((qs.get('offset') or ['0'])[0])
                    except ValueError:
                        limit = 500
                        offset = 0
                    return self._send_json(list_string_changes(conn, guitar_id=gid,
                                                               limit=limit, offset=offset))
                if method == 'POST':
                    r = add_string_change(conn, gid, data)
                    if r is None:
                        return self._send_json({'error': 'not_found'}, 404)
                    if 'error' in r:
                        code = 409 if r['error'] == 'not_active' else 422
                        return self._send_json(r, code)
                    return self._send_json(r, 201)
            m = re.fullmatch(r'/api/string-changes/(\d+)', path)
            if m:
                cid = int(m.group(1))
                if method == 'PUT':
                    r = update_string_change(conn, cid, data)
                    if r is None:
                        return self._send_json({'error': 'not_found'}, 404)
                    return self._send_json(r, 422 if 'error' in r else 200)
                if method == 'DELETE':
                    r = delete_string_change(conn, cid)
                    return self._send_json(r if r else {'error': 'not_found'}, 200 if r else 404)

            if path == '/api/widgets' and method == 'GET':
                return self._send_json(WIDGETS)
            if path == '/api/sections':
                if method == 'GET':
                    return self._send_json(api_sections(conn))
                if method == 'POST':
                    return self._send_json(create_section(conn, data), 201)
            if path == '/api/sections/reorder' and method == 'POST':
                return self._send_json(reorder_sections(conn, data.get('order', [])))
            if path == '/api/section-groups':
                if method == 'GET':
                    return self._send_json(api_section_groups(conn))
                if method == 'POST':
                    return self._send_json(create_section_group(conn, data), 201)
            if path == '/api/section-groups/reorder' and method == 'POST':
                return self._send_json(reorder_section_groups(conn, data.get('order', [])))
            m = re.fullmatch(r'/api/section-groups/(\d+)', path)
            if m:
                gid = int(m.group(1))
                if method == 'PUT':
                    r = update_section_group(conn, gid, data)
                    return self._send_json(r if r else {'error': 'not_found'},
                                           200 if r else 404)
                if method == 'DELETE':
                    return self._send_json(delete_section_group(conn, gid))
            m = re.fullmatch(r'/api/sections/(\d+)', path)
            if m:
                sid = int(m.group(1))
                if method == 'PUT':
                    r = update_section(conn, sid, data)
                    return self._send_json(r if r else {'error': 'not_found'}, 200 if r else 404)
                if method == 'DELETE':
                    return self._send_json(delete_section(conn, sid))
            m = re.fullmatch(r'/api/sections/(\d+)/items', path)
            if m and method == 'POST':
                r = create_section_item(conn, int(m.group(1)), data)
                return self._send_json(r if r else {'error': 'not_found'}, 200 if r else 404)
            m = re.fullmatch(r'/api/sections/(\d+)/items/reorder', path)
            if m and method == 'POST':
                return self._send_json(reorder_items(conn, int(m.group(1)), data.get('order', [])))
            m = re.fullmatch(r'/api/items/(\d+)', path)
            if m:
                iid = int(m.group(1))
                if method == 'PUT':
                    r = update_item(conn, iid, data)
                    return self._send_json(r if r else {'error': 'not_found'}, 200 if r else 404)
                if method == 'DELETE':
                    return self._send_json(delete_item(conn, iid))
            m = re.fullmatch(r'/api/items/(\d+)/move', path)
            if m and method == 'POST':
                r = move_item(conn, int(m.group(1)), data.get('section_id'),
                              data.get('position'))
                if r is None or 'error' in (r or {}):
                    return self._send_json(r or {'error': 'not_found'}, 404)
                return self._send_json(r)
            m = re.fullmatch(r'/api/items/(\d+)/refresh', path)
            if m and method == 'POST':
                r = refresh_item_folder(conn, int(m.group(1)))
                return self._send_json(r if r else {'error': 'not_found'}, 200 if r else 404)
            if path == '/api/fretboard/stats':
                if method == 'GET':
                    return self._send_json(get_fretboard_stats(conn))
                if method == 'POST':
                    return self._send_json(add_fretboard_stat(
                        conn, data.get('duration_seconds'), data.get('normalized'),
                        mode=data.get('mode'), hits=data.get('hits'),
                        misses=data.get('misses'), score=data.get('score'),
                        best_streak=data.get('best_streak'), avg_ms=data.get('avg_ms'),
                        run_uid=data.get('run_uid'), session_id=data.get('session_id'),
                        item_position=data.get('item_position'),
                        catalog_exercise_id=data.get('catalog_exercise_id')))
            if path == '/api/fretboard/cell' and method == 'POST':
                return self._send_json(add_cell_attempt(conn, data.get('string_no'), data.get('fret'),
                                                        data.get('kind'), data.get('time_ms'),
                                                        data.get('mode'), data.get('run_uid')))
            if path == '/api/fretboard/cell-stats' and method == 'GET':
                return self._send_json(get_cell_stats(conn))
            if path == '/api/media/plays' and method == 'POST':
                r = add_media_play(conn, data)
                return self._send_json(r, 200 if 'error' not in r else 422)
            if path == '/api/media/stats' and method == 'GET':
                qs = parse_qs(urlparse(self.path).query)
                r = get_media_stats(conn,
                                    (qs.get('kind') or [''])[0],
                                    (qs.get('ref') or [''])[0])
                return self._send_json(r, 200 if 'error' not in r else 422)
            if path == '/api/media/tags' and method == 'GET':
                qs = parse_qs(urlparse(self.path).query)
                value = (qs.get('path') or qs.get('url') or [''])[0]
                target = lastfm.media_path(value)
                if not target or not target.lower().endswith('.mp3'):
                    return self._send_json({'ok': False, 'reason': 'not_mp3'}, 422)
                if not os.path.isfile(target):
                    return self._send_json({'ok': False, 'reason': 'not_found'}, 404)
                if not _is_media_allowed(conn, target):
                    return self._send_json({'ok': False, 'reason': 'forbidden'}, 403)
                tags = lastfm.read_mp3_tags(target)
                return self._send_json({
                    'ok': True,
                    'title': (tags.get('title') or '').strip(),
                    'artist': (tags.get('artist') or '').strip(),
                    'album': (tags.get('album') or '').strip(),
                })
            if path == '/api/media/tags' and method == 'POST':
                value = data.get('path') or data.get('url') or ''
                target = lastfm.media_path(value)
                if not target or not target.lower().endswith('.mp3'):
                    return self._send_json({'ok': False, 'reason': 'not_mp3'}, 422)
                if not os.path.isfile(target):
                    return self._send_json({'ok': False, 'reason': 'not_found'}, 404)
                if not _is_media_allowed(conn, target):
                    return self._send_json({'ok': False, 'reason': 'forbidden'}, 403)
                fields = {}
                for key in ('title', 'artist', 'album'):
                    if key in data:
                        fields[key] = str(data.get(key) or '').strip()[:500]
                cover = None
                mime = 'image/jpeg'
                raw_cover = data.get('cover_base64') or ''
                if raw_cover:
                    if isinstance(raw_cover, str) and raw_cover.startswith('data:'):
                        mime = raw_cover[5:].split(';', 1)[0] or mime
                        raw_cover = raw_cover.split(',', 1)[-1]
                    if mime not in ('image/jpeg', 'image/png', 'image/webp'):
                        return self._send_json({'ok': False, 'reason': 'bad_cover_type'}, 422)
                    try:
                        cover = base64.b64decode(raw_cover, validate=True)
                    except Exception:  # noqa: BLE001
                        return self._send_json({'ok': False, 'reason': 'bad_cover_data'}, 422)
                    if not cover or len(cover) > 8 * 1024 * 1024:
                        return self._send_json({'ok': False, 'reason': 'cover_too_large'}, 422)
                backup_dir = ID3_BACKUP_DIR
                try:
                    os.makedirs(backup_dir, exist_ok=True)
                    stamp = datetime.now().strftime('%Y%m%d-%H%M%S-%f')
                    backup = os.path.join(backup_dir,
                                          os.path.basename(target) + '-' + stamp + '.bak')
                    shutil.copy2(target, backup)
                    with open(target, 'rb') as a, open(backup, 'rb') as b:
                        if hashlib.sha256(a.read()).digest() != hashlib.sha256(b.read()).digest():
                            return self._send_json({'ok': False, 'reason': 'backup_failed'}, 500)
                except OSError:
                    return self._send_json({'ok': False, 'reason': 'backup_failed'}, 500)
                result = lastfm.write_mp3_tags(
                    target,
                    title=fields.get('title') if 'title' in fields else None,
                    artist=fields.get('artist') if 'artist' in fields else None,
                    album=fields.get('album') if 'album' in fields else None,
                    cover=cover, cover_mime=mime)
                if not result.get('ok'):
                    return self._send_json(result, 422)
                _prune_id3_backups()
                tags = lastfm.read_mp3_tags(target)
                return self._send_json({
                    'ok': True,
                    'title': (tags.get('title') or '').strip(),
                    'artist': (tags.get('artist') or '').strip(),
                    'album': (tags.get('album') or '').strip(),
                    'backup': os.path.basename(backup),
                })
            if path == '/api/practice/events' and method == 'POST':
                r = add_practice_event(conn, data)
                return self._send_json(r, 200 if 'error' not in r else 422)
            if path == '/api/dialog/folder' and method == 'POST':
                return self._send_json({'path': pick_dialog('folder')})
            if path == '/api/dialog/file' and method == 'POST':
                # Only a Local song asks for the audio filter and only a Local video
                # for the video one; a Local file may be a PDF or a chart and those
                # filters would hide it.
                return self._send_json(_dialog_file_payload(
                    pick_dialog('file', bool(data.get('audio')), bool(data.get('video')))))
            if path == '/api/open' and method == 'POST':
                return self._open_path(conn, data)
            if path == '/api/open-external' and method == 'POST':
                return self._open_external(data)

            m = re.fullmatch(r'/api/routines/(\d+)/duplicate', path)
            if m and method == 'POST':
                r = duplicate_routine(conn, int(m.group(1)))
                return self._send_json(r if r else {'error': 'not_found'}, 200 if r else 404)

            # ---- Songbook --------------------------------------------------
            if path == '/api/songbook/songs':
                if method == 'GET':
                    qs = parse_qs(urlparse(self.path).query)
                    include_hidden = (qs.get('include_hidden') or ['0'])[0] \
                        in ('1', 'true', 'yes')
                    return self._send_json({'songs': list_songbook_songs(
                        conn, include_hidden=include_hidden,
                        status=(qs.get('status') or [''])[0],
                        q=(qs.get('q') or [''])[0])})
                if method == 'POST':
                    err = self._songbook_media_error(conn, data)
                    if err:
                        return self._send_json({'error': err}, 422)
                    r = create_songbook_song(conn, data)
                    if 'error' in r:
                        return self._send_json(r, 422)
                    return self._send_json(r, 201)
            m = re.fullmatch(r'/api/songbook/songs/(\d+)', path)
            if m:
                sid = int(m.group(1))
                if method == 'GET':
                    r = songbook_song_detail(conn, sid)
                    return self._send_json(r if r else {'error': 'not_found'},
                                           200 if r else 404)
                if method == 'PUT':
                    err = self._songbook_media_error(conn, data)
                    if err:
                        return self._send_json({'error': err}, 422)
                    r = update_songbook_song(conn, sid, data)
                    if r is None:
                        return self._send_json({'error': 'not_found'}, 404)
                    if 'error' in r:
                        return self._send_json(r, 422)
                    return self._send_json(r)
                if method == 'DELETE':
                    r = delete_songbook_song(conn, sid)
                    return self._send_json(r if r else {'error': 'not_found'},
                                           200 if r else 404)
            m = re.fullmatch(r'/api/songbook/songs/(\d+)/visibility', path)
            if m and method == 'POST':
                r = set_songbook_song_visibility(conn, int(m.group(1)),
                                                 (data or {}).get('hidden'))
                return self._send_json(r if r else {'error': 'not_found'},
                                       200 if r else 404)
            m = re.fullmatch(r'/api/songbook/songs/(\d+)/logs', path)
            if m:
                sid = int(m.group(1))
                if method == 'GET':
                    if not songbook_song_exists(conn, sid):
                        return self._send_json({'error': 'not_found'}, 404)
                    qs = parse_qs(urlparse(self.path).query)
                    logs = songbook_song_logs(conn, sid,
                                              int((qs.get('limit') or ['50'])[0] or 50))
                    return self._send_json({'logs': logs,
                                            'latest_log': logs[0] if logs else None})
                if method == 'POST':
                    r = upsert_songbook_song_log(conn, sid, data)
                    if r is None:
                        return self._send_json({'error': 'not_found'}, 404)
                    if 'error' in r:
                        return self._send_json(r, 422)
                    return self._send_json(r)
            m = re.fullmatch(r'/api/songbook/songs/(\d+)/logs/(\d+)', path)
            if m and method == 'DELETE':
                r = delete_songbook_song_log(conn, int(m.group(1)), int(m.group(2)))
                return self._send_json(r if r else {'error': 'not_found'},
                                       200 if r else 404)

            if path == '/api/song/search' and method == 'GET':
                return self._song_search(conn)
            if path == '/api/song/info' and method == 'GET':
                return self._song_info(conn)
            if path == '/api/song/key-check' and method == 'GET':
                return self._song_key_check(conn)

            if path == '/api/lastfm/status' and method == 'GET':
                return self._send_json(lastfm.status(conn))
            if path == '/api/lastfm/config' and method == 'POST':
                return self._send_json(lastfm.set_config(conn, data))
            if path == '/api/lastfm/auth/start' and method == 'POST':
                r = lastfm.auth_start(conn)
                return self._send_json(r, 200 if r.get('ok') else 400)
            if path == '/api/lastfm/auth/status' and method == 'GET':
                r = lastfm.auth_status(conn)
                if r.get('auth_state') == 'connected' and LASTFM_WORKER:
                    LASTFM_WORKER.wake()
                return self._send_json(r)
            if path == '/api/lastfm/disconnect' and method == 'POST':
                return self._send_json(lastfm.disconnect(conn))
            # ---- Scrobbling (service-agnostic; fans out to Last.fm and/or
            # ListenBrainz, see docs/pending-LISTENBRAINZ_PLAN.md) ------------
            if path == '/api/scrobble/status' and method == 'GET':
                qs = parse_qs(urlparse(self.path).query)
                sid = (qs.get('id') or [''])[0]
                if sid:
                    r = scrobbling.status_of(conn, sid)
                    if not r:
                        return self._send_json({'error': 'not_found'}, 404)
                    return self._send_json(r)
                return self._send_json({
                    'services': {'lastfm': lastfm.status(conn),
                                 'listenbrainz': listenbrainz.status(conn)},
                    'active': scrobbling.active_services(conn),
                    'min_duration': lastfm.MIN_DURATION})
            if path == '/api/scrobble/track-meta' and method == 'GET':
                qs = parse_qs(urlparse(self.path).query)
                value = (qs.get('url') or qs.get('path') or [''])[0]
                duration = (qs.get('duration') or [None])[0]
                return self._send_json(lastfm.track_meta(conn, value, duration))
            if path == '/api/scrobble/mp3s' and method == 'GET':
                return self._send_json({'ok': True,
                                        'min_duration': lastfm.MIN_DURATION,
                                        'tracks': lastfm.mp3_candidates(conn)})
            if path == '/api/scrobble/recent' and method == 'GET':
                qs = parse_qs(urlparse(self.path).query)
                limit = (qs.get('limit') or ['25'])[0]
                return self._send_json(scrobbling.recent_tracks(conn, limit))
            if path == '/api/scrobble' and method == 'POST':
                r = scrobbling.prepare_play(conn, data)
                _wake_scrobblers(r)
                return self._send_json(r)
            if path == '/api/scrobble/manual' and method == 'POST':
                r = scrobbling.queue_manual(conn, data)
                _wake_scrobblers(r)
                return self._send_json(r, 200 if bool(r.get('queued')) else 422)

            # ---- ListenBrainz settings (Manager card) ------------------------
            if path == '/api/listenbrainz/status' and method == 'GET':
                return self._send_json(listenbrainz.status(conn))
            if path == '/api/listenbrainz/config' and method == 'POST':
                r = listenbrainz.set_config(conn, data)
                if r.get('configured') and r.get('enabled') and LB_WORKER:
                    LB_WORKER.wake()
                return self._send_json(r)
            if path == '/api/listenbrainz/validate' and method == 'GET':
                r = listenbrainz.validate_token(conn)
                if r.get('ok') and LB_WORKER:
                    LB_WORKER.wake()
                return self._send_json(r)
            if path == '/api/listenbrainz/disconnect' and method == 'POST':
                return self._send_json(listenbrainz.disconnect(conn))

            if path == '/api/shutdown' and method == 'POST':
                def _shutdown():
                    if LASTFM_WORKER:
                        LASTFM_WORKER.stop()
                    if LB_WORKER:
                        LB_WORKER.stop()
                    self.server.shutdown()
                threading.Thread(target=_shutdown, daemon=True).start()
                return self._send_json({'ok': True})

            # ---- Notifications ---------------------------------------------
            if path == '/api/reminders':
                if method == 'GET':
                    return self._send_json({'reminders': list_reminders(conn)})
                if method == 'POST':
                    r = create_reminder(conn, data)
                    return self._send_json(r, 200 if 'error' not in r else 422)
            m = re.fullmatch(r'/api/reminders/(\d+)', path)
            if m:
                rid = int(m.group(1))
                if method in ('PUT', 'POST'):
                    r = update_reminder(conn, rid, data)
                    if r is None:
                        return self._send_json({'error': 'not_found'}, 404)
                    return self._send_json(r, 200 if 'error' not in r else 422)
                if method == 'DELETE':
                    r = delete_reminder(conn, rid)
                    if r is None:
                        return self._send_json({'error': 'not_found'}, 404)
                    return self._send_json(r)

            m = re.fullmatch(r'/api/settings/([A-Za-z0-9_\-]+)', path)
            if m:
                key = m.group(1)
                if key in lastfm.SECRET_SETTINGS or key in listenbrainz.SECRET_SETTINGS:
                    return self._send_json({'error': 'forbidden'}, 403)
                if method == 'GET':
                    if key == AREAS_KEY:
                        return self._send_json({
                            'key': key,
                            'value': json.dumps(areas(conn), ensure_ascii=False)})
                    return self._send_json({'key': key, 'value': get_setting(conn, key)})
                if method in ('PUT', 'POST'):
                    value = data.get('value', '')
                    if key == AREAS_KEY:
                        new_areas, err = clean_areas(value)
                        if err:
                            return self._send_json({'error': err}, 422)
                        keep = {a['id'] for a in new_areas}
                        used = areas_in_use(conn)
                        blocking = [aid for aid in used if aid not in keep]
                        if blocking:
                            # Removing an area that a slot still uses would leave
                            # orphan labels, so it is refused instead.
                            return self._send_json({
                                'error': 'area_in_use',
                                'slots': [s for aid in blocking for s in used[aid]]}, 409)
                    set_setting(conn, key, value)
                    return self._send_json({'ok': True})

            self._send_json({'error': 'not_found', 'method': method, 'path': path}, 404)
        except BadBody as exc:
            self._send_json({'error': 'bad_json', 'detail': str(exc)}, 400)
        except Exception as exc:  # noqa: BLE001
            # `log_message` is silenced, so without this a 500 leaves no trace anywhere.
            traceback.print_exc()
            self._send_json({'error': 'server_error', 'detail': str(exc)}, 500)
        finally:
            conn.close()

    def _is_blocked(self, path):
        p = unquote(path).lower()
        return p.endswith('.db') or p.endswith('.db-wal') or p.endswith('.db-shm') \
            or p.endswith('.py')

    def _serve_media(self):
        self._cache_ok = True
        qs = parse_qs(urlparse(self.path).query)
        # The stored path is ROOT-relative; media_abs also takes the legacy
        # absolute / file:// forms and resolves them against ROOT.
        target = dbmod.media_abs((qs.get('path') or [''])[0])
        if not target:
            return self._send_json({'error': 'no_path'}, 400)
        conn = db_connect()
        try:
            allowed = _is_media_allowed(conn, target)
        finally:
            conn.close()
        if not allowed:
            return self._send_json({'error': 'forbidden'}, 403)
        if not os.path.isfile(target):
            return self._send_json({'error': 'not_found'}, 404)
        ctype = mimetypes.guess_type(target)[0] or 'application/octet-stream'
        # Audio is streamed; anything else (PDF, Guitar Pro, tab, spreadsheet) is a
        # resource that the browser or its own app has to open. Without a filename the
        # URL ends in "?path=...", so the browser called it "media" with no extension:
        # the PDF asked to save a copy and the .gp arrived as an unknown file. Naming
        # the file gives the PDF viewer something to open and gives the .gp back its
        # type, so Windows hands it to Guitar Pro. `inline` (not `attachment`) is what
        # lets Chrome render what it can instead of always downloading.
        filename = os.path.basename(target)
        inline_name = ''
        if not ctype.startswith('audio/') and not ctype.startswith('video/'):
            safe_name = unicodedata.normalize('NFKD', filename)
            safe_name = safe_name.encode('ascii', 'ignore').decode('ascii')
            safe_name = safe_name.replace('"', '').replace('\\', '') or 'file'
            inline_name = 'inline; filename="%s"; filename*=UTF-8\'\'%s' % (
                safe_name, quote(filename, safe=''))
        size = os.path.getsize(target)
        start, end, status = 0, size - 1, 200
        rng = self.headers.get('Range')
        if rng and rng.startswith('bytes='):
            try:
                spec = rng.split('=', 1)[1].split(',')[0].strip()
                if spec.startswith('-'):
                    start = max(0, size - int(spec[1:]))
                else:
                    parts = spec.split('-')
                    start = int(parts[0])
                    if len(parts) > 1 and parts[1]:
                        end = int(parts[1])
                end = min(end, size - 1)
                if start <= end:
                    status = 206
                else:
                    start, end, status = 0, size - 1, 200
            except Exception:  # noqa: BLE001
                start, end, status = 0, size - 1, 200
        length = end - start + 1
        self.send_response(status)
        self.send_header('Content-Type', ctype)
        if inline_name:
            self.send_header('Content-Disposition', inline_name)
        self.send_header('Accept-Ranges', 'bytes')
        self.send_header('Content-Length', str(length))
        if status == 206:
            self.send_header('Content-Range', 'bytes %d-%d/%d' % (start, end, size))
        self.end_headers()
        try:
            with open(target, 'rb') as f:
                f.seek(start)
                remaining = length
                while remaining > 0:
                    chunk = f.read(min(65536, remaining))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
        except Exception:  # noqa: BLE001
            pass

    def _serve_favicon(self):
        """The site icon at the conventional path.

        Browsers ask for `/favicon.ico` when a page has no usable icon link, and some
        of them (bookmarks, caches) go straight for it even when the page has one. The
        app's own favicon is served here so that path never answers 404.
        """
        target = os.path.join(HERE, 'favicon.ico')
        if not os.path.isfile(target):
            return self.send_error(404)
        # Cacheable on purpose: Firefox drops a site icon it receives with `no-store`,
        # and then the bookmark has nothing to show.
        self._icon_cache = True
        with open(target, 'rb') as handle:
            body = handle.read()
        self.send_response(200)
        self.send_header('Content-Type', 'image/x-icon')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _open_path(self, conn, data):
        """Open a stored resource with the app the system associates with it.

        The songbook opens a chart or a tab this way: through the browser the file can
        only be saved as a copy, and Firefox asks every time about a type it does not
        know (`.gp` carries no MIME type on Windows, so it cannot be remembered).
        """
        target = lastfm.media_path(data.get('path') or data.get('url') or '')
        if not target or os.path.splitext(target)[1].lower() not in OPEN_EXTS:
            return self._send_json({'error': 'not_openable'}, 415)
        if not _is_media_allowed(conn, target):
            return self._send_json({'error': 'forbidden'}, 403)
        if not os.path.isfile(target):
            return self._send_json({'error': 'not_found'}, 404)
        # Windows opens the app behind the browser (a background process cannot take
        # the foreground): the taskbar button is flashed so the user knows where the
        # file went without losing the window they are in.
        before = winflash.top_windows()
        try:
            os.startfile(target)          # Windows: the associated app takes over
        except OSError as exc:
            return self._send_json({'error': 'open_failed', 'detail': str(exc)}, 500)
        winflash.flash_new_window(before)
        return self._send_json({'ok': True, 'path': target})

    def _open_external(self, data):
        """Open an http(s) URL in the system's default browser.

        The Edge app window (IniciarPracticeHubApp.vbs) shows the UI in an engine
        that is not the browser the user browses with: window.open there raises
        an Edge tab. Handing the URL to the server lets Windows open it with the
        default browser instead (only http/https; anything else is refused).
        """
        url = str(data.get('url') or '').strip()
        parts = urlparse(url)
        if parts.scheme not in ('http', 'https') or not parts.netloc:
            return self._send_json({'error': 'invalid_url'}, 400)
        before = winflash.top_windows()
        try:
            webbrowser.open(url)
        except Exception as exc:  # noqa: BLE001
            return self._send_json({'error': 'open_failed', 'detail': str(exc)}, 500)
        winflash.flash_new_window(before)
        return self._send_json({'ok': True, 'url': url})

    def _serve_cover(self):
        """Serve the embedded ID3 cover for an allowed local MP3."""
        self._cache_ok = True
        qs = parse_qs(urlparse(self.path).query)
        target = (qs.get('path') or [''])[0]
        target = lastfm.media_path(target)
        if not target or not target.lower().endswith('.mp3'):
            return self._send_json({'error': 'no_path'}, 400)
        conn = db_connect()
        try:
            allowed = _is_media_allowed(conn, target)
        finally:
            conn.close()
        if not allowed:
            return self._send_json({'error': 'forbidden'}, 403)
        if not os.path.isfile(target):
            return self._send_json({'error': 'not_found'}, 404)
        cover = lastfm.read_mp3_cover(target)
        if not cover:
            return self._send_json({'error': 'no_cover'}, 404)
        body = cover['data']
        self.send_response(200)
        self.send_header('Content-Type', cover['mime'])
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'private, max-age=300')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.end_headers()
        try:
            self.wfile.write(body)
        except Exception:  # noqa: BLE001
            pass

    def do_GET(self):
        self._cache_ok = False
        path = urlparse(self.path).path
        if path == '/api/cover':
            return self._serve_cover()
        if path == '/api/media':
            return self._serve_media()
        if path == '/favicon.ico':
            return self._serve_favicon()
        # Icons must be cacheable: Firefox will not keep a site icon it receives with
        # `no-store`, and the bookmark then falls back to the default globe. The `?v=`
        # in the page decides when a new one is fetched.
        if re.search(r'/favicon[^/]*\.(svg|ico|png)$', path, re.I):
            self._icon_cache = True
        if path.startswith('/api/'):
            return self._route_api('GET')
        if self._is_blocked(path):
            return self.send_error(404)
        return super().do_GET()

    def do_POST(self):
        if urlparse(self.path).path.startswith('/api/'):
            return self._route_api('POST')
        return self.send_error(405)

    def do_PUT(self):
        if urlparse(self.path).path.startswith('/api/'):
            return self._route_api('PUT')
        return self.send_error(405)

    def do_DELETE(self):
        if urlparse(self.path).path.startswith('/api/'):
            return self._route_api('DELETE')
        return self.send_error(405)

    def log_message(self, fmt, *args):  # silencio en ventana oculta
        pass


def main():
    # `python server.py [port] [--sandbox]`
    flags = [a for a in sys.argv[1:] if a.startswith('--')]
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    port = int(args[0]) if args else DEFAULT_PORT

    if '--sandbox' in flags:
        dbmod.set_db_path(SANDBOX_DB)
    elif os.environ.get('GPH_DB'):
        dbmod.set_db_path(os.environ['GPH_DB'])

    init_db()
    _prune_id3_backups()
    _start_id3_backup_cleaner()
    global LASTFM_WORKER, LB_WORKER
    LASTFM_WORKER = lastfm.LastfmWorker(sandbox=_sandbox_mode())
    LASTFM_WORKER.start()
    LB_WORKER = listenbrainz.ListenBrainzWorker(sandbox=_sandbox_mode())
    LB_WORKER.start()
    handler = functools.partial(Handler, directory=ROOT)
    with ThreadingHTTPServer(('127.0.0.1', port), handler) as httpd:
        extra = '  [SANDBOX ' + os.path.basename(dbmod.DB_PATH) + ']' if _sandbox_mode() else ''
        print(f'Guitar Practice Hub en http://127.0.0.1:{port}  (root={ROOT})' + extra)
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            if LASTFM_WORKER:
                LASTFM_WORKER.stop()
            if LB_WORKER:
                LB_WORKER.stop()


if __name__ == '__main__':
    main()
