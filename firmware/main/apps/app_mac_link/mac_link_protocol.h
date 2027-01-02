/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#pragma once
#include "speech_buffer.h"
#include <stackchan/avatar/avatar/elements/emotion.h>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>

// Messages between Mac.Link and the Mac. Binary messages carry the sound of the
// speech between audio_start and audio_end, and that of the microphone between
// mic_start and mic_end, both as described in speech_buffer.h. The Mac side is mac-link/src/protocol.ts.
namespace mac_link {

constexpr uint32_t ProtocolVersion = 5;
// 100 characters of up to 4 UTF-8 bytes.
constexpr size_t MaxTextBytes    = 400;
constexpr size_t MaxMessageBytes = 1024;

// Degrees. Negative yaw is StackChan's own left, positive pitch is up. The
// servos allow more, this is the range the firmware recommends for natural moves.
constexpr int MaxYaw   = 45;
constexpr int MinPitch = 0;
constexpr int MaxPitch = 45;

struct Message {
    enum class Type { Hello, Text, Face, Head, Stop, AudioStart, AudioEnd, Listen, Pong };
    Type type;
    uint32_t version = 0;  // Hello
    bool listens     = false;  // Hello, the Mac wants the voice after a tap
    bool wakes       = true;   // Hello, the Mac also wants it after the wake word
    uint32_t id      = 0;  // All but Hello and Pong
    std::string text;      // Text
    stackchan::avatar::Emotion emotion = stackchan::avatar::Emotion::Neutral;  // Face
    int yaw   = 0;  // Head, already limited
    int pitch = 0;  // Head, already limited
    int volume = 0;  // AudioStart, already limited
};

// Returns nothing for anything that is not a known, well-formed message.
std::optional<Message> parse_message(std::string_view raw);

std::string make_hello();
std::string make_ack(uint32_t id);
std::string make_tap(uint32_t count);
std::string make_audio(const SpeechBuffer::Status& status);
std::string make_mic_start(uint32_t id);
std::string make_mic_end(uint32_t id);
std::string make_mic_cancel(uint32_t id, const char* reason);
std::string make_ping();

}  // namespace mac_link
