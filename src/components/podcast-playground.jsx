import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  ArrowDownToLineIcon,
  ArrowUpIcon,
  AudioLinesIcon,
  PauseIcon,
  PlayIcon,
  SlidersHorizontalIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"

const PODCAST_ENDPOINT = "/api/v1/audio/podcast"
const VOICES_ENDPOINT = "/api/v1/audio/voices?model=kokoro"
const MODEL_OPTIONS = [{ value: "kokoro", label: "Kokoro" }]
const ACTIVE_SEGMENT_CLASS = "font-semibold rounded-xs"
const SPEAKER_WAVE_COLORS = ["bg-emerald-500", "bg-sky-500"]
const SPEAKER_TEXT_COLORS = [
  "bg-emerald-100 text-emerald-950",
  "bg-sky-100 text-sky-950",
]

function speakerId(name) {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
}

function parseScript(script) {
  const turns = []
  const speakers = []
  const speakerNames = new Map()

  script.split("\n").forEach((line) => {
    const match = line.match(/^\s*\[([^\]]+)\]\s*:\s*(.*)$/)
    if (match) {
      const name = match[1].trim()
      const id = speakerId(name)
      if (!id) return
      if (!speakerNames.has(id)) {
        speakerNames.set(id, name)
        speakers.push({ id, name })
      }
      turns.push({ speaker: id, text: match[2].trim() })
    } else if (turns.length && line.trim()) {
      turns[turns.length - 1].text += ` ${line.trim()}`
    }
  })

  return { speakers, turns: turns.filter((turn) => turn.text) }
}

function base64ToBlob(base64Audio) {
  const binary = atob(base64Audio)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return new Blob([bytes], { type: "audio/wav" })
}

async function createWaveform(blob, count = 180) {
  const context = new AudioContext()
  try {
    const audio = await context.decodeAudioData(await blob.arrayBuffer())
    const samples = audio.getChannelData(0)
    const perBar = Math.max(1, Math.floor(samples.length / count))
    const peaks = Array.from({ length: count }, (_, index) => {
      let peak = 0
      for (let sample = index * perBar; sample < Math.min(samples.length, (index + 1) * perBar); sample += 1) peak = Math.max(peak, Math.abs(samples[sample]))
      return peak
    })
    const maxPeak = Math.max(...peaks, 0.01)
    return peaks.map((peak) => 0.22 + Math.pow(peak / maxPeak, 0.7) * 0.74)
  } finally {
    await context.close()
  }
}

export function PodcastPlayground() {
  const [script, setScript] = useState("")
  const [model, setModel] = useState("kokoro")
  const [speakerVoices, setSpeakerVoices] = useState({
    host: "af_sarah",
    guest: "am_eric",
  })
  const [pauseMs, setPauseMs] = useState(350)
  const [voices, setVoices] = useState([])
  const [status, setStatus] = useState("idle")
  const [error, setError] = useState("")
  const [audioUrl, setAudioUrl] = useState("")
  const [waveform, setWaveform] = useState([])
  const [segments, setSegments] = useState([])
  const [currentTime, setCurrentTime] = useState(0)
  const [podcastDuration, setPodcastDuration] = useState(0)
  const [isPlaying, setIsPlaying] = useState(false)
  const audioRef = useRef(null)
  const audioContextRef = useRef(null)
  const analyserRef = useRef(null)
  const frequencyDataRef = useRef(null)
  const waveformBarRefs = useRef([])
  const transcriptRef = useRef(null)
  const segmentRefs = useRef([])
  const activeSegmentRef = useRef(-1)

  const parsedScript = useMemo(() => parseScript(script), [script])

  useEffect(() => {
    const controller = new AbortController()
    fetch(`${VOICES_ENDPOINT.replace("kokoro", encodeURIComponent(model))}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Unable to load voices.")
        const payload = await response.json()
        const items = Array.isArray(payload) ? payload : payload.voices ?? payload.data ?? []
        setVoices(items.map((voice) => typeof voice === "string" ? { value: voice, label: voice } : { value: voice.id ?? voice.voice ?? voice.name, label: voice.label ?? voice.name ?? voice.id ?? voice.voice }).filter((voice) => voice.value))
      })
      .catch((requestError) => { if (requestError.name !== "AbortError") setError(requestError.message) })
    return () => controller.abort()
  }, [model])

  useEffect(() => () => { if (audioUrl) URL.revokeObjectURL(audioUrl) }, [audioUrl])

  useEffect(() => () => { audioContextRef.current?.close() }, [])

  const activeSegment = segments.findIndex((segment) => currentTime >= segment.start && currentTime < segment.end)

  useEffect(() => {
    if (activeSegment === activeSegmentRef.current || activeSegment < 0) return
    activeSegmentRef.current = activeSegment
    const transcript = transcriptRef.current
    const segment = segmentRefs.current[activeSegment]
    if (!transcript || !segment) return
    const transcriptBounds = transcript.getBoundingClientRect()
    const segmentBounds = segment.getBoundingClientRect()
    if (segmentBounds.top < transcriptBounds.top || segmentBounds.bottom > transcriptBounds.bottom) {
      transcript.scrollBy({
        top: segmentBounds.top - transcriptBounds.top - transcript.clientHeight / 3,
        behavior: "smooth",
      })
    }
  }, [activeSegment])

  useEffect(() => {
    if (!isPlaying) return undefined

    let animationFrame
    const waveformBars = waveformBarRefs.current
    const updateWaveform = () => {
      const analyser = analyserRef.current
      const frequencyData = frequencyDataRef.current
      if (analyser && frequencyData) {
        analyser.getByteFrequencyData(frequencyData)
        const usefulBinCount = Math.min(96, frequencyData.length)
        let totalEnergy = 0
        for (let index = 0; index < usefulBinCount; index += 1) {
          totalEnergy += frequencyData[index]
        }
        const overallEnergy = totalEnergy / usefulBinCount / 255

        waveformBars.forEach((bar, index) => {
          if (!bar) return

          const frequencyIndex = Math.floor(
            ((index * usefulBinCount) / waveform.length * 2.4) % usefulBinCount,
          )
          const localEnergy = frequencyData[frequencyIndex] / 255
          const energy = overallEnergy * 0.42 + localEnergy * 0.58
          bar.style.transform = `scaleY(${0.7 + energy * 0.72})`
        })
      }
      animationFrame = requestAnimationFrame(updateWaveform)
    }
    animationFrame = requestAnimationFrame(updateWaveform)
    return () => {
      cancelAnimationFrame(animationFrame)
      waveformBars.forEach((bar) => { if (bar) bar.style.transform = "scaleY(1)" })
    }
  }, [isPlaying, waveform.length])

  const generatePodcast = async () => {
    const { speakers, turns } = parsedScript
    if (!speakers.length || !turns.length) {
      setError("Use one or more lines in the format [speaker]: dialogue.")
      return
    }
    const missingVoice = speakers.find((speaker) => !(speakerVoices[speaker.id] ?? voices[0]?.value))
    if (missingVoice || pauseMs < 0) {
      setError(missingVoice ? `Choose a voice for ${missingVoice.name}.` : "Pause must be zero or greater.")
      return
    }
    setStatus("loading")
    setError("")
    setScript("")
    audioRef.current?.pause()
    try {
      const response = await fetch(PODCAST_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          speakers: Object.fromEntries(speakers.map((speaker) => [speaker.id, speakerVoices[speaker.id] ?? voices[0].value])),
          turns,
          pause_ms: Number(pauseMs),
        }),
      })
      if (!response.ok) {
        let message = "Podcast generation failed."
        try { message = (await response.json()).detail ?? message } catch { /* non-JSON error */ }
        throw new Error(message)
      }
      const result = await response.json()
      const blob = base64ToBlob(result.audio)
      const url = URL.createObjectURL(blob)
      setAudioUrl((currentUrl) => { if (currentUrl) URL.revokeObjectURL(currentUrl); return url })
      setWaveform(await createWaveform(blob))
      setSegments(result.segments ?? [])
      setPodcastDuration(result.duration ?? 0)
      setCurrentTime(0)
      setStatus("ready")
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Podcast generation failed.")
      setStatus("error")
    }
  }

  const seek = useCallback((clientX, element) => {
    const audio = audioRef.current
    if (!audio?.duration) return
    const bounds = element.getBoundingClientRect()
    audio.currentTime = Math.min(1, Math.max(0, (clientX - bounds.left) / bounds.width)) * audio.duration
    setCurrentTime(audio.currentTime)
  }, [])

  const togglePlayback = async () => {
    const audio = audioRef.current
    if (!audio) return
    if (!audioContextRef.current) {
      const context = new AudioContext()
      const analyser = context.createAnalyser()
      const source = context.createMediaElementSource(audio)
      analyser.fftSize = 512
      analyser.smoothingTimeConstant = 0.82
      source.connect(analyser)
      analyser.connect(context.destination)
      audioContextRef.current = context
      analyserRef.current = analyser
      frequencyDataRef.current = new Uint8Array(analyser.frequencyBinCount)
    }
    if (audio.paused) {
      if (audioContextRef.current.state === "suspended") await audioContextRef.current.resume()
      await audio.play()
    } else {
      audio.pause()
    }
  }

  const speakerColor = (speaker) => {
    const speakerIndex = [...new Set(segments.map((segment) => segment.speaker))].indexOf(speaker)
    return SPEAKER_WAVE_COLORS[speakerIndex < 0 ? 0 : speakerIndex % SPEAKER_WAVE_COLORS.length]
  }

  const speakerTextColor = (speaker) => {
    const speakerIndex = [...new Set(segments.map((segment) => segment.speaker))].indexOf(speaker)
    return SPEAKER_TEXT_COLORS[speakerIndex < 0 ? 0 : speakerIndex % SPEAKER_TEXT_COLORS.length]
  }

  return <section className="relative flex min-h-0 flex-1 bg-background">
    <div className="relative mr-64 flex min-w-0 flex-1 flex-col overflow-hidden xl:mr-72">
      <div className="flex min-h-0 flex-1 items-center justify-center px-6 pb-44">
        {status === "loading" && <div className="flex flex-col items-center gap-3"><AudioLinesIcon className="size-7 animate-pulse" /><p className="text-sm font-semibold">Generating podcast...</p></div>}
        {status === "ready" && (
          <div className="w-full max-w-5xl">
            <div className="mx-auto w-full max-w-3xl">
              <div
                className="relative flex h-28 cursor-ew-resize items-center gap-[2px]"
                onPointerDown={(event) => seek(event.clientX, event.currentTarget)}
                onPointerMove={(event) => { if (event.buttons) seek(event.clientX, event.currentTarget) }}
              >
                {waveform.map((height, index) => (
                  <span
                    key={index}
                    ref={(element) => { waveformBarRefs.current[index] = element }}
                    className={`origin-center will-change-transform transition-colors duration-75 ${
                      index / waveform.length <= currentTime / (podcastDuration || 1) && activeSegment >= 0
                        ? speakerColor(segments[activeSegment].speaker)
                        : "bg-slate-300"
                    }`}
                    style={{ height: `${height * 100}%`, flex: "1 1 0" }}
                  />
                ))}
                <span
                  className="pointer-events-none absolute inset-y-1 w-px bg-foreground/70"
                  style={{ left: `${Math.min(100, (currentTime / (podcastDuration || 1)) * 100)}%` }}
                  aria-hidden="true"
                />
              </div>
              <div className="mt-4 flex items-center justify-center gap-5">
                <Button size="icon" className="rounded-full" onClick={togglePlayback}>
                  {isPlaying ? <PauseIcon className="fill-current" /> : <PlayIcon className="ml-0.5 fill-current" />}
                </Button>
                <span className="font-mono text-sm">{new Date(currentTime * 1000).toISOString().slice(14, 19)}</span>
                <Button render={<a href={audioUrl} download="podcast.wav" />} variant="ghost" size="icon"><ArrowDownToLineIcon /></Button>
              </div>
            </div>
            <div ref={transcriptRef} className="transcript-scroll mx-auto mt-8 max-h-72 max-w-5xl overflow-y-auto px-3 font-light leading-7">
              {segments.map((segment, index) => (
                <span
                  key={`${segment.start}-${index}`}
                  ref={(element) => { segmentRefs.current[index] = element }}
                  className={index === activeSegment ? `${ACTIVE_SEGMENT_CLASS} ${speakerTextColor(segment.speaker)}` : ""}
                >
                  {segment.text}{" "}
                </span>
              ))}
            </div>
            <audio ref={audioRef} src={audioUrl} onLoadedMetadata={(event) => setPodcastDuration(event.currentTarget.duration)} onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)} onPlay={() => setIsPlaying(true)} onPause={() => setIsPlaying(false)} onEnded={() => setIsPlaying(false)} />
          </div>
        )}
        {(status === "idle" || status === "error") && <div className="text-center"><AudioLinesIcon className="mx-auto size-7 text-muted-foreground" /><p className="mt-3 text-sm">Paste a script and generate a multi-speaker podcast.</p>{error && <p className="mt-2 text-sm text-destructive">{error}</p>}</div>}
      </div>
      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-background via-background to-transparent px-5 pb-5 pt-10"><Card className="relative mx-auto max-w-4xl gap-0 rounded-3xl py-0"><Textarea value={script} onChange={(event) => setScript(event.target.value)} placeholder="[Host]: Welcome to the show.&#10;[Guest]: Thanks for having me." className="h-36 [field-sizing:fixed] resize-none overflow-y-auto rounded-3xl border-0 bg-transparent px-5 py-4 pr-16 shadow-none focus-visible:ring-0" /><Button onClick={generatePodcast} disabled={!script.trim() || status === "loading"} size="icon-lg" className="absolute right-3 bottom-3 rounded-full" aria-label="Generate podcast"><ArrowUpIcon /></Button></Card></div>
    </div>
    <aside className="absolute -top-20 right-0 bottom-0 z-20 flex w-64 flex-col border-l bg-background p-5 xl:w-72"><div className="mb-7 flex items-center gap-2"><SlidersHorizontalIcon className="size-4" /><h2 className="text-sm font-semibold">Configuration</h2></div><div className="space-y-5"><div className="grid gap-2"><Label>Model</Label><Select items={MODEL_OPTIONS} value={model} onValueChange={setModel}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{MODEL_OPTIONS.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent></Select></div><div className="grid gap-2"><Label htmlFor="podcast-pause">Default pause (ms)</Label><Input id="podcast-pause" type="number" min="0" value={pauseMs} onChange={(event) => setPauseMs(Number(event.target.value))} /></div><div className="grid gap-3"><Label>Host and guest voices</Label>{["host", "guest"].map((speaker) => <div key={speaker} className="grid gap-1"><span className="text-xs font-medium capitalize text-muted-foreground">{speaker}</span><Select items={voices} value={speakerVoices[speaker] ?? voices[0]?.value ?? ""} onValueChange={(voice) => setSpeakerVoices((current) => ({ ...current, [speaker]: voice }))}><SelectTrigger className="w-full"><SelectValue placeholder="Choose voice" /></SelectTrigger><SelectContent>{voices.map((voice) => <SelectItem key={voice.value} value={voice.value}>{voice.label}</SelectItem>)}</SelectContent></Select></div>)}</div>{parsedScript.speakers.filter((speaker) => speaker.id !== "host" && speaker.id !== "guest").length > 0 && <div className="grid gap-3"><Label>Other speaker voices</Label>{parsedScript.speakers.filter((speaker) => speaker.id !== "host" && speaker.id !== "guest").map((speaker) => <div key={speaker.id} className="grid gap-1"><span className="text-xs text-muted-foreground">{speaker.name}</span><Select items={voices} value={speakerVoices[speaker.id] ?? voices[0]?.value ?? ""} onValueChange={(voice) => setSpeakerVoices((current) => ({ ...current, [speaker.id]: voice }))}><SelectTrigger className="w-full"><SelectValue placeholder="Choose voice" /></SelectTrigger><SelectContent>{voices.map((voice) => <SelectItem key={voice.value} value={voice.value}>{voice.label}</SelectItem>)}</SelectContent></Select></div>)}</div>}</div></aside>
  </section>
}
