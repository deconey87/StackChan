/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#include "voice_detector.h"
#include <algorithm>
#include <cmath>

namespace mac_link {

static constexpr float MinNoise       = 20;
static constexpr float MinVoice       = 150;
static constexpr float VoiceOverNoise = 2.5f;
// Shorter sounds, such as a knock or the tap itself, are no voice.
static constexpr uint32_t MinVoiceMs = 160;

VoiceDetector::Result VoiceDetector::add(const int16_t* samples, size_t count)
{
    if (count == 0) {
        return Result::Listening;
    }
    float sum    = 0;
    float square = 0;
    for (size_t i = 0; i < count; i++) {
        sum += samples[i];
        square += static_cast<float>(samples[i]) * samples[i];
    }
    // Without the offset that a microphone can have
    const float mean = sum / count;
    const float rms  = std::sqrt(std::max(square / count - mean * mean, 0.0f));

    const uint32_t ms = count * 1000 / _sample_rate;
    // Follows the quiet moments at once, and rising noise slowly.
    _noise = _total_ms == 0 || rms < _noise ? std::max(rms, MinNoise) : _noise * 1.001f;
    _peak  = std::max(_peak, rms);
    _total_ms += ms;

    if (rms > std::max(_noise * VoiceOverNoise, MinVoice)) {
        _quiet_ms = 0;
        _voice_ms += ms;
        _heard = _heard || _voice_ms >= MinVoiceMs;
    } else {
        _quiet_ms += ms;
        _voice_ms -= std::min(_voice_ms, ms / 2);
    }

    if (_heard && (_quiet_ms >= QuietMs || _total_ms >= MaxMs)) {
        return Result::Ended;
    }
    if (!_heard && _total_ms >= PatienceMs) {
        return Result::NoVoice;
    }
    return Result::Listening;
}

}  // namespace mac_link
