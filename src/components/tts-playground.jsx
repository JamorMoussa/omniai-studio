import { useCallback, useEffect, useRef, useState } from "react"
import {
  ArrowDownToLineIcon,
  ArrowUpIcon,
  AudioLinesIcon,
  PauseIcon,
  PlayIcon,
  RotateCcwIcon,
  SlidersHorizontalIcon,
  SquareIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"

const SPEECH_ENDPOINT = "/api/v1/audio/speech"
const SPEECH_STREAM_ENDPOINT = "/api/v1/audio/speech/stream"
const VOICES_ENDPOINT = "/api/v1/audio/voices"
const MODEL_OPTIONS = [{ value: "kokoro", label: "Kokoro" }]
const textDecoder = new TextDecoder()
const ACTIVE_TRANSCRIPT_CHUNK_CLASS = "bg-[#D3E3FD] font-semibold text-foreground"
const ACTIVE_TRANSCRIPT_CHUNK_RADIUS = "rounded-xs"

function formatTime(seconds) {
  if (!Number.isFinite(seconds)) return "00:00"

  const minutes = Math.floor(seconds / 60)
  const remainingSeconds = Math.floor(seconds % 60)
  return `${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`
}

function getWaveformFromBuffer(decodedAudio, barCount = 220) {
  const channel = decodedAudio.getChannelData(0)
  const samplesPerBar = Math.max(1, Math.floor(channel.length / barCount))

  const peaks = Array.from({ length: barCount }, (_, index) => {
    const start = index * samplesPerBar
    const end = Math.min(start + samplesPerBar, channel.length)
    let peak = 0

    for (let sample = start; sample < end; sample += 1) {
      peak = Math.max(peak, Math.abs(channel[sample]))
    }

    return peak
  })

  const highestPeak = Math.max(...peaks, 0.01)
  return peaks.map((peak) => 0.32 + Math.pow(peak / highestPeak, 0.7) * 0.68)
}

function resampleWaveform(samples, barCount = 220) {
  if (samples.length === 0) return []

  return Array.from({ length: barCount }, (_, index) => {
    const start = Math.floor((index * samples.length) / barCount)
    const end = Math.max(start + 1, Math.floor(((index + 1) * samples.length) / barCount))
    let peak = 0

    for (let sampleIndex = start; sampleIndex < end; sampleIndex += 1) {
      peak = Math.max(peak, samples[Math.min(sampleIndex, samples.length - 1)])
    }

    return peak
  })
}

async function audioBufferToWav(audioBuffer) {
  const channelCount = audioBuffer.numberOfChannels
  const bytesPerSample = 2
  const dataLength = audioBuffer.length * channelCount * bytesPerSample
  const output = new ArrayBuffer(44 + dataLength)
  const view = new DataView(output)
  const writeString = (offset, value) => {
    for (let index = 0; index < value.length; index += 1) {
      view.setUint8(offset + index, value.charCodeAt(index))
    }
  }

  writeString(0, "RIFF")
  view.setUint32(4, 36 + dataLength, true)
  writeString(8, "WAVE")
  writeString(12, "fmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, channelCount, true)
  view.setUint32(24, audioBuffer.sampleRate, true)
  view.setUint32(28, audioBuffer.sampleRate * channelCount * bytesPerSample, true)
  view.setUint16(32, channelCount * bytesPerSample, true)
  view.setUint16(34, 16, true)
  writeString(36, "data")
  view.setUint32(40, dataLength, true)

  const channelData = Array.from(
    { length: channelCount },
    (_, channel) => audioBuffer.getChannelData(channel),
  )
  let offset = 44
  for (let frame = 0; frame < audioBuffer.length; frame += 1) {
    for (let channel = 0; channel < channelCount; channel += 1) {
      const sample = Math.max(-1, Math.min(1, channelData[channel][frame]))
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true)
      offset += bytesPerSample
    }

    if (frame > 0 && frame % 16_384 === 0) {
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  }

  return new Blob([output], { type: "audio/wav" })
}

async function getWaveform(blob, barCount = 220) {
  const audioContext = new AudioContext()

  try {
    const buffer = await blob.arrayBuffer()
    const decodedAudio = await audioContext.decodeAudioData(buffer)
    return getWaveformFromBuffer(decodedAudio, barCount)
  } finally {
    await audioContext.close()
  }
}

export function TtsPlayground() {
  const [text, setText] = useState("")
  const [generatedText, setGeneratedText] = useState("")
  const [streamChunks, setStreamChunks] = useState([])
  const [activeStreamChunk, setActiveStreamChunk] = useState(-1)
  const [status, setStatus] = useState("idle")
  const [error, setError] = useState("")
  const [audioUrl, setAudioUrl] = useState("")
  const [waveform, setWaveform] = useState([])
  const [isPlaying, setIsPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [selectedModel, setSelectedModel] = useState("kokoro")
  const [voices, setVoices] = useState([])
  const [selectedVoice, setSelectedVoice] = useState("af_heart")
  const [voicesStatus, setVoicesStatus] = useState("loading")
  const [voicesError, setVoicesError] = useState("")
  const [streamEnabled, setStreamEnabled] = useState(true)
  const [streamComplete, setStreamComplete] = useState(false)
  const [isPreparingDownload, setIsPreparingDownload] = useState(false)
  const [transcriptScroll, setTranscriptScroll] = useState({ top: false, bottom: false })
  const audioRef = useRef(null)
  const isSeekingRef = useRef(false)
  const audioContextRef = useRef(null)
  const mediaAnalyserRef = useRef(null)
  const analyserRef = useRef(null)
  const frequencyDataRef = useRef(null)
  const waveformBarRefs = useRef([])
  const playbackKindRef = useRef("standard")
  const streamContextRef = useRef(null)
  const streamSourcesRef = useRef([])
  const streamStartedAtRef = useRef(0)
  const streamDurationRef = useRef(0)
  const streamCompleteRef = useRef(false)
  const streamAbortRef = useRef(null)
  const requestAbortRef = useRef(null)
  const streamWaveformRef = useRef([])
  const streamChunksRef = useRef([])
  const activeStreamChunkRef = useRef(-1)
  const transcriptRef = useRef(null)
  const transcriptChunkRefs = useRef([])

  const updateTranscriptScroll = useCallback((element) => {
    if (!element) return

    const nextScrollState = {
      top: element.scrollTop > 4,
      bottom: element.scrollTop + element.clientHeight < element.scrollHeight - 4,
    }
    setTranscriptScroll((currentScrollState) => (
      currentScrollState.top === nextScrollState.top &&
      currentScrollState.bottom === nextScrollState.bottom
        ? currentScrollState
        : nextScrollState
    ))
  }, [])

  const setTranscriptElement = useCallback((element) => {
    transcriptRef.current = element
    if (element) requestAnimationFrame(() => updateTranscriptScroll(element))
  }, [updateTranscriptScroll])

  const scrollTranscriptChunkIntoView = useCallback((chunkIndex) => {
    const transcript = transcriptRef.current
    const chunk = transcriptChunkRefs.current[chunkIndex]
    if (!transcript || !chunk) return

    const chunkTop = chunk.offsetTop
    const chunkBottom = chunkTop + chunk.offsetHeight
    const visibleTop = transcript.scrollTop
    const visibleBottom = visibleTop + transcript.clientHeight

    if (chunkTop < visibleTop || chunkBottom > visibleBottom) {
      transcript.scrollTo({
        top: Math.max(0, chunkTop - transcript.clientHeight / 2 + chunk.offsetHeight / 2),
        behavior: "smooth",
      })
    }
  }, [])

  useEffect(() => {
    return () => {
      if (audioUrl) URL.revokeObjectURL(audioUrl)
    }
  }, [audioUrl])

  useEffect(() => {
    return () => {
      audioContextRef.current?.close()
      streamAbortRef.current?.abort()
      requestAbortRef.current?.abort()
      streamSourcesRef.current.forEach((source) => {
        try {
          source.stop()
        } catch {
          // The source may have already finished.
        }
      })
      streamContextRef.current?.close()
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()

    async function loadVoices() {
      try {
        const response = await fetch(
          `${VOICES_ENDPOINT}?model=${encodeURIComponent(selectedModel)}`,
          { signal: controller.signal },
        )

        if (!response.ok) {
          throw new Error(`Unable to load voices (${response.status})`)
        }

        const payload = await response.json()
        const availableVoices = Array.isArray(payload)
          ? payload
          : Array.isArray(payload.voices)
            ? payload.voices
            : Array.isArray(payload.data)
              ? payload.data
              : []
        const normalizedVoices = availableVoices
          .map((voice) => {
            if (typeof voice === "string") return { value: voice, label: voice }

            const value = voice.id ?? voice.voice ?? voice.name
            if (!value) return null
            return { value, label: voice.label ?? voice.name ?? value }
          })
          .filter(Boolean)

        setVoices(normalizedVoices)
        setSelectedVoice((currentVoice) => {
          if (normalizedVoices.some((voice) => voice.value === currentVoice)) {
            return currentVoice
          }
          return normalizedVoices[0]?.value ?? ""
        })
        setVoicesStatus("ready")
      } catch (requestError) {
        if (requestError.name === "AbortError") return
        setVoicesError(
          requestError instanceof Error ? requestError.message : "Unable to load voices.",
        )
        setVoicesStatus("error")
      }
    }

    loadVoices()
    return () => controller.abort()
  }, [selectedModel])

  useEffect(() => {
    if (!isPlaying) return undefined

    let animationFrame
    const waveformBars = waveformBarRefs.current
    const syncPlayback = () => {
      if (playbackKindRef.current === "stream") {
        const streamContext = streamContextRef.current
        if (streamContext) {
          const elapsed = Math.max(0, streamContext.currentTime - streamStartedAtRef.current)
          setCurrentTime(Math.min(elapsed, streamDurationRef.current))

          const currentChunkIndex = streamChunksRef.current.findIndex(
            (chunk) => elapsed >= chunk.start && elapsed < chunk.end,
          )
          if (currentChunkIndex !== activeStreamChunkRef.current) {
            activeStreamChunkRef.current = currentChunkIndex
            setActiveStreamChunk(currentChunkIndex)
            if (currentChunkIndex >= 0) scrollTranscriptChunkIntoView(currentChunkIndex)
          }

          if (streamCompleteRef.current && elapsed >= streamDurationRef.current) {
            activeStreamChunkRef.current = -1
            setActiveStreamChunk(-1)
            setIsPlaying(false)
            return
          }
        }
      } else if (audioRef.current) {
        setCurrentTime(audioRef.current.currentTime)
      }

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

      animationFrame = requestAnimationFrame(syncPlayback)
    }

    animationFrame = requestAnimationFrame(syncPlayback)
    return () => {
      cancelAnimationFrame(animationFrame)
      waveformBars.forEach((bar) => {
        if (bar) bar.style.transform = "scaleY(1)"
      })
    }
  }, [isPlaying, scrollTranscriptChunkIntoView, waveform.length])

  const generateSpeech = useCallback(async (textToGenerate) => {
    const input = (typeof textToGenerate === "string" ? textToGenerate : text).trim()
    if (!input || status === "loading" || status === "streaming") return

    streamAbortRef.current?.abort()
    requestAbortRef.current?.abort()
    streamSourcesRef.current.forEach((source) => {
      try {
        source.stop()
      } catch {
        // The source may have already finished.
      }
    })
    streamSourcesRef.current = []
    audioRef.current?.pause()
    setStatus("loading")
    setError("")
    setIsPlaying(false)
    setCurrentTime(0)
    setGeneratedText(input)
    setText("")

    try {
      if (streamEnabled) {
        const controller = new AbortController()
        streamAbortRef.current = controller
        requestAbortRef.current = controller

        streamContextRef.current?.close()
        const streamContext = new AudioContext()
        const analyser = streamContext.createAnalyser()
        analyser.fftSize = 512
        analyser.smoothingTimeConstant = 0.82
        analyser.connect(streamContext.destination)
        await streamContext.resume()

        streamContextRef.current = streamContext
        analyserRef.current = analyser
        frequencyDataRef.current = new Uint8Array(analyser.frequencyBinCount)
        playbackKindRef.current = "stream"
        streamCompleteRef.current = false
        setStreamComplete(false)
        streamDurationRef.current = 0
        streamWaveformRef.current = []
        streamChunksRef.current = []
        transcriptChunkRefs.current = []
        activeStreamChunkRef.current = -1
        setStreamChunks([])
        setActiveStreamChunk(-1)
        setAudioUrl("")
        setWaveform([])
        setDuration(0)

        const response = await fetch(SPEECH_STREAM_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model: selectedModel, input, voice: selectedVoice }),
          signal: controller.signal,
        })

        if (!response.ok) {
          const message = await response.text()
          throw new Error(message || `Streaming speech generation failed (${response.status})`)
        }
        if (!response.body) throw new Error("Streaming is not supported by this browser.")

        const reader = response.body.getReader()
        let pending = new Uint8Array(0)
        let nextStartTime = streamContext.currentTime + 0.08
        streamStartedAtRef.current = nextStartTime
        setIsPlaying(true)

        while (true) {
          const { done, value } = await reader.read()
          if (done) break

          const combined = new Uint8Array(pending.length + value.length)
          combined.set(pending)
          combined.set(value, pending.length)
          pending = combined

          while (pending.length >= 4) {
            const frameLength = new DataView(
              pending.buffer,
              pending.byteOffset,
              4,
            ).getUint32(0, false)

            if (frameLength > 100 * 1024 * 1024) {
              throw new Error("The stream returned an invalid audio frame.")
            }
            if (pending.length < frameLength + 4) break

            const frame = pending.slice(4, frameLength + 4)
            pending = pending.slice(frameLength + 4)
            if (frame.length < 4) {
              throw new Error("The stream returned a frame without text metadata.")
            }

            const textLength = new DataView(
              frame.buffer,
              frame.byteOffset,
              4,
            ).getUint32(0, false)
            if (textLength > frame.length - 4) {
              throw new Error("The stream returned an invalid text length.")
            }

            const chunkText = textDecoder.decode(frame.slice(4, textLength + 4))
            const wav = frame.slice(textLength + 4)
            if (wav.length === 0) {
              throw new Error("The stream returned an empty audio frame.")
            }

            const audioBuffer = await streamContext.decodeAudioData(wav.buffer)
            const source = streamContext.createBufferSource()
            source.buffer = audioBuffer
            source.connect(analyser)
            if (nextStartTime < streamContext.currentTime + 0.02) {
              nextStartTime = streamContext.currentTime + 0.02
              if (streamSourcesRef.current.length === 0) {
                streamStartedAtRef.current = nextStartTime
              }
            }
            const chunkStart = nextStartTime - streamStartedAtRef.current
            const chunkEnd = chunkStart + audioBuffer.duration
            source.start(nextStartTime)
            streamSourcesRef.current.push(source)
            nextStartTime += audioBuffer.duration
            streamDurationRef.current += audioBuffer.duration
            const nextChunk = {
              id: `${chunkStart}-${chunkText}`,
              text: chunkText,
              start: chunkStart,
              end: chunkEnd,
              audioBuffer,
            }
            streamChunksRef.current.push(nextChunk)
            setStreamChunks([...streamChunksRef.current])
            setDuration(streamDurationRef.current)
            streamWaveformRef.current.push(...getWaveformFromBuffer(audioBuffer, 28))
            setWaveform(resampleWaveform(streamWaveformRef.current))
            setStatus("streaming")
          }
        }

        if (pending.length !== 0) {
          throw new Error("The audio stream ended with an incomplete frame.")
        }

        streamCompleteRef.current = true
        setStreamComplete(true)
        setStatus("ready")
        return
      }

      streamContextRef.current?.close()
      streamContextRef.current = null
      playbackKindRef.current = "standard"
      streamChunksRef.current = []
      transcriptChunkRefs.current = []
      activeStreamChunkRef.current = -1
      streamCompleteRef.current = false
      setStreamChunks([])
      setActiveStreamChunk(-1)
      setStreamComplete(false)
      analyserRef.current = mediaAnalyserRef.current
      if (mediaAnalyserRef.current) {
        frequencyDataRef.current = new Uint8Array(mediaAnalyserRef.current.frequencyBinCount)
      }
      const controller = new AbortController()
      requestAbortRef.current = controller
      const response = await fetch(SPEECH_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: selectedModel,
          input,
          voice: selectedVoice,
        }),
        signal: controller.signal,
      })

      if (!response.ok) {
        const message = await response.text()
        throw new Error(message || `Speech generation failed (${response.status})`)
      }

      const blob = await response.blob()
      if (!blob.size) throw new Error("The speech API returned an empty audio file.")

      const bars = await getWaveform(blob)
      const nextAudioUrl = URL.createObjectURL(blob)
      setAudioUrl((previousAudioUrl) => {
        if (previousAudioUrl) URL.revokeObjectURL(previousAudioUrl)
        return nextAudioUrl
      })
      setWaveform(bars)
      setStatus("ready")
    } catch (requestError) {
      if (requestError.name === "AbortError") return
      setIsPlaying(false)
      setError(requestError instanceof Error ? requestError.message : "Unable to generate speech.")
      setStatus("error")
    }
  }, [selectedModel, selectedVoice, status, streamEnabled, text])

  const seekStreamTo = async (requestedTime) => {
    const streamContext = streamContextRef.current
    const chunks = streamChunksRef.current
    if (!streamContext || !streamCompleteRef.current || chunks.length === 0) return

    const nextTime = Math.min(streamDurationRef.current, Math.max(0, requestedTime))
    streamSourcesRef.current.forEach((source) => {
      try {
        source.stop()
      } catch {
        // The source may have already finished.
      }
    })
    streamSourcesRef.current = []

    if (streamContext.state === "suspended") await streamContext.resume()

    let nextStartTime = streamContext.currentTime + 0.05
    streamStartedAtRef.current = nextStartTime - nextTime

    chunks.forEach((chunk) => {
      if (chunk.end <= nextTime) return

      const offset = Math.max(0, nextTime - chunk.start)
      const source = streamContext.createBufferSource()
      source.buffer = chunk.audioBuffer
      source.connect(analyserRef.current)
      source.start(nextStartTime, offset)
      streamSourcesRef.current.push(source)
      nextStartTime += chunk.audioBuffer.duration - offset
    })

    setCurrentTime(nextTime)
    setIsPlaying(true)
  }

  const stopGeneration = () => {
    requestAbortRef.current?.abort()
    streamAbortRef.current?.abort()
    streamSourcesRef.current.forEach((source) => {
      try {
        source.stop()
      } catch {
        // The source may have already finished.
      }
    })
    streamSourcesRef.current = []
    streamContextRef.current?.suspend()
    setIsPlaying(false)
    setStreamComplete(false)
    setStatus("idle")
  }

  const downloadStreamAudio = async () => {
    const chunks = streamChunksRef.current
    if (!streamCompleteRef.current || chunks.length === 0) return

    setIsPreparingDownload(true)
    try {
      const sampleRate = chunks[0].audioBuffer.sampleRate
      const channelCount = Math.max(...chunks.map((chunk) => chunk.audioBuffer.numberOfChannels))
      const frameCount = Math.ceil(streamDurationRef.current * sampleRate)
      const offlineContext = new OfflineAudioContext(channelCount, frameCount, sampleRate)

      chunks.forEach((chunk) => {
        const source = offlineContext.createBufferSource()
        source.buffer = chunk.audioBuffer
        source.connect(offlineContext.destination)
        source.start(chunk.start)
      })

      const renderedAudio = await offlineContext.startRendering()
      const url = URL.createObjectURL(await audioBufferToWav(renderedAudio))
      const link = document.createElement("a")
      link.href = url
      link.download = "speech.wav"
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 0)
    } finally {
      setIsPreparingDownload(false)
    }
  }

  const togglePlayback = async () => {
    if (playbackKindRef.current === "stream") {
      const streamContext = streamContextRef.current
      if (!streamContext) return

      if (!isPlaying && streamCompleteRef.current) {
        await seekStreamTo(currentTime >= duration ? 0 : currentTime)
        return
      }

      if (streamContext.state === "running") {
        await streamContext.suspend()
        setIsPlaying(false)
      } else {
        await streamContext.resume()
        setIsPlaying(true)
      }
      return
    }

    const audio = audioRef.current
    if (!audio) return

    if (audio.paused) {
      if (!audioContextRef.current) {
        const audioContext = new AudioContext()
        const analyser = audioContext.createAnalyser()
        const source = audioContext.createMediaElementSource(audio)
        analyser.fftSize = 512
        analyser.smoothingTimeConstant = 0.82
        source.connect(analyser)
        analyser.connect(audioContext.destination)

        audioContextRef.current = audioContext
        mediaAnalyserRef.current = analyser
        analyserRef.current = analyser
        frequencyDataRef.current = new Uint8Array(analyser.frequencyBinCount)
      }

      if (audioContextRef.current.state === "suspended") {
        await audioContextRef.current.resume()
      }
      await audio.play()
    } else {
      audio.pause()
    }
  }

  const seekToPosition = (clientX, element) => {
    const bounds = element.getBoundingClientRect()
    const position = Math.min(1, Math.max(0, (clientX - bounds.left) / bounds.width))
    const nextTime = position * duration

    if (playbackKindRef.current === "stream") {
      if (streamCompleteRef.current) void seekStreamTo(nextTime)
      return
    }

    const audio = audioRef.current
    if (!audio || !duration) return

    audio.currentTime = nextTime
    setCurrentTime(nextTime)
  }

  const handleSeekKeyDown = (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return

    event.preventDefault()
    const direction = event.key === "ArrowRight" ? 1 : -1
    const activeTime = playbackKindRef.current === "stream"
      ? currentTime
      : audioRef.current?.currentTime
    if (!Number.isFinite(activeTime) || !duration) return

    const nextTime = Math.min(duration, Math.max(0, activeTime + direction * 5))
    if (playbackKindRef.current === "stream") {
      if (streamCompleteRef.current) void seekStreamTo(nextTime)
      return
    }

    const audio = audioRef.current
    if (!audio) return
    audio.currentTime = nextTime
    setCurrentTime(nextTime)
  }

  const progress = duration ? currentTime / duration : 0

  return (
    <section className="relative flex min-h-0 flex-1 bg-background">
      <div className="relative mr-64 flex min-w-0 flex-1 flex-col overflow-hidden xl:mr-72">
        <div className="flex min-h-0 flex-1 items-center justify-center px-6 pb-36">
        {status === "loading" && (
          <div className="flex flex-col items-center gap-3 text-center">
            <AudioLinesIcon className="size-7 animate-pulse" aria-hidden="true" />
            <p className="text-sm font-semibold">Generating speech...</p>
          </div>
        )}

        {(status === "ready" || status === "streaming") && (
          <div className="w-full max-w-5xl">
            <div
              className="group relative mx-auto flex h-28 max-w-3xl cursor-ew-resize touch-none items-center gap-[2px] overflow-hidden rounded-sm outline-none after:pointer-events-none after:absolute after:inset-0 after:rounded-sm after:ring-inset focus-visible:after:ring-2 focus-visible:after:ring-ring/40"
              role="slider"
              tabIndex={0}
              aria-label="Seek through generated speech"
              aria-valuemin={0}
              aria-valuemax={Math.round(duration)}
              aria-valuenow={Math.round(currentTime)}
              aria-valuetext={`${formatTime(currentTime)} of ${formatTime(duration)}`}
              onKeyDown={handleSeekKeyDown}
              onPointerDown={(event) => {
                isSeekingRef.current = true
                event.currentTarget.setPointerCapture(event.pointerId)
                seekToPosition(event.clientX, event.currentTarget)
              }}
              onPointerMove={(event) => {
                if (isSeekingRef.current) seekToPosition(event.clientX, event.currentTarget)
              }}
              onPointerUp={(event) => {
                seekToPosition(event.clientX, event.currentTarget)
                isSeekingRef.current = false
                event.currentTarget.releasePointerCapture(event.pointerId)
              }}
              onPointerCancel={() => {
                isSeekingRef.current = false
              }}
            >
              {waveform.map((height, index) => {
                const barProgress = index / waveform.length

                return (
                  <span
                    // The waveform is immutable for each generated audio file.
                    key={index}
                    ref={(element) => {
                      waveformBarRefs.current[index] = element
                    }}
                    className={`pointer-events-none origin-center transition-colors duration-75 ${
                      barProgress <= progress ? "bg-emerald-500" : "bg-slate-300"
                    }`}
                    style={{
                      height: `${height * 96}%`,
                      flex: "1 1 0",
                    }}
                  />
                )
              })}

              <span
                className="pointer-events-none absolute inset-y-1 w-px bg-neutral-900/70 opacity-0 transition-opacity group-hover:opacity-100"
                style={{ left: `${progress * 100}%`, transform: "translateX(-50%)" }}
                aria-hidden="true"
              />
            </div>

            <div className="mt-4 flex items-center justify-center gap-5">
              <Button
                onClick={togglePlayback}
                size="icon"
                className="rounded-full"
                aria-label={isPlaying ? "Pause audio" : "Play audio"}
              >
                {isPlaying ? <PauseIcon className="size-3.5 fill-current" /> : <PlayIcon className="ml-0.5 size-3.5 fill-current" />}
              </Button>
              <span className="min-w-11 font-mono text-sm tabular-nums">
                {formatTime(currentTime)}
              </span>
              <Button
                onClick={() => generateSpeech(generatedText)}
                variant="ghost"
                size="icon"
                disabled={!generatedText || status === "streaming" || status === "loading"}
                aria-label="Regenerate speech with the selected voice"
              >
                <RotateCcwIcon className="size-4" />
              </Button>
              {audioUrl && (
                <Button
                  render={<a href={audioUrl} download="speech.mp3" />}
                  variant="ghost"
                  size="icon"
                  aria-label="Download generated speech">
                  <ArrowDownToLineIcon className="size-4" />
                </Button>
              )}
              {!audioUrl && streamComplete && streamChunks.length > 0 && (
                <Button
                  onClick={downloadStreamAudio}
                  variant="ghost"
                  size="icon"
                  disabled={isPreparingDownload}
                  aria-label="Download generated speech"
                >
                  <ArrowDownToLineIcon className="size-4" />
                </Button>
              )}
            </div>

            {(generatedText || streamChunks.length > 0) && (
              <div className="relative mt-8">
                <div
                  ref={setTranscriptElement}
                  role="region"
                  tabIndex={0}
                  aria-label="Generated text"
                  onScroll={(event) => updateTranscriptScroll(event.currentTarget)}
                  className="transcript-scroll max-h-90 overflow-y-auto px-3 py-2 pr-5 font-light leading-6 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                >
                  {streamChunks.length > 0
                    ? streamChunks.map((chunk, index) => (
                      <span
                        key={chunk.id}
                        ref={(element) => {
                          transcriptChunkRefs.current[index] = element
                        }}
                        className={`${ACTIVE_TRANSCRIPT_CHUNK_RADIUS} whitespace-pre-wrap transition-colors duration-200 ${
                          index === activeStreamChunk
                            ? ACTIVE_TRANSCRIPT_CHUNK_CLASS
                            : "text-foreground"
                        }`}
                      >
                        {chunk.text}
                      </span>
                    ))
                    : generatedText}
                </div>
                <div
                  className={`pointer-events-none absolute inset-x-0 top-0 h-10 bg-gradient-to-b from-background to-transparent transition-opacity duration-200 ${
                    transcriptScroll.top ? "opacity-100" : "opacity-0"
                  }`}
                  aria-hidden="true"
                />
                <div
                  className={`pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-background to-transparent transition-opacity duration-200 ${
                    transcriptScroll.bottom ? "opacity-100" : "opacity-0"
                  }`}
                  aria-hidden="true"
                />
              </div>
            )}

            <audio
              ref={audioRef}
              src={audioUrl}
              onLoadedMetadata={(event) => setDuration(event.currentTarget.duration)}
              onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
              onEnded={() => setIsPlaying(false)}
            />
          </div>
        )}

        {(status === "idle" || status === "error") && (
          <div className="max-w-md text-center">
            <AudioLinesIcon className="mx-auto size-7 text-muted-foreground" aria-hidden="true" />
            <p className="mt-3 text-sm font-medium">
              Enter some text and generate natural-sounding speech.
            </p>
            {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
          </div>
        )}
        </div>

        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-background via-background to-transparent px-5 pb-5 pt-10">
          <Card className="relative mx-auto max-w-4xl gap-0 overflow-visible rounded-3xl py-0 shadow-sm">
          <Textarea
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === "Enter") generateSpeech()
            }}
            placeholder="Enter your message ..."
            className="h-36 [field-sizing:fixed] resize-none overflow-y-auto rounded-3xl border-0 bg-transparent px-5 py-4 pr-16 text-[15px] leading-6 shadow-none focus-visible:ring-0 dark:bg-transparent"
          />
          {status === "loading" || status === "streaming" ? (
            <Button
              onClick={stopGeneration}
              variant="secondary"
              size="lg"
              className="absolute right-3 bottom-3 rounded-full"
            >
              <SquareIcon className="size-3 fill-current" />
              Stop generating
            </Button>
          ) : (
            <Button
              onClick={generateSpeech}
              disabled={!text.trim()}
              size="icon-lg"
              className="absolute right-3 bottom-3 rounded-full"
              aria-label="Generate speech"
            >
              <ArrowUpIcon className="size-5" />
            </Button>
          )}
          </Card>
        </div>
      </div>

      <aside className="absolute -top-20 right-0 bottom-0 z-20 flex w-64 flex-col border-l bg-background p-5 xl:w-72">
        <div className="mb-7 flex items-center gap-2">
          <SlidersHorizontalIcon className="size-4" aria-hidden="true" />
          <h2 className="text-sm font-semibold">Configuration</h2>
        </div>

        <div className="space-y-5">
          <div className="grid gap-2">
            <Label htmlFor="tts-model">Model</Label>
            <Select
              items={MODEL_OPTIONS}
              value={selectedModel}
              onValueChange={setSelectedModel}
            >
              <SelectTrigger id="tts-model" className="w-full">
                <SelectValue placeholder="Select a model" />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                {MODEL_OPTIONS.map((model) => (
                  <SelectItem key={model.value} value={model.value}>
                    {model.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="tts-voice">Voice</Label>
            <Select
              items={voices}
              value={selectedVoice}
              onValueChange={setSelectedVoice}
              disabled={voicesStatus !== "ready" || voices.length === 0}
            >
              <SelectTrigger id="tts-voice" className="w-full">
                <SelectValue
                  placeholder={voicesStatus === "loading" ? "Loading voices..." : "Select a voice"}
                />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                {voices.map((voice) => (
                  <SelectItem key={voice.value} value={voice.value}>
                    {voice.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {voicesError && <p className="text-xs leading-5 text-destructive">{voicesError}</p>}
          </div>

          <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
            <div className="grid gap-1">
              <Label htmlFor="tts-stream">Stream audio</Label>
              <p className="text-xs leading-4 text-muted-foreground">
                Start playback while speech is generated.
              </p>
            </div>
            <Switch
              id="tts-stream"
              checked={streamEnabled}
              onCheckedChange={setStreamEnabled}
              disabled={status === "loading" || status === "streaming"}
              aria-label="Stream generated audio"
            />
          </div>
        </div>

        <Card size="sm" className="mt-auto bg-card/80">
          <CardContent>
            <p className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
              Current voice
            </p>
            <p className="mt-1 truncate text-sm font-semibold">{selectedVoice || "None"}</p>
          </CardContent>
        </Card>
      </aside>
    </section>
  )
}
