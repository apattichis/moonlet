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


for arg in sys.argv[1:]:
    if arg.startswith("control"):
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
