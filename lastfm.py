"""Last.fm scrobbling helpers: ID3 tags, API client, auth and queue worker.

Everything stays on the local server: the browser never sees the API secret or
the session key.  The live queue is SQLite (lastfm_scrobbles) so a server
restart or a network failure never loses a confirmed play.
"""
import hashlib
import json
import math
import os
import random
import threading
import time
import uuid
from urllib.parse import urlencode, urlparse, parse_qs, unquote
from urllib.request import Request, urlopen
from urllib.error import HTTPError

import db
import media_duration

API_URL = 'https://ws.audioscrobbler.com/2.0/'
AUTH_URL = 'https://www.last.fm/api/auth/'
USER_AGENT = 'GuitarPracticeHub/1.5.6 (https://github.com/miguelamacias/guitar-practice-assistant)'
MIN_DURATION = 120                 # "more than 1:59": a 2:00 track is eligible
MAX_BATCH = 50
AUTH_TIMEOUT = 300

SETTING_API_KEY = 'lastfm_api_key'
SETTING_API_SECRET = 'lastfm_api_secret'
SETTING_SESSION = 'lastfm_session_key'
SETTING_USERNAME = 'lastfm_username'
SETTING_ENABLED = 'lastfm_enabled'
SETTING_PENDING_TOKEN = 'lastfm_pending_token'
SETTING_PENDING_AT = 'lastfm_pending_at'
SETTING_LAST_ERROR = 'lastfm_last_error'

SECRET_SETTINGS = {
    SETTING_API_SECRET, SETTING_SESSION, SETTING_PENDING_TOKEN,
}


def _get(conn, key):
    return (db.get_setting(conn, key) or '').strip()


def _set(conn, key, value):
    db.set_setting(conn, key, '' if value is None else str(value))


def status(conn):
    api_key = _get(conn, SETTING_API_KEY)
    secret_set = bool(_get(conn, SETTING_API_SECRET))
    session = bool(_get(conn, SETTING_SESSION))
    token = bool(_get(conn, SETTING_PENDING_TOKEN))
    enabled = _get(conn, SETTING_ENABLED) != '0'
    return {
        'configured': bool(api_key and secret_set),
        'api_key': api_key,
        'api_secret_set': secret_set,
        'authenticated': session,
        'username': _get(conn, SETTING_USERNAME),
        'enabled': enabled,
        'auth_pending': token,
        'min_duration': MIN_DURATION,
        'queue': db.lastfm_queue_counts(conn),
        'last_error': _get(conn, SETTING_LAST_ERROR),
    }


def set_config(conn, data):
    api_key = str(data.get('api_key') or '').strip()
    api_secret = str(data.get('api_secret') or '').strip()
    clear_secret = bool(data.get('clear_secret'))
    enabled = data.get('enabled')
    changed = False
    current_key = _get(conn, SETTING_API_KEY)
    current_secret = _get(conn, SETTING_API_SECRET)
    if api_key and api_key != current_key:
        _set(conn, SETTING_API_KEY, api_key)
        changed = True
    if clear_secret and current_secret:
        _set(conn, SETTING_API_SECRET, '')
        changed = True
    elif api_secret and api_secret != current_secret:
        _set(conn, SETTING_API_SECRET, api_secret)
        changed = True
    if enabled is not None:
        _set(conn, SETTING_ENABLED, '1' if enabled else '0')
    if changed:
        # A new key/secret invalidates the previous Last.fm session.
        _set(conn, SETTING_SESSION, '')
        _set(conn, SETTING_USERNAME, '')
        _set(conn, SETTING_PENDING_TOKEN, '')
        _set(conn, SETTING_PENDING_AT, '')
        _set(conn, SETTING_LAST_ERROR, '')
    return status(conn)


def disconnect(conn):
    _set(conn, SETTING_SESSION, '')
    _set(conn, SETTING_USERNAME, '')
    _set(conn, SETTING_PENDING_TOKEN, '')
    _set(conn, SETTING_PENDING_AT, '')
    _set(conn, SETTING_LAST_ERROR, '')
    return status(conn)

# ----------------------------- ID3 tags -----------------------------

_TAG_CACHE = {}
_TAG_LOCK = threading.Lock()
_MAX_TAG_BYTES = 4 * 1024 * 1024

# ID3v2.2 PIC stores a three-letter format instead of a MIME string.
_PIC_MIME = {'JPG': 'image/jpeg', 'JPEG': 'image/jpeg', 'PNG': 'image/png',
             'GIF': 'image/gif', 'BMP': 'image/bmp'}


def _syncsafe(raw):
    if len(raw) != 4:
        return 0
    return ((raw[0] & 0x7f) << 21) | ((raw[1] & 0x7f) << 14) | \
        ((raw[2] & 0x7f) << 7) | (raw[3] & 0x7f)


def _decode_text(payload):
    if not payload:
        return ''
    enc = payload[0]
    raw = payload[1:]
    try:
        if enc == 0:
            text = raw.decode('latin-1', errors='replace')
        elif enc == 1:
            try:
                text = raw.decode('utf-16', errors='replace')
            except UnicodeError:
                text = raw.decode('utf-16-le', errors='replace')
        elif enc == 2:
            text = raw.decode('utf-16-be', errors='replace')
        elif enc == 3:
            text = raw.decode('utf-8', errors='replace')
        else:
            text = raw.decode('latin-1', errors='replace')
    except Exception:  # noqa: BLE001
        return ''
    text = text.replace('\ufeff', '')
    parts = [p.strip() for p in text.split('\x00') if p.strip()]
    return parts[0] if parts else ''


def _read_id3(path):
    tags = {'artist': '', 'title': '', 'album': ''}
    try:
        with open(path, 'rb') as f:
            head = f.read(10)
            if len(head) == 10 and head[:3] == b'ID3':
                version = head[3]
                flags = head[5]
                size = _syncsafe(head[6:10])
                data = f.read(min(size, _MAX_TAG_BYTES))
                if flags & 0x80:
                    data = data.replace(b'\xff\x00', b'\xff')
                pos = 0
                if flags & 0x40 and len(data) >= 4:
                    pos = _syncsafe(data[:4]) if version == 4 else \
                        4 + int.from_bytes(data[:4], 'big')
                ids = {'TIT2': 'title', 'TPE1': 'artist', 'TALB': 'album',
                       'TT2': 'title', 'TP1': 'artist', 'TAL': 'album'}
                while pos + 6 <= len(data):
                    if data[pos] == 0:
                        break
                    if version == 2:
                        fid = data[pos:pos + 3].decode('latin-1', errors='replace')
                        fsize = int.from_bytes(data[pos + 3:pos + 6], 'big')
                        hdr = 6
                    else:
                        fid = data[pos:pos + 4].decode('latin-1', errors='replace')
                        if version == 4:
                            fsize = _syncsafe(data[pos + 4:pos + 8])
                        else:
                            fsize = int.from_bytes(data[pos + 4:pos + 8], 'big')
                        hdr = 10
                    if fsize <= 0 or pos + hdr + fsize > len(data):
                        break
                    key = ids.get(fid)
                    if key:
                        tags[key] = _decode_text(data[pos + hdr:pos + hdr + fsize])
                    pos += hdr + fsize
            if not all(tags.values()):
                f.seek(-128, os.SEEK_END)
                tail = f.read(128)
                if len(tail) == 128 and tail[:3] == b'TAG':
                    if not tags['title']:
                        tags['title'] = tail[3:33].decode('latin-1', errors='replace').strip('\x00 ')
                    if not tags['artist']:
                        tags['artist'] = tail[33:63].decode('latin-1', errors='replace').strip('\x00 ')
                    if not tags['album']:
                        tags['album'] = tail[63:93].decode('latin-1', errors='replace').strip('\x00 ')
    except Exception:  # noqa: BLE001
        return tags
    return tags


def read_mp3_tags(path):
    """Read artist/title/album from ID3v2 (or ID3v1) with a small cache."""
    try:
        st = os.stat(path)
        key = (os.path.abspath(path), st.st_size, st.st_mtime_ns)
    except OSError:
        return {'artist': '', 'title': '', 'album': ''}
    with _TAG_LOCK:
        cached = _TAG_CACHE.get(key)
    if cached is not None:
        return dict(cached)
    tags = _read_id3(path)
    with _TAG_LOCK:
        if len(_TAG_CACHE) > 2000:
            _TAG_CACHE.clear()
        _TAG_CACHE[key] = dict(tags)
    return tags


_DUR_CACHE = {}
_DUR_LOCK = threading.Lock()


def _mp3_duration(path):
    """Length in seconds from the file header, cached by (path, size, mtime)."""
    try:
        st = os.stat(path)
        key = (os.path.abspath(path), st.st_size, st.st_mtime_ns)
    except OSError:
        return 0.0
    with _DUR_LOCK:
        cached = _DUR_CACHE.get(key)
    if cached is not None:
        return cached
    try:
        value = float(media_duration.duration_seconds(path) or 0)
    except Exception:  # noqa: BLE001
        value = 0.0
    with _DUR_LOCK:
        if len(_DUR_CACHE) > 2000:
            _DUR_CACHE.clear()
        _DUR_CACHE[key] = value
    return value


def _cover_description_end(data, start, encoding):
    """Offset of the null terminator of an APIC description."""
    if encoding in (1, 2):          # UTF-16 / UTF-16BE: 2-byte terminator
        i = start
        while i + 1 < len(data):
            if data[i] == 0 and data[i + 1] == 0:
                return i
            i += 2
        return -1
    return data.find(b'\x00', start)


def _cover_mime(declared, data):
    """Prefer the image magic bytes; fall back to the declared MIME."""
    if data[:3] == b'\xff\xd8\xff':
        return 'image/jpeg'
    if data[:8] == b'\x89PNG\r\n\x1a\n':
        return 'image/png'
    if data[:6] in (b'GIF87a', b'GIF89a'):
        return 'image/gif'
    if data[:4] == b'RIFF' and data[8:12] == b'WEBP':
        return 'image/webp'
    if data[:2] == b'BM':
        return 'image/bmp'
    mime = (declared or '').strip().lower().split(';', 1)[0]
    if mime in ('image/jpg', 'image/pjpeg'):
        mime = 'image/jpeg'
    return mime if mime.startswith('image/') else 'image/jpeg'


def _parse_cover_frame(payload, version):
    """Return (picture_type, mime, image_bytes) from an APIC/PIC frame."""
    if not payload or len(payload) < 4:
        return None
    encoding = payload[0]
    if version == 2:                # PIC: encoding, 3-byte format, type, desc, data
        declared = _PIC_MIME.get(
            payload[1:4].decode('latin-1', errors='replace').strip('\x00 ').upper(), '')
        if len(payload) < 5:
            return None
        picture_type = payload[4]
        desc_start = 5
    else:                           # APIC: encoding, MIME\0, type, desc, data
        mime_end = payload.find(b'\x00', 1)
        if mime_end < 0 or mime_end + 1 >= len(payload):
            return None
        declared = payload[1:mime_end].decode('latin-1', errors='replace').strip()
        picture_type = payload[mime_end + 1]
        desc_start = mime_end + 2
    desc_end = _cover_description_end(payload, desc_start, encoding)
    if desc_end < 0:
        return None
    image_start = desc_end + (2 if encoding in (1, 2) else 1)
    image = payload[image_start:]
    if not image:
        return None
    return picture_type, _cover_mime(declared, image), image


def read_mp3_cover(path):
    """Return {'mime', 'data'} for an embedded ID3 cover, or None.

    A front-cover APIC (type 3) wins; otherwise the first embedded picture is
    used. ID3v2.2 PIC and ID3v2.3/v2.4 APIC are supported. ID3v1 has no art.
    """
    try:
        with open(path, 'rb') as f:
            head = f.read(10)
            if len(head) != 10 or head[:3] != b'ID3':
                return None
            version = head[3]
            flags = head[5]
            size = _syncsafe(head[6:10])
            data = f.read(min(size, _MAX_TAG_BYTES))
            if flags & 0x80:
                data = data.replace(b'\xff\x00', b'\xff')
            pos = 0
            if flags & 0x40 and len(data) >= 4:
                pos = _syncsafe(data[:4]) if version == 4 else \
                    4 + int.from_bytes(data[:4], 'big')
            fallback = None
            while pos + 6 <= len(data):
                if data[pos] == 0:
                    break
                if version == 2:
                    fid = data[pos:pos + 3].decode('latin-1', errors='replace')
                    fsize = int.from_bytes(data[pos + 3:pos + 6], 'big')
                    hdr = 6
                else:
                    fid = data[pos:pos + 4].decode('latin-1', errors='replace')
                    if version == 4:
                        fsize = _syncsafe(data[pos + 4:pos + 8])
                    else:
                        fsize = int.from_bytes(data[pos + 4:pos + 8], 'big')
                    hdr = 10
                if fsize <= 0 or pos + hdr + fsize > len(data):
                    break
                if fid in ('APIC', 'PIC'):
                    parsed = _parse_cover_frame(data[pos + hdr:pos + hdr + fsize], version)
                    if parsed:
                        picture_type, mime, image = parsed
                        if picture_type == 3:       # front cover
                            return {'mime': mime, 'data': image}
                        if fallback is None:
                            fallback = {'mime': mime, 'data': image}
                pos += hdr + fsize
            return fallback
    except Exception:  # noqa: BLE001
        return None


_ID3_TEXT_FIELDS = {'TIT2': 'title', 'TPE1': 'artist', 'TALB': 'album'}


def _syncsafe_bytes(value):
    value = max(0, min(0x0fffffff, int(value)))
    return bytes(((value >> 21) & 0x7f, (value >> 14) & 0x7f,
                  (value >> 7) & 0x7f, value & 0x7f))


def _id3_frame(fid, payload, version):
    size = _syncsafe_bytes(len(payload)) if version == 4 else \
        int(len(payload)).to_bytes(4, 'big')
    return fid.encode('latin-1') + size + b'\x00\x00' + payload


def _id3_text_frame(fid, text, version):
    # v2.3 readers do not all understand UTF-8 text frames, so use the
    # UTF-16 BOM form there; v2.4 uses UTF-8.
    payload = (b'\x03' + text.encode('utf-8')) if version == 4 else \
        (b'\x01' + text.encode('utf-16'))
    return _id3_frame(fid, payload, version)


def _id3_apic_frame(image, mime, version):
    mime = (mime or 'image/jpeg').lower()
    payload = b'\x03' + mime.encode('latin-1', errors='replace') + b'\x00' + \
        b'\x03' + b'\x00' + image
    return _id3_frame('APIC', payload, version)


def _existing_id3_frames(data, version, flags, drop_ids=None):
    """Return raw non-target frames from an ID3v2.3/2.4 tag.

    The caller only needs to preserve metadata it does not edit. Frames with a
    malformed size stop preservation; the audio stream itself is never touched.
    """
    frames = []
    pos = 0
    if flags & 0x40:
        if version == 4:
            if len(data) < 4:
                return frames
            pos = _syncsafe(data[:4])
        else:
            if len(data) < 4:
                return frames
            pos = 4 + int.from_bytes(data[:4], 'big')
    while pos + 10 <= len(data):
        if data[pos] == 0:
            break
        fid = data[pos:pos + 4].decode('latin-1', errors='replace')
        size = _syncsafe(data[pos + 4:pos + 8]) if version == 4 else \
            int.from_bytes(data[pos + 4:pos + 8], 'big')
        end = pos + 10 + size
        if not fid.strip('\x00') or size <= 0 or end > len(data):
            break
        if fid not in (drop_ids or set()):
            frames.append(data[pos:end])
        pos = end
    return frames


def write_mp3_tags(path, title=None, artist=None, album=None,
                   cover=None, cover_mime='image/jpeg'):
    """Rewrite MP3 ID3v2 tags while preserving untouched frames and audio.

    Text fields with value None are preserved; an empty string removes that
    frame. `cover` is new image bytes, or None to preserve the existing APIC.
    The caller is responsible for validating/allowing the path and making a
    backup before calling this function.
    """
    try:
        with open(path, 'rb') as f:
            head = f.read(10)
            old_version = 0
            old_size = 0
            old_flags = 0
            old_end = 0
            old_data = b''
            v1 = None
            if len(head) == 10 and head[:3] == b'ID3':
                old_version = head[3]
                old_flags = head[5]
                old_size = _syncsafe(head[6:10])
                old_end = 10 + old_size
                f.seek(10)
                old_data = f.read(old_size)
            f.seek(0, os.SEEK_END)
            total = f.tell()
            if total >= 128:
                f.seek(-128, os.SEEK_END)
                tail = f.read(128)
                if len(tail) == 128 and tail[:3] == b'TAG':
                    v1 = bytearray(tail)
        if old_end > total:
            return {'ok': False, 'error': 'bad_id3_header'}

        version = 4 if old_version == 4 else 3
        values = {'title': title, 'artist': artist, 'album': album}
        drop_ids = {fid for fid, key in _ID3_TEXT_FIELDS.items()
                    if values[key] is not None}
        if cover is not None:
            drop_ids.add('APIC')
        frames = []
        if old_version in (3, 4):
            data = old_data
            if old_flags & 0x80:
                data = data.replace(b'\xff\x00', b'\xff')
            frames = _existing_id3_frames(data, old_version, old_flags,
                                          drop_ids=drop_ids)
        for fid, key in _ID3_TEXT_FIELDS.items():
            value = values[key]
            if value is None:
                continue
            value = str(value)
            if value:
                frames.append(_id3_text_frame(fid, value, version))
        if cover is not None:
            frames.append(_id3_apic_frame(cover, cover_mime, version))
        elif old_version == 2:
            # ID3v2.2 has no APIC frame. Preserve its cover as a new APIC.
            old_cover = read_mp3_cover(path)
            if old_cover:
                frames.append(_id3_apic_frame(old_cover['data'],
                                              old_cover['mime'], version))

        tag_body = b''.join(frames) + b'\x00' * 1024
        tag = b'ID3' + bytes((version, 0, 0)) + _syncsafe_bytes(len(tag_body)) + tag_body
        tmp = path + '.id3tmp-' + uuid.uuid4().hex
        try:
            with open(path, 'rb') as src, open(tmp, 'wb') as dst:
                src.seek(old_end)
                dst.write(tag)
                while True:
                    chunk = src.read(1024 * 1024)
                    if not chunk:
                        break
                    dst.write(chunk)
                if v1 is not None:
                    for key, start, end in (
                            ('title', 3, 33), ('artist', 33, 63),
                            ('album', 63, 93)):
                        if values[key] is not None:
                            text = str(values[key]).encode('latin-1',
                                                           errors='replace')[:30]
                            v1[start:end] = text.ljust(30, b'\x00')
                    dst.seek(-128, os.SEEK_END)
                    dst.write(v1)
            replaced = False
            for attempt in range(3):
                try:
                    os.replace(tmp, path)
                    replaced = True
                    break
                except PermissionError:
                    if attempt == 2:
                        # Windows can keep the media file open while the
                        # browser is streaming it. Rewriting the same file in
                        # place avoids the delete/rename lock; the backup is
                        # already verified by the caller.
                        try:
                            with open(tmp, 'rb') as src, open(path, 'r+b') as dst:
                                dst.seek(0)
                                while True:
                                    chunk = src.read(1024 * 1024)
                                    if not chunk:
                                        break
                                    dst.write(chunk)
                                dst.truncate()
                            replaced = True
                        except OSError:
                            raise
                    else:
                        time.sleep(0.12)
            if not replaced:
                raise OSError('replace_failed')
        finally:
            if os.path.exists(tmp):
                try:
                    os.remove(tmp)
                except OSError:
                    pass
        return {'ok': True, 'path': path}
    except Exception as e:  # noqa: BLE001
        return {'ok': False, 'error': 'write_failed', 'detail': str(e)}


def media_path(value):
    """Extract an absolute local file from /api/media?path=... or a path.

    The stored forms are ROOT-relative (or legacy absolute); db.media_abs does
    the resolution so the folder stays portable.
    """
    return db.media_abs(value)


def validate_mp3(conn, path):
    if not path or not path.lower().endswith('.mp3'):
        return ''
    ap = os.path.abspath(path)
    if not os.path.isfile(ap):
        return ''
    try:
        if not db._is_media_allowed(conn, ap):
            return ''
    except Exception:  # noqa: BLE001
        return ''
    return ap


def track_meta(conn, value, duration=None):
    path = validate_mp3(conn, media_path(value))
    if not path:
        return {'ok': False, 'reason': 'not_local_mp3'}
    tags = read_mp3_tags(path)
    missing = [k for k in ('artist', 'title', 'album') if not tags.get(k)]
    out = {'ok': not missing, 'path': path, 'artist': tags['artist'],
           'title': tags['title'], 'album': tags['album'],
           'missing': missing, 'min_duration': MIN_DURATION}
    if missing:
        out['reason'] = 'missing_tags'
        return out
    if duration is not None:
        try:
            if float(duration) < MIN_DURATION:
                out.update({'ok': False, 'reason': 'duration_lt_min'})
        except (TypeError, ValueError):
            pass
    return out


def mp3_candidates(conn):
    """Local MP3s the app already holds that satisfy the scrobble rules.

    Same conditions as the automatic scrobbler: a local, allowed MP3 with
    artist, title and album in its tags and at least MIN_DURATION long. The
    path comes back in the ROOT-relative stored form.
    """
    seen = set()
    out = []
    for value in db.mp3_references(conn):
        path = validate_mp3(conn, media_path(value))
        if not path:
            continue
        key = os.path.normcase(path)
        if key in seen:
            continue
        seen.add(key)
        tags = read_mp3_tags(path)
        if not all(tags.get(k) for k in ('artist', 'title', 'album')):
            continue
        duration = int(round(_mp3_duration(path)))
        if duration < MIN_DURATION:
            continue
        out.append({'path': db.media_store(path), 'artist': tags['artist'],
                    'title': tags['title'], 'album': tags['album'],
                    'duration': duration})
    out.sort(key=lambda t: (t['artist'].casefold(), t['title'].casefold()))
    return out


# ----------------------------- Last.fm API -----------------------------

def build_api_sig(params, secret):
    signed = {k: str(v) for k, v in params.items()
              if k not in ('format', 'callback')}
    payload = ''.join(k + signed[k] for k in sorted(signed)) + secret
    return hashlib.md5(payload.encode('utf-8')).hexdigest()


def _error_text(data):
    if isinstance(data, dict):
        msg = data.get('message') or data.get('error') or ''
        code = data.get('error')
        if code is not None:
            return ('error %s: %s' % (code, msg)).strip()
        return str(msg)
    return ''


def _call(params, secret=None, http_method='GET', timeout=15):
    params = dict(params)
    params.setdefault('format', 'json')
    if secret is not None:
        params['api_sig'] = build_api_sig(params, secret)
    body = urlencode(params).encode('utf-8')
    headers = {'User-Agent': USER_AGENT, 'Accept': 'application/json'}
    try:
        if http_method == 'POST':
            headers['Content-Type'] = 'application/x-www-form-urlencoded'
            req = Request(API_URL, data=body, headers=headers, method='POST')
        else:
            req = Request(API_URL + '?' + body.decode('utf-8'), headers=headers)
        with urlopen(req, timeout=timeout) as r:
            raw = r.read().decode('utf-8') or 'null'
            try:
                return r.status, json.loads(raw)
            except Exception:  # noqa: BLE001
                return r.status, None
    except HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode('utf-8') or 'null')
        except Exception:  # noqa: BLE001
            return e.code, None
    except Exception as e:  # noqa: BLE001
        return 0, {'error': 'network', 'message': str(e)}


def auth_start(conn):
    api_key = _get(conn, SETTING_API_KEY)
    api_secret = _get(conn, SETTING_API_SECRET)
    if not api_key or not api_secret:
        return {'ok': False, 'error': 'not_configured'}
    status_code, body = _call({'method': 'auth.getToken', 'api_key': api_key})
    token = (body or {}).get('token') if isinstance(body, dict) else None
    if status_code != 200 or not token:
        err = _error_text(body) or ('HTTP %s' % status_code)
        return {'ok': False, 'error': 'auth_start_failed', 'detail': err}
    _set(conn, SETTING_PENDING_TOKEN, token)
    _set(conn, SETTING_PENDING_AT, int(time.time()))
    auth_url = AUTH_URL + '?' + urlencode({'api_key': api_key, 'token': token})
    return {'ok': True, 'auth_url': auth_url}


def auth_status(conn):
    api_key = _get(conn, SETTING_API_KEY)
    api_secret = _get(conn, SETTING_API_SECRET)
    token = _get(conn, SETTING_PENDING_TOKEN)
    if not token:
        out = status(conn)
        out['auth_state'] = 'connected' if out['authenticated'] else 'none'
        return out
    try:
        started = int(_get(conn, SETTING_PENDING_AT) or 0)
    except ValueError:
        started = 0
    if not started or int(time.time()) - started > AUTH_TIMEOUT:
        _set(conn, SETTING_PENDING_TOKEN, '')
        _set(conn, SETTING_PENDING_AT, '')
        out = status(conn)
        out['auth_state'] = 'expired'
        return out
    status_code, body = _call({
        'method': 'auth.getSession',
        'api_key': api_key,
        'token': token,
    }, secret=api_secret)
    session = (body or {}).get('session') if isinstance(body, dict) else None
    if status_code == 200 and isinstance(session, dict) and session.get('key'):
        _set(conn, SETTING_SESSION, session.get('key'))
        _set(conn, SETTING_USERNAME, session.get('name') or '')
        _set(conn, SETTING_PENDING_TOKEN, '')
        _set(conn, SETTING_PENDING_AT, '')
        _set(conn, SETTING_LAST_ERROR, '')
        out = status(conn)
        out['auth_state'] = 'connected'
        return out
    code = (body or {}).get('error') if isinstance(body, dict) else None
    detail = _error_text(body) or ('HTTP %s' % status_code)
    if code in (7, 10, 13, 26):
        _set(conn, SETTING_LAST_ERROR, detail)
        out = status(conn)
        out['auth_state'] = 'error'
        out['detail'] = detail
        return out
    # Before the user authorizes, Last.fm returns an error for the token. Keep
    # polling until the 5-minute window expires.
    out = status(conn)
    out['auth_state'] = 'pending'
    out['detail'] = detail
    return out


# ----------------------------- Scrobble queue -----------------------------

def prepare_scrobble(conn, data):
    """Validate a play reported by the player and queue it when eligible."""
    now = int(time.time())
    play_id = str(data.get('play_id') or '').strip()[:64]
    if not play_id:
        play_id = uuid.uuid4().hex
    path = validate_mp3(conn, media_path(data.get('url') or data.get('path')))
    if not path:
        return {'queued': False, 'reason': 'not_local_mp3'}
    tags = read_mp3_tags(path)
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
    if duration < MIN_DURATION:
        return {'queued': False, 'reason': 'duration_lt_min',
                'min_duration': MIN_DURATION}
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
        'duration': int(round(duration)), 'started_at': started,
        'played_seconds': int(round(played)),
    }
    new = db.lastfm_enqueue_scrobble(conn, item)
    return {'queued': new, 'id': play_id, 'duplicate': not new,
            'artist': tags['artist'], 'track': tags['title'], 'album': tags['album']}


def scrobble_batch(api_key, api_secret, session_key, rows):
    params = {'method': 'track.scrobble', 'api_key': api_key, 'sk': session_key}
    for i, row in enumerate(rows[:MAX_BATCH]):
        params['artist[%d]' % i] = row.get('artist', '')
        params['track[%d]' % i] = row.get('track', '')
        params['timestamp[%d]' % i] = str(int(row.get('started_at') or 0))
        if row.get('album'):
            params['album[%d]' % i] = row['album']
        if row.get('duration'):
            params['duration[%d]' % i] = str(int(row['duration']))
    return _call(params, secret=api_secret, http_method='POST')


def _text_field(value):
    if isinstance(value, dict):
        return str(value.get('#text') or '')
    return str(value or '')


def _backoff(attempts):
    base = min(2 ** max(1, int(attempts)), 300)
    return base * (0.7 + random.random() * 0.6)


class LastfmWorker(threading.Thread):
    """Daemon that sends pending scrobbles and persists retries in SQLite."""

    def __init__(self, sandbox=False):
        super().__init__(name='lastfm-worker', daemon=True)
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

    def _set_error(self, conn, text):
        _set(conn, SETTING_LAST_ERROR, text or '')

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
                        self._set_error(conn, 'worker: %s' % exc)
                    finally:
                        conn.close()
                except Exception:  # noqa: BLE001
                    pass
            self._wait(delay)

    def _tick(self):
        conn = db.db_connect()
        try:
            api_key = _get(conn, SETTING_API_KEY)
            api_secret = _get(conn, SETTING_API_SECRET)
            session_key = _get(conn, SETTING_SESSION)
            enabled = _get(conn, SETTING_ENABLED) != '0'
            if not (api_key and api_secret and session_key and enabled):
                return 30
            rows = db.lastfm_pending(conn, MAX_BATCH)
            if not rows:
                return 30
            code, body = scrobble_batch(api_key, api_secret, session_key, rows)
            self._apply(conn, rows, code, body)
            return 0.4
        finally:
            conn.close()

    def _transient(self, conn, rows, message, count_attempt=True):
        """A failure that will pass: keep the row pending with a growing backoff.

        `count_attempt=False` is for the case where we never got an answer (code 0:
        the network is down). That is not the scrobble's fault, so it keeps its
        backoff but never walks towards `failed` — an evening offline used to burn
        the five attempts and leave those scrobbles lost, with nothing retrying them.
        """
        now = int(time.time())
        for row in rows:
            attempts = int(row.get('attempts') or 0) + 1
            status = 'failed' if (count_attempt and attempts >= 5) else 'pending'
            next_at = 0 if status == 'failed' else int(now + _backoff(attempts))
            db.lastfm_update_scrobble(conn, row['id'], status, message,
                                      attempts, next_at)
        self._set_error(conn, message)

    def _permanent(self, conn, rows, message):
        for row in rows:
            db.lastfm_update_scrobble(conn, row['id'], 'failed', message,
                                      int(row.get('attempts') or 0) + 1, 0)
        self._set_error(conn, message)

    def _apply(self, conn, rows, code, body):
        error = (body or {}).get('error') if isinstance(body, dict) else None
        if error == 9:
            _set(conn, SETTING_SESSION, '')
            _set(conn, SETTING_USERNAME, '')
            self._set_error(conn, 'Last.fm session expired; reconnect')
            for row in rows:
                db.lastfm_update_scrobble(conn, row['id'], 'needs_auth',
                                          'Last.fm session expired',
                                          int(row.get('attempts') or 0), 0)
            return
        if error == 29 or code == 429:
            now = int(time.time())
            for row in rows:
                attempts = int(row.get('attempts') or 0) + 1
                db.lastfm_update_scrobble(conn, row['id'], 'pending',
                                          'rate limited', attempts, now + 60)
            self._set_error(conn, 'Last.fm rate limit; waiting')
            return
        if error in (3, 4, 5, 6, 7, 10, 13, 26):
            self._permanent(conn, rows, _error_text(body) or ('error %s' % error))
            return
        if code != 200 or not isinstance(body, dict) or 'scrobbles' not in body:
            self._transient(conn, rows, _error_text(body) or ('HTTP %s' % code),
                            count_attempt=code != 0)
            return
        scrobbles = body.get('scrobbles') or {}
        attr = scrobbles.get('@attr') or {}
        items = scrobbles.get('scrobble') or []
        if isinstance(items, dict):
            items = [items]
        by_time = {}
        for item in items:
            ts = str(item.get('timestamp') or '')
            if ts:
                by_time.setdefault(ts, []).append(item)
        accepted = int(attr.get('accepted') or 0)
        ignored = int(attr.get('ignored') or 0)
        for row in rows:
            candidates = by_time.get(str(row.get('started_at')), [])
            match = candidates[0] if candidates else None
            if match:
                msg = match.get('ignoredMessage') or {}
                ign = str(msg.get('code') or '0')
                if ign != '0':
                    detail = _text_field(msg) or ('ignored code %s' % ign)
                    db.lastfm_update_scrobble(conn, row['id'], 'ignored',
                                              detail, int(row.get('attempts') or 0), 0)
                else:
                    db.lastfm_update_scrobble(conn, row['id'], 'sent')
            elif accepted > 0:
                db.lastfm_update_scrobble(conn, row['id'], 'sent')
            elif ignored > 0:
                db.lastfm_update_scrobble(conn, row['id'], 'ignored',
                                          'Last.fm ignored the scrobble',
                                          int(row.get('attempts') or 0), 0)
            else:
                self._transient(conn, [row], 'empty Last.fm response')
        self._set_error(conn, '')


# ----------------------------- Manual scrobble + recent -----------------------------

MAX_FIELD = 200


def _clean_text(value):
    return ' '.join(str(value or '').split())[:MAX_FIELD]


def _recent_limit(value):
    try:
        n = int(value)
    except (TypeError, ValueError):
        n = 25
    return max(1, min(50, n))


def recent_tracks(conn, limit=25):
    """Latest scrobbles this app got confirmed by Last.fm (newest first).

    The Last.fm read API (user.getRecentTracks) answers error 33 "Pro
    Required" for API keys whose owner has no Pro subscription, so the list
    comes from the app's own scrobble log instead: `lastfm_scrobbles` rows
    Last.fm accepted, which covers the player's automatic scrobbles and the
    manual ones from the widget alike.
    """
    return {'ok': True,
            'tracks': db.lastfm_recent_sent(conn, _recent_limit(limit))}


def queue_manual_scrobble(conn, data):
    """Validate a manual scrobble from the widget and queue it for the worker."""
    data = data if isinstance(data, dict) else {}
    artist = _clean_text(data.get('artist'))
    track = _clean_text(data.get('title') or data.get('track'))
    album = _clean_text(data.get('album'))
    missing = [name for name, value in (('artist', artist), ('title', track))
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
        path = validate_mp3(conn, media_path(data.get('path'))) or ''
    # started_at is what _apply() matches responses by: keep it unique among
    # the rows still waiting to be sent.
    started_at = int(time.time())
    for _ in range(30):
        if not db.lastfm_timestamp_taken(conn, started_at):
            break
        started_at += 1
    item = {
        'id': 'manual-' + uuid.uuid4().hex, 'path': path,
        'artist': artist, 'track': track, 'album': album,
        'duration': duration, 'started_at': started_at, 'played_seconds': 0,
    }
    new = db.lastfm_enqueue_scrobble(conn, item)
    return {'queued': bool(new), 'id': item['id'], 'duplicate': not new,
            'artist': artist, 'track': track, 'album': album}


def scrobble_row(conn, sid):
    row = db.lastfm_get_scrobble(conn, sid)
    if not row:
        return None
    return {'id': row['id'], 'status': row['status'],
            'last_error': row.get('last_error') or ''}
