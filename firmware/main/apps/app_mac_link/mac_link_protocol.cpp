/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#include "mac_link_protocol.h"
#include <ArduinoJson.hpp>

namespace mac_link {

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
        return message;
    }
    if (type == "text" && doc["id"].is<uint32_t>() && doc["text"].is<const char*>()) {
        message.type = Message::Type::Text;
        message.id   = doc["id"].as<uint32_t>();
        message.text = doc["text"].as<const char*>();
        if (message.text.empty() || message.text.size() > MaxTextBytes) {
            return std::nullopt;
        }
        return message;
    }
    if (type == "pong") {
        message.type = Message::Type::Pong;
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

std::string make_ping()
{
    return R"({"type":"ping"})";
}

}  // namespace mac_link
