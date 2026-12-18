    // Passive local metadata. Never creates a scene item or reads/draws art.
    QtObject {
        id: ozlDeckMedia
        property var request: null
        property string previousState: ""

        property Timer observation: Timer {
            interval: 850
            repeat: true
            triggeredOnStart: false
            running: artistSong.visible && artistSong.deckIndex >= 1 && artistSong.deckIndex <= 2
            onTriggered: ozlDeckMedia.publish()
        }

        property Timer requestLimit: Timer {
            interval: 1250
            repeat: false
            onTriggered: ozlDeckMedia.cancelRequest()
        }

        function cancelRequest() {
            const pending = request
            request = null
            if (pending) pending.abort()
        }

        function translator(key) {
            const p = Planck.getProperty("/Engine/Deck" + artistSong.deckIndex + "/Track/" + key)
            return p && p.translator ? p.translator : ({})
        }

        function clean(value, limit) {
            if (typeof value !== "string" || value.length > limit || /[\u0000-\u001f\u007f]/.test(value))
                return ""
            return value.trim()
        }

        function field(key, limit) {
            return clean(translator(key).string, limit)
        }

        function rgb(value) {
            const digits = "0123456789ABCDEF"
            if (typeof value === "string") {
                if (value.length !== 7 || value.charAt(0) !== "#") return ""
                const hex = value.toUpperCase()
                for (let i = 1; i < 7; i++)
                    if (digits.indexOf(hex.charAt(i)) < 0) return ""
                return hex.length === 7 ? hex : ""
            }
            // A QML color value exposes normalized channels; discard transparency.
            if (!value || typeof value !== "object" || value.a !== 1) return ""
            const channels = [value.r, value.g, value.b]
            let hex = "#"
            for (let i = 0; i < 3; i++) {
                const n = channels[i]
                if (!Number.isFinite(n) || n < 0 || n > 1) return ""
                const b = Math.round(n * 255)
                hex += digits.charAt(b >> 4) + digits.charAt(b & 15)
            }
            return hex
        }

        function colorAt(path) {
            try {
                const p = Planck.getProperty(path)
                return p && p.translator ? rgb(p.translator.color) : ""
            } catch (e) {
                // The optional property must never interrupt title, key or art.
                return ""
            }
        }

        function currentDeckColor(deck) {
            const effective = colorAt("/Engine/Deck" + deck + "/Color")
            if (effective && effective !== "#000000" && effective !== "#FFFFFF") return effective
            // EngineX r4 also consults the same deck's preference for blank colors.
            const pref = colorAt("/Client/Preferences/Profile/Application/PlayerColor" + deck)
            if (pref && pref !== "#000000" && pref !== "#FFFFFF") return pref
            return effective
        }

        function frame() {
            if (!artistSong.visible || artistSong.deckIndex < 1 || artistSong.deckIndex > 2)
                return null
            const loaded = translator("SongLoaded")
            if (typeof loaded.state !== "boolean") return null
            // Honor the native privacy option: even a cover may disclose a title.
            const state = artistSong.scHideTitleArtist ? "empty"
                : translator("SongLoading").state === true ? "loading"
                : loaded.state ? "loaded" : "empty"
            const data = {version: 1, deck: artistSong.deckIndex, state: state, observedAt: Date.now()}
            if (state !== "loaded") return data
            const color = currentDeckColor(data.deck)
            if (color) data.deckColor = color
            const view = artistSong.view
            data.title = field("SongName", 350) || field("TrackName", 350) || clean(view ? view.songName : "", 350)
            data.artist = field("ArtistName", 350) || clean(view ? view.artistName : "", 350)
            data.key = field("CurrentKey", 24)
            if (data.key === "-") data.key = ""
            const nativeUri = field("TrackUri", 1200)
            data.mediaRef = nativeUri || field("TrackNetworkPath", 1200)
            const localPath = nativeUri.indexOf("file://") === 0 ? nativeUri.slice(7) : nativeUri
            if (localPath.indexOf("/media/") === 0 || localPath.indexOf("/mnt/") === 0)
                data.localTrackUri = nativeUri
            const len = translator("TrackLength").unnormalized
            const sr = translator("SampleRate").value
            if (Number.isFinite(len) && len > 0 && Number.isFinite(sr) && sr >= 8000 && sr <= 384000)
                data.durationMs = len * 1000 / sr
            return data
        }

        function publish() {
            if (request || !artistSong.visible) return
            try {
                const data = frame()
                if (!data || (data.state !== "loaded" && data.state === previousState)) return
                const xhr = new XMLHttpRequest()
                request = xhr
                xhr.open("POST", "http://127.0.0.1:17847/snapshot", true)
                xhr.setRequestHeader("Content-Type", "application/json")
                xhr.onreadystatechange = function() {
                    if (xhr.readyState !== XMLHttpRequest.DONE || ozlDeckMedia.request !== xhr) return
                    ozlDeckMedia.request = null
                    ozlDeckMedia.requestLimit.stop()
                    if (xhr.status === 200) ozlDeckMedia.previousState = data.state
                }
                requestLimit.restart()
                xhr.send(JSON.stringify(data))
            } catch (e) {
                requestLimit.stop()
                cancelRequest()
            }
        }

        Component.onDestruction: cancelRequest()
    }
