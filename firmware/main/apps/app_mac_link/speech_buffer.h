/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#pragma once
#include <cstddef>
#include <cstdint>
#include <mutex>

namespace mac_link {

// 24 kHz, 16-bit, mono, little endian: what the speaker plays natively.
constexpr size_t SpeechSampleRate = 24000;
// The Mac never has more than this waiting here. Two seconds of sound.
constexpr size_t SpeechWindowBytes = 96000;

/**
 * @brief Holds the speech that is being received until it is played.
 *
 * One task writes and another reads. It waits for a little sound before it
 * starts and after it ran dry, so that Wi-Fi hiccups cause one pause instead
 * of stutter.
 */
class SpeechBuffer {
public:
    enum class State { Idle, Playing, Finished, Stopped, Failed };

    struct Status {
        uint32_t id           = 0;
        State state           = State::Idle;
        uint32_t played_bytes = 0;
    };

    struct Chunk {
        size_t samples = 0;
        int mouth      = 0;  // 0 closed, 100 wide open
    };

    // Storage for SpeechWindowBytes. Without it, every speech fails.
    void set_storage(int16_t* storage);

    // Replaces a speech in progress. Volume is 0 to 100.
    void begin(uint32_t id, int volume);
    void write(const char* data, size_t bytes);
    // No more sound follows. Ignored unless the speech is the current one.
    void end(uint32_t id);
    // Does nothing unless a speech is in progress.
    void stop(State reason);

    // Gives no samples while there is nothing to play yet.
    Chunk read(int16_t* out, size_t max_samples);
    Status status() const;

private:
    static constexpr size_t _capacity = SpeechWindowBytes / sizeof(int16_t);
    static constexpr size_t _preroll  = SpeechSampleRate * 3 / 10;

    mutable std::mutex _mutex;
    int16_t* _storage = nullptr;
    Status _status;
    int _volume   = 0;
    size_t _head  = 0;  // Next sample to read
    size_t _count = 0;
    bool _ended   = false;
    bool _flowing = false;
};

}  // namespace mac_link
