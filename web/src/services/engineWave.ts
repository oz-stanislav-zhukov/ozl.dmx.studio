// Display envelope from the controller's track analysis.
export interface Envelope {
  duration: number
  binsPerSecond: number
  peaks: Float32Array
  rms?: Float32Array
  kind?: 'native-overview'
  coverage?: number // actual measured seconds, not the track duration
  // Native analysis bands: low, mid, high.
  bands?: [Float32Array, Float32Array, Float32Array]
}
export interface Shape { outer: string; inner: string; colors?: [string, string, string] }
export function shape(env: Envelope, start: number, end: number, count=340, width=1000): Shape {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || count < 2 || count > 1500) return { outer:'', inner:'' }
  const peak: number[] = [], middle: number[] = []
  const colors: [number[], number[], number[]] | null = env.bands ? [[], [], []] : null
  const rate = env.binsPerSecond
  const measuredEnd = Math.min(env.coverage ?? env.duration, env.duration)
  for (let i=0; i<count; i++) {
    const a = start + i*(end-start)/count, b = start + (i+1)*(end-start)/count
    const lo = Math.max(0,Math.floor(a*rate)), hi = Math.min(env.peaks.length, Math.max(lo+1, Math.ceil(b*rate)))
    let p=0, r=0, l=0, m=0, h=0
    if (b > 0 && a < measuredEnd && (b-a)*rate < 1.5) {
      // Zoomed past the analysis resolution (Engine overview ~ a few bins/s):
      // interpolate between bins so the scrolling lane is smooth, not blocky.
      const x = (a+b)/2*rate - .5
      const at = (v: Float32Array) => {
        const i = Math.max(0, Math.min(v.length-1, Math.floor(x))), k = Math.min(v.length-1, i+1), f = Math.max(0, Math.min(1, x-i))
        return v[i]! + (v[k]!-v[i]!)*f
      }
      p = at(env.peaks)
      if (env.rms) r = at(env.rms)
      if (env.bands) { l = at(env.bands[0]); m = at(env.bands[1]); h = at(env.bands[2]) }
    } else if (b > 0 && a < measuredEnd) for (let j=lo; j<hi; j++) {
      p = Math.max(p, env.peaks[j]!)
      if (env.rms) r = Math.max(r, env.rms[j]!)
      if (env.bands) {
        l = Math.max(l, env.bands[0][j]!)
        m = Math.max(m, env.bands[1][j]!)
        h = Math.max(h, env.bands[2][j]!)
      }
    }
    peak.push(Math.sqrt(p)*45)
    middle.push(Math.sqrt(r)*36)
    if (colors) {
      colors[0].push(Math.sqrt(l)*43)
      colors[1].push(Math.sqrt(m)*38)
      colors[2].push(Math.sqrt(h)*28)
    }
  }
  const polygon=(levels:number[])=>{
    const point=(i:number,upper:boolean)=>(i*width/(count-1)).toFixed(1)+','+(50+(upper?-1:1)*levels[i]!).toFixed(1)
    return 'M'+levels.map((_,i)=>point(i,true)).join(' L')+' L'+levels.map((_,i)=>point(count-1-i,false)).join(' L')+' Z'
  }
  return { outer: polygon(peak), inner: env.rms ? polygon(middle) : '',
    ...(colors ? {colors: [polygon(colors[0]), polygon(colors[1]), polygon(colors[2])]} : {}) }
}
