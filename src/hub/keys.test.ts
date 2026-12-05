import { describe, expect, it } from "vitest";
import { caps, codeOf, recorded } from "./keys";

describe("shortcut keys", () => {
  it("shows the core's spelling as key caps", () => {
    expect(caps("ctrl+alt+m")).toEqual(["Ctrl", "Alt", "M"]);
    expect(caps("ctrl+alt+KeyK")).toEqual(["Ctrl", "Alt", "K"]);
    expect(caps("ctrl+shift+Digit5")).toEqual(["Ctrl", "Shift", "5"]);
    expect(caps("alt+ArrowUp")).toEqual(["Alt", "↑"]);
    expect(caps("ctrl+alt+enter")).toEqual(["Ctrl", "Alt", "Enter"]);
  });

  it("turns a key press into the core's spelling", () => {
    expect(recorded({ ctrlKey: true, altKey: true, shiftKey: false, metaKey: false, code: "KeyK", keyCode: 75 })).toBe("ctrl+alt+KeyK");
    expect(recorded({ ctrlKey: true, altKey: false, shiftKey: true, metaKey: false, code: "Digit5", keyCode: 53 })).toBe("ctrl+shift+Digit5");
  });

  it("works out the key where the keyboard doesn't say where it sits", () => {
    expect(codeOf({ code: "", keyCode: 75 })).toBe("KeyK");
    expect(codeOf({ code: "Unidentified", keyCode: 55 })).toBe("Digit7");
    expect(codeOf({ code: "KeyA", keyCode: 81 })).toBe("KeyA");
    expect(recorded({ ctrlKey: false, altKey: true, shiftKey: false, metaKey: false, code: "", keyCode: 74 })).toBe("alt+KeyJ");
  });
});
