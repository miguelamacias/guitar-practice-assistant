"""ListenBrainz helpers: user token, listen submission and the queue worker.

Last.fm and ListenBrainz are independent services: this module owns the
ListenBrainz side (settings, token check, submission, recent history and its
own worker) and scrobbling.py is the coordinator that fans a confirmed listen
out to whichever services are active.  See docs/pending-LISTENBRAINZ_PLAN.md.
"""
import json
import random
import threading
import time
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from urllib.error import HTTPError

import db

API_URL = 'https://api.listenbrainz.org'
# ListenBrainz asks for a User-Agent naming the app, its version and a contact
# (requests without one may be blocked).  The version lives in js/settings.js,
# so scrobbling.user_agent() fills it in; this constant is only the fallback
# when that cannot be read.
USER_AGENT = 'GuitarPracticeHub (https://github.com/miguelamacias/guitar-practice-assistant)'

SETTING_TOKEN = 'listenbrainz_token'
SETTING_USERNAME = 'listenbrainz_username'
SETTING_ENABLED = 'listenbrainz_enabled'
SETTING_LAST_ERROR = 'listenbrainz_last_error'

SECRET_SETTINGS = {SETTING_TOKEN}

MAX_BATCH = 50
MIN_INTERVAL = 1.0          # the API asks for at most one call per second


def _get(conn, key):
    return (db.get_setting(conn, key) or '').strip()


def _set(conn, key, value):
    db.set_setting(conn, key, '' if value is None else str(value))


def status(conn):
    token = _get(conn, SETTING_TOKEN)
    return {
        'configured': bool(token),
        'username': _get(conn, SETTING_USERNAME),
        'enabled': _get(conn, SETTING_ENABLED) != '0',
        'queue': db.lb_queue_counts(conn),
        'last_error': _get(conn, SETTING_LAST_ERROR),
    }


def set_config(conn, data):
    token = str(data.get('token') or '').strip()
    clear = bool(data.get('clear_token'))
    enabled = data.get('enabled')
    changed = False
    current = _get(conn, SETTING_TOKEN)
    if clear and current:
        _set(conn, SETTING_TOKEN, '')
        changed = True
    elif token and token != current:
        _set(conn, SETTING_TOKEN, token)
        changed = True
    if enabled is not None:
        _set(conn, SETTING_ENABLED, '1' if enabled else '0')
    if changed:
        # A different token invalidates the username and the stored error.
        _set(conn, SETTING_USERNAME, '')
        _set(conn, SETTING_LAST_ERROR, '')
    return status(conn)


def disconnect(conn):
    _set(conn, SETTING_TOKEN, '')
    _set(conn, SETTING_USERNAME, '')
    _set(conn, SETTING_LAST_ERROR, '')
    return status(conn)


def _app_version():
    try:
        import scrobbling
        return scrobbling.app_version()
    except Exception:  # noqa: BLE001
        return '0'


def _user_agent():
    try:
        import scrobbling
        return scrobbling.user_agent()
    except Exception:  # noqa: BLE001
        return USER_AGENT


def _call(method, path, params=None, body=None, token=None, timeout=15):
    """One API call → (http code, parsed json or None, response headers)."""
    url = API_URL + path
    if params:
        url += '?' + urlencode(params)
    headers = {'User-Agent': _user_agent(), 'Accept': 'application/json'}
    if token:
        headers['Authorization'] = 'Token ' + token
    data = None
    if body is not None:
        data = json.dumps(body).encode('utf-8')
        headers['Content-Type'] = 'application/json'
    req = Request(url, data=data, headers=headers, method=method)
    try:
        with urlopen(req, timeout=timeout) as r:
            raw = r.read().decode('utf-8') or 'null'
            try:
                return r.status, json.loads(raw), dict(r.headers or {})
            except Exception:  # noqa: BLE001
                return r.status, None, dict(r.headers or {})
    except HTTPError as e:
        hdrs = dict(e.headers or {})
        try:
            raw = e.read().decode('utf-8') or 'null'
            return e.code, json.loads(raw), hdrs
        except Exception:  # noqa: BLE001
            return e.code, None, hdrs
    except Exception as e:  # noqa: BLE001
        return 0, {'error': str(e)}, {}


def _error_text(body, code):
    if isinstance(body, dict):
        msg = body.get('error') or body.get('message') or ''
        if msg:
            return str(msg)
    return '' if code == 200 else ('HTTP %s' % code)


def validate_token(conn):
    """GET /1/validate-token: checks the saved token and stores the username."""
    token = _get(conn, SETTING_TOKEN)
    if not token:
        return {'ok': False, 'valid': False, 'username': '',
                'error': 'No token saved'}
    code, body, _ = _call('GET', '/1/validate-token', token=token)
    if code == 200 and isinstance(body, dict) and body.get('valid'):
        name = str(body.get('user_name') or '')
        _set(conn, SETTING_USERNAME, name)
        _set(conn, SETTING_LAST_ERROR, '')
        return {'ok': True, 'valid': True, 'username': name, 'error': ''}
    detail = _error_text(body, code)
    _set(conn, SETTING_LAST_ERROR, detail)
    return {'ok': False, 'valid': False, 'username': '', 'error': detail}


def submit_listens(token, rows):
    """POST /1/submit-listens for a batch of queued listens."""
    payload = []
    for row in rows[:MAX_BATCH]:
        meta = {
            'artist_name': row.get('artist', ''),
            'track_name': row.get('track', ''),
        }
        if row.get('album'):
            meta['release_name'] = row['album']
        info = {
            'media_player': 'Guitar Practice Hub',
            'submission_client': 'Guitar Practice Hub',
            'submission_client_version': _app_version(),
        }
        if int(row.get('duration') or 0) > 0:
            info['duration_ms'] = int(row['duration']) * 1000
        meta['additional_info'] = info
        payload.append({'listened_at': int(row.get('started_at') or 0),
                        'track_metadata': meta})
    body = {'listen_type': 'single' if len(payload) == 1 else 'import',
            'payload': payload}
    return _call('POST', '/1/submit-listens', body=body, token=token)


def _recent_limit(value):
    try:
        n = int(value)
    except (TypeError, ValueError):
        n = 25
    return max(1, min(50, n))


def recent_listens(conn, limit=25):
    """The user's latest listens; GET /1/user/<name>/listens is public."""
    username = _get(conn, SETTING_USERNAME)
    if not username:
        return {'ok': False, 'error': 'not_connected'}
    code, body, _ = _call('GET', '/1/user/%s/listens' % username,
                          params={'count': _recent_limit(limit)})
    payload = (body or {}).get('payload') if isinstance(body, dict) else None
    if code != 200 or not isinstance(payload, dict):
        return {'ok': False, 'error': _error_text(body, code)}
    tracks = []
    for item in (payload.get('listens') or []):
        if not isinstance(item, dict) or item.get('playing_now'):
            continue
        try:
            played_at = int(item.get('listened_at') or 0)
        except (TypeError, ValueError):
            continue
        meta = item.get('track_metadata') or {}
        artist = str(meta.get('artist_name') or '')
        track = str(meta.get('track_name') or '')
        if not played_at or not artist or not track:
            continue
        tracks.append({'artist': artist, 'track': track,
                       'album': str(meta.get('release_name') or ''),
                       'played_at': played_at})
    return {'ok': True, 'tracks': tracks}


def _backoff(attempts):
    base = min(2 ** max(1, int(attempts)), 300)
    return base * (0.7 + random.random() * 0.6)


class ListenBrainzWorker(threading.Thread):
    """Daemon that sends pending listens and persists retries in SQLite."""

    def __init__(self, sandbox=False):
        super().__init__(name='listenbrainz-worker', daemon=True)
        self.sandbox = bool(sandbox)
        self._stop_event = threading.Event()
        self._wake = threading.Event()

    def stop(self):
        self._stop_event.set()
        self._wake.set()

    def wake(self):
        self._wake.set()

    def _wait(self, seconds):
        self._wake.wait(timeout=max(0.1, seconds))
        self._wake.clear()

    def run(self):
        while not self._stop_event.is_set():
            delay = 30
            try:
                if not self.sandbox:
                    delay = self._tick()
            except Exception as exc:  # noqa: BLE001
                delay = 30
                try:
                    conn = db.db_connect()
                    try:
                        _set(conn, SETTING_LAST_ERROR, 'worker: %s' % exc)
                    finally:
                        conn.close()
                except Exception:  # noqa: BLE001
                    pass
            self._wait(delay)

    def _tick(self):
        conn = db.db_connect()
        try:
            token = _get(conn, SETTING_TOKEN)
            enabled = _get(conn, SETTING_ENABLED) != '0'
            if not (token and enabled):
                return 30
            rows = db.lb_pending(conn, MAX_BATCH)
            if not rows:
                return 30
            code, body, headers = submit_listens(token, rows)
            self._apply(conn, rows, code, body, headers)
            return MIN_INTERVAL
        finally:
            conn.close()

    def _apply(self, conn, rows, code, body, headers):
        error = (body or {}).get('error') if isinstance(body, dict) else None
        if code == 200:
            for row in rows:
                db.lb_update_listen(conn, row['id'], 'sent')
            _set(conn, SETTING_LAST_ERROR, '')
            return
        if code == 401:
            detail = str(error or 'Invalid authorization token.')
            for row in rows:
                db.lb_update_listen(conn, row['id'], 'needs_auth', detail,
                                    int(row.get('attempts') or 0), 0)
            _set(conn, SETTING_LAST_ERROR, detail)
            return
        if code == 429:
            now = int(time.time())
            try:
                wait = max(1, int(headers.get('X-RateLimit-Reset-In') or 60))
            except (TypeError, ValueError):
                wait = 60
            for row in rows:
                db.lb_update_listen(conn, row['id'], 'pending', 'rate limited',
                                    int(row.get('attempts') or 0), now + wait)
            _set(conn, SETTING_LAST_ERROR, 'ListenBrainz rate limit; waiting')
            return
        if 400 <= code < 500:
            detail = _error_text(body, code)
            for row in rows:
                db.lb_update_listen(conn, row['id'], 'failed', detail,
                                    int(row.get('attempts') or 0) + 1, 0)
            _set(conn, SETTING_LAST_ERROR, detail)
            return
        # No answer (code 0) or a 5xx: the rows stay pending with a growing
        # backoff.  A down network or a server hiccup is not the listen's
        # fault, so this never walks towards 'failed'.
        detail = _error_text(body, code)
        now = int(time.time())
        for row in rows:
            attempts = int(row.get('attempts') or 0) + 1
            db.lb_update_listen(conn, row['id'], 'pending', detail, attempts,
                                int(now + _backoff(attempts)))
        _set(conn, SETTING_LAST_ERROR, detail)
