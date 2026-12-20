import QtQuick 2.9
import QtQml.Models 2.12
import QtQuick.Controls 2.12
import QtQuick.Layouts 1.12
import EngineOS.UI.Style 1.0
import Planck 1.0

import UIKit.Icons as Icons
import UIKit.Elements as Elements
import "../BrowseView/Components/SortMenu"
import "../ControlCenter"
import "Buttons"
import "Controls"
import "Indicators"

AbstractStatusBar {
    id: statusBar

    // Passive Deck Media publisher. Anchor to the product-level StatusBar,
    // not the browse header or the deck widgets whose visibility can change.
    readonly property QtObject ozlDeckMediaResident: QtObject {
        id: ozlDeckMedia

        readonly property bool ready: statusBar.objectName === "StatusBar" &&
            !statusBar.expandedStatusBarEnabled && typeof base !== "undefined" && !!base &&
            statusBar.parent === base && typeof root !== "undefined" && !!root &&
            root.objectName === "EmbeddedMainWindow" && root.scUiLoaded === true && root.isQuitting === false &&
            Config.device.name === "NH10"

        readonly property var ownerToken: ({})
        readonly property var lanes: ([null, { request: null, requestState: "", previousState: "" },
            { request: null, requestState: "", previousState: "" }])

        readonly property Timer observation: Timer {
            interval: 350
            repeat: true
            triggeredOnStart: false
            running: ozlDeckMedia.ready
            onTriggered: ozlDeckMedia.tick()
        }

        property var mixerRequest: null
        property bool mixerReported: false
        property bool deckLightsSupported: false

        // Timestamp the native flash edges locally. Polling a boolean at the
        // slower desktop status rate can miss every other edge.
        readonly property bool buttonFlash: {
            if (!ready || !deckLightsSupported) return false
            try { return lookup("/Engine/Master/GlobalButtonFlashState").state === true }
            catch (e) { return false }
        }
        property double flashStart: 0
        property int flashPeriod: 0
        onButtonFlashChanged: {
            if (buttonFlash) {
                const now = Date.now()
                const period = now - flashStart
                flashPeriod = period >= 400 && period <= 3000 ? period : 0
                flashStart = now
            }
        }
        readonly property Timer mixerPulse: Timer {
            interval: 350
            repeat: true
            triggeredOnStart: false
            running: ozlDeckMedia.ready
            onTriggered: ozlDeckMedia.publishPhysicalMixer()
        }
        readonly property Timer mixerTimeout: Timer {
            interval: 650
            repeat: false
            onTriggered: ozlDeckMedia.cancelMixerRequest()
        }

        readonly property Timer requestLimit1: Timer {
            interval: 1250
            repeat: false
            onTriggered: ozlDeckMedia.cancelRequest(1)
        }

        readonly property Timer requestLimit2: Timer {
            interval: 1250
            repeat: false
            onTriggered: ozlDeckMedia.cancelRequest(2)
        }

        function tick() {
            if (!ready) return
            // This engine-global guard is defensive: the stock product
            // instantiates one named host; another instance cannot post.
            if (!Math.ozlDeckMediaR4Resident) Math.ozlDeckMediaR4Resident = ownerToken
            if (Math.ozlDeckMediaR4Resident !== ownerToken) return
            let hide
            try {
                hide = lookup("/Client/Preferences/HideTitleArtist").state
            } catch (e) {
                return
            }
            if (typeof hide !== "boolean") return
            publish(1, requestLimit1, hide)
            publish(2, requestLimit2, hide)
        }

        function mixerPosition(path) {
            try {
                const v = lookup(path).value
                return typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1 ? v : null
            } catch (e) { return null }
        }

        function slipMode(deck) {
            try {
                const remote = PlanckGUI.views.performanceViewController.deckController.isRemoteDeck
                if (remote && remote[deck - 1] === true) return null
                const bit = translator(deck, "SlipMode").state
                return typeof bit === "boolean" ? bit : null
            } catch (e) { return null }
        }

        function deckLights(now) {
            const lights = {slip1: slipMode(1), slip2: slipMode(2)}
            try {
                const setting = lookup("/Client/Preferences/Profile/Application/TrackEndWarningTime")
                const sec = parseInt(setting.string, 10) || setting.unnormalized
                if (typeof sec === "number" && sec >= 0 && sec <= 90) lights.warningSeconds = sec
            } catch (e) {}
            const age = now - flashStart
            if (flashPeriod && age >= 0 && age < flashPeriod * 2) {
                lights.periodMs = flashPeriod
                lights.phaseMs = age % flashPeriod
            }
            return lights
        }

        // Mirror the same four PadView models as Embedded/Items/Pads/Pads.qml.
        // Instantiator observes the model roles without creating visual controls.
        property bool padsSupported: false
        readonly property Instantiator padDecks: Instantiator {
            model: ozlDeckMedia.ready && ozlDeckMedia.padsSupported ? 2 : 0
            delegate: QtObject {
                id: padDeck
                readonly property int number: index + 1
                readonly property var selector: PlanckGUI.views.performanceViewController.padViewController.getPadViewDeckModeSelect(number)
                readonly property var offset: Planck.getProperty("/Engine/Deck" + number + "/Pads/IndexOffset")
                readonly property Instantiator cells: Instantiator {
                    model: padDeck.selector ? Math.min(4, padDeck.selector.padViews.length) : 0
                    delegate: QtObject {
                        id: padCell
                        readonly property var view: padDeck.selector.padViews[index]
                        readonly property Instantiator parts: Instantiator {
                            model: padCell.view ? padCell.view.model : null
                            delegate: QtObject {
                                readonly property string label: String(model.label || "").trim().slice(0, 36)
                                readonly property string ink: String(model.color || "")
                                readonly property bool filled: !model.empty
                                readonly property bool outline: !!model.colorizeBorder
                                readonly property bool lit: !!model.backgroundActive
                            }
                        }
                    }
                }
            }
        }

        function padFrame(deck) {
            try {
                const d = padDecks.objectAt(deck - 1)
                if (!d || !d.selector || !d.selector.padsEnabled || d.cells.count !== 4) return null
                const mode = String(d.selector.padViewMode || "").slice(0, 32)
                const offset = d.offset && d.offset.translator ? Math.round(d.offset.translator.unnormalized) : 0
                const result = {mode: mode, offset: offset, cells: []}
                for (let i = 0; i < 4; ++i) {
                    const part = d.cells.objectAt(i).parts.objectAt(0)
                    if (!part) return null
                    let label = part.label
                    if (!label && part.filled && (mode === "CUES" || mode === "LOOPS"))
                        label = (mode === "CUES" ? "Cue " : "Loop ") + (offset + i + 1)
                    result.cells.push({label: label, color: part.outline || part.lit ? part.ink : "", active: part.lit && part.filled})
                }
                return result
            } catch (e) { return null }
        }

        function physicalMixerFrame() {
            const values = {version: 1, observedAt: Date.now(), ch1: null, ch2: null,
                crossfader: null, crossfaderEnabled: null}
            // The official NH10 StageLinQ UpFader QML reads this exact pair of
            // native properties, not meters or the resulting post-fader gain.
            const audio = Config.audio
            if (audio && typeof audio.hasInternalMixerMode === "boolean") {
                const internal = audio.hasInternalMixerMode
                values.ch1 = mixerPosition(internal ? "/Engine/Mixer/Channel1/Volume/Level" : "/Engine/Deck1/DeckFaderVolume")
                values.ch2 = mixerPosition(internal ? "/Engine/Mixer/Channel2/Volume/Level" : "/Engine/Deck2/DeckFaderVolume")
            }
            values.crossfader = mixerPosition("/Engine/Mixer/CrossfaderPosition")
            try {
                const mode = lookup("/Engine/Mixer/EnableXfader").state
                if (typeof mode === "boolean") values.crossfaderEnabled = mode
            } catch (e) {} // Position is not conditional on the optional mode field.
            if (padsSupported) values.pads = [padFrame(1), padFrame(2)]
            if (deckLightsSupported) values.lights = deckLights(values.observedAt)
            return values
        }

        function cancelMixerRequest() {
            if (mixerTimeout) mixerTimeout.stop()
            const pending = mixerRequest
            mixerRequest = null
            if (pending) pending.abort()
        }

        function publishPhysicalMixer() {
            if (!ready || Math.ozlDeckMediaR4Resident !== ownerToken || mixerRequest) return
            try {
                const sample = physicalMixerFrame()
                const any = sample.ch1 !== null || sample.ch2 !== null || sample.crossfader !== null ||
                    sample.crossfaderEnabled !== null
                if (!any && !mixerReported) return
                const xhr = new XMLHttpRequest()
                mixerRequest = xhr
                xhr.open("POST", "http://127.0.0.1:17847/snapshot-mixer", true)
                xhr.setRequestHeader("Content-Type", "application/json")
                xhr.onreadystatechange = function() {
                    if (xhr.readyState !== XMLHttpRequest.DONE || mixerRequest !== xhr) return
                    mixerRequest = null
                    mixerTimeout.stop()
                    if (xhr.status === 200) {
                        mixerReported = any
                        try {
                            const caps = JSON.parse(xhr.responseText)
                            deckLightsSupported = caps.deckLightsV1 === true
                            padsSupported = caps.deckPadsV1 === true
                        }
                        catch (e) { deckLightsSupported = false }
                    } else if (xhr.status === 400) { deckLightsSupported = false; padsSupported = false }
                }
                mixerTimeout.restart()
                xhr.send(JSON.stringify(sample))
            } catch (e) { cancelMixerRequest() }
        }

        function cancelRequest(deck) {
            const lane = lanes[deck]
            const pending = lane.request
            lane.request = null
            lane.requestState = ""
            if (pending) pending.abort()
        }

        function deactivate() {
            cancelMixerRequest()
            mixerReported = false
            deckLightsSupported = false
            if (requestLimit1) requestLimit1.stop()
            if (requestLimit2) requestLimit2.stop()
            cancelRequest(1)
            cancelRequest(2)
            lanes[1].pin = null
            lanes[2].pin = null
            lanes[1].previousState = ""
            lanes[2].previousState = ""
            if (Math.ozlDeckMediaR4Resident === ownerToken) delete Math.ozlDeckMediaR4Resident
        }

        function lookup(path) {
            const p = Planck.getProperty(path)
            return p && p.translator ? p.translator : ({})
        }

        function translator(deck, key) {
            return lookup("/Engine/Deck" + deck + "/Track/" + key)
        }

        function field(deck, key, limit) {
            return clean(translator(deck, key).string, limit)
        }

        function clean(value, limit) {
            if (typeof value !== "string" || value.length > limit || /[\u0000-\u001f\u007f]/.test(value))
                return ""
            return value.trim()
        }

        function currentDeckView(deck) {
            try {
                const views = typeof PlanckGUI !== "undefined" && PlanckGUI ? PlanckGUI.views : null
                const performance = views ? views.performanceViewController : null
                const ctrl = performance ? performance.deckController : null
                const decks = ctrl ? ctrl.deckViews : null
                return decks && decks.length >= deck ? decks[deck - 1] : null
            } catch (e) {
                return null
            }
        }

        function viewField(deckView, name, limit) {
            try {
                const view = deckView ? deckView.artistSongView : null
                return view ? clean(view[name], limit) : ""
            } catch (e) {
                return ""
            }
        }

        function opaqueDeckRGB(value) {
            const hex = "0123456789ABCDEF"
            if (typeof value === "string") {
                const text = value.toUpperCase()
                if (text.length !== 7 || text.charAt(0) !== "#") return ""
                for (let i = 1; i < 7; i++)
                    if (hex.indexOf(text.charAt(i)) < 0) return ""
                return text
            }
            if (!value || value.a !== 1) return ""
            const rgb = [value.r, value.g, value.b]
            let text = "#"
            for (let i = 0; i < 3; i++) {
                const n = rgb[i]
                if (!Number.isFinite(n) || n < 0 || n > 1) return ""
                const b = Math.round(n * 255)
                text += hex.charAt(b >> 4) + hex.charAt(b & 15)
            }
            return text
        }

        function screenDeckColor(deck, deckView) {
            try {
                // Same typed view and deck index as the native DeckColor.qml.
                const data = deckView ? deckView.deckData : null
                if (!data) return ""
                const own = data.deckColor
                const color = opaqueDeckRGB(own)
                if (color && color !== "#000000" && color !== "#FFFFFF") return color
                // The NH10 two-deck view consults that deck's preference only for a blank native color.
                const blank = color === "#000000" || color === "#FFFFFF" || own === "transparent" || (own && own.a === 0)
                if (!blank) return ""
                const prop = Planck.getProperty("/Client/Preferences/Profile/Application/PlayerColor" + deck)
                const fallback = opaqueDeckRGB(prop && prop.translator ? prop.translator.color : null)
                return fallback === "#000000" || fallback === "#FFFFFF" ? "" : fallback
            } catch (e) {
                // No color is better than breaking metadata when the view is not ready.
                return ""
            }
        }

        // Engine 5.4's read-only collection resolver maps a same-deck universal ID to
        // one exact local file and library. Never ask it about a remote owner's track.
        function exactLinkID(text) {
            if (typeof text !== "string") return ""
            if (text.length === 38 && text[0] === "{" && text[37] === "}") text = text.slice(1, -1)
            if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text)) return ""
            return text === "00000000-0000-0000-0000-000000000000" ? "" : text.toLowerCase()
        }

        function removableUID(deck) {
            const t = translator(deck, "TrackId")
            // R4 uses translator.string for the UID, and value/unnormalized in Track Info.
            // Never round, infer a library slot, or turn an out-of-range integer into a UID.
            let uid = ""
            const values = [t.string, t.value, t.unnormalized]
            for (let i = 0; i < values.length; i++) {
                const v = values[i]
                if (typeof v === "string" && !/^[1-9][0-9]{0,15}$/.test(v)) continue
                if (typeof v !== "string" && typeof v !== "number") continue
                const n = Number(v)
                if (n > 9007199254740991) return ""
                if (!Number.isFinite(n) || Math.floor(n) !== n || n < 281474976710656) continue
                const canonical = String(n)
                if (typeof v === "string" && v !== canonical) continue
                if (uid && uid !== canonical) return ""
                uid = canonical
            }
            return uid
        }

        function deckLibraryPin(deck, data) {
            const lane = lanes[deck]
            try {
                const ref = data.mediaRef || ""
                const owner = exactLinkID(data.localNetworkId)
                const end = ref.indexOf("/", 6)
                if (ref.indexOf("net://") !== 0 || end < 0 || !owner || exactLinkID(ref.slice(6, end)) !== owner) {
                    lane.pin = null
                    return
                }
                const uid = removableUID(deck)
                if (!uid) { lane.pin = null; return }
                data.deckUniversalId = uid
                const now = Date.now()
                let pin = lane.pin
                if (!pin || pin.uid !== uid || pin.ref !== ref || pin.owner !== owner ||
                    now < pin.checked || now - pin.checked >= 4250) {
                    const lc = Planck.librarianController
                    const cc = lc && lc.collectionController
                    const result = cc && typeof cc.getTrackUrisFromUniversalIds === "function"
                        ? cc.getTrackUrisFromUniversalIds([uid]) : ""
                    // A single bounded private URI only. Never stringify an array of unrelated rows.
                    const raw = typeof result === "string" && result.length <= 1800 &&
                        !/[\u0000-\u001f\u007f]/.test(result) ? result : ""
                    pin = lane.pin = {uid: uid, ref: ref, owner: owner, checked: now, raw: raw}
                }
                const again = field(deck, "TrackUri", 1200) || field(deck, "TrackNetworkPath", 1200)
                if (again !== ref || removableUID(deck) !== uid || translator(deck, "SongLoaded").state !== true ||
                    translator(deck, "SongLoading").state === true || lookup("/Client/Preferences/HideTitleArtist").state !== false ||
                    exactLinkID(lookup("/Network/NetworkId").string) !== owner) {
                    lane.pin = null
                    return false
                }
                if (pin.raw) data.deckLibraryUri = pin.raw
            } catch (e) { lane.pin = null }
        }

        function markRGB(c) {
            if (c && Number.isFinite(c.r)) return opaqueDeckRGB({r:c.r, g:c.g, b:c.b, a:1})
            return opaqueDeckRGB(c)
        }

        function deckMarks(view, sr) {
            const out = []
            const dd = view && view.deckData
            if (!dd || !(sr >= 8000 && sr <= 384000)) return out
            function add(kind, index, start, end, color) {
                if (!Number.isFinite(start) || start < 0) return
                const m = {kind:kind, slot:index, ms:Math.round(start * 1000 / sr), color:markRGB(color)}
                if (kind !== "cue") {
                    if (!Number.isFinite(end) || end <= start) return
                    m.endMs = Math.round(end * 1000 / sr)
                }
                out.push(m)
            }
            const loops = dd.loopRegions
            for (let n = 1; n <= 8; ++n) {
                try {
                    const c = dd.getQuickCue(n)
                    if (c && c.exists) add("cue", n, c.position, 0, c.color)
                } catch (e) {}
                try {
                    const l = loops && loops.getLoopRegion(n)
                    if (l && l.filled) add("saved", n, l.inPosition, l.outPosition, l.color)
                } catch (e) {}
            }
            if (loops && loops.loopEnableState && (loops.currentLoopStatus & 3) === 3)
                add("active", 0, loops.currentLoopInPosition, loops.currentLoopOutPosition, Style.loopActiveColor)
            return out
        }

        function deckStems(deck) {
            const lane = lanes[deck]
            if (!lane.stemProps) {
                const names = ["Vocal", "Melody", "Bass", "Drums"]
                const basePath = "/Engine/Deck" + deck + "/"
                const paths = ["Stems/", "Track/Stems/", "Stem/", "Track/", ""]
                const props = []
                for (let j = 0; j < paths.length; ++j) {
                    const prefix = basePath + paths[j]
                    const first = lookup(prefix + "VocalState")
                    if (typeof first.state !== "boolean" && !Number.isFinite(first.value)) continue
                    for (let i = 0; i < names.length; ++i)
                        props.push({bit:lookup(prefix + names[i] + "State"), color:lookup(prefix + names[i] + "Color")})
                    break
                }
                lane.stemProps = props
                console.log("DeckMedia stem channels", deck, props.length)
            }
            const enabled = translator(deck,"Stemmed").state
            const live = !!(root.scLiveStemsMask & (1 << (deck - 1)))
            if (!live && enabled === false) return {available:false}
            if (!live && enabled !== true) return undefined
            const result = {available:true, channels:[]}
            for (let i = 0; i < lane.stemProps.length; ++i) {
                const p = lane.stemProps[i]
                const bit = p.bit
                const on = typeof bit.state === "boolean" ? bit.state : (bit.value === 1 ? true : bit.value === 0 ? false : null)
                result.channels.push({on:on, color:markRGB(p.color.color || p.color.string)})
            }
            return result
        }

        function frame(deck, hide) {
            if (deck !== 1 && deck !== 2) return null
            const data = {version: 1, deck: deck, state: "empty", observedAt: Date.now()}
            if (hide) { lanes[deck].pin = null; return data }

            const loaded = translator(deck, "SongLoaded").state
            if (typeof loaded !== "boolean") return null
            const loading = translator(deck, "SongLoading").state
            const state = loading === true ? "loading" : loaded ? "loaded" : "empty"
            data.state = state
            if (state !== "loaded") { lanes[deck].pin = null; return data }

            const deckView = currentDeckView(deck)
            const color = screenDeckColor(deck, deckView)
            if (color) data.deckColor = color
            data.title = field(deck, "SongName", 350) || field(deck, "TrackName", 350) || viewField(deckView, "songName", 350)
            data.artist = field(deck, "ArtistName", 350) || viewField(deckView, "artistName", 350)
            data.key = field(deck, "CurrentKey", 24)
            if (data.key === "-") data.key = ""
            const nativeUri = field(deck, "TrackUri", 1200)
            data.mediaRef = nativeUri || field(deck, "TrackNetworkPath", 1200)
            // The Link authority is private and must be proved by this unit.
            if (data.mediaRef.indexOf("net://") === 0) {
                try {
                    const id = Planck.getProperty("/Network/NetworkId")
                    const own = clean(id && id.translator ? id.translator.string : "", 80)
                    if (own) data.localNetworkId = own
                } catch (e) {} // Metadata is still valid without a local Link ID.
            }
            const localPath = nativeUri.indexOf("file://") === 0 ? nativeUri.slice(7) : nativeUri
            if (localPath.indexOf("/media/") === 0 || localPath.indexOf("/mnt/") === 0)
                data.localTrackUri = nativeUri

            if (deckLibraryPin(deck, data) === false) return null
            const len = translator(deck, "TrackLength").unnormalized
            const sr = translator(deck, "SampleRate").value
            if (Number.isFinite(len) && len > 0 && Number.isFinite(sr) && sr >= 8000 && sr <= 384000)
                data.durationMs = len * 1000 / sr
            try { data.marks = deckMarks(deckView, sr) } catch (e) {}
            try { data.stems = deckStems(deck) } catch (e) {}
            return data
        }

        function snapshotJSON(data) {
            const wire = JSON.stringify(data)
            if (wire.length * 3 <= 8192) return wire
            let bytes = 0
            for (let i = 0; i < wire.length && bytes <= 8192; ++i) {
                const c = wire.charCodeAt(i)
                if (c < 128) bytes++
                else if (c < 2048) bytes += 2
                else if (c >= 55296 && c <= 56319 && i + 1 < wire.length &&
                    wire.charCodeAt(i + 1) >= 56320 && wire.charCodeAt(i + 1) <= 57343) { bytes += 4; ++i }
                else bytes += 3
            }
            if (bytes <= 8192) return wire
            // Never let the optional private pin break ordinary metadata.
            delete data.marks
            delete data.stems
            delete data.deckUniversalId
            delete data.deckLibraryUri
            return JSON.stringify(data)
        }

        function publish(deck, limit, hide) {
            if (!ready || Math.ozlDeckMediaR4Resident !== ownerToken) return
            const lane = lanes[deck]
            if (lane.request) {
                if (!hide || lane.requestState !== "loaded") return
                limit.stop()
                cancelRequest(deck)
            }
            try {
                const data = frame(deck, hide)
                if (!data || (data.state !== "loaded" && data.state === lane.previousState)) return
                const xhr = new XMLHttpRequest()
                lane.request = xhr
                lane.requestState = data.state
                xhr.open("POST", "http://127.0.0.1:17847/snapshot", true)
                xhr.setRequestHeader("Content-Type", "application/json")
                xhr.onreadystatechange = function() {
                    if (xhr.readyState !== XMLHttpRequest.DONE || lane.request !== xhr) return
                    lane.request = null
                    lane.requestState = ""
                    limit.stop()
                    if (xhr.status === 200) lane.previousState = data.state
                }
                limit.restart()
                xhr.send(snapshotJSON(data))
            } catch (e) {
                limit.stop()
                cancelRequest(deck)
            }
        }

        onReadyChanged: if (!ready) deactivate()
        Component.onDestruction: deactivate()
    }

    property bool isPortrait: PlanckGUI.views.isPortrait
    showGrabHandle: base.playerViewVisible && !isPortrait
    // The proxy deck's single-deck player view drops the divider bars between the status bar controls.
    property bool dividersVisible: true

    readonly property bool isStackedLayout: PlanckGUI.views.performanceViewController.deckController.deckGroupMode ===
        PerformanceViewDeckInterface.Split
    property bool expandedStatusBarEnabled: false
    property bool filtersApplied: false
    property bool showCollectionControl: true
    property bool showTouchFxControl: false
    property bool showBrowerViewStemsRenderIndicator: false
    readonly property string currentCollectionCategory: Planck.getProperty("/Client/Librarian/CollectionCategories")
        .translator.string
    readonly property bool isRemoteHostScreen: statusBar.currentCollectionCategory ===
        CollectionCategoryRemoteHostScreen

    leftComponent: browserViewLeft
    rightComponent: undefined

    Component {
        id: performanceViewLeft
        RowLayout {
            Layout.maximumWidth: statusBar.width / 2
            spacing: 0

            CollectionControl {
                visible: statusBar.showCollectionControl
                dividerVisible: statusBar.dividersVisible
            }
            SearchControl {}
            XYFXControl {
                dividerVisible: statusBar.dividersVisible
            }
            TransitionFxButton {}
            QuantizeButton {
                visible: enabled && !Config.device.hasSideScreens
                dividerVisible: statusBar.dividersVisible
                closingDividerVisible: statusBar.dividersVisible && !abletonLinkIndicator.visible
            }
            Grid {
                objectName: "EngineX_ChannelModes"
                visible: typeof root !== "undefined" && root && root.scHasStemsEq && !root.scOff("stems-eq")
                columns: 2
                spacing: 2
                Repeater {
                    model: parent.visible ? (root.scCanFourDeck ? 4 : 2) : 0
                    Text {
                        readonly property var mode: root.scTr("/Engine/Mixer/Channel" + (index + 1) + "/ChannelStrip/Mode")
                        readonly property bool stems: !!mode && mode.index === 1
                        width: 38
                        height: 20
                        horizontalAlignment: Text.AlignHCenter
                        verticalAlignment: Text.AlignVCenter
                        text: (index + 1) + (mode ? (stems ? " ST" : " EQ") : " --")
                        color: stems ? "#51d5fa" : "#eeeeee"
                        font.pixelSize: 13
                        font.bold: true
                    }
                }
            }
            ChannelSoftTakeOverIndicator {
                stemsView: PlanckGUI.views.stems || null
            }
            AbletonLinkIndicator {
                id: abletonLinkIndicator
                dividerVisible: statusBar.dividersVisible
            }
        }
    }

    Component {
        id: performanceViewLeftPortraitView
        RowLayout {
            readonly property int contentHeight: 28
            Layout.maximumWidth: statusBar.width / 2
            spacing: 0

            QuantizeButton {
                Layout.maximumHeight: parent.contentHeight
                iconWidth: parent.contentHeight
                iconHeight: parent.contentHeight
                activeColor: Style.icon02Color
                inActiveColor: Style.disabled01Color
                dividerVisible: false
                closingDividerVisible: false
                visible: !Config.device.hasSideScreens
            }
            AbletonLinkIndicator {
                Layout.maximumHeight: parent.contentHeight
                dividerVisible: true
            }
        }
    }

    Component {
        id: browserViewLeft
        RowLayout {
            objectName: "BrowserViewLeft"
            width: statusBar.width
            spacing: 0

            CollectionControl {
                visible: statusBar.showCollectionControl
            }
            SearchControl {}
            XYFXControl {
                visible: statusBar.showTouchFxControl
            }
            Elements.DividerBar {}
            Item {
                height: statusBar.height
                width: statusBar.height
                visible: statusBar.showBrowerViewStemsRenderIndicator && stemsRenderingIndicator.active
                StemsRenderingIndicator {
                    id: stemsRenderingIndicator
                    anchors.centerIn: parent
                    width: 32
                    height: 32
                }
            }
            ListName {}
            DownloadPlaylistButton {}
            ClearPrepareListButton {}
            ClearStemsQueueButton {}
            EditModeButton {}
            LibrarySizeButton {}
            PlayAsPlaylistButton {}
            MatchButton {}
            MatchRuleButton {}
            SortMenu {}
            TimeIndicator {}
            SettingsButton {}
        }
    }

    Component {
        id: browserViewLeftHybridMode
        RowLayout {
            objectName: "BrowserViewLeftHybridMode"
            width: statusBar.width
            spacing: 0
            CollectionControl {
                visible: statusBar.showCollectionControl
            }
            ListName {
                iconSource: PlanckGUI.views.remoteHostScreenLibraryView
                    ? PlanckGUI.views.remoteHostScreenLibraryView.playlistCurrentIcon
                    : ""
                iconAdjustsForDayMode: PlanckGUI.views.remoteHostScreenLibraryView
                    ? PlanckGUI.views.remoteHostScreenLibraryView.playlistCurrentIconAdjustsForDayMode
                    : false
            }
            LibrarySizeButton {}
            SortMenuHybridMode {}
        }
    }

    Component {
        id: browserViewLeftPortraitView
        RowLayout {
            objectName: "BrowserViewLeftPortrait"
            width: statusBar.width
            spacing: 0

            SearchControl {}
            Elements.DividerBar {}
            Rectangle {
                Layout.fillWidth: true
            }
            DownloadPlaylistButton {}
            ClearPrepareListButton {}
            ClearStemsQueueButton {}
            EditModeButton {}
            LibrarySizeButton {}
            PlayAsPlaylistButton {}
            MatchButton {}
            MatchRuleButton {}
            SortMenu {}
        }
    }

    Component {
        id: browserViewLeftPortraitViewHybridMode
        RowLayout {
            objectName: "BrowserViewLeftPortraitHybridMode"
            width: statusBar.width
            spacing: 0
            Rectangle {
                Layout.fillWidth: true
            }
            LibrarySizeButton {}
            SortMenuHybridMode {}
        }
    }

    Component {
        id: searchViewLeft
        RowLayout {
            objectName: "SearchViewLeft"
            width: statusBar.width
            spacing: 0

            CollectionControl {
                visible: statusBar.showCollectionControl
            }
            SearchControl {}
            SearchBox {
                searchBoxClearButtonPadding: searchScopeLandscapeView.visible ? 10 : 1
            }
            SearchScope {
                id: searchScopeLandscapeView
            }
            Item {
                width: 8
            }
            ClearPrepareListButton {
                dividerColor: Style.icon01Color
                dividerHeight: 40
                dividerWidth: 1
            }
            ClearStemsQueueButton {
                dividerColor: Style.icon01Color
                dividerHeight: 40
                dividerWidth: 1
            }
            EditModeButton {
                dividerColor: Style.icon01Color
                dividerHeight: 40
                dividerWidth: 1
            }
            PlayAsPlaylistButton {
                dividerColor: Style.icon01Color
                dividerHeight: 40
                dividerWidth: 1
            }
            MatchButton {
                dividerColor: Style.icon01Color
                dividerHeight: 40
                dividerWidth: 1
            }
            MatchRuleButton {
                dividerColor: Style.icon01Color
                dividerHeight: 32
                dividerWidth: 1
            }
            SortMenu {
                dividerColor: Style.icon01Color
                dividerHeight: 40
                dividerWidth: 1
                secondaryDividerHeight: 32
            }
            Row {
                rightPadding: 16
                leftPadding: 16
                height: parent.height
                CancelSearchButton {}
            }
        }
    }

    Component {
        id: searchViewLeftPortraitView
        RowLayout {
            objectName: "SearchViewLeftPortrait"
            width: statusBar.width
            spacing: 0

            SearchControl {}
            SearchBox {
                searchBoxClearButtonPadding: searchScopePortraitView.visible ? 10 : 1
            }
            SearchScope {
                id: searchScopePortraitView
            }
            Item {
                width: 10
            }
            Row {
                rightPadding: 16
                leftPadding: 16
                height: parent.height
                CancelSearchButton {}
            }
        }
    }

    Component {
        id: performanceViewRight
        RowLayout {
            Layout.maximumWidth: statusBar.width / 2
            spacing: 0
            Layout.alignment: Qt.AlignRight

            Row {
                //Indicators
                spacing: 20
                height: parent.height
                rightPadding: 20

                RecordIndicator {}
                ContinueIndicator {}
                BatteryIndicator {}
                StemsRenderingIndicator {
                    width: 32
                    height: 32
                }
            }

            TemperatureWarningIndicator {
                dividerVisible: statusBar.dividersVisible
            }
            BluetoothIndicator {
                dividerVisible: statusBar.dividersVisible
            }
            WifiIndicator {
                dividerVisible: statusBar.dividersVisible
            }
            TimeIndicator {
                dividerVisible: statusBar.dividersVisible
            }
            SettingsButton {}
        }
    }

    Component {
        id: performanceViewRightPortraitView
        RowLayout {
            id: performanceViewRightPortraitViewLayout
            readonly property int contentHeight: 28
            Layout.maximumWidth: statusBar.width / 2
            spacing: 0
            Layout.alignment: Qt.AlignRight

            Row {
                id: indicatorRow

                spacing: 16
                rightPadding: 16

                RecordIndicator {}
                ContinueIndicator {
                    thin: true
                    color: Style.icon02Color
                }
                StemsRenderingIndicator {
                    color: Style.icon02Color
                    width: performanceViewRightPortraitViewLayout.contentHeight
                    height: performanceViewRightPortraitViewLayout.contentHeight
                }
            }

            TemperatureWarningIndicator {
                id: heatWarning
                dividerVisible: false
            }
            TimeIndicator {
                height: parent.contentHeight
                Layout.rightMargin: 16
                dividerVisible: indicatorRow.visibleChildren.length !== 0 || heatWarning.visible
            }
        }
    }

    Component {
        id: searchViewRight
        Item {
            objectName: "SearchViewRight"
            width: statusBar.width - (statusBar.showCollectionControl ? statusBar.height : 0) - 6
            Rectangle {
                height: 64
                width: parent.width - statusBar.height - 32
                radius: height / 2
                color: responsiveBrowseView.trackListObject.searchHasActiveFocus
                    ? Style.focus02Color
                    : Style.focus01Color
                anchors.verticalCenter: parent.verticalCenter
                anchors.rightMargin: 3
            }
        }
    }

    Component {
        id: searchViewRightPortraitView
        Item {
            objectName: "SearchViewRightPortrait"
            width: statusBar.width
            Rectangle {
                readonly property real searchBarLeftMargin: 5
                readonly property real searchBarRightMargin: 3
                height: 64
                width: parent.width - statusBar.height - 32 - searchBarLeftMargin
                radius: height / 2
                color: responsiveBrowseView.trackListObject.searchHasActiveFocus
                    ? Style.focus02Color
                    : Style.focus01Color
                anchors.verticalCenter: parent.verticalCenter
                anchors.rightMargin: searchBarRightMargin

                anchors.left: parent.left
                anchors.leftMargin: searchBarLeftMargin
            }
        }
    }

    Component {
        id: statusBarOnlyPortraitView

        RowLayout {
            width: statusBar.width
            spacing: 0
            Layout.alignment: Qt.AlignRight
            Item {
                Layout.fillWidth: true
            }
            Row {
                objectName: "StatusBarOnlyPortraitView"
                SearchFilterButton {
                    id: searchFilter
                    width: 80
                    dividerHeight: 80
                    dividerWidth: 1
                    showfiltersMenu: responsiveBrowseView.showBrowseViewFiltersPanel
                    filtersApplied: statusBar.filtersApplied || false
                    externalShowFilters: responsiveBrowseView.showBrowseViewFiltersPanel
                    onClicked: responsiveBrowseView.showBrowseViewFiltersPanel = searchFilter.showfiltersMenu
                }
                DownloadPlaylistButton {
                    width: 80
                    dividerHeight: 80
                    dividerWidth: 1
                }
                ClearPrepareListButton {
                    width: 80
                    dividerHeight: 80
                    dividerWidth: 1
                }
                ClearStemsQueueButton {
                    width: 80
                    dividerHeight: 80
                    dividerWidth: 1
                }
                EditModeButton {
                    width: 80
                    dividerHeight: 80
                    dividerWidth: 1
                }
                LibrarySizeButton {
                    width: 80
                    dividerHeight: 80
                    dividerWidth: 1
                }
                PlayAsPlaylistButton {
                    width: 80
                    dividerHeight: 80
                    dividerWidth: 1
                }
                MatchButton {
                    width: 80
                    dividerHeight: 80
                    dividerWidth: 1
                }
                MatchRuleButton {
                    width: 80
                    dividerHeight: 40
                    dividerWidth: 1
                }
                SortMenu {
                    width: sortMenuButtonIsVisible ? 160 : 80
                    dividerHeight: 80
                    dividerWidth: 1
                    secondaryDividerHeight: sortMenuButtonIsVisible ? 40 : 80
                }
            }
        }
    }

    Component {
        id: performanceViewCenterPortraitView

        Icons.Engine {
            height: 40
            width: 40
        }
    }

    states: [
        State {
            name: "performanceView"
            when: base.playerViewVisible
            PropertyChanges {
                target: statusBar
                dividersVisible: !(
                    Config.device.isPlayer &&
                    statusBar.isStackedLayout &&
                    PlanckGUI.views.performanceViewController.deckController.useLayoutProxyDeck
                )
                borderVisible: statusBar.dividersVisible
                height: statusBar.isPortrait ? 48 : 80
                leftComponent: statusBar.isPortrait ? performanceViewLeftPortraitView : performanceViewLeft
                rightComponent: statusBar.isPortrait ? performanceViewRightPortraitView : performanceViewRight
                centerComponent: statusBar.isPortrait ? performanceViewCenterPortraitView : undefined
            }
        },
        State {
            name: "browserView"
            when: !base.playerViewVisible &&
                !responsiveBrowseView.trackListObject.hasSearch &&
                !statusBar.isRemoteHostScreen
            PropertyChanges {
                target: statusBar
                leftComponent: statusBar.isPortrait ? browserViewLeftPortraitView : browserViewLeft
                rightComponent: undefined
            }
        },
        State {
            name: "browserViewHybridMode"
            when: !base.playerViewVisible &&
                !responsiveBrowseView.trackListObject.hasSearch &&
                statusBar.isRemoteHostScreen
            PropertyChanges {
                target: statusBar
                leftComponent: statusBar.isPortrait ? browserViewLeftPortraitViewHybridMode : browserViewLeftHybridMode
                rightComponent: undefined
            }
        },
        State {
            name: "searchView"
            when: !base.playerViewVisible &&
                responsiveBrowseView.trackListObject.hasSearch &&
                !statusBar.expandedStatusBarEnabled
            PropertyChanges {
                target: statusBar
                leftComponent: statusBar.isPortrait ? searchViewLeftPortraitView : searchViewLeft
                rightComponent: statusBar.isPortrait ? searchViewRightPortraitView : searchViewRight
            }
        },
        State {
            name: "expandedStatusBarWithoutSearchView"
            when: statusBar.isPortrait &&
                responsiveBrowseView.trackListObject.hasSearch &&
                statusBar.expandedStatusBarEnabled
            PropertyChanges {
                target: statusBar
                leftComponent: statusBarOnlyPortraitView
                rightComponent: undefined
            }
        }
    ]
}
