"""Flash the taskbar button of the window that just opened.

Windows does not let a background process bring another app to the front: the
foreground lock means the server can launch a file but not take the focus away from
whatever the user is looking at. Flashing the taskbar button is the API meant for
exactly that case, so the user sees where the file opened without losing the window
they are working in.

Exposes top_windows, flash and flash_new_window.
"""
import ctypes
import threading
import time

FLASHW_ALL = 0x03            # caption + taskbar button
FLASH_COUNT = 5
FLASH_WAIT_SECONDS = 6.0     # how long to wait for the window to show up
FLASH_POLL_SECONDS = 0.15

_user32 = ctypes.windll.user32 if hasattr(ctypes, 'windll') else None


class _FLASHWINFO(ctypes.Structure):
    _fields_ = [('cbSize', ctypes.c_uint), ('hwnd', ctypes.c_void_p),
                ('dwFlags', ctypes.c_uint), ('uCount', ctypes.c_uint),
                ('dwTimeout', ctypes.c_uint)]


def top_windows():
    """Visible top-level windows that have a title, as a set of handles.

    Taking a snapshot before launching is how the window that opens is told apart
    from everything else on screen, without guessing a process id.
    """
    if _user32 is None:
        return set()
    found = set()
    callback = ctypes.WINFUNCTYPE(ctypes.c_int, ctypes.c_void_p, ctypes.c_void_p)

    def collect(hwnd, _param):
        if _user32.IsWindowVisible(hwnd) and _user32.GetWindowTextLengthW(hwnd) > 0:
            found.add(hwnd)
        return 1

    _user32.EnumWindows(callback(collect), 0)
    return found


def flash(hwnd, count=FLASH_COUNT):
    """Blink the window's taskbar button and caption. It does not take the focus."""
    if _user32 is None or not hwnd:
        return False
    info = _FLASHWINFO(ctypes.sizeof(_FLASHWINFO), ctypes.c_void_p(hwnd),
                       FLASHW_ALL, count, 0)
    return bool(_user32.FlashWindowEx(ctypes.byref(info)))


def flash_new_window(before, timeout=FLASH_WAIT_SECONDS):
    """Flash the first top-level window that appears after the `before` snapshot.

    Runs in its own thread, so the request answers as soon as the file is launched
    and the wait happens behind it.
    """
    if _user32 is None:
        return None

    def wait_and_flash():
        deadline = time.time() + timeout
        while time.time() < deadline:
            new = top_windows() - before
            if new:
                for hwnd in new:
                    flash(hwnd)
                return
            time.sleep(FLASH_POLL_SECONDS)

    thread = threading.Thread(target=wait_and_flash, daemon=True)
    thread.start()
    return thread
