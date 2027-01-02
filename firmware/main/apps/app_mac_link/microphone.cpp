/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#include "microphone.h"
#include "speech_buffer.h"
#include "voice_detector.h"
#include <hal/hal.h>
#include <mooncake_log.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <utility>

namespace mac_link {

static const std::string _tag = "MacLink";

static constexpr size_t ChunkSamples      = SpeechSampleRate / 50;  // 20 ms
static constexpr uint32_t OpenTimeoutMs   = 1000;
static constexpr size_t SettleChunks      = 5;
static constexpr size_t MaxPendingBytes   = SpeechWindowBytes;

Microphone::~Microphone()
{
    stop();
}

void Microphone::start(bool is_follow_up)
{
    _is_follow_up = is_follow_up;
    _waits        = false;
    open();
}

void Microphone::wait_for_wake_word()
{
    _is_follow_up = false;
    _waits        = true;
    open();
}

void Microphone::begin(bool is_follow_up)
{
    _is_follow_up = is_follow_up;
    _request      = Request::Begin;
}

void Microphone::open()
{
    // The last task reports its result a moment before it ends.
    while (_running) {
        vTaskDelay(pdMS_TO_TICKS(5));
    }
    take();
    _request = Request::None;
    _state   = State::Opening;
    _running = true;
    // Above the UI, so that drawing does not lose sound. The wake word needs a
    // larger stack.
    if (xTaskCreate(
            [](void* self) {
                static_cast<Microphone*>(self)->run();
                vTaskDelete(nullptr);
            },
            "mac_mic", _waits ? 8192 : 4096, this, 5, nullptr) != pdPASS) {
        mclog::tagError(_tag, "no memory for the microphone");
        _state   = State::Failed;
        _running = false;
    }
}

void Microphone::finish()
{
    if (_request != Request::Cancel) {
        _request = Request::Finish;
    }
}

void Microphone::cancel()
{
    _request = Request::Cancel;
}

void Microphone::stop()
{
    cancel();
    while (_running) {
        vTaskDelay(pdMS_TO_TICKS(5));
    }
    _state = State::Off;
    take();
}

std::string Microphone::take()
{
    std::lock_guard<std::mutex> lock(_mutex);
    return std::exchange(_sound, {});
}

void Microphone::run()
{
    const uint32_t start = GetHAL().millis();
    while (!GetHAL().openMicrophone()) {
        if (_request == Request::Cancel || GetHAL().millis() - start >= OpenTimeoutMs) {
            mclog::tagWarn(_tag, "microphone busy");
            _state   = State::Failed;
            _running = false;
            return;
        }
        vTaskDelay(pdMS_TO_TICKS(10));
    }
    const auto result = record();
    GetHAL().closeMicrophone();
    _state   = result;
    _running = false;
}

Microphone::State Microphone::wait(std::vector<int16_t>& chunk)
{
    _wake_word.reset();
    _state = State::Waiting;
    while (_request == Request::None) {
        if (!GetHAL().readMicrophone(chunk)) {
            return State::Failed;
        }
        if (_wake_word.hears(chunk)) {
            mclog::tagInfo(_tag, "heard the wake word");
            return State::Listening;
        }
    }
    return _request == Request::Cancel ? State::Cancelled : State::Listening;
}

Microphone::State Microphone::record()
{
    std::vector<int16_t> chunk(ChunkSamples);
    // The first moments hold the noise of switching on.
    for (size_t i = 0; i < SettleChunks; i++) {
        if (_request == Request::Cancel) {
            return State::Cancelled;
        }
        if (!GetHAL().readMicrophone(chunk)) {
            return State::Failed;
        }
    }
    if (_waits) {
        const auto result = wait(chunk);
        if (result != State::Listening) {
            return result;
        }
    }
    _state = State::Listening;

    VoiceDetector detector(SpeechSampleRate);
    auto result = VoiceDetector::Result::Listening;
    const auto is_ending = [this] { return _request == Request::Finish || _request == Request::Cancel; };
    while (result == VoiceDetector::Result::Listening && !is_ending()) {
        if (!GetHAL().readMicrophone(chunk)) {
            return State::Failed;
        }
        {
            std::lock_guard<std::mutex> lock(_mutex);
            if (_sound.size() >= MaxPendingBytes) {
                mclog::tagWarn(_tag, "the link is too slow for the microphone");
                return State::Failed;
            }
            _sound.append(reinterpret_cast<const char*>(chunk.data()), chunk.size() * sizeof(int16_t));
        }
        result = detector.add(chunk.data(), chunk.size());
    }
    mclog::tagInfo(_tag, "listened, noise: {}, peak: {}", static_cast<int>(detector.noise()),
                   static_cast<int>(detector.peak()));
    if (_request == Request::Cancel) {
        return State::Cancelled;
    }
    const bool is_declined = _is_follow_up && !detector.heard();
    return result == VoiceDetector::Result::NoVoice || is_declined ? State::NoVoice : State::Ended;
}

}  // namespace mac_link
