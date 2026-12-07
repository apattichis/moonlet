"""Real key presses for keys-check.mjs: `press.py +alt ` -alt` holds Alt, taps the key above Tab and lets go; `front` says
which window is in front, and whose. Only on a machine that's thrown away after."""
import ctypes
import sys
import time
from ctypes import wintypes

user32 = ctypes.windll.user32
user32.GetForegroundWindow.restype = wintypes.HWND
KEYS = {"alt": 0x12, "`": 0xC0, "a": 0x41, "d": 0x44, "f": 0x46, "q": 0x51, "w": 0x57, "esc": 0x1B, "space": 0x20, "down": 0x28}


def send(key, up):
    user32.keybd_event(KEYS[key], user32.MapVirtualKeyW(KEYS[key], 0), 2 if up else 0, 0)
    time.sleep(0.06)


def mouse(spec):
    """The real pointer, in screen pixels: `move:X,Y`, `down:X,Y`, `up:X,Y`, or `drag:X1,Y1,X2,Y2`: pressed at the first,
    moved there in steps a frame apart, and still held."""
    kind, _, at = spec.partition(":")
    p = [round(float(v)) for v in at.split(",")]
    user32.SetCursorPos(p[0], p[1])
    time.sleep(0.3)
    if kind in ("down", "drag"):
        user32.mouse_event(0x0002, 0, 0, 0, 0)
    if kind == "up":
        user32.mouse_event(0x0004, 0, 0, 0, 0)
    if kind == "drag":
        time.sleep(0.05)
        for i in range(1, 31):
            user32.SetCursorPos(round(p[0] + (p[2] - p[0]) * i / 30), round(p[1] + (p[3] - p[1]) * i / 30))
            time.sleep(0.016)


def control(key):
    """Does Windows hand a shortcut on simulated keys to a program here at all? Without Moonlet."""
    if not user32.RegisterHotKey(None, 1, 1, KEYS[key]):
        return "another program has it"
    send("alt", False)
    send(key, False)
    send(key, True)
    send("alt", True)
    heard, end, msg = False, time.time() + 1.5, wintypes.MSG()
    while time.time() < end and not heard:
        while user32.PeekMessageW(ctypes.byref(msg), None, 0, 0, 1):
            heard = heard or msg.message == 0x0312
        time.sleep(0.02)
    user32.UnregisterHotKey(None, 1)
    return "heard" if heard else "not heard"


try:
    ctypes.windll.shcore.SetProcessDpiAwareness(2)  # the pointer in real pixels, at any display scale
except (AttributeError, OSError):
    pass

for arg in sys.argv[1:]:
    if arg.split(":")[0] in ("move", "down", "up", "drag"):
        mouse(arg)
    elif arg.startswith("control"):
        print(arg[7:], control(arg[7:]))
    elif arg == "front":
        window, owner = user32.GetForegroundWindow(), wintypes.DWORD()
        user32.GetWindowThreadProcessId(window, ctypes.byref(owner))
        print(window, owner.value)
    elif arg == "now":
        print(round(time.time() * 1000))
    elif arg[0] in "+-":
        send(arg[1:], arg[0] == "-")
    else:
        send(arg, False)
        send(arg, True)
        time.sleep(0.02)  # with the two above, a tap well under what counts as holding (QUICK_MS)
