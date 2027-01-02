/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#include "mac_link_protocol.h"
#include <ArduinoJson.hpp>
#include <algorithm>

namespace mac_link {

using stackchan::avatar::Emotion;

static std::optional<Emotion> parse_emotion(std::string_view name)
{
    static constexpr std::pair<std::string_view, Emotion> emotions[] = {
        {"neutral", Emotion::Neutral}, {"happy", Emotion::Happy}, {"angry", Emotion::Angry},
        {"sad", Emotion::Sad},         {"doubt", Emotion::Doubt}, {"sleepy", Emotion::Sleepy},
    };
    for (const auto& [key, emotion] : emotions) {
        if (key == name) {
            return emotion;
        }
    }
    return std::nullopt;
}

std::optional<Message> parse_message(std::string_view raw)
{
    if (raw.size() > MaxMessageBytes) {
        return std::nullopt;
    }
    ArduinoJson::JsonDocument doc;
    if (ArduinoJson::deserializeJson(doc, raw.data(), raw.size())) {
        return std::nullopt;
    }

    const std::string type = doc["type"] | "";
    Message message{};
    if (type == "hello" && doc["v"].is<uint32_t>()) {
        message.type    = Message::Type::Hello;
        message.version = doc["v"].as<uint32_t>();
        message.listens = doc["listen"] | false;
        message.wakes   = message.listens && (doc["wake"] | true);
        return message;
    }
    if (type == "pong") {
        message.type = Message::Type::Pong;
        return message;
    }

    if (!doc["id"].is<uint32_t>()) {
        return std::nullopt;
    }
    message.id = doc["id"].as<uint32_t>();
    if (type == "text" && doc["text"].is<const char*>()) {
        message.type = Message::Type::Text;
        message.text = doc["text"].as<const char*>();
        if (message.text.empty() || message.text.size() > MaxTextBytes) {
            return std::nullopt;
        }
        return message;
    }
    if (type == "face") {
        const auto emotion = parse_emotion(doc["emotion"] | "");
        if (!emotion) {
            return std::nullopt;
        }
        message.type    = Message::Type::Face;
        message.emotion = *emotion;
        return message;
    }
    // Only integers, so NaN, infinity and fractions never reach the servos.
    if (type == "head" && doc["yaw"].is<int>() && doc["pitch"].is<int>()) {
        message.type  = Message::Type::Head;
        message.yaw   = std::clamp(doc["yaw"].as<int>(), -MaxYaw, MaxYaw);
        message.pitch = std::clamp(doc["pitch"].as<int>(), MinPitch, MaxPitch);
        return message;
    }
    if (type == "stop") {
        message.type = Message::Type::Stop;
        return message;
    }
    if (type == "audio_start" && doc["volume"].is<int>()) {
        message.type   = Message::Type::AudioStart;
        message.volume = std::clamp(doc["volume"].as<int>(), 0, 100);
        return message;
    }
    if (type == "audio_end") {
        message.type = Message::Type::AudioEnd;
        return message;
    }
    if (type == "listen") {
        message.type = Message::Type::Listen;
        return message;
    }
    return std::nullopt;
}

std::string make_hello()
{
    return R"({"type":"hello","v":)" + std::to_string(ProtocolVersion) + "}";
}

std::string make_ack(uint32_t id)
{
    return R"({"type":"ack","id":)" + std::to_string(id) + "}";
}

std::string make_tap(uint32_t count)
{
    return R"({"type":"tap","count":)" + std::to_string(count) + "}";
}

std::string make_audio(const SpeechBuffer::Status& status)
{
    const char* state = "playing";
    switch (status.state) {
        case SpeechBuffer::State::Finished:
            state = "finished";
            break;
        case SpeechBuffer::State::Stopped:
            state = "stopped";
            break;
        case SpeechBuffer::State::Failed:
            state = "failed";
            break;
        case SpeechBuffer::State::Idle:
        case SpeechBuffer::State::Playing:
            break;
    }
    return R"({"type":"audio","id":)" + std::to_string(status.id) + R"(,"played":)" +
           std::to_string(status.played_bytes) + R"(,"state":")" + state + "\"}";
}

std::string make_mic_start(uint32_t id)
{
    return R"({"type":"mic_start","id":)" + std::to_string(id) + "}";
}

std::string make_mic_end(uint32_t id)
{
    return R"({"type":"mic_end","id":)" + std::to_string(id) + "}";
}

std::string make_mic_cancel(uint32_t id, const char* reason)
{
    return R"({"type":"mic_cancel","id":)" + std::to_string(id) + R"(,"reason":")" + reason + "\"}";
}

std::string make_ping()
{
    return R"({"type":"ping"})";
}

}  // namespace mac_link
