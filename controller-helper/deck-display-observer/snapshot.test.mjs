import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("./DeckSnapshot.js", import.meta.url), "utf8");
const engine = vm.createContext({});
vm.runInContext(source.replace(/^\.pragma library\r?\n/, ""), engine);
const snapshot = engine.snapshot;

const p = "/Engine/Deck1/Track/";
const q = "/Engine/Deck2/Track/";
const values = new Map([
    [p + "SongLoaded", { state: true }],
    [p + "SongLoading", { state: false }],
    [p + "SongName", { string: "Actual Test Track" }],
    [p + "ArtistName", { string: "Test Artist" }],
    [p + "CurrentKey", { string: "8A" }],
    [p + "TrackUri", { string: "file:///media/test/track.wav" }],
    [p + "TrackLength", { unnormalized: 1_440_000 }],
    [p + "SampleRate", { value: 48000 }],
    [q + "SongLoaded", { state: false }],
    [q + "SongName", { string: "Old Track Must Not Leak" }]
]);
const read = name => values.get(name);
const normalized = now => JSON.parse(JSON.stringify(snapshot(read, now)));
assert.deepEqual(normalized(10200), {
    version: 1,
    observedAt: 10200,
    decks: [
        { deck: 1, sourceId: "local:1", state: "loaded", title: "Actual Test Track",
          artist: "Test Artist", key: "8A", mediaRef: "file:///media/test/track.wav",
          durationMs: 30000 },
        { deck: 2, sourceId: "local:2", state: "empty" }
    ]
});
values.set(p + "SongLoading", { state: true });
assert.deepEqual(normalized(11200).decks[0], { deck: 1, sourceId: "local:1", state: "loading" });
values.set(p + "SongLoading", { state: false });
values.set(p + "SongName", { string: "\0wrong" });
values.set(p + "TrackName", { string: "Observed fallback name" });
values.set(p + "TrackUri", { string: "" });
values.set(p + "TrackNetworkPath", { string: "net://test/path" });
values.set(p + "CurrentKey", { string: "-" });
values.set(p + "SampleRate", { value: 0 });
values.delete(q + "SongLoaded");
assert.deepEqual(normalized(12200).decks, [{
    deck: 1, sourceId: "local:1", state: "loaded",
    title: "Observed fallback name", artist: "Test Artist", mediaRef: "net://test/path"
}]);
console.log("EngineX observer fixtures passed: metadata, timing, loading/empty, missing fields.");
