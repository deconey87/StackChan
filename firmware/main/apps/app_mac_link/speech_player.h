/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#pragma once
#include "speech_buffer.h"
#include <atomic>

namespace mac_link {

/**
 * @brief Plays a SpeechBuffer through the speaker in its own task.
 */
class SpeechPlayer {
public:
    ~SpeechPlayer();

    void start();
    // Stops the sound and waits until the speaker is off.
    void stop();

    SpeechBuffer& buffer()
    {
        return _buffer;
    }
    // How far the mouth is open for the sound that is heard now, 0 to 100.
    int mouth() const
    {
        return _mouth;
    }

private:
    SpeechBuffer _buffer;
    int16_t* _storage = nullptr;
    std::atomic<int> _mouth{0};
    std::atomic<bool> _quit{false};
    std::atomic<bool> _running{false};

    void run();
};

}  // namespace mac_link
