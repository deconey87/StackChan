/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#pragma once
#include <cstddef>
#include <cstdint>

namespace mac_link {

/**
 * @brief Notices when somebody has finished talking to the microphone.
 *
 * Compares the loudness with the quietest moments so far, because the noise of
 * the room is not known in advance.
 */
class VoiceDetector {
public:
    enum class Result {
        Listening,
        Ended,    // A voice was heard and is silent now, or it took too long
        NoVoice,  // Nobody said anything
    };

    static constexpr uint32_t QuietMs    = 1200;
    static constexpr uint32_t PatienceMs = 6000;
    static constexpr uint32_t MaxMs      = 15000;

    explicit VoiceDetector(uint32_t sample_rate) : _sample_rate(sample_rate)
    {
    }

    // Takes one chunk of about 20 ms.
    Result add(const int16_t* samples, size_t count);

    bool heard() const
    {
        return _heard;
    }
    float noise() const
    {
        return _noise;
    }
    float peak() const
    {
        return _peak;
    }

private:
    const uint32_t _sample_rate;
    float _noise       = 0;
    float _peak        = 0;
    uint32_t _total_ms = 0;
    uint32_t _quiet_ms = 0;
    uint32_t _voice_ms = 0;
    bool _heard        = false;
};

}  // namespace mac_link
