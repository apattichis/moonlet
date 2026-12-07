// The mouse and the screen for the Mac checks, as a person uses them: real events from the pointing device, and what
// is on screen read the way a person reads it. None of it needs a permission a fresh Mac doesn't have.
//
//   mouse orb                     where the orb is: its centre, in points
//   mouse bounds                  the orb window's frame: x y w h
//   mouse front                   the app in front
//   mouse move X Y                the pointer to X Y, in steps
//   mouse click X Y               one click there
//   mouse scroll X Y LINES        the wheel turned over X Y (negative: down)
//   mouse drag X1 Y1 X2 Y2 MS [hold]  press at X1 Y1, move to X2 Y2 over MS milliseconds, let go (or hold on)
//   mouse up X Y                  let go of the button there
//   mouse hub                     "open" while the hub's window is on screen
//   mouse named LABEL             what in Moonlet's windows is named LABEL, as a screen reader finds it: x y role value
//   mouse handler URL             the app that opens such a link
//   mouse fullscreen              "yes" while the app in front is full screen or presenting
//   mouse find IMAGE TEXT [exact] where TEXT is in a screenshot, in points ("none" if it isn't)
//   mouse text IMAGE              every line of text in a screenshot
import AppKit
import ApplicationServices
import CoreGraphics
import Foundation
import Vision

let args = CommandLine.arguments
func num(_ i: Int) -> Double { Double(args[i])! }
func post(_ type: CGEventType, _ p: CGPoint) {
  CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: p, mouseButton: .left)?.post(tap: .cghidEventTap)
}
func pointer() -> CGPoint { CGEvent(source: nil)?.location ?? .zero }

/// Moonlet's orb window: its own, above other windows (the hub is a normal one), and not its menu bar icon.
func orbWindow() -> (id: CGWindowID, frame: CGRect)? {
  let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
  let mine = all.filter {
    let b = $0[kCGWindowBounds as String] as? [String: Double] ?? [:]
    return ($0[kCGWindowOwnerName as String] as? String)?.lowercased() == "moonlet" && (b["Height"] ?? 0) > 200
  }
  let top = mine.max { ($0[kCGWindowLayer as String] as? Int ?? 0) < ($1[kCGWindowLayer as String] as? Int ?? 0) }
  guard let t = top, let id = t[kCGWindowNumber as String] as? Int, let b = t[kCGWindowBounds as String] as? [String: Double] else { return nil }
  return (CGWindowID(id), CGRect(x: b["X"]!, y: b["Y"]!, width: b["Width"]!, height: b["Height"]!))
}

/// The orb's centre, from what's drawn. It always sits in one corner of its window, 24 px in and 56 px across
/// (desktop.ts frameFor), and the window is clear around it: of the four corners, it's the one that's solid at the
/// centre and all around it. A label or badge beside the orb never moves the answer.
func orbCentre() -> CGPoint? {
  guard let w = orbWindow() else { return nil }
  let file = "/tmp/orb-window.png"
  let shot = Process()
  shot.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
  shot.arguments = ["-x", "-o", "-l\(w.id)", file]
  try? shot.run()
  shot.waitUntilExit()
  guard let image = NSImage(contentsOfFile: file)?.cgImage(forProposedRect: nil, context: nil, hints: nil) else { return nil }
  let (pw, ph) = (image.width, image.height)
  var px = [UInt8](repeating: 0, count: pw * ph * 4)
  guard let ctx = CGContext(data: &px, width: pw, height: ph, bitsPerComponent: 8, bytesPerRow: pw * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
  ctx.draw(image, in: CGRect(x: 0, y: 0, width: pw, height: ph))
  let scale = Double(pw) / w.frame.width
  func solid(_ x: Double, _ y: Double) -> Bool {
    let (ix, iy) = (Int(x * scale), Int(y * scale))
    return ix >= 0 && iy >= 0 && ix < pw && iy < ph && px[(iy * pw + ix) * 4 + 3] > 230
  }
  let (fw, fh) = (w.frame.width, w.frame.height)
  for (cx, cy) in [(fw - 52, 52.0), (52.0, 52.0), (fw - 52, fh - 52), (52.0, fh - 52)]
  where [(0.0, 0.0), (20, 0), (-20, 0), (0, 20), (0, -20)].allSatisfy({ solid(cx + $0.0, cy + $0.1) }) {
    return CGPoint(x: w.frame.minX + cx, y: w.frame.minY + cy)
  }
  return nil
}

/// Everything in Moonlet's windows named `label` (or, with `starting`, whose name starts with it: a tab is named by all
/// its text, "Codex" and how it's doing), as a screen reader finds it: its centre, role and value.
func named(_ label: String, starting: Bool = false) -> [(CGPoint, String, String)] {
  guard let app = NSWorkspace.shared.runningApplications.first(where: { $0.bundleIdentifier == "app.moonlet" }) else { return [] }
  func attr(_ e: AXUIElement, _ name: String) -> AnyObject? {
    var v: AnyObject?
    return AXUIElementCopyAttributeValue(e, name as CFString, &v) == .success ? v : nil
  }
  var found: [(CGPoint, String, String)] = []
  var seen = 0
  func walk(_ e: AXUIElement, _ depth: Int) {
    seen += 1
    if depth > 60 || seen > 20_000 { return }
    let role = attr(e, kAXRoleAttribute) as? String ?? ""
    let value = attr(e, kAXValueAttribute).map { "\($0)" } ?? ""
    let names = [attr(e, kAXDescriptionAttribute) as? String, attr(e, kAXTitleAttribute) as? String, role == "AXStaticText" ? value : nil]
    let hit = names.contains { name in name.map { starting ? $0.hasPrefix(label) : $0 == label } ?? false }
    if hit, let pv = attr(e, kAXPositionAttribute), let sv = attr(e, kAXSizeAttribute) {
      var p = CGPoint.zero, s = CGSize.zero
      AXValueGetValue(pv as! AXValue, .cgPoint, &p)
      AXValueGetValue(sv as! AXValue, .cgSize, &s)
      if s.width > 0 && s.height > 0 { found.append((CGPoint(x: p.x + s.width / 2, y: p.y + s.height / 2), role, value)) }
    }
    for c in (attr(e, kAXChildrenAttribute) as? [AXUIElement]) ?? [] { walk(c, depth + 1) }
  }
  walk(AXUIElementCreateApplication(app.processIdentifier), 0)
  return found
}

switch args[1] {
case "fullscreen":
  // "yes" while the app in front has a window over the whole screen, menu bar included (full screen, presenting).
  let pid = NSWorkspace.shared.frontmostApplication?.processIdentifier ?? -1
  let screens = NSScreen.screens.map { $0.frame.size }
  let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
  let full = all.contains {
    let b = $0[kCGWindowBounds as String] as? [String: Double] ?? [:]
    return ($0[kCGWindowOwnerPID as String] as? Int32) == pid && ($0[kCGWindowLayer as String] as? Int) == 0
      && screens.contains { abs($0.width - (b["Width"] ?? 0)) < 1 && abs($0.height - (b["Height"] ?? 0)) < 1 }
  }
  print(full ? "yes" : "no", NSWorkspace.shared.frontmostApplication?.localizedName ?? "none")
case "handler":
  // `handler URL`: the app that opens such links ("none" if no app does).
  print(URL(string: args[2]).flatMap { NSWorkspace.shared.urlForApplication(toOpen: $0)?.path } ?? "none")
case "named":
  // `named LABEL [starting]`: one line per match, "x y role value"; why there are none, if there are none.
  let found = named(args[2], starting: args.count > 3)
  if found.isEmpty { print("none none \(AXIsProcessTrusted() ? "no-match" : "not-trusted") -") }
  for (p, role, value) in found { print(Int(p.x), Int(p.y), role, value.isEmpty ? "-" : value) }
case "bounds":
  guard let r = orbWindow()?.frame else { print("none"); exit(1) }
  print(Int(r.minX), Int(r.minY), Int(r.width), Int(r.height))
case "orb":
  guard let c = orbCentre() else { print("none none"); exit(1) }
  print(Int(c.x.rounded()), Int(c.y.rounded()))
case "front":
  print(NSWorkspace.shared.frontmostApplication?.localizedName ?? "none")
case "move":
  let from = pointer(), to = CGPoint(x: num(2), y: num(3))
  for i in 1...12 {
    let t = Double(i) / 12
    post(.mouseMoved, CGPoint(x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t))
    usleep(15_000)
  }
case "scroll":
  // `scroll X Y LINES`: the wheel turned over X Y (negative LINES scroll down, as a wheel's notch towards you).
  let p = CGPoint(x: num(2), y: num(3))
  post(.mouseMoved, p)
  usleep(150_000)
  let wheel = CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 1, wheel1: Int32(num(4)), wheel2: 0, wheel3: 0)
  wheel?.location = p
  wheel?.post(tap: .cghidEventTap)
case "click":
  let p = CGPoint(x: num(2), y: num(3))
  post(.mouseMoved, p)
  usleep(150_000)
  post(.leftMouseDown, p)
  usleep(70_000)
  post(.leftMouseUp, p)
case "drag":
  // `drag X1 Y1 X2 Y2 MS [hold]`: with hold, the button stays down at the end (`mouse up` lets go).
  let a = CGPoint(x: num(2), y: num(3)), b = CGPoint(x: num(4), y: num(5))
  let steps = max(2, Int(num(6) / 16))
  post(.mouseMoved, a)
  usleep(300_000)
  post(.leftMouseDown, a)
  usleep(40_000)
  for i in 1...steps {
    let t = Double(i) / Double(steps)
    post(.leftMouseDragged, CGPoint(x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t))
    usleep(useconds_t(num(6) * 1000 / Double(steps)))
  }
  if args.count < 8 { post(.leftMouseUp, b) }
case "up":
  post(.leftMouseUp, CGPoint(x: num(2), y: num(3)))
case "hub":
  // The hub: a big window of Moonlet's own, besides the orb's.
  let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
  let big = all.contains {
    let b = $0[kCGWindowBounds as String] as? [String: Double] ?? [:]
    return ($0[kCGWindowOwnerName as String] as? String)?.lowercased() == "moonlet" && (b["Width"] ?? 0) >= 900
  }
  print(big ? "open" : "none")
case "find", "text":
  // `find IMAGE TEXT [exact]`: where a line holding TEXT is (all of it, with exact), in points. `text IMAGE`: every line.
  guard let image = NSImage(contentsOfFile: args[2])?.cgImage(forProposedRect: nil, context: nil, hints: nil),
    let screen = NSScreen.screens.first?.frame
  else { print("none"); exit(1) }
  let request = VNRecognizeTextRequest()
  request.recognitionLevel = .accurate
  try? VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
  let lines = (request.results ?? []).compactMap { line -> (String, CGRect)? in
    guard let t = line.topCandidates(1).first?.string else { return nil }
    return (t, line.boundingBox)
  }
  if args[1] == "text" {
    lines.forEach { print($0.0) }
    exit(0)
  }
  let want = args[3].lowercased(), exact = args.count > 4
  for (text, box) in lines where exact ? text.lowercased() == want : text.lowercased().contains(want) {
    // Vision measures from the bottom left, as a share of the picture; the screen from the top left, in points.
    print(Int(box.midX * screen.width), Int((1 - box.midY) * screen.height))
    exit(0)
  }
  print("none")
default:
  print("unknown: \(args[1])")
  exit(2)
}
