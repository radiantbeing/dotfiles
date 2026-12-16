// macOS virtual key codes for the physical US QWERTY positions.
const motions = [
    { key: 4, axis: "horizontal", step: -1 }, // h
    { key: 38, axis: "vertical", step: 1 },  // j
    { key: 40, axis: "vertical", step: -1 }, // k
    { key: 37, axis: "horizontal", step: 1 }, // l
];
const reflowKey = 15; // r
const reflowDelay = 0.12;
const entryShortcut = { mods: ["alt", "shift"], key: 41, label: "⌥⇧;" };
let stopActive;

function tileFrame(area, index, count, horizontal) {
    const length = horizontal ? area.w : area.h;
    const start = Math.round(length * index / count);
    const end = index === count - 1 ? length : Math.round(length * (index + 1) / count);

    return horizontal
        ? new HSRect(area.x + start, area.y, end - start, area.h)
        : new HSRect(area.x, area.y + start, area.w, end - start);
}

function sameFrame(a, b) {
    return Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1
        && Math.abs(a.w - b.w) < 1 && Math.abs(a.h - b.h) < 1;
}

function start() {
    if (stopActive) return;

    if (!hs.permissions.checkAccessibility()) {
        console.error("[TilingWindowManager] Enable Accessibility for Hammerspoon 2, then reload the config.");
        return;
    }

    const { mods, key, label } = entryShortcut;
    if (hs.hotkey.systemAssigned(mods, key)?.enabled) {
        throw new Error(`[TilingWindowManager] ${label} is assigned to macOS.`);
    }

    const filter = hs.windowfilter.create({
        override: { currentSpace: true, visible: true, fullscreen: false, allowRoles: "AXStandardWindow" },
        apps: { "net.tenshu.Hammerspoon-2": false },
    });
    const mode = hs.hotkey.createModal();

    let axis = "horizontal";
    let order = [];
    let lastLaidOutOrder = [];
    let pendingReflow;
    let focusBorder;
    let borderedWindowId;

    function hideFocusBorder() {
        focusBorder?.hide();
        borderedWindowId = undefined;
    }

    function showFocusBorder(win) {
        if (!mode.isActive) return;

        const screen = hs.screen.primary();
        if (!screen || !win || win.screen?.id !== screen.id || !filter.isWindowAllowed(win)) {
            hideFocusBorder();
            return;
        }

        const frame = win.frame;
        const inset = 4;
        if (frame.w <= inset * 2 || frame.h <= inset * 2) {
            hideFocusBorder();
            return;
        }

        borderedWindowId = win.id;
        if (focusBorder?.isShowing() && sameFrame(focusBorder.frame(), frame)) return;

        if (!focusBorder) {
            focusBorder = hs.canvas.create(frame)
                .level("floating")
                .behavior("moveToActiveSpace")
                .clickActivating(false)
                .ignoreMouseEvents(true);
        }

        const outline = {
            type: "rectangle",
            action: "stroke",
            frame: { x: inset, y: inset, w: frame.w - 2 * inset, h: frame.h - 2 * inset },
            roundedRectRadii: 8,
        };
        focusBorder.setFrame(frame).replaceElements([
            { ...outline, strokeWidth: 7, strokeColor: "#13222A" },
            { ...outline, strokeWidth: 4, strokeColor: "#34D9FF" },
        ]).show();
    }

    function updateFocusBorder() {
        if (mode.isActive) showFocusBorder(hs.window.focusedWindow());
    }

    function clearWindowBorder(win) {
        if (win && win.id === borderedWindowId) hideFocusBorder();
    }

    function refreshWindows(screen) {
        const windows = new Map();
        for (const win of filter.windows("createdLast")) {
            if (win.screen?.id === screen.id) {
                windows.set(win.id, win);
            }
        }

        const remaining = order.filter(id => windows.has(id));
        const known = new Set(remaining);
        order = remaining.concat([...windows.keys()].filter(id => !known.has(id)));
        return windows;
    }

    function applyLayout(screen, windows) {
        const area = screen.frame;
        lastLaidOutOrder = order.slice();

        order.forEach((id, index) => {
            const win = windows.get(id);
            const target = tileFrame(area, index, order.length, axis === "horizontal");
            try {
                if (sameFrame(win.frame, target)) return;

                if (!win.moveAndResize(target, 0) || !sameFrame(win.frame, target)) {
                    console.warn(`[TilingWindowManager] Window ${id} could not fit its tile.`);
                }
            } catch (error) {
                console.warn(`[TilingWindowManager] Could not place window ${id}: ${error.message}`);
            }
        });
        updateFocusBorder();
    }

    function reflow(force) {
        const screen = hs.screen.primary();
        if (!screen) return;

        const windows = refreshWindows(screen);
        const changed = order.length !== lastLaidOutOrder.length
            || order.some((id, index) => id !== lastLaidOutOrder[index]);
        if (force || changed) applyLayout(screen, windows);
    }

    function useMotion(motion, swap) {
        if (motion.axis !== axis) return;

        const screen = hs.screen.primary();
        const focused = hs.window.focusedWindow();
        if (!screen || !focused) return;

        const windows = refreshWindows(screen);
        const current = order.indexOf(focused.id);
        const next = current + motion.step;
        if (current === -1 || next < 0 || next >= order.length) return;

        if (swap) {
            [order[current], order[next]] = [order[next], order[current]];
            applyLayout(screen, windows);
        } else {
            windows.get(order[next]).focus();
        }
    }

    function scheduleReflow() {
        pendingReflow?.stop();
        pendingReflow = hs.timer.doAfter(reflowDelay, () => {
            pendingReflow = undefined;
            reflow(false);
        });
    }

    mode.bind([], "escape", () => mode.exit());
    mode.onEnter = updateFocusBorder;
    mode.onExit = hideFocusBorder;
    for (const motion of motions) {
        mode.bind([], motion.key, () => useMotion(motion, false));
        mode.bind(["shift"], motion.key, () => useMotion(motion, true));
    }
    mode.bind([], "space", () => {
        axis = axis === "horizontal" ? "vertical" : "horizontal";
        reflow(true);
    });
    mode.bind([], reflowKey, () => reflow(true));

    const trigger = hs.hotkey.bind(mods, key, () => mode.enter());
    if (!trigger) {
        mode.destroy();
        throw new Error(`[TilingWindowManager] Could not register ${label}.`);
    }

    const listeners = [
        ["windowsChanged", scheduleReflow],
        ["windowFocused", showFocusBorder],
        ["windowUnfocused", clearWindowBorder],
        ["windowRejected", clearWindowBorder],
        ["windowMoved", win => {
            if (win && win.id === borderedWindowId) showFocusBorder(win);
        }],
    ];
    function cleanup() {
        pendingReflow?.stop();
        try {
            for (const [event, listener] of listeners) filter.off(event, listener);
        } finally {
            trigger.destroy();
            mode.destroy();
            focusBorder?.destroy();
        }
    }

    try {
        for (const [event, listener] of listeners) filter.on(event, listener);
    } catch (error) {
        cleanup();
        throw error;
    }

    stopActive = cleanup;
    scheduleReflow();
    console.log(`[TilingWindowManager] Entry shortcut: ${label}`);
}

function stop() {
    const cleanup = stopActive;
    stopActive = undefined;
    cleanup?.();
}

module.exports = { start, stop, shutdown: stop };
