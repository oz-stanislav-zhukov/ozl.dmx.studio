import QtQuick 2.12
import Planck 1.0
import "DeckSnapshot.js" as Snapshot

// Source candidate only. No network, files, playback commands or display layout.
Item {
    id: observer
    width: 0
    height: 0
    visible: false

    property bool observing: false
    property var translators: ({})
    signal sample(var snapshot)

    function readTranslator(path) {
        const cached = translators[path];
        if (cached !== undefined) return cached;
        const property = Planck.getProperty(path);
        const translator = property ? property.translator : null;
        if (translator) translators[path] = translator;
        return translator;
    }

    onObservingChanged: {
        if (!observing) translators = ({});
    }

    Timer {
        interval: 1000
        repeat: true
        running: observer.observing
        triggeredOnStart: true
        onTriggered: observer.sample(Snapshot.snapshot(observer.readTranslator, Date.now()))
    }
}
