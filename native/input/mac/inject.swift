// Nearhand input helper for macOS.
// Reads one command per line on stdin and posts the matching CGEvent. Coordinates are global display points.
//   m X Y                      move (becomes a drag while a button is held)
//   b BUTTON DOWN X Y          DOM button number (0 left, 1 middle, 2 right, 3, 4), DOWN is 0 or 1
//   w DX DY                    scroll in pixels, DOM sign convention (positive DY scrolls down)
//   k KEYCODE DOWN MODS        macOS virtual key code, MODS bits: 1 shift, 2 ctrl, 4 alt, 8 cmd
// Prints "ready trusted=1" or "ready trusted=0" (Accessibility permission) on start.
import ApplicationServices
import CoreGraphics
import Foundation

setvbuf(stdout, nil, _IOLBF, 0)
print("ready trusted=\(AXIsProcessTrusted() ? 1 : 0)")

let source = CGEventSource(stateID: .hidSystemState)
var held = Set<Int>()
var position = CGPoint.zero
var lastDown: (button: Int, time: TimeInterval, point: CGPoint, count: Int64)?

func flags(_ mods: Int) -> CGEventFlags {
    var f: CGEventFlags = []
    if mods & 1 != 0 { f.insert(.maskShift) }
    if mods & 2 != 0 { f.insert(.maskControl) }
    if mods & 4 != 0 { f.insert(.maskAlternate) }
    if mods & 8 != 0 { f.insert(.maskCommand) }
    return f
}

func cgButton(_ b: Int) -> CGMouseButton {
    switch b {
    case 0: return .left
    case 2: return .right
    case 1: return .center
    default: return CGMouseButton(rawValue: UInt32(b)) ?? .center
    }
}

func buttonType(_ b: Int, _ down: Bool) -> CGEventType {
    switch b {
    case 0: return down ? .leftMouseDown : .leftMouseUp
    case 2: return down ? .rightMouseDown : .rightMouseUp
    default: return down ? .otherMouseDown : .otherMouseUp
    }
}

func point(_ x: String, _ y: String) -> CGPoint? {
    guard let px = Double(x), let py = Double(y), px.isFinite, py.isFinite else { return nil }
    return CGPoint(x: px, y: py)
}

while let line = readLine() {
    let p = line.split(separator: " ").map(String.init)
    guard let cmd = p.first else { continue }
    switch cmd {
    case "m" where p.count == 3:
        guard let pt = point(p[1], p[2]) else { continue }
        position = pt
        let type: CGEventType, button: CGMouseButton
        if held.contains(0) { type = .leftMouseDragged; button = .left }
        else if held.contains(2) { type = .rightMouseDragged; button = .right }
        else if let other = held.first { type = .otherMouseDragged; button = cgButton(other) }
        else { type = .mouseMoved; button = .left }
        CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: pt, mouseButton: button)?.post(tap: .cghidEventTap)
    case "b" where p.count == 5:
        guard let b = Int(p[1]), (0...4).contains(b), let d = Int(p[2]), let pt = point(p[3], p[4]) else { continue }
        let down = d == 1
        position = pt
        var clicks: Int64 = 1
        let now = ProcessInfo.processInfo.systemUptime
        if down {
            if let last = lastDown, last.button == b, now - last.time < 0.4, abs(last.point.x - pt.x) < 5, abs(last.point.y - pt.y) < 5 {
                clicks = min(last.count + 1, 3)
            }
            lastDown = (b, now, pt, clicks)
            held.insert(b)
        } else {
            clicks = lastDown?.button == b ? lastDown!.count : 1
            held.remove(b)
        }
        guard let e = CGEvent(mouseEventSource: source, mouseType: buttonType(b, down), mouseCursorPosition: pt, mouseButton: cgButton(b)) else { continue }
        e.setIntegerValueField(.mouseEventClickState, value: clicks)
        if b != 0 && b != 2 { e.setIntegerValueField(.mouseEventButtonNumber, value: Int64(cgButton(b).rawValue)) }
        e.post(tap: .cghidEventTap)
    case "w" where p.count == 3:
        guard let dx = Int32(p[1]), let dy = Int32(p[2]) else { continue }
        CGEvent(scrollWheelEvent2Source: source, units: .pixel, wheelCount: 2, wheel1: -dy, wheel2: -dx, wheel3: 0)?.post(tap: .cghidEventTap)
    case "k" where p.count == 4:
        guard let kc = UInt16(p[1]), kc < 128, let d = Int(p[2]), let mods = Int(p[3]) else { continue }
        guard let e = CGEvent(keyboardEventSource: source, virtualKey: CGKeyCode(kc), keyDown: d == 1) else { continue }
        e.flags = flags(mods)
        e.post(tap: .cghidEventTap)
    default:
        continue
    }
}
