// Writes down the speech on standard input: 24 kHz, 16-bit, mono PCM.
// SpeechTranscriber runs on this Mac only.
import AVFoundation
import Foundation
import Speech

struct Failure: Error, CustomStringConvertible {
  let description: String
}

@available(macOS 26, *)
func transcribe(_ pcm: Data) async throws -> String {
  guard let locale = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: "ja-JP")),
    await SpeechTranscriber.installedLocales.contains(where: { $0.identifier == locale.identifier })
  else { throw Failure(description: "no-model") }

  let transcriber = SpeechTranscriber(locale: locale, preset: .transcription)
  let analyzer = SpeechAnalyzer(modules: [transcriber])

  guard let source = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 24000, channels: 1, interleaved: true),
    let target = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber]),
    let converter = AVAudioConverter(from: source, to: target)
  else { throw Failure(description: "no-format") }

  let frames = AVAudioFrameCount(pcm.count / 2)
  let capacity = AVAudioFrameCount(Double(frames) * target.sampleRate / source.sampleRate) + 1024
  guard frames > 0, let input = AVAudioPCMBuffer(pcmFormat: source, frameCapacity: frames),
    let output = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity)
  else { throw Failure(description: "no-sound") }
  input.frameLength = frames
  pcm.withUnsafeBytes { bytes in
    input.int16ChannelData![0].update(from: bytes.bindMemory(to: Int16.self).baseAddress!, count: Int(frames))
  }
  var given = false
  var conversionError: NSError?
  converter.convert(to: output, error: &conversionError) { _, status in
    status.pointee = given ? .endOfStream : .haveData
    defer { given = true }
    return given ? nil : input
  }
  if let conversionError { throw conversionError }

  let text = Task {
    var text = ""
    for try await result in transcriber.results where result.isFinal {
      text += String(result.text.characters)
    }
    return text
  }
  let sound = AsyncStream { continuation in
    continuation.yield(AnalyzerInput(buffer: output))
    continuation.finish()
  }
  if let end = try await analyzer.analyzeSequence(sound) {
    try await analyzer.finalizeAndFinish(through: end)
  } else {
    await analyzer.cancelAndFinishNow()
  }
  return try await text.value
}

do {
  guard #available(macOS 26, *) else { throw Failure(description: "old-macos") }
  let pcm = FileHandle.standardInput.readDataToEndOfFile()
  print(try await transcribe(pcm))
} catch {
  FileHandle.standardError.write(Data("\(error)\n".utf8))
  exit(1)
}
