// macOS virtual key codes for the physical US QWERTY positions.
const motions = [
    { key: 4, label: "H", axis: "horizontal", step: -1 },
    { key: 38, label: "J", axis: "vertical", step: 1 },
    { key: 40, label: "K", axis: "vertical", step: -1 },
    { key: 37, label: "L", axis: "horizontal", step: 1 },
];
const axisKey = 44; // /
const reflowDelay = 0.12;
const dragThreshold = 4;
const frameTolerance = 2;
const previewInterval = 1 / 30;
const hysteresis = 12;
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

function copyFrame({ x, y, w, h }) {
    return { x, y, w, h };
}

function movedWithoutResize(before, after) {
    return Math.hypot(after.x - before.x, after.y - before.y) >= dragThreshold
        && Math.abs(after.w - before.w) <= frameTolerance
        && Math.abs(after.h - before.h) <= frameTolerance;
}

function reorderFromDrop(layout, windows, id, point) {
    const horizontal = layout.axis === "horizontal";
    const coordinate = horizontal ? point.x : point.y;
    const order = layout.order.filter(windowID => windowID !== id);
    // The other windows have not moved during the drag. Their actual centers
    // also work when a Space's frames were preserved, or a window has a minimum size.
    const index = order.findIndex(windowID => {
        const frame = windows.get(windowID).frame;
        const center = horizontal ? frame.x + frame.w / 2 : frame.y + frame.h / 2;
        return coordinate < center;
    });
    order.splice(index === -1 ? order.length : index, 0, id);
    layout.order = order;
}

function start() {
    if (stopActive) return;

    if (!hs.permissions.checkAccessibility()) {
        console.error("[TilingWindowManager] Enable Accessibility for Hammerspoon 2, then reload the config.");
        return;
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
    if (!filter) throw new Error("[TilingWindowManager] Could not create window filter.");

    const layouts = new Map();
    const hotkeys = [];
    let activeDesktopKey = currentDesktop()?.key;
    let preserveOnNextReflow = false;
    let pendingReflow;
    let pendingDrop;
    let pendingPreview;
    let gesture;
    let deferredReflow = false;
    let mouseWatcher;
    let applyingLayout = false;
    const failedTargets = new Map();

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

    function hasUsableSize(win) {
        const frame = win.frame;
        return frame.w > 0 && frame.h > 0;
    }

    function isManagedWindow(win, desktop) {
        return win && desktop && win.screen?.id === desktop.screen.id
            && filter.isWindowAllowed(win) && hasUsableSize(win)
            && (!desktop.space || desktop.space.windowIDs().includes(win.id));
    }

    function refreshWindows(desktop, layout) {
        const spaceWindowIDs = desktop.space ? new Set(desktop.space.windowIDs()) : null;
        const windows = new Map();
        for (const win of filter.windows("createdLast")) {
            if (win.screen?.id === desktop.screen.id && (!spaceWindowIDs || spaceWindowIDs.has(win.id)) && hasUsableSize(win)) {
                windows.set(win.id, win);
            }
        }

        const remaining = layout.order.filter(id => windows.has(id));
        const known = new Set(remaining);
        layout.order = remaining.concat([...windows.keys()].filter(id => !known.has(id)));
        return windows;
    }

    function applyLayout(screen, layout, windows, skipID) {
        const area = screen.frame;
        const { axis, order } = layout;
        applyingLayout = true;
        try {
            order.forEach((id, index) => {
                if (id === skipID) return;
                const win = windows.get(id);
                const target = tileFrame(area, index, order.length, axis === "horizontal");
                try {
                    if (sameFrame(win.frame, target)) { failedTargets.delete(id); return; }

                    if (!win.moveAndResize(target, 0) || !sameFrame(win.frame, target)) {
                        failedTargets.set(id, copyFrame(target));
                        console.warn(`[TilingWindowManager] Window ${id} could not fit its tile.`);
                    } else {
                        failedTargets.delete(id);
                    }
                } catch (error) {
                    console.warn(`[TilingWindowManager] Could not place window ${id}: ${error.message}`);
                }
            });
        } finally {
            applyingLayout = false;
        }
    }

    function reflow(desktop, force = false, preserveFrames = false) {
        const layout = layoutFor(desktop);
        const windows = refreshWindows(desktop, layout);
        const { order, observedOrder } = layout;
        const changed = order.length !== observedOrder.length
            || order.some((id, index) => id !== observedOrder[index]);
        // A previously unseen Space may already have its windows arranged by the
        // user. Adopt their visible order without disturbing their frames.
        if (preserveFrames && observedOrder.length === 0) {
            const horizontal = layout.axis === "horizontal";
            const center = id => {
                const frame = windows.get(id).frame;
                return horizontal ? frame.x + frame.w / 2 : frame.y + frame.h / 2;
            };
            const centers = new Map(order.map(id => [id, center(id)]));
            order.sort((a, b) => centers.get(a) - centers.get(b));
        }
        layout.observedOrder = order.slice();
        if (force || (changed && !preserveFrames)) applyLayout(desktop.screen, layout, windows);
    }

    function adoptDesktopIfNeeded(desktop) {
        if (preserveOnNextReflow) {
            preserveOnNextReflow = false;
            reflow(desktop, true, true);
        }
    }

    function useMotion(motion, swap) {
        if (gesture?.released) finishDrop();
        const desktop = syncDesktop();
        const focused = hs.window.focusedWindow();
        if (!desktop || !focused || gesture) return;
        adoptDesktopIfNeeded(desktop);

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
            preserveOnNextReflow = false;
            applyLayout(desktop.screen, layout, windows);
        } else {
            windows.get(order[next]).focus();
        }
    }

    function toggleAxis() {
        if (gesture?.released) finishDrop();
        const desktop = syncDesktop();
        if (!desktop || gesture) return;
        adoptDesktopIfNeeded(desktop);

        const layout = layoutFor(desktop);
        layout.axis = layout.axis === "horizontal" ? "vertical" : "horizontal";
        preserveOnNextReflow = false;
        reflow(desktop, true);
    }

    function cancelGesture() {
        pendingDrop?.stop();
        pendingPreview?.stop();
        pendingPreview = undefined;
        pendingDrop = undefined;
        gesture = undefined;
    }

    function syncDesktop() {
        const desktop = currentDesktop();
        if (desktop?.key !== activeDesktopKey) {
            activeDesktopKey = desktop?.key;
            preserveOnNextReflow = true;
            deferredReflow = false;
            cancelGesture();
        }
        return desktop;
    }

    function scheduleReflow() {
        pendingReflow?.stop();
        pendingReflow = undefined;

        const desktopKey = syncDesktop()?.key;
        if (desktopKey === undefined) return;
        if (gesture) {
            deferredReflow = true;
            return;
        }
        deferredReflow = false;

        pendingReflow = hs.timer.doAfter(reflowDelay, () => {
            pendingReflow = undefined;
            const desktop = syncDesktop();
            if (desktop?.key !== desktopKey || gesture) {
                scheduleReflow();
                return;
            }

            // Adopt the destination's window list after a Space switch without moving its windows.
            const preserveFrames = preserveOnNextReflow;
            preserveOnNextReflow = false;
            reflow(desktop, preserveFrames, preserveFrames);
        });
    }

    function onSpaceChange(change) {
        if (change?.screen?.id === hs.screen.primary()?.id) scheduleReflow();
    }

    function finishDrop() {
        const drag = gesture;
        if (!drag?.released) return;
        const desktop = syncDesktop();
        if (gesture !== drag || desktop?.key !== drag.desktopKey) {
            scheduleReflow();
            return;
        }
        cancelGesture();

        const layout = layoutFor(desktop);
        const windows = refreshWindows(desktop, layout);
        const win = windows.get(drag.id);

        // A move to a different display, a closed window, a click, a text drag,
        // or a resize is not an in-Space tile reorder.
        if (win && movedWithoutResize(drag.frame, win.frame)) {
            if (!drag.previewed) reorderFromDrop(layout, windows, drag.id, drag.dropPoint);
            layout.observedOrder = layout.order.slice();
            preserveOnNextReflow = false;
            applyLayout(desktop.screen, layout, windows);
        } else if (win && (!sameFrame(drag.frame, win.frame) || drag.previewed)) {
            layout.order = drag.originalOrder.filter(id => windows.has(id));
            for (const id of windows.keys()) if (!layout.order.includes(id)) layout.order.push(id);
            layout.observedOrder = layout.order.slice();
            applyLayout(desktop.screen, layout, windows);
        }
        // Reconcile membership changes deferred during the drag, including a
        // window that was moved to another display or closed while dragging.
        scheduleReflow();
    }

    function onMouseDown(point) {
        if (gesture?.released) finishDrop();
        else if (gesture) cancelGesture();

        const desktop = syncDesktop();
        if (!desktop || applyingLayout) return;
        adoptDesktopIfNeeded(desktop);
        const win = hs.window.windowAtPoint(new HSPoint(point.x, point.y));
        if (!isManagedWindow(win, desktop)) {
            if (deferredReflow) scheduleReflow();
            return;
        }

        gesture = {
            desktopKey: desktop.key,
            id: win.id,
            frame: copyFrame(win.frame),
            startPoint: point,
            dragged: false,
            released: false,
            originalOrder: layoutFor(desktop).order.slice(),
        };
        // Do not let a pending membership reflow move the grabbed window.
        if (pendingReflow) {
            pendingReflow.stop();
            pendingReflow = undefined;
            deferredReflow = true;
        }
    }

    function previewDrag() {
        pendingPreview = undefined;
        const drag = gesture;
        const desktop = syncDesktop();
        if (!drag || gesture !== drag || drag.released || desktop?.key !== drag.desktopKey) return;
        const layout = layoutFor(desktop);
        const windows = refreshWindows(desktop, layout);
        const win = windows.get(drag.id);
        if (!win || !movedWithoutResize(drag.frame, win.frame)) return;

        const area = desktop.screen.frame;
        const horizontal = layout.axis === "horizontal";
        const coordinate = horizontal ? drag.point.x - area.x : drag.point.y - area.y;
        const length = horizontal ? area.w : area.h;
        const count = layout.order.length;
        if (!count) return;
        let index = layout.order.indexOf(drag.id);
        if (index < 0) return;
        const width = length / count;
        // Boundaries stay fixed while other windows move, preventing feedback
        // from their changing positions. A margin avoids jitter at a boundary.
        while (index < count - 1 && coordinate > (index + 1) * width + hysteresis) index++;
        while (index > 0 && coordinate < index * width - hysteresis) index--;
        const oldIndex = layout.order.indexOf(drag.id);
        if (index === oldIndex) return;
        layout.order.splice(oldIndex, 1);
        layout.order.splice(index, 0, drag.id);
        layout.observedOrder = layout.order.slice();
        drag.previewed = true;
        applyLayout(desktop.screen, layout, windows, drag.id);
    }

    function onMouseDragged(point) {
        if (!gesture || gesture.released) return;
        gesture.dragged = gesture.dragged || Math.hypot(point.x - gesture.startPoint.x, point.y - gesture.startPoint.y) >= dragThreshold;
        if (!gesture.dragged) return;
        gesture.point = point;
        if (!pendingPreview) pendingPreview = hs.timer.doAfter(previewInterval, previewDrag);
    }

    function onMouseUp(point) {
        if (!gesture || gesture.released) return;
        if (!gesture.dragged) {
            cancelGesture();
            if (deferredReflow) scheduleReflow();
            return;
        }

        gesture.point = point;
        if (pendingPreview) { pendingPreview.stop(); pendingPreview = undefined; }
        previewDrag();
        if (!gesture) return;
        gesture.released = true;
        gesture.dropPoint = point;
        // Mouse-up arrives before macOS has necessarily committed the final
        // frame. A debounced windowMoved can complete the drop sooner; this
        // one-shot timer is the fallback (including for ordinary text drags).
        pendingDrop = hs.timer.doAfter(reflowDelay, finishDrop);
    }

    function onWindowMoved(win) {
        if (applyingLayout || !win) return;
        if (gesture) {
            if (gesture.released && win.id === gesture.id && !sameFrame(gesture.frame, win.frame)) finishDrop();
            return;
        }
        const desktop = syncDesktop();
        if (!desktop || win.screen?.id !== desktop.screen.id || !filter.isWindowAllowed(win)
            || (desktop.space && !desktop.space.windowIDs().includes(win.id))) return;
        const layout = layoutFor(desktop);
        const wasManaged = layout.order.includes(win.id);
        if (wasManaged !== hasUsableSize(win)) { scheduleReflow(); return; }
        if (!wasManaged) return;
        const windows = refreshWindows(desktop, layout);
        const index = layout.order.indexOf(win.id);
        if (index < 0) return;
        const target = tileFrame(desktop.screen.frame, index, layout.order.length, layout.axis === "horizontal");
        if (sameFrame(win.frame, target)) { failedTargets.delete(win.id); return; }
        const failed = failedTargets.get(win.id);
        if (failed && sameFrame(failed, target)) return;
        applyLayout(desktop.screen, layout, windows);
    }

    function registerMouseWatcher() {
        const { leftMouseDown, leftMouseDragged, leftMouseUp } = hs.eventtap.eventTypes;
        mouseWatcher = hs.eventtap.addWatcher([leftMouseDown, leftMouseDragged, leftMouseUp], event => {
            // Listen-only: native mouse behavior is never consumed or modified.
            if (event.code === leftMouseDown) onMouseDown(event.location);
            else if (event.code === leftMouseDragged) onMouseDragged(event.location);
            else if (event.code === leftMouseUp) onMouseUp(event.location);
        }, true);
        if (!mouseWatcher) throw new Error("[TilingWindowManager] Could not create mouse watcher.");
        mouseWatcher.start();
        if (!mouseWatcher.isEnabled()) throw new Error("[TilingWindowManager] Could not start mouse watcher.");
    }

    function bindShortcut(mods, key, label, callback) {
        if (hs.hotkey.systemAssigned(mods, key)?.enabled) {
            throw new Error(`[TilingWindowManager] ${label} is assigned to macOS.`);
        }
        const hotkey = hs.hotkey.bind(mods, key, callback);
        if (!hotkey) throw new Error(`[TilingWindowManager] Could not register ${label}.`);
        hotkeys.push(hotkey);
    }

    function registerHotkeys() {
        for (const motion of motions) {
            bindShortcut(["alt"], motion.key, `⌥${motion.label}`, () => useMotion(motion, false));
            bindShortcut(["alt", "shift"], motion.key, `⌥⇧${motion.label}`, () => useMotion(motion, true));
        }
        bindShortcut(["alt"], axisKey, "⌥/", toggleAxis);
    }

    const listeners = [
        ["windowsChanged", scheduleReflow],
        ["windowMoved", onWindowMoved],
    ];
    const registeredListeners = [];
    let watchingSpaces = false;

    function cleanup() {
        pendingReflow?.stop();
        pendingReflow = undefined;
        cancelGesture();
        try {
            if (watchingSpaces) hs.screen.off("spaceChange", onSpaceChange);
            for (const [event, listener] of registeredListeners) filter.off(event, listener);
        } finally {
            try {
                if (mouseWatcher) hs.eventtap.removeWatcher(mouseWatcher);
            } finally {
                for (const hotkey of hotkeys) hotkey.destroy();
            }
        }
    }

    try {
        registerHotkeys();
        registerMouseWatcher();
        for (const [event, listener] of listeners) {
            filter.on(event, listener);
            registeredListeners.push([event, listener]);
        }
        if (spacesAvailable) {
            hs.screen.on("spaceChange", onSpaceChange);
            watchingSpaces = true;
        }
        scheduleReflow();
    } catch (error) {
        cleanup();
        throw error;
    }

    stopActive = cleanup;
    console.log("[TilingWindowManager] Ready: ⌥H/J/K/L, ⌥⇧H/J/K/L, ⌥/, drag to reorder.");
}

function stop() {
    const cleanup = stopActive;
    stopActive = undefined;
    cleanup?.();
}

module.exports = { start, stop, shutdown: stop };
