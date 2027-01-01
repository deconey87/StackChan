/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#pragma once
#include "mac_link_client.h"
#include <lvgl_font.h>
#include <mooncake.h>
#include <smooth_lvgl.hpp>
#include <uitk/short_namespace.hpp>
#include <cstdint>
#include <memory>

/**
 * @brief Links StackChan with a Mac over the local network.
 *
 * Shows the connection state and the last text sent by the Mac, and reports
 * taps on the screen. No avatar or motion is used yet.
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
    mac_link::LinkState _shown_state = mac_link::LinkState::WifiConnecting;
    uint32_t _shown_text_revision    = 0;

    std::unique_ptr<LvglFont> _text_font;
    std::unique_ptr<uitk::lvgl_cpp::Container> _panel;
    std::unique_ptr<uitk::lvgl_cpp::Container> _tap_area;
    std::unique_ptr<uitk::lvgl_cpp::Label> _title;
    std::unique_ptr<uitk::lvgl_cpp::Label> _status;
    std::unique_ptr<uitk::lvgl_cpp::Label> _text;

    void build_view();
    void show_state(mac_link::LinkState state);
};
