/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#include <apps/app_mac_link/idle_clock.h>
#include <cstdlib>
#include <iostream>
#include <string>

namespace {

using mac_link::IdleClock;
using Phase = IdleClock::Phase;

void expect(bool condition, const std::string& label)
{
    if (!condition) {
        std::cerr << label << '\n';
        std::exit(1);
    }
}

}  // namespace

int main()
{
    // The second start is just before the milliseconds wrap around.
    for (const uint32_t start : {100000u, 0xFFFFFF00u}) {
        const auto name = " from " + std::to_string(start);
        {
            IdleClock clock;
            clock.wake(start);
            expect(clock.update(start, false) == Phase::Still, "settles first" + name);
            expect(clock.update(start + IdleClock::SettleMs, false) == Phase::Awake, "looks around" + name);
            expect(clock.update(start + IdleClock::SleepMs, false) == Phase::Asleep, "falls asleep" + name);
            clock.wake(start + IdleClock::SleepMs + 1);
            expect(clock.update(start + IdleClock::SleepMs + 1, false) == Phase::Still, "wakes up" + name);
        }
        {
            IdleClock clock;
            clock.wake(start);
            const uint32_t end = start + 2 * IdleClock::SleepMs;
            expect(clock.update(end, true) == Phase::Still, "keeps still in a long conversation" + name);
            expect(clock.update(end + IdleClock::SettleMs - 1, false) == Phase::Still, "settles after it" + name);
            expect(clock.update(end + IdleClock::SettleMs, false) == Phase::Awake, "looks around after it" + name);
        }
        {
            IdleClock clock;
            clock.wake(start);
            clock.hold();
            expect(clock.update(start + IdleClock::SettleMs, true) == Phase::Still, "stops" + name);
            expect(clock.update(start + 2 * IdleClock::SleepMs, false) == Phase::Still, "stays stopped" + name);
            clock.wake(start);
            expect(clock.update(start + IdleClock::SettleMs, false) == Phase::Awake, "moves again" + name);
        }
    }
    return 0;
}
