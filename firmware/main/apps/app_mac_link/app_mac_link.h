/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#pragma once
#include "mac_link_client.h"
#include <lvgl_font.h>
#include <mooncake.h>
#include <stackchan/stackchan.h>
#include <smooth_lvgl.hpp>
#include <uitk/short_namespace.hpp>
#include <cstdint>
#include <memory>

/**
 * @brief Links StackChan with a Mac over the local network.
 *
 * Shows the avatar, which speaks the texts, makes the faces and turns the head
 * as the Mac asks, and reports taps on the screen.
 */
class AppMacLink : public mooncake::AppAbility {
public:
    AppMacLink();

    void onCreate() override;
    void onOpen() override;
    void onRunning() override;
    void onClose() override;

private:
    std::unique_ptr<mac_link::MacLinkClient> _client;
    mac_link::LinkState _shown_state    = mac_link::LinkState::WifiConnecting;
    mac_link::ListenState _shown_listen = mac_link::ListenState::Off;
    uint32_t _shown_text_revision    = 0;
    uint32_t _shown_emotion_revision = 0;
    uint32_t _done_head_revision     = 0;
    uint32_t _last_move_tick         = 0;
    uint32_t _speech_start_tick      = 0;
    uint32_t _speech_duration_ms     = 0;  // 0 when nothing is shown
    int _blink_modifier_id           = -1;
    int _speaking_modifier_id        = -1;
    bool _has_voice                  = false;
    int _mouth                       = 0;

    std::unique_ptr<LvglFont> _text_font;
    std::unique_ptr<uitk::lvgl_cpp::Container> _tap_area;
    std::unique_ptr<uitk::lvgl_cpp::Label> _status;

    void build_view();
    void show_state(mac_link::LinkState state, mac_link::ListenState listen);
    void show_speech(const std::string& text);
    void update_speech();
    void update_voice(const mac_link::Snapshot& snapshot);
    void show_emotion(stackchan::avatar::Emotion emotion);
    void update_head(const mac_link::Snapshot& snapshot);
};
