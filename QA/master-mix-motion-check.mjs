import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'

const selectors = {
  overview: {
    rail: '.rail__btn[aria-label="Обзор"], .rail__btn[aria-label="Overview"]',
    group: '.overview .mix',
    track: '.ameters__track',
    strip: '.ameters__track',
    fill: '.ameters__fill',
    empty: '.overview .mix .deck__unknown',
  },
  engine: {
    rail: '.rail__btn[aria-label="Engine OS"]',
    group: '#eos-mix',
    track: '.eos__mix-track',
    strip: '.eos__mix-segments',
    fill: '.eos__mix-fill',
    empty: '#eos-mix .eos__mix-empty',
  },
}

function readRows(spec) {
  return [...document.querySelectorAll(spec.group + ' ' + spec.track)].map(meter => {
    const strip = meter.matches(spec.strip) ? meter : meter.querySelector(spec.strip)
    const fill = meter.querySelector(spec.fill)
    const style = getComputedStyle(fill)
    return {
      target: Number(meter.getAttribute('aria-valuenow')),
      text: meter.getAttribute('aria-valuetext') ?? meter.parentElement.lastElementChild.textContent.trim(),
      width: fill.getBoundingClientRect().width,
      total: strip.getBoundingClientRect().width,
      transition: [style.transitionProperty, style.transitionDuration, style.transitionTimingFunction],
      moving: fill.getAnimations().some(a => a.transitionProperty === 'width' && a.playState === 'running'),
    }
  })
}

function startTrace(spec, read) {
  const trace = { frames: [], stopped: false }
  window.mixMotionFixture = trace
  const tick = now => {
    if (trace.stopped) return
    trace.frames.push({ now, rows: read(spec) })
    if (trace.frames.length < 450) requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}

const vector = ([level, bass, mid, high, hit]) => ({
  dbFS: (level - 100) * .72,
  level: level / 100,
  bass: bass / 100,
  mid: mid / 100,
  high: high / 100,
  hit: hit / 100,
})

const quiet = [15, 14, 23, 29, 11]
const burst = [
  { values: [91, 83, 80, 76, 93], delay: 36 },
  { values: [1, 2, 4, 6, 5], delay: 0 },
  { values: [79, 74, 70, 71, 88], delay: 40 },
  { values: [0, 0, 0, 0, 0], delay: 0 },
]
const reconnect = [9, 8, 10, 14, 27]
const samplesMatch = (rows, values) => rows.length === 5 && rows.every((row, i) => row.target === values[i])
const goal = (row, kind) => kind === 'engine'
  ? Math.round(row.total * row.target / 700) * 7
  : row.total * row.target / 100

function verifyTargets(rows, kind, values) {
  assert(samplesMatch(rows, values))
  assert.deepEqual(rows.map(row => row.text), [
    vector(values).dbFS.toFixed(1) + ' dB',
    ...values.slice(1).map(n => n + '%'),
  ])
  for (const row of rows) assert(Math.abs(row.width - goal(row, kind)) < .08, 'fill reached the displayed reading')
}

function confirmFrameMotion(frames, kind) {
  const report = []
  for (const [phase, { values }] of burst.entries()) {
    const matching = frames.filter(f => samplesMatch(f.rows, values))
    assert(matching.length > 1, kind + ' saw fixture phase ' + phase)
    const changed = matching[0].now
    const before = frames.findLast(f => f.now < changed).rows
    const channels = matching[0].rows.map((row, index) => {
      const from = before[index].width
      const to = goal(row, kind)
      const low = Math.min(from, to), high = Math.max(from, to)
      const steps = matching.map(f => f.rows[index])
      assert(high - low > 3, 'fixture change is large enough to see')
      assert(steps.every(x => x.width >= low - 2 && x.width <= high + 2), kind + ' must not overshoot')
      const moving = steps.filter(x => x.moving && x.width > low + .1 && x.width < high - .1)
      assert(moving.length >= 1, kind + ' row ' + index + ' must actually move, not jump to the target')
      if (phase === burst.length - 1) {
        assert(new Set(moving.map(x => x.width)).size >= 2, kind + ' must move across several paint frames before settling')
      }
      return moving.length
    })
    report.push({ at: Math.round(changed - frames[0].now), channels })
  }
  assert(report.slice(1).some((phase, i) => phase.at - report[i].at < 120), 'at least one sample overtook the 120 ms tween')
  return report
}

// The same network samples drive both real Vue views through /api/status.
// A shortened reversal may not use the full duration; each rendered width
// must still fall between the previous paint and the most recent target.
export async function checkMasterMixMotion({ js, send, until, sleep, viewport, screenshots, setMix,
  queueMix, setOnline, shot }) {
  const proof = {}
  const motionSetting = value => js("document.documentElement.dataset.uiMotion = " + JSON.stringify(value))
  const mediaMotion = value => send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value }],
  })

  for (const key of ['engine', 'overview']) {
    const spec = selectors[key]
    const arg = JSON.stringify(spec)
    const rows = () => js('(' + readRows.toString() + ')(' + arg + ')')
    const waitRows = values => until(async () => {
      const actual = await rows()
      return samplesMatch(actual, values) && actual
    })
    const activate = () => js('document.querySelector(' + JSON.stringify(spec.rail) + ').click()')
    const waitSettled = async values => {
      await waitRows(values)
      return until(async () => {
        const r = await rows()
        return samplesMatch(r, values) && r.every(x => !x.moving) && r
      })
    }
    const result = {}
    for (const width of [1419, 375]) {
      await viewport(width, 865)
      await mediaMotion('no-preference')
      await motionSetting('full')
      await activate()
      setMix(vector(quiet))
      const start = await waitSettled(quiet)
      verifyTargets(start, key, quiet)
      for (const row of start) assert.deepEqual(row.transition, ['width', '0.12s', 'linear'])
      await js('(' + startTrace.toString() + ')(' + arg + ', ' + readRows.toString() + ')')
      await until(() => js('window.mixMotionFixture.frames.length >= 2'))
      queueMix(burst.map(({ values, delay }) => ({ audio: vector(values), delay })))
      const finish = await waitSettled(burst.at(-1).values)
      await sleep(45)
      const frames = await js('window.mixMotionFixture.stopped = true; window.mixMotionFixture.frames')
      verifyTargets(finish, key, burst.at(-1).values)
      try {
        result[width] = confirmFrameMotion(frames, key)
      } catch (error) {
        if (screenshots) await writeFile(path.join(screenshots, 'failed-motion-' + key + '-' + width + '.json'), JSON.stringify(frames))
        throw error
      }
      if (key === 'engine') {
        const sample = [82, 57, 66, 49, 72]
        setMix(vector(sample))
        await waitSettled(sample)
        await shot('master-mix-motion-' + width)
      }
    }

    setOnline(false)
    await until(() => js('!!document.querySelector(' + JSON.stringify(spec.empty) + ')'))
    assert.deepEqual(await rows(), [], key + ' drops all stale fills at disconnect')
    setMix(vector(reconnect))
    setOnline(true)
    const fresh = await waitRows(reconnect)
    verifyTargets(fresh, key, reconnect)
    assert(fresh.every(row => !row.moving), key + ' does not animate from the pre-disconnect reading')

    for (const preference of ['system', 'application']) {
      await mediaMotion(preference === 'system' ? 'reduce' : 'no-preference')
      await motionSetting(preference === 'application' ? 'reduced' : 'full')
      setMix(vector(preference === 'system' ? quiet : reconnect))
      const next = await waitRows(preference === 'system' ? quiet : reconnect)
      assert(next.every(row => row.transition[1] === '0s' && !row.moving))
      verifyTargets(next, key, preference === 'system' ? quiet : reconnect)
    }
    proof[key] = result
  }

  await viewport(1366, 768)
  await mediaMotion('no-preference')
  if (screenshots) await writeFile(path.join(screenshots, 'master-mix-motion-proof.json'), JSON.stringify(proof, null, 2))
  console.log('PASS matching 120 ms linear width; all 5 bars rise, fall and retarget at 1419/375 px; disconnect clears instantly; both reduced-motion preferences are instant; raw labels/ARIA stay exact.')
}
