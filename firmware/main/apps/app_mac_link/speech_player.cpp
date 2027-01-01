/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#include "speech_player.h"
#include <hal/hal.h>
#include <mooncake_log.h>
#include <esp_heap_caps.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <array>
#include <vector>

namespace mac_link {

static const std::string _tag = "MacLink";

static constexpr size_t ChunkSamples = SpeechSampleRate / 50;  // 20 ms
// What is written is heard after the 60 ms that the I2S DMA holds.
static constexpr size_t DelayChunks = 3;
// The amplifier needs a moment before the first syllable, and the speaker stays
// on through short gaps and until the DMA is empty.
static constexpr size_t LeadChunks = 4;
static constexpr size_t TailChunks = 25;

SpeechPlayer::~SpeechPlayer()
{
    stop();
    heap_caps_free(_storage);
}

void SpeechPlayer::start()
{
    if (_running) {
        return;
    }
    if (GetHAL().getSpeakerSampleRate() != static_cast<int>(SpeechSampleRate)) {
        mclog::tagError(_tag, "no speaker for speech");
        return;
    }
    if (!_storage) {
        _storage = static_cast<int16_t*>(heap_caps_malloc(SpeechWindowBytes, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT));
    }
    _quit    = false;
    _running = true;
    // Above the UI, so that drawing does not interrupt the sound. It sleeps
    // while the DMA is full. Opening the speaker reads NVS, so the stack has to
    // be in internal RAM.
    if (!_storage || xTaskCreate(
                         [](void* self) {
                             static_cast<SpeechPlayer*>(self)->run();
                             vTaskDelete(nullptr);
                         },
                         "mac_speech", 4096, this, 5, nullptr) != pdPASS) {
        mclog::tagError(_tag, "no memory for speech");
        _running = false;
        return;
    }
    _buffer.set_storage(_storage);
}

void SpeechPlayer::stop()
{
    _buffer.stop(SpeechBuffer::State::Stopped);
    _quit = true;
    while (_running) {
        vTaskDelay(pdMS_TO_TICKS(5));
    }
    _buffer.set_storage(nullptr);
}

void SpeechPlayer::run()
{
    std::vector<int16_t> sound;
    std::vector<int16_t> silence;
    sound.reserve(ChunkSamples);
    std::array<int, DelayChunks> mouths{};
    size_t step          = 0;
    size_t silent_chunks = 0;
    int16_t last_sample  = 0;
    bool is_open         = false;

    const auto show_mouth = [&](int mouth) {
        auto& slot = mouths[step++ % DelayChunks];
        _mouth     = slot;
        slot       = mouth;
    };

    while (!_quit || is_open) {
        sound.resize(ChunkSamples);
        const auto chunk = _buffer.read(sound.data(), sound.size());

        if (!is_open) {
            if (chunk.samples == 0) {
                vTaskDelay(pdMS_TO_TICKS(10));
                continue;
            }
            if (!GetHAL().openSpeaker()) {
                mclog::tagWarn(_tag, "speaker busy");
                _buffer.stop(SpeechBuffer::State::Failed);
                continue;
            }
            is_open = true;
            for (size_t i = 0; i < LeadChunks; i++) {
                silence.assign(ChunkSamples, 0);
                GetHAL().writeSpeaker(silence);
            }
        }

        if (chunk.samples > 0) {
            silent_chunks = 0;
            last_sample   = sound[chunk.samples - 1];
            sound.resize(chunk.samples);
        } else {
            // Fades out, because a sudden end clicks.
            for (size_t i = 0; i < ChunkSamples; i++) {
                sound[i] = static_cast<int16_t>(last_sample * static_cast<int>(ChunkSamples - i) /
                                                static_cast<int>(ChunkSamples));
            }
            last_sample = 0;
            silent_chunks++;
        }
        GetHAL().writeSpeaker(sound);
        show_mouth(chunk.mouth);

        // Nothing follows a stopped speech, and the microphone may be waiting.
        const bool is_over = _quit || _buffer.status().state == SpeechBuffer::State::Stopped;
        if (silent_chunks >= (is_over ? LeadChunks : TailChunks)) {
            GetHAL().closeSpeaker();
            is_open       = false;
            silent_chunks = 0;
        }
    }
    _mouth   = 0;
    _running = false;
}

}  // namespace mac_link
