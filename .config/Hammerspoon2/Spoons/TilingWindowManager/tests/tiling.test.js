// Run from the config directory with macOS JavaScriptCore's jsc executable.
// The mock recreates the public Hammerspoon APIs used by the Spoon.
globalThis.module = { exports: {} };
globalThis.console = { log() {}, warn: print, error: print };
globalThis.HSRect = class { constructor(x, y, w, h) { Object.assign(this, { x, y, w, h }); } };
globalThis.HSPoint = class { constructor(x, y) { Object.assign(this, { x, y }); } };

load("Spoons/TilingWindowManager/init.js");
const spoon = module.exports;
let count = 0;
function assert(condition, description) {
    if (!condition) throw new Error(description);
    print(`PASS: ${description}`);
    count++;
}

const timers = [];
const bindings = new Map();
const listeners = new Map();
let watcher, spaceListener, focused, hitWindow, moves = 0, failBinding;
let currentSpaceID = 1;
const screen = { id: 1, frame: new HSRect(0, 0, 900, 600) };
const secondScreen = { id: 2 };
const spaces = new Map();
Object.defineProperty(screen, "currentSpace", { get: () => ({
    id: currentSpaceID, type: "user", windowIDs: () => spaces.get(currentSpaceID).map(w => w.id),
}) });
function makeWindow(id, x = 0, y = 0) {
    return {
        id, screen, frame: new HSRect(x, y, 300, 600),
        moveAndResize(frame) {
            this.frame = frame;
            moves++;
            listeners.get("windowMoved")?.(this);
            return true;
        },
        focus() { focused = this; return true; },
    };
}
const a = makeWindow(1), b = makeWindow(2), c = makeWindow(3);
spaces.set(1, [a, b, c]);
const d = makeWindow(4, 450), e = makeWindow(5, 0);
spaces.set(2, [d, e]);
const allWindows = () => [...spaces.values()].flat();
const mockFilter = {
    windows() { return allWindows(); },
    isWindowAllowed(win) { return allWindows().includes(win); },
    on(event, callback) { listeners.set(event, callback); },
    off(event, callback) { if (listeners.get(event) === callback) listeners.delete(event); },
};
globalThis.hs = {
    permissions: { checkAccessibility: () => true },
    screen: {
        primary: () => screen,
        spacesAvailable: () => true,
        on(event, callback) { spaceListener = callback; },
        off(event, callback) { if (spaceListener === callback) spaceListener = undefined; },
    },
    windowfilter: { create: () => mockFilter },
    window: { focusedWindow: () => focused, windowAtPoint: () => hitWindow },
    hotkey: {
        systemAssigned: () => ({ enabled: false }),
        bind(mods, key, callback) {
            const name = `${mods.join("+")}:${key}`;
            if (name === failBinding) return null;
            bindings.set(name, callback);
            return { destroy: () => bindings.delete(name) };
        },
    },
    eventtap: {
        eventTypes: { leftMouseDown: 1, leftMouseDragged: 2, leftMouseUp: 3 },
        addWatcher(types, callback, listenOnly) {
            watcher = { callback, types, listenOnly, start() {}, isEnabled: () => true };
            return watcher;
        },
        removeWatcher(tap) { if (watcher === tap) watcher = undefined; },
    },
    timer: {
        doAfter(delay, callback) {
            const timer = { callback, stopped: false, stop() { this.stopped = true; } };
            timers.push(timer);
            return timer;
        },
    },
};
function flush() {
    let i = 0;
    while (timers.length) {
        if (++i > 30) throw new Error("Reflow loop");
        const timer = timers.shift();
        if (!timer.stopped) timer.callback();
    }
}
function press(key, shift = false) { bindings.get(`alt${shift ? "+shift" : ""}:${key}`)(); }
function mouse(code, x, y = 20) { watcher.callback({ code, location: { x, y } }); }
function positions(axis = "x", windows = spaces.get(currentSpaceID)) {
    return windows.filter(w => w.screen === screen).map(w => w.frame[axis]).join(",");
}
function switchSpace(id) { currentSpaceID = id; spaceListener({ screen }); }

const ghost = makeWindow(7);
ghost.frame = new HSRect(450, 0, 0, 0);
spaces.get(1).push(ghost);
spoon.start();
spoon.start();
flush();
assert(bindings.size === 9 && watcher.listenOnly, "nine global hotkeys, listen-only mouse watcher, idempotent start");
assert(positions("x", [a, b, c]) === "0,300,600", "initial horizontal tiling excludes zero-size window");
assert(ghost.frame.w === 0 && ghost.frame.h === 0, "zero-size helper is never tiled");
spaces.get(1).pop();
focused = a;
press(37);
assert(focused === b, "Option+L focuses right window");
press(38);
assert(focused === b, "perpendicular focus is a no-op");
press(37, true);
assert(positions() === "0,600,300" && focused === b, "Option+Shift+L swaps and retains focus");
press(44);
assert(positions("y") === "0,400,200", "Option+/ toggles vertical and preserves order");
press(40, true);
assert(positions("y") === "0,200,400", "vertical move swaps adjacent windows");
press(44);
assert(positions() === "0,300,600", "toggle back to horizontal");

hitWindow = a;
mouse(1, 100);
mouse(2, 850);
a.frame = new HSRect(750, 0, 300, 600);
flush();
assert(positions() === "750,0,300", "other windows reflow during drag while dragged window stays free");
mouse(2, 10);
a.frame = new HSRect(-90, 0, 300, 600);
flush();
assert(positions() === "-90,300,600", "live preview reverses as pointer moves back");
mouse(3, 10); flush();
assert(positions() === "0,300,600", "release commits preview position");

hitWindow = a;
mouse(1, 100);
mouse(2, 850);
a.frame = new HSRect(750, 0, 300, 600);
const beforeDrop = moves;
listeners.get("windowMoved")(a);
assert(moves === beforeDrop, "no reflow while dragging");
mouse(3, 850);
flush();
assert(positions() === "600,0,300", "drop inserts A after C, peers retain order");

hitWindow = a;
mouse(1, 750);
mouse(2, 10);
a.frame = new HSRect(-140, 0, 300, 600);
mouse(3, 10);
listeners.get("windowMoved")(a);
flush();
assert(positions() === "0,300,600", "debounced windowMoved completes drop before timer without loop");

const beforeClick = moves;
mouse(1, 100); mouse(3, 100); flush();
mouse(1, 100); mouse(2, 180); mouse(3, 180); flush();
assert(moves === beforeClick, "plain click and text drag leave tiles untouched");
mouse(1, 100); mouse(2, 170);
a.frame = new HSRect(70, 0, 230, 600);
mouse(3, 170); flush();
assert(a.frame.w === 300 && a.frame.x === 0, "resize restores the original tile without reordering");
press(44);
assert(positions("y") === "0,200,400", "explicit toggle restores resized window to tile");

hitWindow = a;
mouse(1, 100, 100); mouse(2, 100, 590);
a.frame = new HSRect(0, 450, 900, 200);
mouse(3, 100, 590); flush();
assert(positions("y") === "400,0,200", "vertical drag uses y coordinate");

const beforeSpace = moves;
switchSpace(2); flush();
assert(moves > beforeSpace && positions() === "450,0" && d.frame.w === 450 && e.frame.w === 450, "Space switch tiles windows in their visible order");
focused = e; press(37);
assert(focused === d, "new Space adopts actual left-to-right order");
press(44);
assert(positions("y") === "300,0", "second Space toggles independently");

hitWindow = d;
mouse(1, 100, 350); mouse(2, 100, 100);
switchSpace(1); mouse(3, 100, 100); flush();
assert(positions("y") === "400,0,200", "Space switch cancels drag and retains first Space order and axis");

hitWindow = a;
mouse(1, 100, 500); mouse(2, 1000, 500);
a.screen = secondScreen;
mouse(3, 1000, 500); flush();
assert(positions("y") === "0,300", "moving to an unmanaged display reflows remaining tiles");

hitWindow = b;
mouse(1, 100, 100); mouse(2, 100, 200);
const f = makeWindow(6);
spaces.get(1).push(f);
const beforeMembership = moves;
listeners.get("windowsChanged")(f); flush();
assert(moves === beforeMembership, "new window reflow deferred while mouse is held");
mouse(3, 100, 200); flush();
assert(positions("y") === "0,200,400", "deferred membership reflow resumes on release");

mouse(1, 100, 100); mouse(2, 100, 230); mouse(3, 100, 230);
spoon.stop(); flush();
assert(bindings.size === 0 && !watcher && !spaceListener && listeners.size === 0, "stop removes all hooks and pending timers");
failBinding = "alt+shift:38";
try { spoon.start(); throw new Error("expected registration failure"); }
catch (error) { assert(error.message.includes("Could not register"), "reports failed hotkey registration"); }
assert(bindings.size === 0 && !watcher, "partial registration rolls back completed bindings");
print(`${count} checks passed.`);
