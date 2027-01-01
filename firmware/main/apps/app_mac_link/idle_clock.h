/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#pragma once
#include <cstdint>

namespace mac_link {

/**
 * @brief Decides when StackChan may move on its own.
 *
 * It keeps still during a conversation and shortly after it, then looks around,
 * and falls asleep when nobody cares for a while.
 */
class IdleClock {
public:
    enum class Phase { Still, Awake, Asleep };

    // Longer than a petted head needs to turn back
    static constexpr uint32_t SettleMs = 4000;
    static constexpr uint32_t SleepMs  = 300000;

    // Somebody touched it, or the Mac sent something.
    void wake(uint32_t now)
    {
        _last_activity = now;
        _held          = false;
    }

    // Keeps still until wake(), for the stop command.
    void hold()
    {
        _held = true;
    }

    // `busy` while it must not move on its own. Does not end a hold.
    Phase update(uint32_t now, bool busy)
    {
        if (busy) {
            _last_activity = now;
        }
        const uint32_t quiet = now - _last_activity;
        if (_held || quiet < SettleMs) {
            return Phase::Still;
        }
        return quiet < SleepMs ? Phase::Awake : Phase::Asleep;
    }

private:
    uint32_t _last_activity = 0;
    bool _held              = false;
};

}  // namespace mac_link
