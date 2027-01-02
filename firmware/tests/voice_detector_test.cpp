/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#include <apps/app_mac_link/voice_detector.h>
#include <cstdlib>
#include <iostream>
#include <string>
#include <vector>

namespace {

using mac_link::VoiceDetector;
using Result = VoiceDetector::Result;

void expect(bool condition, const std::string& label)
{
    if (!condition) {
        std::cerr << label << '\n';
        std::exit(1);
    }
}

// Feeds a square wave of the given loudness, and returns the time in
// milliseconds after which the detector came to a result.
uint32_t feed(VoiceDetector& detector, int loudness, uint32_t ms, Result& result)
{
    std::vector<int16_t> chunk(480);
    for (size_t i = 0; i < chunk.size(); i++) {
        // 500 is an offset that must not count as sound.
        chunk[i] = static_cast<int16_t>(500 + (i / 24 % 2 ? loudness : -loudness));
    }
    for (uint32_t at = 20; at <= ms; at += 20) {
        result = detector.add(chunk.data(), chunk.size());
        if (result != Result::Listening) {
            return at;
        }
    }
    return 0;
}

}  // namespace

int main()
{
    for (const int noise : {0, 60, 400}) {
        const auto name = " at noise " + std::to_string(noise);
        Result result{};
        {
            VoiceDetector detector(24000);
            expect(feed(detector, noise, 10000, result) == VoiceDetector::PatienceMs && result == Result::NoVoice,
                   "gives up" + name);
        }
        {
            VoiceDetector detector(24000);
            expect(feed(detector, noise, 1000, result) == 0 && !detector.heard(), "waits" + name);
            expect(feed(detector, 3000, 1000, result) == 0 && detector.heard(), "hears" + name);
            expect(feed(detector, noise, 800, result) == 0, "allows a pause" + name);
            expect(feed(detector, 3000, 1000, result) == 0, "hears more" + name);
            expect(feed(detector, noise, 5000, result) == VoiceDetector::QuietMs && result == Result::Ended,
                   "ends" + name);
        }
        {
            VoiceDetector detector(24000);
            feed(detector, noise, 500, result);
            feed(detector, 8000, 60, result);
            expect(feed(detector, noise, 10000, result) > 0 && result == Result::NoVoice, "ignores a knock" + name);
        }
        {
            // Somebody who talks right away and never stops
            VoiceDetector detector(24000);
            uint32_t total = 0;
            while (result = Result::Listening, feed(detector, 3000, 300, result) == 0 && result == Result::Listening &&
                                                   feed(detector, noise, 100, result) == 0 && total < 20000) {
                total += 400;
            }
            expect(result == Result::Ended && total >= 14000 && total <= 15000, "limits the length" + name);
        }
    }
    return 0;
}
