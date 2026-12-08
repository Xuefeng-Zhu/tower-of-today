import type {Outcome} from '../shared/tower.ts'

type Cue = Outcome | 'start' | 'release' | 'zone' | 'perfect' | 'turn'

const MUTE_KEY = 'daily-tower:muted'

export function createSound() {
  let muted = false
  try {
    muted = localStorage.getItem(MUTE_KEY) === 'true'
  } catch {
    // The toggle still works for this session when storage is unavailable.
  }

  let audio: AudioContext | undefined
  let volume: GainNode | undefined
  let noise: AudioBuffer | undefined

  function wake(cue?: Cue) {
    if (muted) return
    const Context =
      window.AudioContext ??
      (window as Window & {webkitAudioContext?: typeof AudioContext})
        .webkitAudioContext
    if (!Context) return
    try {
      if (!audio) {
        audio = new Context()
        volume = audio.createGain()
        volume.gain.value = 0.29
        volume.connect(audio.destination)

        noise = audio.createBuffer(
          1,
          Math.round(audio.sampleRate * 0.31),
          audio.sampleRate,
        )
        const samples = noise.getChannelData(0)
        for (let index = 0; index < samples.length; index += 1)
          samples[index] = Math.random() * 2 - 1
      }
      if (audio.state !== 'running')
        void audio
          .resume()
          .then(() => play(cue))
          .catch(() => {})
      else play(cue)
    } catch {
      // Audio may be unsupported or blocked in an embedded browser.
    }
  }

  function toggle() {
    muted = !muted
    try {
      localStorage.setItem(MUTE_KEY, String(muted))
    } catch {
      // The current setting remains active in memory.
    }
    if (!muted) wake()
    if (audio && volume)
      volume.gain.setTargetAtTime(muted ? 0 : 0.29, audio.currentTime, 0.012)
    return muted
  }

  function envelope(
    source: AudioNode,
    start: number,
    length: number,
    level: number,
  ) {
    if (!audio || !volume) return
    const gain = audio.createGain()
    gain.gain.setValueAtTime(0.0001, start)
    gain.gain.exponentialRampToValueAtTime(level, start + 0.01)
    gain.gain.exponentialRampToValueAtTime(0.0001, start + length)
    source.connect(gain).connect(volume)
  }

  function tone(
    at: number,
    pitch: number,
    endPitch: number,
    length: number,
    level: number,
    type: OscillatorType = 'triangle',
  ) {
    if (!audio) return
    const source = audio.createOscillator()
    source.type = type
    source.frequency.setValueAtTime(pitch, at)
    source.frequency.exponentialRampToValueAtTime(endPitch, at + length)
    envelope(source, at, length, level)
    source.start(at)
    source.stop(at + length)
  }

  function knock(at: number, frequency: number, length: number, level: number) {
    if (!audio || !noise) return
    const source = audio.createBufferSource()
    source.buffer = noise
    const filter = audio.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.value = frequency
    filter.Q.value = 0.72
    source.connect(filter)
    envelope(filter, at, length, level)
    source.start(at)
    source.stop(at + length)
  }

  function play(cue?: Cue) {
    if (!cue || muted || audio?.state !== 'running') return
    const at = audio.currentTime
    switch (cue) {
      case 'start':
        tone(at, 218, 184, 0.07, 0.2)
        knock(at + 0.04, 1050, 0.09, 0.21)
        break
      case 'release':
        knock(at, 1610, 0.08, 0.25)
        break
      case 'zone':
        tone(at, 592, 592, 0.075, 0.095, 'sine')
        break
      case 'turn':
        tone(at, 440, 440, 0.11, 0.12, 'sine')
        tone(at + 0.08, 587, 587, 0.16, 0.1, 'sine')
        break
      case 'perfect':
      case 'placed':
        knock(at, 780, 0.14, 0.47)
        tone(at, 115, 59, 0.15, 0.52)
        if (cue === 'perfect') {
          tone(at + 0.15, 523, 523, 0.2, 0.23, 'sine')
          tone(at + 0.26, 659, 659, 0.23, 0.2, 'sine')
          tone(at + 0.37, 1047, 1047, 0.3, 0.18, 'sine')
        } else {
          tone(at + 0.29, 523, 523, 0.16, 0.17, 'sine')
          tone(at + 0.39, 659, 659, 0.22, 0.14, 'sine')
        }
        break
      case 'toppled':
        knock(at, 650, 0.16, 0.46)
        tone(at, 106, 48, 0.24, 0.51)
        knock(at + 0.23, 740, 0.16, 0.44)
        knock(at + 0.35, 397, 0.23, 0.39)
        tone(at + 0.37, 85, 37, 0.28, 0.28)
        break
      case 'slipped':
        knock(at, 740, 0.13, 0.35)
        tone(at + 0.1, 212, 87, 0.22, 0.2)
        break
      case 'missed':
        tone(at, 213, 97, 0.2, 0.17, 'sine')
        break
    }
  }

  return {
    wake,
    toggle,
    play,
    get muted() {
      return muted
    },
  }
}
