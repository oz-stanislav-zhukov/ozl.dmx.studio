# Explicit user assignment: finish the app and make music control both fixtures

You are Qwen4 implementing code with file tools. Primary Codex supplies architecture and reviews safety/build. User wants most implementation delegated to you to conserve main-model quota. You may implement the following helper lighting logic and frontend changes, overriding older AGENTS code-ownership limits ONLY for the allowed files. No SSH, shell, network calls, hardware actions or changes to bridge/tunnel/audiotap. Physically write the files; don't stop with a proposed diff.

## Critical verified fixture map

BEKBOES is physically A016/18CH, confirmed by operator. His measured GLOBAL channels16..33 map to local1..18:
1 pan; 2 tilt; 3 auto-rotation split around126 (DO NOT USE, source zero);4 motor smoothness (constant0 initial);5 light-panel axis1;6 light-panel axis2;7 master dimmer;8 strobe OFF;9 R;10 G;11 B;12 W;13 red laser side1 OFF;14 red laser side2 OFF;15 green laser side1 OFF;16 green laser side2 OFF;17 yellow strobe speed OFF;18 motion macros OFF. There is NO reset channel in this map. Never guess laser/strobe/auto value ranges. All these dangerous/uncertain channels source zero and tests must keep them zero across all scenes. Earlier user Bekboes JSON is WRONG (dimmer4,RGB6..9); its patch A019 partially compensated the wrong offsets but ruined motors. Do not reuse it.

Spider A001/15CH from actual manual:1 motor1,2 motor2,3 master dimmer,4 strobe OFF,5..12 LED1..8 independent dimmers,13 macro OFF,14 macro speed0,15 reset OFF. LED colors per slot UNKNOWN, do not invent that mapping. Pattern control may chase/pair/alternate these eight slots regardless of color.

## Helper implementation

Current source controller-helper/dmx-studio/{feature.go,profiles.go,audio.go,clock.go,...}. No rewriting existing clock/audio DSP/transport. Current audio musicFactor only modulates global intensity, same movement/colors for all, so boring. Add performance.go + tests and minimal integrations into feature.go/profiles.go. Keep files ~300 lines, avoid allocations beyond modest 30fps maps. AudioSnapshot is already real PCM levels/bands/hit, snapshot stale fail-closed. Helper knows totalBeats from Engine clock, manual BPM fallback remains existing. Never generate fake BPM.

Config fields: showStyle = manual|balanced|energetic|ambient, default manual (old behavior unchanged); showPhraseBeats integer4..64 default16; white 0..255 default255. Add validation, persistence through existing configure merging, capabilities.lightingShow=1. Mode off always preserves manual old behavior even if a showStyle is selected. Mode beat can use beat phase; audio/hybrid must use real fresh audio and fade lights in silence/unavailable. Existing smoke/strobe/macro/reset semantics unchanged, NO new trigger paths for them.

New profile channel sources allowed in addition to existing ones: white, panelPan, panelTilt, led1..led8. White controls independent W, panelPan/Tilt control BEK local5/6, led1..8 drive Spider slots. New renderer per fixture, independent phase/mirror/scene offsets so fixtures aren't identical; smoothly varying 4-scene choreography over phraseBeats (sweeps, figure8, fan, soft breathing), deterministic rather than random every frame. Palette changes by musical phrases with smooth transition, complementary RGB choices for RGB fixtures, small transient white accents. Respect user master RGB/white limits, master intensity cap and movement center/width/height. Cycle speeds must be bounded (balanced at least4beats, energetic2, ambient8 even when user speed1). Motion rate-limited with cached per-fixture positions (e.g. 45 DMX coarsecounts/s balanced,80 energetic,22 ambient), no jump to extremes on a kick. Clamp all bytes. Cache bounded/reset safely on patch change; no unlimited stale fixture keys. Keep manual mode exact for existing profiles/outputs/tests. Fine pan/tilt bytes consistent for builtins.

LED patterns: soft chase, symmetric pairs, alternating rows, breathing, rhythm-coherent with movement. No aggressive high-frequency flashing (at most~4.5 step changes/sec; smoothly blend old/new groups and keep a soft floor). Master dimmer still gates audio, LED sources don't need to multiply global intensity twice. In manual mode led1..8=255, white obeys config.white, panel axes centered/static. Don't claim semantic track-section AI: this is real energy/onset + beat/phrase choreography.

Create profiles/bekboes-dw-8bll-18ch.json (name BEKBOES DW-8BLL 18CH) with EXACT map above, RGB actual sources red/green/blue,W white, motors pan/tilt/panelPan/panelTilt and all uncertain channels zero. Create profiles/mini-spider-show-15ch.json (name LED Mini Spider 15CH Show) using led1..8. Copy both to internal/profiles/builtin. Do NOT edit any files outside new root. Do NOT apply config to device. Existing legacy profiles remain untouched.

Tests: actual channel positions both profiles,A001+A016 no overlap and zero protected channels across all styles/times/energy; bounded brightness and movement slew; phrase/LED/color variation; manual compatibility; quiet/stale audio safe. Existing tests must stay valid. Can read source/tests. You have no command tools, primary runs tests.

## Frontend completion

Most donor-based Vue UI already generated by you in previous pass. Finish small issues:
- Console effect selection must UISelect with four existing effects, not arbitrary text; add white slider.
- Audio panel add showStyle select and showPhraseBeats control, disabled if helper capability lightingShow not1; localized RU/EN descriptions (actual color/LED/motion show, not only global dimmer). Keep explicit Apply. Show real response state only, no simulated animation. Format audio dbFS to1decimal, RTT integer.
- Extend services/types.ts/defaults.ts/configuration.ts with the 3 new config fields and channel source enum. Preserve old-helper compatibility by not sending new fields when capability.lightingShow absent; do not touch api.ts,clock.ts,flash.ts,stores/show.ts.
- Old pending-BEK notice is now obsolete. Replace with measured-map/A016/18CH note. Do NOT pretend fixture automatically discovered, read actual patch. Photo confirms A016, new profile is operator-measured not vendor-certified.
- Fixtures add handler catches errors/toasts; advance next address by actual profile.width not1; remove title attrs, use v-tippy; edited profile selection must put catalog profile definition in draft before Apply (implement in component using show.importProfile, not store rewrite).
- Five top menus per approved structure: File/Edit/View/Tools/Help, only working commands. Edit=revert, Tools=JSON/connection/refresh; wire App action cases. Keep donor menu hover switching/outside/Escape.
- Appearance/modal/dropdown behavior must stay working; no OS prefers-reduced-motion; app shell in src/app, no source ownership change beyond task.

Allowed writes: controller-helper/dmx-studio/feature.go,profiles.go,performance.go,performance_test.go; profiles and internal/profiles/builtin JSON; all web/src frontend except services/api.ts,clock.ts,flash.ts,stores/show.ts. Do not touch other helper files. Read anywhere in root/donor/skills (except secrets). Add no new backend/dependencies.

Read necessary files in focused segments. First batch: feature.Render/defaults/Validated/status/configure, profiles.go, audioSnapshot/musicFactor, both existing tests. Then implement helper+profiles, then frontend updates. Up to24 rounds, multiple write_file calls per response. Finish with precise short report, no unsupported tests/hardware claims. Primary will review and run builds before any device update.
