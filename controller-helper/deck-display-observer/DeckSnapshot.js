.pragma library

// QML-only groundwork: this module reads known Planck translators, not
// playback controls. mediaRef is device-local input, never browser output.

function stringValue(translator, limit) {
    if (!translator || typeof translator.string !== "string")
        return "";
    const value = translator.string;
    if (value.length > limit || /[\u0000-\u001f\u007f]/.test(value))
        return "";
    return value.trim();
}

function readDeck(read, deck) {
    const prefix = "/Engine/Deck" + deck + "/Track/";
    const loaded = read(prefix + "SongLoaded");
    if (!loaded || typeof loaded.state !== "boolean")
        return null;

    const loadState = read(prefix + "SongLoading");
    const loading = !!(loadState && loadState.state === true);
    const row = {
        deck: deck,
        sourceId: "local:" + deck,
        state: loading ? "loading" : loaded.state ? "loaded" : "empty"
    };
    // Some translators retain the old values during an eject or track change.
    if (row.state !== "loaded")
        return row;

    const title = stringValue(read(prefix + "SongName"), 512)
        || stringValue(read(prefix + "TrackName"), 512);
    const artist = stringValue(read(prefix + "ArtistName"), 512);
    const key = stringValue(read(prefix + "CurrentKey"), 32);
    const mediaRef = stringValue(read(prefix + "TrackUri"), 4096)
        || stringValue(read(prefix + "TrackNetworkPath"), 4096);
    if (title) row.title = title;
    if (artist) row.artist = artist;
    if (key && key !== "-") row.key = key;
    if (mediaRef) row.mediaRef = mediaRef;

    const length = read(prefix + "TrackLength");
    const sampleRate = read(prefix + "SampleRate");
    if (length && sampleRate && Number.isFinite(length.unnormalized)
            && Number.isFinite(sampleRate.value)
            && sampleRate.value >= 8000 && sampleRate.value <= 384000) {
        const ms = 1000 * length.unnormalized / sampleRate.value;
        if (ms > 0 && ms <= 86400000)
            row.durationMs = ms;
    }
    return row;
}

function snapshot(read, observedAt) {
    const decks = [];
    for (let deck = 1; deck <= 2; ++deck) {
        const row = readDeck(read, deck);
        if (row) decks.push(row);
    }
    return { version: 1, observedAt: observedAt, decks: decks };
}
