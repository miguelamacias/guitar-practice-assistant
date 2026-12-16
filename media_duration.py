"""Media duration from the file header only (standard library, read-only).

The first frames / boxes of an audio or video file carry enough to know how
long it plays, so a listing never reads a whole file: a few hundred bytes and
seeks. `duration_seconds(path)` returns whole seconds, or 0 when the format is
not understood or the header is broken (the row then shows no duration).

Supported: .mp3 (Xing/Info/VBRI frame count, else CBR by bitrate), .m4a/.mp4/
.m4v/.mov (moov -> mvhd), .wav (fmt + data), .flac (STREAMINFO). Anything else
(ogg, webm, mkv, avi, wmv, mpg...) returns 0 on purpose.
"""
import os
import struct

# MPEG audio: bitrate tables in kbps by version family and layer.
_MP3_BITRATES = {
    (1, 1): (0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448),
    (1, 2): (0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384),
    (1, 3): (0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320),
    (2, 1): (0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256),
    (2, 2): (0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160),
    (2, 3): (0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160),
}
_MP3_RATES = {1: (44100, 48000, 32000), 2: (22050, 24000, 16000), 3: (11025, 12000, 8000)}
# Layer I is 384 samples a frame; layer II 1152; layer III 1152 (MPEG1) or 576.
_MP3_SAMPLES = {(1, 1): 384, (1, 2): 1152, (1, 3): 1152,
                (2, 1): 384, (2, 2): 1152, (2, 3): 576}


def _syncsafe(raw):
    """ID3 syncsafe integer: 7 bits a byte."""
    n = 0
    for b in raw[:4]:
        n = (n << 7) | (b & 0x7F)
    return n


def _mp3_header(head):
    """Parse a 4-byte MPEG frame header -> dict, or None when invalid."""
    if len(head) < 4 or head[0] != 0xFF or (head[1] & 0xE0) != 0xE0:
        return None
    ver_bits = (head[1] >> 3) & 0x03      # 3 = MPEG1, 2 = MPEG2, 0 = MPEG2.5
    layer_bits = (head[1] >> 1) & 0x03    # 3 = I, 2 = II, 1 = III
    if ver_bits == 1 or layer_bits == 0:
        return None
    family = 1 if ver_bits == 3 else 2
    layer = 4 - layer_bits
    br_idx = (head[2] >> 4) & 0x0F
    sr_idx = (head[2] >> 2) & 0x03
    if br_idx in (0, 15) or sr_idx == 3:
        return None
    bitrate = _MP3_BITRATES[(family, layer)][br_idx]
    if not bitrate:
        return None
    rate = _MP3_RATES[1 if ver_bits == 3 else (2 if ver_bits == 2 else 3)][sr_idx]
    if not rate:
        return None
    mono = ((head[3] >> 6) & 0x03) == 3
    return {'family': family, 'layer': layer, 'bitrate': bitrate, 'rate': rate,
            'mono': mono, 'samples': _MP3_SAMPLES[(family, layer)]}


def _mp3(f, size):
    # ID3v2 tags sit in front of the audio; skip them (there may be several).
    tag_bytes = 0
    while True:
        f.seek(tag_bytes)
        head = f.read(10)
        if len(head) < 10 or head[:3] != b'ID3':
            break
        total = 10 + _syncsafe(head[6:10])
        if head[5] & 0x10:                # footer flag adds 10 more bytes
            total += 10
        tag_bytes += total
    # Scan for the first valid frame header.
    f.seek(tag_bytes)
    buf = f.read(64 * 1024)
    pos = -1
    info = None
    for i in range(len(buf) - 4):
        if buf[i] != 0xFF:
            continue
        info = _mp3_header(buf[i:i + 4])
        if info:
            pos = i
            break
    if pos < 0:
        return 0
    # Xing/Info/VBRI (VBR files) carry the exact frame count.
    frame = buf[pos:]
    side = (17 if info['mono'] else 32) if info['family'] == 1 else (9 if info['mono'] else 17)
    if info['layer'] == 3 and len(frame) >= 4 + side + 8:
        tag = frame[4 + side:4 + side + 4]
        if tag in (b'Xing', b'Info'):
            flags = struct.unpack('>I', frame[4 + side + 4:4 + side + 8])[0]
            at = 4 + side + 8
            if flags & 0x01 and len(frame) >= at + 4:
                frames = struct.unpack('>I', frame[at:at + 4])[0]
                if frames > 0:
                    return frames * info['samples'] / info['rate']
        elif tag == b'VBRI' and len(frame) >= 4 + side + 4 + 18:
            at = 4 + side + 4 + 14
            frames = struct.unpack('>I', frame[at:at + 4])[0]
            if frames > 0:
                return frames * info['samples'] / info['rate']
    # Constant bitrate: audio bytes / bytes per second. Drop an ID3v1 tail.
    audio = max(0, size - tag_bytes - (128 if size > tag_bytes + 128 else 0))
    return audio * 8 / (info['bitrate'] * 1000)


def _mp4(f, size):
    def boxes(start, end):
        pos = start
        while pos + 8 <= end:
            f.seek(pos)
            head = f.read(8)
            if len(head) < 8:
                return
            bsize = struct.unpack('>I', head[:4])[0]
            btype = head[4:8]
            payload = pos + 8
            if bsize == 1:
                ext = f.read(8)
                if len(ext) < 8:
                    return
                bsize = struct.unpack('>Q', ext)[0]
                payload = pos + 16
            elif bsize == 0:
                bsize = end - pos
            if bsize < payload - pos:
                return
            yield btype, payload, pos + bsize
            pos += bsize

    for btype, start, end in boxes(0, size):
        if btype != b'moov':
            continue
        for inner, istart, iend in boxes(start, end):
            if inner != b'mvhd':
                continue
            f.seek(istart)
            data = f.read(min(32, iend - istart))
            if len(data) < 20:
                return 0
            if data[0] == 1:
                if len(data) < 32:
                    return 0
                timescale = struct.unpack('>I', data[20:24])[0]
                duration = struct.unpack('>Q', data[24:32])[0]
            else:
                timescale = struct.unpack('>I', data[12:16])[0]
                duration = struct.unpack('>I', data[16:20])[0]
            if timescale > 0 and duration > 0:
                return duration / timescale
            return 0
        return 0
    return 0


def _wav(f, size):
    head = f.read(12)
    if len(head) < 12 or head[:4] != b'RIFF' or head[8:12] != b'WAVE':
        return 0
    byte_rate = 0
    pos = 12
    while pos + 8 <= size:
        f.seek(pos)
        ch = f.read(8)
        if len(ch) < 8:
            return 0
        cid = ch[:4]
        csize = struct.unpack('<I', ch[4:8])[0]
        if cid == b'fmt ':
            fmt = f.read(min(csize, 16))
            if len(fmt) >= 12:
                byte_rate = struct.unpack('<I', fmt[8:12])[0]
        elif cid == b'data':
            return (csize / byte_rate) if byte_rate else 0
        pos += 8 + csize + (csize & 1)
    return 0


def _flac(f, size):
    if f.read(4) != b'fLaC':
        return 0
    block = f.read(4)
    if len(block) < 4 or (block[0] & 0x7F) != 0:
        return 0
    data = f.read(18)          # STREAMINFO is 34 bytes; rate + samples live in 10..18
    if len(data) < 18:
        return 0
    packed = int.from_bytes(data[10:18], 'big')
    rate = (packed >> 44) & 0xFFFFF
    samples = packed & 0xFFFFFFFFF
    if rate > 0 and samples > 0:
        return samples / rate
    return 0


_PARSERS = {
    '.mp3': _mp3,
    '.m4a': _mp4, '.mp4': _mp4, '.m4v': _mp4, '.mov': _mp4,
    '.wav': _wav,
    '.flac': _flac,
}


def duration_seconds(path):
    """Whole seconds of playable media, read from the header; 0 when unknown."""
    parser = _PARSERS.get(os.path.splitext(str(path or ''))[1].lower())
    if not parser:
        return 0
    try:
        size = os.path.getsize(path)
        if size <= 0:
            return 0
        with open(path, 'rb') as f:
            seconds = parser(f, size)
    except (OSError, ValueError, struct.error):
        return 0
    if not seconds or seconds <= 0 or seconds != seconds:
        return 0
    return int(round(seconds))
