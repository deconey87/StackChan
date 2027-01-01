/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#include "speech_buffer.h"
#include <algorithm>
#include <cmath>
#include <cstring>

namespace mac_link {

void SpeechBuffer::set_storage(int16_t* storage)
{
    std::lock_guard<std::mutex> lock(_mutex);
    _storage = storage;
}

void SpeechBuffer::begin(uint32_t id, int volume)
{
    std::lock_guard<std::mutex> lock(_mutex);
    _status  = {id, _storage ? State::Playing : State::Failed, 0};
    _volume  = std::clamp(volume, 0, 100);
    _head    = 0;
    _count   = 0;
    _ended   = false;
    _flowing = false;
}

void SpeechBuffer::write(const char* data, size_t bytes)
{
    std::lock_guard<std::mutex> lock(_mutex);
    // Sound that was under way when the speech stopped
    if (_status.state != State::Playing) {
        return;
    }
    const size_t samples = bytes / sizeof(int16_t);
    if (_ended || samples == 0 || bytes % sizeof(int16_t) != 0 || samples > _capacity - _count) {
        _status.state = State::Failed;
        return;
    }
    const size_t tail  = (_head + _count) % _capacity;
    const size_t first = std::min(samples, _capacity - tail);
    std::memcpy(_storage + tail, data, first * sizeof(int16_t));
    std::memcpy(_storage, data + first * sizeof(int16_t), (samples - first) * sizeof(int16_t));
    _count += samples;
}

void SpeechBuffer::end(uint32_t id)
{
    std::lock_guard<std::mutex> lock(_mutex);
    if (_status.id == id) {
        _ended = true;
    }
}

void SpeechBuffer::stop(State reason)
{
    std::lock_guard<std::mutex> lock(_mutex);
    if (_status.state == State::Playing) {
        _status.state = reason;
    }
}

SpeechBuffer::Chunk SpeechBuffer::read(int16_t* out, size_t max_samples)
{
    std::lock_guard<std::mutex> lock(_mutex);
    if (_status.state != State::Playing) {
        return {};
    }
    if (_count == 0) {
        _flowing = false;
        if (_ended) {
            _status.state = State::Finished;
        }
        return {};
    }
    if (!_flowing && !_ended && _count < _preroll) {
        return {};
    }
    _flowing = true;

    Chunk chunk;
    chunk.samples = std::min(max_samples, _count);
    // Squared, because loudness is not heard linearly.
    const int gain = _volume * _volume;
    float energy   = 0;
    for (size_t i = 0; i < chunk.samples; i++) {
        const int sample = _storage[(_head + i) % _capacity];
        energy += static_cast<float>(sample) * sample;
        out[i] = static_cast<int16_t>(sample * gain / 10000);
    }
    _head = (_head + chunk.samples) % _capacity;
    _count -= chunk.samples;
    _status.played_bytes += chunk.samples * sizeof(int16_t);

    // Vowels of a synthetic voice reach an RMS of about 3000. The mouth follows
    // the voice itself, whatever the volume.
    const float rms = std::sqrt(energy / chunk.samples);
    chunk.mouth     = rms < 150 ? 0 : std::min(static_cast<int>(rms / 30), 100);
    return chunk;
}

SpeechBuffer::Status SpeechBuffer::status() const
{
    std::lock_guard<std::mutex> lock(_mutex);
    return _status;
}

}  // namespace mac_link
