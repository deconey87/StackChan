/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#pragma once
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>

// Messages between Mac.Link and the Mac. The Mac side is mac-link/src/protocol.ts.
namespace mac_link {

constexpr uint32_t ProtocolVersion = 1;
// 100 characters of up to 4 UTF-8 bytes.
constexpr size_t MaxTextBytes    = 400;
constexpr size_t MaxMessageBytes = 1024;

struct Message {
    enum class Type { Hello, Text, Pong };
    Type type;
    uint32_t version = 0;  // Hello
    uint32_t id      = 0;  // Text
    std::string text;      // Text
};

// Returns nothing for anything that is not a known, well-formed message.
std::optional<Message> parse_message(std::string_view raw);

std::string make_hello();
std::string make_ack(uint32_t id);
std::string make_tap(uint32_t count);
std::string make_ping();

}  // namespace mac_link
