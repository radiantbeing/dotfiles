// macOS virtual key code for the physical US QWERTY [ key.
const leftBracketKey = 33;
const modifiers = ["ctrl"];
const englishSourceID = "com.apple.keylayout.ABC";
let hotkey;
let focusFilter;

function switchToEnglish() {
    if (hs.keycodes.currentSourceID() !== englishSourceID && !hs.keycodes.setSourceID(englishSourceID)) {
        console.error("[VimInputReset] Could not select the ABC input source.");
    }
}

function escapeToEnglish() {
    hs.eventtap.keyStroke([], "escape");
    switchToEnglish();
}

function start() {
    if (!focusFilter) {
        try {
            const filter = hs.windowfilter.create({ default: { allowRoles: "*" } });
            filter.on("windowFocused", switchToEnglish);
            focusFilter = filter;
        } catch (error) {
            console.error(`[VimInputReset] Could not watch window focus: ${error.message}`);
        }
    }

    if (hotkey) return;

    if (!hs.permissions.checkEventPosting()) {
        console.error("[VimInputReset] Allow Hammerspoon 2 to send keyboard events, then reload the config.");
        return;
    }

    if (hs.hotkey.systemAssigned(modifiers, leftBracketKey)?.enabled) {
        console.error("[VimInputReset] Control+[ is assigned to macOS.");
        return;
    }

    hotkey = hs.hotkey.bind(modifiers, leftBracketKey, escapeToEnglish);
    if (!hotkey) console.error("[VimInputReset] Could not register Control+[.");
}

function stop() {
    focusFilter?.off("windowFocused", switchToEnglish);
    focusFilter = undefined;
    hotkey?.destroy();
    hotkey = undefined;
}

module.exports = { start, stop, shutdown: stop };
