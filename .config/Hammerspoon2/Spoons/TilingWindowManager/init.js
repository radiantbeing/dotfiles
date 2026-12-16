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

    const spacesAvailable = hs.screen.spacesAvailable();
    const filter = hs.windowfilter.create({
        override: {
            visible: true,
            fullscreen: false,
            allowRoles: "AXStandardWindow",
            ...(!spacesAvailable && { currentSpace: true }),
        },
        apps: { "net.tenshu.Hammerspoon-2": false },
    });
    const mode = hs.hotkey.createModal();

    const layouts = new Map();
    let activeDesktopKey = currentDesktop()?.key;
    let preserveOnNextReflow = false;
    let pendingReflow;
    let focusBorder;
    let borderedWindowId;

    function currentDesktop() {
        const screen = hs.screen.primary();
        if (!screen) return;

        const space = screen.currentSpace;
        if ((spacesAvailable && !space) || space?.type === "fullscreen") return;

        return { screen, space, key: `${screen.id}:${space?.id ?? "default"}` };
    }

    function layoutFor(desktop) {
        if (!layouts.has(desktop.key)) {
            layouts.set(desktop.key, { axis: "horizontal", order: [], observedOrder: [] });
        }
        return layouts.get(desktop.key);
    }

    function hideFocusBorder() {
        focusBorder?.hide();
        borderedWindowId = undefined;
    }

    function showFocusBorder(win) {
        if (!mode.isActive) return;

        const desktop = currentDesktop();
        if (!desktop || !win || win.screen?.id !== desktop.screen.id || !filter.isWindowAllowed(win)
            || (desktop.space && !desktop.space.windowIDs().includes(win.id))) {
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

    function refreshWindows(desktop, layout) {
        const spaceWindowIDs = desktop.space ? new Set(desktop.space.windowIDs()) : null;
        const windows = new Map();
        for (const win of filter.windows("createdLast")) {
            if (win.screen?.id === desktop.screen.id && (!spaceWindowIDs || spaceWindowIDs.has(win.id))) {
                windows.set(win.id, win);
            }
        }

        const remaining = layout.order.filter(id => windows.has(id));
        const known = new Set(remaining);
        layout.order = remaining.concat([...windows.keys()].filter(id => !known.has(id)));
        return windows;
    }

    function applyLayout(screen, layout, windows) {
        const area = screen.frame;
        const { axis, order } = layout;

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

    function reflow(desktop, force = false, preserveFrames = false) {
        const layout = layoutFor(desktop);
        const windows = refreshWindows(desktop, layout);
        const { order, observedOrder } = layout;
        const changed = order.length !== observedOrder.length
            || order.some((id, index) => id !== observedOrder[index]);
        layout.observedOrder = order.slice();
        if (force || (changed && !preserveFrames)) applyLayout(desktop.screen, layout, windows);
        else updateFocusBorder();
    }

    function useMotion(motion, swap) {
        const desktop = currentDesktop();
        const focused = hs.window.focusedWindow();
        if (!desktop || !focused) return;

        const layout = layoutFor(desktop);
        if (motion.axis !== layout.axis) return;

        const windows = refreshWindows(desktop, layout);
        const { order } = layout;
        const current = order.indexOf(focused.id);
        const next = current + motion.step;
        if (current === -1 || next < 0 || next >= order.length) return;

        if (swap) {
            [order[current], order[next]] = [order[next], order[current]];
            layout.observedOrder = order.slice();
            applyLayout(desktop.screen, layout, windows);
        } else {
            windows.get(order[next]).focus();
        }
    }

    function scheduleReflow() {
        pendingReflow?.stop();
        pendingReflow = undefined;

        const desktopKey = currentDesktop()?.key;
        if (desktopKey !== activeDesktopKey) {
            activeDesktopKey = desktopKey;
            preserveOnNextReflow = true;
            hideFocusBorder();
        }
        if (desktopKey === undefined) return;

        pendingReflow = hs.timer.doAfter(reflowDelay, () => {
            pendingReflow = undefined;
            const desktop = currentDesktop();
            if (desktop?.key !== desktopKey) {
                scheduleReflow();
                return;
            }

            // Adopt the destination's window list after a Space switch without moving its windows.
            const preserveFrames = preserveOnNextReflow;
            preserveOnNextReflow = false;
            reflow(desktop, false, preserveFrames);
        });
    }

    function onSpaceChange(change) {
        if (change?.screen?.id === hs.screen.primary()?.id) scheduleReflow();
    }

    mode.bind([], "escape", () => mode.exit());
    mode.onEnter = updateFocusBorder;
    mode.onExit = hideFocusBorder;
    for (const motion of motions) {
        mode.bind([], motion.key, () => useMotion(motion, false));
        mode.bind(["shift"], motion.key, () => useMotion(motion, true));
    }
    mode.bind([], "space", () => {
        const desktop = currentDesktop();
        if (!desktop) return;

        const layout = layoutFor(desktop);
        layout.axis = layout.axis === "horizontal" ? "vertical" : "horizontal";
        reflow(desktop, true);
    });
    mode.bind([], reflowKey, () => {
        const desktop = currentDesktop();
        if (desktop) reflow(desktop, true);
    });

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
            if (spacesAvailable) hs.screen.off("spaceChange", onSpaceChange);
            for (const [event, listener] of listeners) filter.off(event, listener);
        } finally {
            trigger.destroy();
            mode.destroy();
            focusBorder?.destroy();
        }
    }

    try {
        for (const [event, listener] of listeners) filter.on(event, listener);
        if (spacesAvailable) hs.screen.on("spaceChange", onSpaceChange);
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
