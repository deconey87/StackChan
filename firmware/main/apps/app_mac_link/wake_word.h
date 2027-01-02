/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#pragma once
#include <cstdint>
#include <memory>
#include <vector>

namespace mac_link {

/**
 * @brief Recognizes "Hi, StackChan" on the device, with the model of AI.AGENT.
 *
 * The model is in the assets partition, which this app shares with the official
 * firmware.
 */
class WakeWord {
public:
    WakeWord();
    ~WakeWord();
    WakeWord(const WakeWord&)            = delete;
    WakeWord& operator=(const WakeWord&) = delete;

    // Takes a moment the first time. Returns false when the model is missing.
    bool load();
    // Forgets the sound so far.
    void reset();
    // Takes mono sound in the format of the speech. Returns true at the end of
    // the wake word. Needs load().
    bool hears(std::vector<int16_t>& sound);

private:
    struct Engine;
    std::unique_ptr<Engine> _engine;
    bool _is_tried = false;
};

}  // namespace mac_link
