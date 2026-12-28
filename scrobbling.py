"""Scrobbling coordinator: one confirmed listen, fanned out to every active
service (Last.fm and/or ListenBrainz).

The validation is the one the automatic scrobbler always had: a local MP3 the
app allows, complete ID3 tags (artist, title, album), at least MIN_DURATION
long and half the track or four minutes played.  ListenBrainz gets the same
floor so practice loops are never submitted either.
"""
import math
import os
import re
import time
import uuid

import db
import lastfm
import listenbrainz

SERVICES = ('lastfm', 'listenbrainz')
_VERSION_RE = re.compile(r"const\s+VERSION\s*=\s*'([^']+)'")
_app_version = None


def app_version():
    """The app version as declared in js/settings.js (its only home)."""
    global _app_version
    if _app_version is None:
        version = '0'
        try:
            path = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                                'js', 'settings.js')
            with open(path, 'r', encoding='utf-8') as f:
                m = _VERSION_RE.search(f.read())
            if m:
                version = m.group(1)
        except OSError:
            pass
        _app_version = version
    return _app_version


def user_agent():
    return ('GuitarPracticeHub/%s (https://github.com/miguelamacias/'
            'guitar-practice-assistant)' % app_version())


def _setting(conn, key):
    return (db.get_setting(conn, key) or '').strip()


def active_services(conn):
    """Services enabled and ready to receive listens, in a fixed order."""
    out = []
    if (_setting(conn, lastfm.SETTING_ENABLED) != '0'
            and _setting(conn, lastfm.SETTING_API_KEY)
            and _setting(conn, lastfm.SETTING_API_SECRET)
            and _setting(conn, lastfm.SETTING_SESSION)):
        out.append('lastfm')
    if (_setting(conn, listenbrainz.SETTING_ENABLED) != '0'
            and _setting(conn, listenbrainz.SETTING_TOKEN)):
        out.append('listenbrainz')
    return out


def _free_timestamp(conn, ts):
    """started_at that no pending row in either queue already carries."""
    for _ in range(30):
        if not db.scrobble_timestamp_taken(conn, ts):
            break
        ts += 1
    return ts


def _enqueue(conn, item, services):
    queued = {}
    ids = {}
    for svc in services:
        if svc == 'lastfm':
            queued[svc] = db.lastfm_enqueue_scrobble(conn, item)
        else:
            queued[svc] = db.lb_enqueue_listen(conn, item)
        ids[svc] = item['id']
    return queued, ids


def prepare_play(conn, data):
    """Validate a play reported by the player and queue it for every service."""
    services = active_services(conn)
    if not services:
        return {'queued': False, 'reason': 'no_service'}
    data = data if isinstance(data, dict) else {}
    now = int(time.time())
    play_id = str(data.get('play_id') or '').strip()[:64] or uuid.uuid4().hex
    path = lastfm.validate_mp3(
        conn, lastfm.media_path(data.get('url') or data.get('path')))
    if not path:
        return {'queued': False, 'reason': 'not_local_mp3'}
    tags = lastfm.read_mp3_tags(path)
    missing = [k for k in ('artist', 'title', 'album') if not tags.get(k)]
    if missing:
        return {'queued': False, 'reason': 'missing_tags', 'missing': missing}
    try:
        duration = float(data.get('duration') or 0)
        played = float(data.get('played_seconds') or 0)
        started = int(float(data.get('started_at') or 0))
    except (TypeError, ValueError):
        return {'queued': False, 'reason': 'bad_numbers'}
    if not math.isfinite(duration) or not math.isfinite(played):
        return {'queued': False, 'reason': 'bad_numbers'}
    if duration < lastfm.MIN_DURATION:
        return {'queued': False, 'reason': 'duration_lt_min',
                'min_duration': lastfm.MIN_DURATION}
    threshold = min(duration * 0.5, 240)
    if played < threshold:
        return {'queued': False, 'reason': 'not_played_enough',
                'threshold': round(threshold, 1)}
    if not started:
        started = now
    if started < now - 14 * 86400:
        return {'queued': False, 'reason': 'too_old'}
    if started > now + 300:
        return {'queued': False, 'reason': 'bad_timestamp'}
    item = {
        'id': play_id, 'path': path,
        'artist': tags['artist'], 'track': tags['title'], 'album': tags['album'],
        'duration': int(round(duration)), 'started_at': _free_timestamp(conn, started),
        'played_seconds': int(round(played)),
    }
    queued, ids = _enqueue(conn, item, services)
    return {'queued': queued, 'ids': ids, 'duplicate': not any(queued.values()),
            'artist': item['artist'], 'track': item['track'],
            'album': item['album']}


def _clean_text(value):
    return ' '.join(str(value or '').split())[:lastfm.MAX_FIELD]


def queue_manual(conn, data):
    """Validate a manual scrobble from the widget and fan it out."""
    services = active_services(conn)
    if not services:
        return {'queued': False, 'reason': 'no_service'}
    data = data if isinstance(data, dict) else {}
    artist = _clean_text(data.get('artist'))
    title = _clean_text(data.get('title') or data.get('track'))
    album = _clean_text(data.get('album'))
    missing = [name for name, value in (('artist', artist), ('title', title))
               if not value]
    if missing:
        return {'queued': False, 'reason': 'missing_fields', 'missing': missing}
    try:
        duration = int(float(data.get('duration') or 0))
    except (TypeError, ValueError):
        return {'queued': False, 'reason': 'bad_numbers'}
    duration = max(0, min(86400, duration))
    path = ''
    if data.get('path'):
        path = lastfm.validate_mp3(conn, lastfm.media_path(data.get('path'))) or ''
    item = {
        'id': 'manual-' + uuid.uuid4().hex, 'path': path,
        'artist': artist, 'track': title, 'album': album,
        'duration': duration, 'started_at': _free_timestamp(conn, int(time.time())),
        'played_seconds': 0,
    }
    queued, ids = _enqueue(conn, item, services)
    return {'queued': queued, 'ids': ids, 'duplicate': not any(queued.values()),
            'artist': artist, 'track': title, 'album': album}


def recent_tracks(conn, limit=25):
    """Recent listens: the ListenBrainz history when there is a username,
    otherwise the app's own log of what Last.fm confirmed."""
    if _setting(conn, listenbrainz.SETTING_USERNAME):
        r = listenbrainz.recent_listens(conn, limit)
        if r.get('ok'):
            return {'ok': True, 'source': 'listenbrainz', 'tracks': r['tracks']}
    r = lastfm.recent_tracks(conn, limit)
    r['source'] = 'app'
    return r


def status_of(conn, sid):
    """Per-service queue status of one listen id, or None when unknown."""
    sid = str(sid or '')
    if not sid:
        return None
    row_l = db.lastfm_get_scrobble(conn, sid)
    row_b = db.lb_get_listen(conn, sid)
    if not row_l and not row_b:
        return None
    out = {'id': sid, 'lastfm': None, 'listenbrainz': None}
    if row_l:
        out['lastfm'] = {'status': row_l['status'],
                         'last_error': row_l.get('last_error') or ''}
    if row_b:
        out['listenbrainz'] = {'status': row_b['status'],
                               'last_error': row_b.get('last_error') or ''}
    return out
