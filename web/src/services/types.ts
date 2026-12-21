export interface Route { protocol:string; universe:number; device?:string; host?:string; bus?:number; address?:number; [key:string]:unknown }
export interface Fixture { profile:string; universe:number; address:number; x?:number; y?:number;motionEnabled?:boolean;mirror?:boolean;syncWith?:string;name?:string;parkPan?:number;parkTilt?:number;parkPanelPan?:number;parkPanelTilt?:number; [key:string]:unknown }
export type ChannelSource='pan'|'panFine'|'tilt'|'tiltFine'|'intensity'|'red'|'green'|'blue'|'zero'|'white'|'panelPan'|'panelTilt'|'led1'|'led2'|'led3'|'led4'|'led5'|'led6'|'led7'|'led8'|'laserRed1'|'laserRed2'|'laserGreen1'|'laserGreen2'|'yellowStrobe'|'strobe'|'constant'
export interface Profile { version:1; name:string; notes?:string; channels:{label?:string;source:ChannelSource;value?:number;max?:number}[] }
export interface ShowConfig {
 outputs:Route[];patch:Fixture[];customProfiles?:Record<string,Profile>;
 effect:string;bpm:number;speed:number;phraseBeats:number;followDeck:boolean;midiClock:boolean;
 intensity:number;red:number;green:number;blue:number;pan:number;tilt:number;width:number;height:number;
 smokeLevel:number;smokeInterval:number;smokeDuration:number;smokeArmed:boolean;
 musicMode:'off'|'beat'|'audio'|'hybrid';audioGain:number;audioGateDB:number;audioSensitivity:number;
 showProgram:'phrases'|'music';showLasers:boolean;showLEDStrobe:boolean;showYellowStrobe:boolean;showYellowSpeed:number;showStrobe?:boolean;showStrobeSpeed?:number;showAccent:number;
 showStyle:'manual'|'balanced'|'energetic'|'ambient';showPhraseBeats:number;white:number;studioAuto?:boolean;
 [key:string]:unknown
}
export interface Clock { source:string;sourceOrigin?:string;deck?:number;playing:boolean;bpm:number;beat:number;phrase?:number }
export interface AudioStatus {enabled:boolean;available:boolean;state:string;error?:string;source?:string;sampleRate?:number;level:number;bass:number;mid:number;high:number;hit:number;dbFS:number;ageMs:number;spectrum?:number[];spectrumHz?:number[]}
export interface DeckStatus {deck:number;source:string;sourceId:string;master:boolean;lead:boolean;playing:boolean;cue:boolean;bpm:number;currentBpm:number;pitch:number;beat:number;positionMs:number;stale:boolean;at:number;observedAgeMs?:number}
export interface SystemStatus {available:boolean;error?:string;ageMs:number;batteryPercent?:number;batteryCharging?:boolean;batteryStatus?:'charging'|'discharging'|'full'|'not_charging';uptimeSec?:number;helperUptimeSec?:number;cpuPercent?:number;load1?:number;memoryTotalBytes?:number;memoryAvailableBytes?:number;temperatureC?:number;diskFreeBytes?:number;diskTotalBytes?:number;version?:string;model?:string}
export interface HelperStatus { streamRttMs?:number;patchRevision?:string;fixturePositionRevision?:string;fixtureManualV1?:unknown;deckMediaV1?:unknown;studioAutoV1?:{enabled:boolean;masterCap?:number;showPhraseBeats?:number};showDirector?:{stage:string};system?:SystemStatus;decks?:DeckStatus[];decksAgeMs?:number;deckError?:string;running:boolean;error?:string;config:ShowConfig;clock?:Clock;audio?:AudioStatus;frames?:Record<string,number[]>;profiles:Record<string,string[]>;capabilities?:{fixtureManual?:number;fixturePosition?:number;customProfiles?:number;audioReactive?:number;lightingShow?:number;deckTelemetry?:number;systemMonitor?:number;audioSpectrum?:number;motorParking?:number;showDirector?:number;studioAuto?:number;deckControl?:number;showTuning?:number};showTuningV1?:unknown;showLooks?:Record<string,string>|null;showSenses?:Record<string,number>|null;deckControlV1?:DeckControlStatus }
export interface FaderReading { value:number; ageMs:number }
export interface DeckControlStatus { available:boolean; error:string; seekError:string; physical:Record<'crossfader'|'volume1'|'volume2',FaderReading|null>; sent:Record<'crossfader'|'volume1'|'volume2',FaderReading|null> }
export interface BridgeInfo {version:string;sshHost:string;webAddress:string;tunnelPort:string;consoleURL?:string}
export interface ClockView { bpm:number|null;beat:number|null;source:string;deck:number|null;playing:boolean;sourceOrigin:string;phrase:number|null;stale:boolean }
export const VERSION='0.6.25'
