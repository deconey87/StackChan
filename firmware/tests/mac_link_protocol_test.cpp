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
    const auto hello = parse_message(R"({"type":"hello","v":4})");
    expect(hello && hello->type == Message::Type::Hello && hello->version == 4 && !hello->listens && !hello->wakes, "hello");

    const auto listens = parse_message(R"({"type":"hello","v":4,"listen":true})");
    expect(listens && listens->listens && listens->wakes, "hello of a Mac that listens");
    const auto no_wake = parse_message(R"({"type":"hello","v":5,"listen":true,"wake":false})");
    expect(no_wake && no_wake->listens && !no_wake->wakes, "hello without the wake word");

    const auto text = parse_message(text_message("こんにちは"));
    expect(text && text->type == Message::Type::Text && text->id == 7 && text->text == "こんにちは", "text");

    const auto pong = parse_message(R"({"type":"pong","extra":[1,2]})");
    expect(pong && pong->type == Message::Type::Pong, "pong");

    const auto face = parse_message(R"({"type":"face","id":8,"emotion":"happy"})");
    expect(face && face->type == Message::Type::Face && face->id == 8 &&
               face->emotion == stackchan::avatar::Emotion::Happy,
           "face");

    const auto head = parse_message(R"({"type":"head","id":9,"yaw":-30,"pitch":20})");
    expect(head && head->type == Message::Type::Head && head->yaw == -30 && head->pitch == 20, "head");
    const auto low = parse_message(R"({"type":"head","id":9,"yaw":-9999,"pitch":-9999})");
    expect(low && low->yaw == -MaxYaw && low->pitch == MinPitch, "head lower limits");
    const auto high = parse_message(R"({"type":"head","id":9,"yaw":2147483647,"pitch":2147483647})");
    expect(high && high->yaw == MaxYaw && high->pitch == MaxPitch, "head upper limits");

    const auto stop = parse_message(R"({"type":"stop","id":10})");
    expect(stop && stop->type == Message::Type::Stop && stop->id == 10, "stop");

    const auto audio = parse_message(R"({"type":"audio_start","id":11,"volume":50})");
    expect(audio && audio->type == Message::Type::AudioStart && audio->id == 11 && audio->volume == 50, "audio start");
    const auto loud = parse_message(R"({"type":"audio_start","id":11,"volume":999})");
    expect(loud && loud->volume == 100, "volume limit");
    const auto audio_end = parse_message(R"({"type":"audio_end","id":11})");
    expect(audio_end && audio_end->type == Message::Type::AudioEnd && audio_end->id == 11, "audio end");

    const auto listen = parse_message(R"({"type":"listen","id":12})");
    expect(listen && listen->type == Message::Type::Listen && listen->id == 12, "listen");

    for (const char* raw :
         {R"({"type":"listen"})", R"({"type":"audio_start","id":1})", R"({"type":"audio_start","volume":1})",
          R"({"type":"audio_start","id":1,"volume":"1"})", R"({"type":"audio_end"})", R"({"type":"face","id":1})", R"({"type":"face","id":1,"emotion":"x"})", R"({"type":"face","emotion":"sad"})",
          R"({"type":"head","id":1,"yaw":1})", R"({"type":"head","id":1,"yaw":"1","pitch":1})",
          R"({"type":"head","id":1,"yaw":1.5,"pitch":1})", R"({"type":"head","id":1,"yaw":NaN,"pitch":1})",
          R"({"type":"head","id":1,"yaw":1e99,"pitch":1})", R"({"type":"head","id":1,"yaw":9999999999,"pitch":1})",
          R"({"type":"head","yaw":1,"pitch":1})", R"({"type":"stop"})"}) {
        expect(!parse_message(raw), std::string("must be rejected: ") + raw);
    }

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

    expect(make_hello() == R"({"type":"hello","v":5})", "make hello");
    expect(make_ack(3) == R"({"type":"ack","id":3})", "make ack");
    expect(make_tap(2) == R"({"type":"tap","count":2})", "make tap");
    expect(make_audio({6, SpeechBuffer::State::Playing, 960}) ==
               R"({"type":"audio","id":6,"played":960,"state":"playing"})",
           "make audio");
    expect(make_audio({6, SpeechBuffer::State::Failed, 0}) == R"({"type":"audio","id":6,"played":0,"state":"failed"})",
           "make failed audio");
    expect(make_mic_start(1) == R"({"type":"mic_start","id":1})", "make mic start");
    expect(make_mic_end(1) == R"({"type":"mic_end","id":1})", "make mic end");
    expect(make_mic_cancel(1, "no-voice") == R"({"type":"mic_cancel","id":1,"reason":"no-voice"})", "make mic cancel");
    expect(make_ping() == R"({"type":"ping"})", "make ping");
    return 0;
}
