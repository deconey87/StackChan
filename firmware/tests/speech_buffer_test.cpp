/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#include <apps/app_mac_link/speech_buffer.h>
#include <cstdlib>
#include <iostream>
#include <string>
#include <vector>

namespace {

using namespace mac_link;
using State = SpeechBuffer::State;

constexpr size_t Preroll = SpeechSampleRate * 3 / 10;

void expect(bool condition, const std::string& label)
{
    if (!condition) {
        std::cerr << label << '\n';
        std::exit(1);
    }
}

void write(SpeechBuffer& buffer, const std::vector<int16_t>& samples)
{
    buffer.write(reinterpret_cast<const char*>(samples.data()), samples.size() * sizeof(int16_t));
}

State state(const SpeechBuffer& buffer)
{
    return buffer.status().state;
}

}  // namespace

int main()
{
    std::vector<int16_t> storage(SpeechWindowBytes / sizeof(int16_t));
    std::vector<int16_t> out(480);
    SpeechBuffer buffer;

    buffer.begin(1, 100);
    expect(state(buffer) == State::Failed, "fails without storage");
    buffer.set_storage(storage.data());
    buffer.stop(State::Stopped);
    expect(state(buffer) == State::Failed, "a finished speech keeps its result");

    // Waits for the preroll, runs dry, waits again, and ends.
    buffer.begin(2, 100);
    write(buffer, std::vector<int16_t>(Preroll - 1, 3000));
    expect(buffer.read(out.data(), 480).samples == 0, "waits for the preroll");
    write(buffer, {3000});
    const auto chunk = buffer.read(out.data(), 480);
    expect(chunk.samples == 480 && out[0] == 3000 && chunk.mouth >= 99, "plays");
    expect(buffer.status().played_bytes == 960, "counts bytes");
    while (buffer.read(out.data(), 480).samples > 0) {
    }
    expect(state(buffer) == State::Playing, "running dry is not the end");
    write(buffer, {1, 2});
    expect(buffer.read(out.data(), 480).samples == 0, "waits again after running dry");
    buffer.end(1);
    expect(buffer.read(out.data(), 480).samples == 0, "the end of another speech is ignored");
    buffer.end(2);
    expect(buffer.read(out.data(), 480).samples == 2 && out[1] == 2, "plays the rest");
    expect(buffer.read(out.data(), 480).samples == 0 && state(buffer) == State::Finished, "finishes");

    // Keeps the order across the end of the storage, with a full window waiting.
    buffer.begin(3, 100);
    int16_t written = 0;
    int16_t read    = 0;
    const auto fill = [&](size_t count) {
        std::vector<int16_t> samples(count);
        for (auto& sample : samples) {
            sample = written;
            written = static_cast<int16_t>((written + 1) % 30000);
        }
        write(buffer, samples);
    };
    fill(storage.size());
    for (int round = 0; round < 500; round++) {
        const auto part = buffer.read(out.data(), 479);
        expect(part.samples == 479, "full chunk");
        for (size_t i = 0; i < part.samples; i++) {
            expect(out[i] == read, "order");
            read = static_cast<int16_t>((read + 1) % 30000);
        }
        fill(part.samples);
    }
    expect(state(buffer) == State::Playing, "a full window fits");
    write(buffer, {1});
    expect(state(buffer) == State::Failed, "more than the window fails");

    // A new speech drops what is left of the old one.
    buffer.begin(4, 50);
    write(buffer, std::vector<int16_t>(Preroll, 32767));
    buffer.begin(5, 50);
    write(buffer, std::vector<int16_t>(100, -32768));
    buffer.end(5);
    const auto half = buffer.read(out.data(), 480);
    expect(half.samples == 100 && out[0] == -8192 && half.mouth == 100, "volume changes the sound, not the mouth");

    buffer.begin(6, 0);
    write(buffer, {100, 100});
    buffer.stop(State::Stopped);
    write(buffer, {100, 100});
    buffer.end(6);
    expect(buffer.read(out.data(), 480).samples == 0 && state(buffer) == State::Stopped, "stays stopped");

    buffer.begin(7, 50);
    buffer.write("abc", 3);
    expect(state(buffer) == State::Failed, "half a sample fails");
    return 0;
}
