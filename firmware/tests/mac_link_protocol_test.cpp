/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#include <apps/app_mac_link/mac_link_protocol.h>
#include <cstdlib>
#include <iostream>
#include <string>

namespace {

using namespace mac_link;

void expect(bool condition, const std::string& label)
{
    if (!condition) {
        std::cerr << label << '\n';
        std::exit(1);
    }
}

std::string text_message(const std::string& text)
{
    return R"({"type":"text","id":7,"text":")" + text + "\"}";
}

}  // namespace

int main()
{
    const auto hello = parse_message(R"({"type":"hello","v":1})");
    expect(hello && hello->type == Message::Type::Hello && hello->version == 1, "hello");

    const auto text = parse_message(text_message("こんにちは"));
    expect(text && text->type == Message::Type::Text && text->id == 7 && text->text == "こんにちは", "text");

    const auto pong = parse_message(R"({"type":"pong","extra":[1,2]})");
    expect(pong && pong->type == Message::Type::Pong, "pong");

    for (const char* raw : {"", "{", "null", "[]", "1", "{}", R"({"type":1})", R"({"type":"x"})", R"({"type":"hello"})",
                            R"({"type":"text","id":1})", R"({"type":"text","id":-1,"text":"a"})",
                            R"({"type":"text","id":1,"text":5})", R"({"type":"text","id":1,"text":""})"}) {
        expect(!parse_message(raw), std::string("must be rejected: ") + raw);
    }

    expect(parse_message(text_message(std::string(MaxTextBytes, 'a'))).has_value(), "longest text");
    expect(!parse_message(text_message(std::string(MaxTextBytes + 1, 'a'))), "long text");
    expect(!parse_message(std::string(MaxMessageBytes, ' ') + R"({"type":"pong"})"), "long message");
    expect(!parse_message(std::string(900, '[')), "deep nesting");

    // Not null-terminated, as handed over by the socket.
    const std::string buffer = R"({"type":"pong"}garbage)";
    expect(parse_message(std::string_view(buffer).substr(0, 15)).has_value(), "length is respected");

    expect(make_hello() == R"({"type":"hello","v":1})", "make hello");
    expect(make_ack(3) == R"({"type":"ack","id":3})", "make ack");
    expect(make_tap(2) == R"({"type":"tap","count":2})", "make tap");
    expect(make_ping() == R"({"type":"ping"})", "make ping");
    return 0;
}
